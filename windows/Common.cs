using System;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Threading;
using System.Net;
using System.Globalization;
using System.Reflection;

[assembly: AssemblyCompany("StockFlow")]
[assembly: AssemblyProduct("物资通")]
[assembly: AssemblyVersion("2.1.1.0")]
[assembly: AssemblyFileVersion("2.1.1.0")]

namespace StockFlow {
    static class Common {
        public const string ServiceName = "StockFlow";
        public const string ServiceExe = "StockFlow.Service.exe";
        public static readonly string Install = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "StockFlow");
        public static readonly string Home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "StockFlow");
        public static readonly string Data = Path.Combine(Home, "data");
        public static readonly string Database = Path.Combine(Data, "stock.sqlite");
        public static bool CustomPaths { get { return File.Exists(Path.Combine(Data, ".stockflow-paths.json")); } }
        public static bool HasStore { get { return CustomPaths || File.Exists(Database); } }
        public static readonly string Backups = Path.Combine(Home, "backups");
        public static readonly string Logs = Path.Combine(Home, "logs");
        public static readonly Encoding Utf8 = new UTF8Encoding(false);
        public static string Url(int port) { return "http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture) + "/"; }

        public static ProcessStartInfo Node(string path, string args, bool runService = false) {
            var start = new ProcessStartInfo(Path.Combine(path,"node.exe"), args) {
                UseShellExecute = false, WorkingDirectory = path, CreateNoWindow = true,
                RedirectStandardError = true, RedirectStandardOutput = true, RedirectStandardInput = true,
                StandardOutputEncoding = Utf8, StandardErrorEncoding = Utf8
            };
            var env = start.EnvironmentVariables;
            foreach (var key in new[]{"ADMIN_PASSWORD","NODE_OPTIONS","NODE_PATH","NODE_EXTRA_CA_CERTS",
                "NODE_COMPILE_CACHE","NODE_REPL_HISTORY","PUBLIC_URL","STOCKFLOW_SERVICE"}) env.Remove(key);
            env["NODE_ENV"]="production";
            env["DATA_DIR"]=Data;
            env["BACKUP_DIR"]=Backups;
            env["SECURE_COOKIE"]="0";
            env["TRUST_PROXY"]="0";
            if (runService) {
                var config = File.ReadAllLines(Path.Combine(path,"settings.txt"), Utf8);
                int port = int.Parse(config[0], CultureInfo.InvariantCulture);
                if(port < 1024 || port>65535) throw new InvalidDataException("端口不正确");
                env["HOST"] = config[1]=="lan" ? "0.0.0.0" : "127.0.0.1";
                env["PORT"] = port.ToString(CultureInfo.InvariantCulture);
                env["STOCKFLOW_SERVICE"]="1";
            }
            return start;
        }
        public static bool Healthy(int port) {
            try {
                var request=(HttpWebRequest)WebRequest.Create(Url(port)+"api/session");
                request.Proxy=null;
                request.Timeout=1200;
                request.ReadWriteTimeout=1200;
                request.AllowAutoRedirect=false;
                using (var response=(HttpWebResponse)request.GetResponse())
                using (var reader=new StreamReader(response.GetResponseStream()))
                {
                    string body = reader.ReadToEnd();
                    return response.StatusCode==HttpStatusCode.OK &&
                        (body=="{\"user\":null,\"demo\":false,\"needsUpgrade\":false}" ||
                         body=="{\"user\":null,\"demo\":false,\"needsUpgrade\":true}");
                }
            } catch { return false; }
        }
    }
}
