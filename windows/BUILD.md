# 物资通 Windows 离线安装包

安装和维护见 [使用说明](使用说明.txt)。安装器是使用 .NET Framework 4.7.2 的 x64 Windows Forms 应用，内嵌服务程序、Node.js 运行时、生产依赖和已编译的网页。服务接收 Windows 停止事件，通过关闭标准输入让 Node.js 停止监听并关闭数据库。用户密码仅传给本次数据库初始化子进程。

## 在 Windows 上构建

准备 Python 3.10 以上、Node.js 24、npm 和 Windows 自带的 x64 .NET Framework 编译器。将下方 Windows x64 Node.js 官方包按校验值验证，解压到项目外部。使用下列 PowerShell 命令，按实际位置修改 runtime 路径。

```powershell
npm ci
npm run build
npm test
$work = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N')))
Copy-Item -LiteralPath package.json,package-lock.json -Destination $work
npm ci --prefix $work.FullName --omit=dev --ignore-scripts
python windows/build.py --csc "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe" --runtime "C:\build\node-v24.24.0-win-x64" --modules "$work\node_modules" --out "$work\output"
```

安装包内附 release-public.pem，用于验证后续网页升级。私钥不随源码和安装程序提供。独立发行时在单独的源码副本中将公钥替换为自己的发行公钥，并单独保管相应私钥。更换公钥会影响升级包兼容性。

## 使用 Roslyn 跨平台构建

以下命令在项目根目录的 Bash 中执行，需 Python 3.10 以上、Node.js 24、npm、.NET 8 运行时及解压工具。使用单独的临时构建目录，避免将安装器和依赖提交到版本库。

1. 下载 [Node.js v24.24.0 官方 Windows x64 ZIP](https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip)，对照同目录的 SHASUMS256.txt 校验并解压。安装器仅使用 node.exe 与 LICENSE。
2. 从 NuGet 下载并分别解压 Microsoft.Net.Compilers.Toolset 4.8.0、Microsoft.NETFramework.ReferenceAssemblies.net472 1.0.3。编译器入口为 tasks/netcore/bincore/csc.dll，参考库目录为 build/.NETFramework/v4.7.2。
3. 生产依赖单独安装，编译 React 前端，运行测试。将下列构建路径替换为实际的本地路径。

```sh
npm ci
npm run build
npm test
WORK=$(mktemp -d)
mkdir -p "$WORK/deps"
cp package.json package-lock.json "$WORK/deps/"
npm ci --prefix "$WORK/deps" --omit=dev --ignore-scripts
python3 windows/build.py \
  --dotnet dotnet \
  --csc /path/to/compiler/tasks/netcore/bincore/csc.dll \
  --ref /path/to/framework/build/.NETFramework/v4.7.2 \
  --runtime /path/to/node-v24.24.0-win-x64 \
  --modules "$WORK/deps/node_modules" \
  --out "$WORK/out"
```

交付文件为 StockFlow-Setup-2.1.1-x64.exe，payload.zip 已作为清单资源嵌入 EXE。运行时会校验内嵌压缩包并解压至受保护的程序目录。对外发布前应在真实 Windows 桌面环境验证 UAC、首次安装、服务启动与停止、开机自启、端口冲突、局域网访问、重复安装及备份恢复。签名应使用发布方自己的证书，并在签名后重新生成校验清单。
