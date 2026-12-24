"""Build a self-contained Windows x64 installer with Roslyn and .NET Framework 4.7.2 references."""
import argparse
import hashlib
import os
from pathlib import Path
import subprocess
import zipfile
import json

here = Path(__file__).resolve().parent
project = here.parent
parser = argparse.ArgumentParser()
parser.add_argument('--ref',type=Path,help='Reference assemblies for .NET Framework 4.7.2')
parser.add_argument('--dotnet',help='Use dotnet with Roslyn csc.dll instead of Windows csc.exe')
parser.add_argument('--csc',type=Path,required=True)
parser.add_argument('--runtime',type=Path,required=True,help='Extracted official node-v24.24.0-win-x64 directory')
parser.add_argument('--modules',type=Path,required=True,help='Production npm ci --omit=dev --ignore-scripts node_modules')
parser.add_argument('--out',type=Path,required=True)
args=parser.parse_args()
out=args.out.resolve()
out.mkdir(parents=True,exist_ok=True)
if not (project/'dist/index.html').is_file():
    raise SystemExit('Run npm run build first')
if hashlib.sha256((args.runtime/'node.exe').read_bytes()).hexdigest()!='48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e':
    raise SystemExit('Unexpected Windows Node.js binary')
if json.loads((project/'package.json').read_bytes())['version']!='2.1.1':
    raise SystemExit('Update Windows package and service versions first')
if not (project/'release-public.pem').read_text('ascii').strip().startswith('-----BEGIN PUBLIC KEY-----'):
    raise SystemExit('Expected an update verification public key')
if args.dotnet and not args.ref:
    parser.error('--dotnet requires --ref')

def compile_cs(output, refs, sources, options):
    cmd=([args.dotnet,str(args.csc),'-deterministic+','-nostdlib+'] if args.dotnet else [str(args.csc)]) + [
         '-nologo','-noconfig','-target:winexe','-platform:x64',
         '-optimize+','-warnaserror+','-utf8output','-codepage:65001',
         '-win32icon:'+str(here/'stockflow.ico'),'-out:'+str(out/output)]
    for lib in (['mscorlib'] if args.dotnet else [])+['System','System.Core']+refs:
        cmd.append('-r:'+str((args.ref or args.csc.parent)/(lib+'.dll')))
    cmd.extend(options)
    cmd.extend(str(here/file) for file in ['Common.cs']+sources)
    subprocess.run(cmd,check=True)

compile_cs('StockFlow.Service.exe',['System.ServiceProcess'],['Service.cs'],[])
payload=out/'payload.zip'
with zipfile.ZipFile(payload,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=7) as bundle:
    def include(source, name):
        if source.is_symlink() or not source.is_file(): raise ValueError(str(source))
        info=zipfile.ZipInfo(name)
        info.create_system=0
        info.external_attr=32
        bundle.writestr(info,source.read_bytes(),zipfile.ZIP_DEFLATED,compresslevel=7)
    include(out/'StockFlow.Service.exe','StockFlow.Service.exe')
    include(args.runtime/'node.exe','node.exe')
    include(args.runtime/'LICENSE','NODE-LICENSE.txt')
    include(project/'package.json','package.json')
    include(project/'release-public.pem','release-public.pem')
    for script in ['启动物资通.cmd', '停止物资通.cmd']:
        include(here/script,script)
    for folder in ['server','dist']:
        for file in sorted((project/folder).rglob('*')):
            if file.is_file() and file.name!='pack.js':
                if file.suffix.lower() in {'.pem','.env','.sqlite','.wzt','.key'}:
                    raise ValueError('Unexpected private file: '+str(file))
                include(file,file.relative_to(project).as_posix())
    for file in sorted(args.modules.rglob('*')):
        if not file.is_file(): continue
        path=file.relative_to(args.modules)
        if path.parts[0].startswith('.'): continue
        if path.parts[0] in ('react','react-dom','lucide-react','scheduler'):
            if file.name=='LICENSE':
                include(file,'licenses/'+path.parts[0]+'.txt')
            continue
        if file.suffix in ['.node','.so','.exe','.dll']: raise ValueError('Native npm dependency: '+str(file))
        include(file,'node_modules/'+path.as_posix())

with zipfile.ZipFile(payload) as z:
    assert not z.testzip()
    assert len(z.namelist())==len({file.lower() for file in z.namelist()})
    assert not any(file.endswith(('.env','.sqlite','.sqlite-wal')) for file in z.namelist())
    print('Payload:',len(z.namelist()),'files,',sum(s.file_size for s in z.infolist()),'bytes')
checksum=hashlib.sha256(payload.read_bytes()).hexdigest()
(out/'PackageInfo.cs').write_text('namespace StockFlow { static class PackageInfo { public const string Hash="'+checksum+'"; } }')
exe='StockFlow-Setup-2.1.1-x64.exe'
compile_cs(exe,['System.ServiceProcess','System.Drawing','System.Windows.Forms','System.IO.Compression'],
           ['Deploy.cs','Payload.cs','Setup.cs',out/'PackageInfo.cs'],
           ['-win32manifest:'+str(here/'installer.manifest'),'-resource:'+str(payload)+',payload.zip'])
print('Built:',out/exe)
print('SHA256:',hashlib.sha256((out/exe).read_bytes()).hexdigest())
