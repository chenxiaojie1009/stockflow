using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.ServiceProcess;
using System.Threading;
using System.Threading.Tasks;
using System.Text;
using Microsoft.Win32;

namespace StockFlow {
    static class Deploy {
        const string Rule = "StockFlow Private LAN";
        internal static string Current() {
            using(var reg=Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services\"+Common.ServiceName)) {
                if(reg==null) return null;
                string path=(reg.GetValue("ImagePath") as string??"").Trim().Trim('"');
                if (!Path.IsPathRooted(path) || !String.Equals(Path.GetFileName(path),Common.ServiceExe,StringComparison.OrdinalIgnoreCase)
                    || !Path.GetFullPath(path).StartsWith(Common.Install+"\\",StringComparison.OrdinalIgnoreCase))
                    throw new Exception("同名服务已被其他程序占用，安装已停止。");
                return Path.GetDirectoryName(path);
            }
        }

        internal static bool Free(int port, bool lan) {
            var socket=new TcpListener(lan?IPAddress.Any:IPAddress.Loopback,port);
            try { socket.ExclusiveAddressUse=true; socket.Start(); return true; }
            catch(SocketException) {return false;} finally {socket.Stop();}
        }

        // No external shell is involved. Arguments with nested quotes are passed to sc.exe as one value.
        static string Quote(string arg) {
            if(arg.EndsWith("\\"))throw new ArgumentException("无效的参数");
            return "\""+arg.Replace("\"","\\\"")+"\"";
        }
        static string Execute(ProcessStartInfo info, int seconds=90, bool required=true) {
            using (var proc=Process.Start(info)) {
                Task<string> output=proc.StandardOutput.ReadToEndAsync(), error=proc.StandardError.ReadToEndAsync();
                if (!proc.WaitForExit(seconds*1000)) {
                    try{proc.Kill();}catch(InvalidOperationException){}
                    throw new Exception("操作超时，已停止本次安装。请检查数据库和磁盘空间。");
                }
                string text=(output.Result+" "+error.Result).Trim();
                if(required && proc.ExitCode!=0)
                    throw new Exception(Path.GetFileName(info.FileName)+" ("+proc.ExitCode+")\n"+text.Substring(0,Math.Min(650,text.Length)));
                return text;
            }
        }
        static void SystemTool(string tool, bool required, params string[] args) {
            Execute(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,tool),String.Join(" ",args.Select(Quote))) {
                UseShellExecute=false, CreateNoWindow=true, RedirectStandardOutput=true, RedirectStandardError=true
            },40,required);
        }
        static void ServiceCommand(params string[] args){SystemTool("sc.exe",true,args);}

        static void Access(string path, bool writable) {
            var admins = new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null);
            var system = new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null);
            var worker = new SecurityIdentifier(WellKnownSidType.LocalServiceSid,null);
            var acl=new DirectorySecurity();
            acl.SetAccessRuleProtection(true,false);
            acl.SetOwner(admins);
            var inherit=InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit;
            foreach (var id in new[]{admins,system,worker}){
                var rights=id==worker?(writable?FileSystemRights.Modify:FileSystemRights.ReadAndExecute):FileSystemRights.FullControl;
                acl.AddAccessRule(new FileSystemAccessRule(id,rights,inherit,PropagationFlags.None,AccessControlType.Allow));
            }
            if(!Directory.Exists(path)) Directory.CreateDirectory(path,acl);
            if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)throw new Exception("部署目录不能是链接或连接点。");
            var owner=Directory.GetAccessControl(path).GetOwner(typeof(SecurityIdentifier));
            if(!owner.Equals(admins)&&!owner.Equals(system)&&!owner.Equals(WindowsIdentity.GetCurrent().User))
                throw new Exception("目录已有其他所有者，安装已中止。请检查 "+path);
            Directory.SetAccessControl(path,acl);
        }
        static void PrepareFolders() {
            Access(Common.Install,false);
            Access(Common.Home,false);
            foreach(string dir in new[]{Common.Logs,Common.Data,Common.Backups}) Access(dir,true);
        }
        static void Start(){
            using(var svc=new ServiceController(Common.ServiceName)){
                svc.Refresh();
                if(svc.Status==ServiceControllerStatus.Stopped)svc.Start();
                svc.WaitForStatus(ServiceControllerStatus.Running,TimeSpan.FromSeconds(30));
            }
        }
        static bool Stop(){
            using(var svc=new ServiceController(Common.ServiceName)){
                if(svc.Status==ServiceControllerStatus.Stopped)return false;
                if(svc.Status==ServiceControllerStatus.StartPending)
                    svc.WaitForStatus(ServiceControllerStatus.Running,TimeSpan.FromSeconds(25));
                if(svc.Status!=ServiceControllerStatus.StopPending)svc.Stop();
                svc.WaitForStatus(ServiceControllerStatus.Stopped,TimeSpan.FromSeconds(35));
                return true;
            }
        }
        static void Configure(string path,bool create){
            var command="\""+Path.Combine(path,Common.ServiceExe)+"\"";
            if(create){
                ServiceCommand("create",Common.ServiceName,"binPath=",command,"start=","auto",
                    "obj=",@"NT AUTHORITY\LocalService","DisplayName=","物资通 · 采购与领用管理");
            }else{
                ServiceCommand("config",Common.ServiceName,"binPath=",command,"start=","auto");
            }
            ServiceCommand("failure",Common.ServiceName,"reset=","86400","actions=","restart/15000/restart/30000/restart/60000");
        }

        static void Firewall(string path, int port, bool enable) {
            string exe="program="+Path.Combine(path,"node.exe");
            if(enable)SystemTool("netsh.exe",true,"advfirewall","firewall","add","rule","name="+Rule,exe,
                "dir=in","action=allow","protocol=TCP","localport="+port,"profile=domain,private","remoteip=localsubnet");
            else SystemTool("netsh.exe",false,"advfirewall","firewall","delete","rule","name="+Rule,exe);
        }

        static void PublishShortcut(int port) {
            var folder = Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms);
            var path = Path.Combine(folder,"物资通.url");
            File.WriteAllText(path,"[InternetShortcut]\r\nURL="+Common.Url(port)+"\r\n", Encoding.ASCII);
        }
        internal static string Run(string password,int port,bool lan,Action<string> progress) {
            string old=Current();
            if (!Common.HasStore && (old!=null || File.Exists(Path.Combine(Common.Home,"installed")) ||
              File.Exists(Common.Database+"-wal") || File.Exists(Common.Database+"-shm") ||
              (Directory.Exists(Common.Backups)&&Directory.GetFiles(Common.Backups,"*.sqlite").Length!=0)))
                throw new Exception("检测到旧安装但找不到原数据库。为避免创建空库，已停止安装，请恢复原数据目录。");
            progress("正在检查本机环境与部署目录…");
            PrepareFolders();
            var path=Path.Combine(Common.Install,"v2-"+Guid.NewGuid().ToString("N").Substring(0,12));
            if(Directory.Exists(path))throw new IOException("部署目录冲突，请重试。");
            Directory.CreateDirectory(path);
            progress("正在校验并安装离线运行环境…");
            using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip")){
                Payload.Extract(stream,path);
            }
            File.WriteAllLines(Path.Combine(path,"settings.txt"),new[]{port.ToString(System.Globalization.CultureInfo.InvariantCulture),lan?"lan":"local"},Common.Utf8);

            bool wasRunning=false,changed=false,rule=false;
            try {
                if(old!=null){progress("正在安全停止原服务…");wasRunning=Stop();}
                if(!Free(port,lan))throw new Exception("端口 "+port+" 已被占用。请选择其他端口。");
                bool upgrade=Common.HasStore;
                progress(upgrade?"正在备份并校验原数据库…":"正在初始化管理员和数据库…");
                // Keep the existing schema usable by the previous service until the web administrator confirms migration.
                var prepare=Common.Node(path,"server/maintenance.js "+(upgrade?"backup":"init"));
                if(!upgrade) prepare.EnvironmentVariables["ADMIN_PASSWORD"]=password;
                Execute(prepare,900);
                prepare.EnvironmentVariables.Remove("ADMIN_PASSWORD");
                Access(Path.Combine(path,"updates"),true);
                progress("正在注册开机自启服务…");
                changed=true;
                Configure(path,old==null);
                Start();
                progress("正在验证应用能否正常访问…");
                bool ok=false;
                for(int i=0;i<120;i++){
                    if(Common.Healthy(port)){ok=true;break;}
                    Thread.Sleep(500);
                }
                if(!ok)throw new Exception("服务启动检查未通过，请查看 "+Path.Combine(Common.Logs,"service.log"));
                if(lan){progress("正在配置专用网络访问…");Firewall(path,port,true);rule=true;}
                File.WriteAllText(Path.Combine(Common.Home,"installed"),"StockFlow 2\r\n",Common.Utf8);
            } catch(Exception e) {
                try {
                    if(rule)Firewall(path,port,false);
                    if(changed && String.Equals(Current(),path,StringComparison.OrdinalIgnoreCase)){
                        Stop();
                        if(old==null)ServiceCommand("delete",Common.ServiceName);
                        else Configure(old,false);
                    }
                    if(wasRunning)Start();
                } catch(Exception recovery){
                    throw new Exception(e.Message+"\n恢复服务时遇到问题："+recovery.Message);
                }
                throw;
            }
            string warning="";
            try{if(old!=null)Firewall(old,port,false);}catch{warning+="请检查旧版防火墙规则。";}
            try{PublishShortcut(port);}catch{warning+="未能写入开始菜单快捷方式。";}
            return warning;
        }
    }
}
