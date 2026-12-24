using System;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Linq;

namespace StockFlow {
    static class Payload {
        public static void Extract(Stream stream, string target) {
            string hash;
            using (var sha=SHA256.Create()) hash=BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","");
            if(!String.Equals(hash,PackageInfo.Hash,StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("安装包校验失败，请重新下载。");
            stream.Position=0;
            string root=Path.GetFullPath(target)+Path.DirectorySeparatorChar;
            using(var zip=new ZipArchive(stream,ZipArchiveMode.Read)){
                foreach(var entry in zip.Entries){
                    string path=Path.GetFullPath(Path.Combine(root,entry.FullName));
                    if(!path.StartsWith(root,StringComparison.OrdinalIgnoreCase) || entry.FullName.Contains(":"))
                        throw new InvalidDataException("无效文件名");
                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    if(entry.Name.Length==0)continue;
                    using(var from=entry.Open())
                    using(var to=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                        from.CopyTo(to);
                    if(new FileInfo(path).Length!=entry.Length)throw new IOException("文件不完整："+entry.Name);
                }
            }
            foreach(string name in new[]{"StockFlow.Service.exe","node.exe","dist/index.html","server/index.js","server/maintenance.js","server/schema-v1.sql","server/releases.js","release-public.pem","node_modules/express/package.json"})
                if(!File.Exists(Path.Combine(root,name)))throw new IOException("安装包缺少 "+name);
        }
    }
}
