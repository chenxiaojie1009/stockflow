using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("物资通 · Windows 一键部署")]

namespace StockFlow {
    sealed class Installer : Form {
        static readonly Color Ink=Color.FromArgb(25,43,58), Green=Color.FromArgb(0,139,116),
            Muted=Color.FromArgb(81,101,119), Pale=Color.FromArgb(226,248,241);
        readonly TextBox first=new TextBox(), second=new TextBox();
        readonly NumericUpDown port=new NumericUpDown();
        readonly CheckBox lan=new CheckBox();
        readonly Button deploy=new Button();
        readonly Panel body=new Panel();
        Label status;
        bool busy;
        bool existing;
        static Font Face(float points,bool bold=false) {
            return new Font("Microsoft YaHei UI",points,bold?FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Point);
        }
        static Label TextAt(Control parent,string text,int x,int y,int w,int h,float size,Color color,bool bold=false) {
            var label=new Label{Text=text,ForeColor=color,Font=Face(size,bold),TextAlign=ContentAlignment.MiddleLeft,
                UseMnemonic=false,BackColor=Color.Transparent};
            label.SetBounds(x,y,w,h);
            parent.Controls.Add(label);
            return label;
        }
        static void Style(Button b,string text,int x,int y,int w,int h) {
            b.Text=text;
            b.Font=Face(11,true);
            b.BackColor=Green;
            b.ForeColor=Color.White;
            b.FlatStyle=FlatStyle.Flat;
            b.FlatAppearance.BorderSize=0;
            b.Cursor=Cursors.Hand;
            b.SetBounds(x,y,w,h);
        }
        static string Addresses(int p) {
            try{
                return String.Join("   ",Dns.GetHostAddresses(Dns.GetHostName())
                    .Where(ip=>ip.AddressFamily==AddressFamily.InterNetwork && !IPAddress.IsLoopback(ip)
                        && !ip.ToString().StartsWith("169.254."))
                    .Select(ip=>"http://"+ip+":"+p+"/").Take(2));
            }catch{return "";}
        }
        void Open(int p) {
            try{ Process.Start(new ProcessStartInfo(Common.Url(p)){UseShellExecute=true}); }
            catch{MessageBox.Show("请在浏览器中打开 "+Common.Url(p),"物资通");}
        }
        Installer() {
            SuspendLayout();
            Font=Face(10);
            AutoScaleDimensions=new SizeF(96F,96F);
            AutoScaleMode=AutoScaleMode.Dpi;
            ClientSize=new Size(556,540);
            FormBorderStyle=FormBorderStyle.FixedDialog;
            MaximizeBox=false;
            StartPosition=FormStartPosition.CenterScreen;
            BackColor=Color.White;
            Text="物资通 2.1.1  ·  Windows 部署";
            Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            var header=new Panel{BackColor=Pale};
            header.SetBounds(0,0,556,105);
            var logo=new PictureBox{Image=Icon.ToBitmap(),SizeMode=PictureBoxSizeMode.Zoom};
            logo.SetBounds(30,28,48,48);
            header.Controls.Add(logo);
            TextAt(header,"物资通",94,18,230,40,18,Ink,true);
            TextAt(header,"采购与领用管理     /     Windows x64",96,56,395,28,10,Green);
            Controls.Add(header);
            body.SetBounds(0,105,556,435);
            Controls.Add(body);
            var current=Deploy.Current();
            existing=Common.HasStore||current!=null;
            int selected=3000;
            if(current!=null && File.Exists(Path.Combine(current,"settings.txt"))) {
                string[] settings=File.ReadAllLines(Path.Combine(current,"settings.txt"));
                selected=int.Parse(settings[0]);
                lan.Checked=settings[1]=="lan";
            } else {
                while(selected<3099 && !Deploy.Free(selected,false))selected++;
            }
            TextAt(body,existing?"保留数据，更新部署":"首次部署",30,16,480,36,14,Ink,true);
            if(!existing) {
                TextAt(body,"总管理员账号为 admin，请设置 6 至 12 位密码，支持纯数字。",31,55,502,28,10,Muted);
                TextAt(body,"管理员密码",31,98,120,31,10,Ink);
                TextAt(body,"再次输入",31,145,120,31,10,Ink);
                int y=100;
                foreach(var box in new[]{first,second}){
                    box.UseSystemPasswordChar=true;
                    box.MaxLength=12;
                    box.Font=Face(11);
                    box.SetBounds(149,y,373,32);
                    body.Controls.Add(box);
                    y+=47;
                }
            } else {
                TextAt(body,"将先停止原服务并备份数据库，再更新程序。\n原账号、密码、权限和历史单据保留。",31,58,490,60,10,Muted);
                TextAt(body,"数据目录",31,137,110,30,10,Ink);
                TextAt(body,Common.CustomPaths?"沿用网页设置的目录":Common.Data,146,123,375,59,10,Muted);
            }
            TextAt(body,"服务端口",31,192,120,31,10,Ink);
            port.Minimum=1024;port.Maximum=65535;port.Value=selected;
            port.SetBounds(149,195,112,32);
            body.Controls.Add(port);
            TextAt(body,"安装为 Windows 服务，开机自动启动",274,191,262,36,9,Muted);
            lan.Text="允许同一子网内的设备访问";
            lan.ForeColor=Ink;
            lan.SetBounds(32,242,485,28);
            body.Controls.Add(lan);
            TextAt(body,"默认仅本机可用。勾选后将监听所有 IPv4 网卡，并为专用和域网络添加防火墙规则。局域网使用 HTTP，请仅在可信网络开启。",32,270,490,52,9,Muted);
            status=TextAt(body,"",31,325,500,33,9,Green);
            Style(deploy,existing?"备份并更新":"一键部署",32,365,490,46);
            deploy.Click+=DeployNow;
            body.Controls.Add(deploy);
            AcceptButton=deploy;
            FormClosing+=(s,e)=>{if(busy)e.Cancel=true;};
            ResumeLayout(true);
        }
        void Notify(string text) {
            if(InvokeRequired){Invoke(new Action<string>(Notify),text);return;}
            status.Text=text;
        }
        async void DeployNow(object sender,EventArgs args) {
            if(busy)return;
            if(!existing&&(first.Text.Trim().Length<6||first.Text.Length>12||first.Text!=second.Text)){
                status.ForeColor=Color.Firebrick;
                status.Text=first.Text.Trim().Length<6||first.Text.Length>12?"请设置 6 至 12 位密码。":"两次输入的密码不一致。";
                first.Focus();
                return;
            }
            var pass=first.Text;
            var p=(int)port.Value;
            var shared=lan.Checked;
            busy=true;
            deploy.Enabled=first.Enabled=second.Enabled=port.Enabled=lan.Enabled=false;
            deploy.Text="正在部署…";
            status.ForeColor=Green;
            try {
                var warning=await Task.Run(()=>Deploy.Run(pass,p,shared,Notify));
                first.Clear();second.Clear();pass=null;
                busy=false;
                Finished(p,shared,warning);
            }catch(Exception e){
                busy=false;
                existing=Common.HasStore;
                status.ForeColor=Color.Firebrick;
                status.Text=existing?"部署未完成。已保留数据库，重试不会重置密码。":"部署未完成，请检查提示后重试。";
                deploy.Enabled=port.Enabled=lan.Enabled=true;
                first.Enabled=second.Enabled=!existing;
                deploy.Text="重试部署";
                MessageBox.Show(this,e.Message,"部署未完成",MessageBoxButtons.OK,MessageBoxIcon.Warning);
            }
        }
        void Finished(int p,bool shared,string warning) {
            var scale=body.Width/556f;
            body.Controls.Clear();
            var done=new Panel();
            done.SetBounds(0,0,556,435);
            TextAt(done,"部署完成",32,23,470,43,16,Green,true);
            TextAt(done,"已通过启动检查。关闭此窗口后服务将继续运行。",32,69,495,31,10,Muted);
            TextAt(done,"本机访问",32,120,110,30,10,Ink,true);
            TextAt(done,Common.Url(p),148,120,370,30,11,Green);
            TextAt(done,"局域网访问",32,163,112,33,10,Ink,true);
            string addresses=shared?Addresses(p):"未开启";
            TextAt(done,addresses.Length>0?addresses:"请使用服务器的局域网 IPv4 地址",148,151,375,60,10,Muted);
            string directories=Common.CustomPaths?"数据和备份目录请在「系统维护」中查看。":
                "数据目录         "+Common.Data+"\n备份目录         "+Common.Backups;
            TextAt(done,"管理员账号     admin\n"+directories,32,218,495,92,10,Ink);
            TextAt(done,warning==""?"登录后如提示升级，请用总管理员账号确认。":warning,32,313,490,46,9,Muted);
            var open=new Button();
            Style(open,"打开物资通",32,365,490,46);
            open.Click+=(s,e)=>Open(p);
            done.Controls.Add(open);
            done.Scale(new SizeF(scale,scale));
            body.Controls.Add(done);
            AcceptButton=open;
            Open(p);
        }
        [STAThread]
        static void Main() {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try {
                using(var gate=new Mutex(false,@"Global\StockFlow-Setup-2")){
                    bool acquired;
                    try{acquired=gate.WaitOne(0);} catch(AbandonedMutexException){acquired=true;}
                    if(!acquired){MessageBox.Show("安装程序已经在运行。","物资通");return;}
                    try{ Application.Run(new Installer()); }finally{gate.ReleaseMutex();}
                }
            } catch(Exception e) { MessageBox.Show(e.Message,"物资通安装程序",MessageBoxButtons.OK,MessageBoxIcon.Error); }
        }
    }
}
