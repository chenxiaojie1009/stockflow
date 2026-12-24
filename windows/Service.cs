using System;
using System.Diagnostics;
using System.IO;
using System.ServiceProcess;
using System.Threading;
using System.Reflection;

[assembly: AssemblyTitle("物资通 Windows 服务")]

namespace StockFlow {
    sealed class Worker : ServiceBase {
        Process child;
        volatile bool stopping;
        static readonly object LogMutex=new object();

        Worker() {
            ServiceName=Common.ServiceName;
            CanStop=true;
            CanShutdown=true;
            AutoLog=false;
        }

        static void Write(string message) {
            if (String.IsNullOrEmpty(message)) return;
            lock(LogMutex) {
                try {
                    string path = Path.Combine(Common.Logs, "service.log");
                    if(File.Exists(path) && new FileInfo(path).Length>5242880) {
                        File.Copy(path,path+".previous",true);
                        File.WriteAllText(path,"");
                    }
                    File.AppendAllText(path,DateTime.Now.ToString("s")+" "+message+Environment.NewLine, Common.Utf8);
                } catch(IOException) {} catch(UnauthorizedAccessException) {}
            }
        }
        protected override void OnStart(string[] args) {
            try {
                stopping=false;
                var start=Common.Node(AppDomain.CurrentDomain.BaseDirectory,"server/index.js",true);
                child = new Process { StartInfo=start };
                child.OutputDataReceived+=(s,e)=>Write(e.Data);
                child.ErrorDataReceived+=(s,e)=>Write(e.Data);
                child.Exited+=(s,e)=>{
                    if(!stopping) {
                        Write("工作进程意外退出，交由 Windows 服务恢复策略处理。");
                        Environment.Exit(1);
                    }
                };
                child.Start();
                child.BeginOutputReadLine();
                child.BeginErrorReadLine();
                child.EnableRaisingEvents=true;
            } catch(Exception e) { Write(e.ToString()); throw; }
        }
        protected override void OnStop() {
            stopping=true;
            if (child==null) return;
            try {
                child.StandardInput.Close();
                if (!child.WaitForExit(20000)) {
                    Write("等待正常关闭超时。");
                    child.Kill();
                    child.WaitForExit(3000);
                }
            } catch(Exception e) { Write(e.Message); }
            finally { child.Dispose(); child=null; }
        }
        protected override void OnShutdown(){ OnStop(); }
        public static void Main() { Run(new Worker()); }
    }
}
