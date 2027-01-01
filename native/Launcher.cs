using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
[assembly:AssemblyTitle("点灯")]
[assembly:AssemblyDescription("本地直播回放高光与初剪")]
[assembly:AssemblyProduct("点灯 · 直播切片")]
[assembly:AssemblyVersion("0.16.0.0")]
[assembly:AssemblyFileVersion("0.16.0.0")]
namespace LightCut {
static class Desktop {
    [STAThread]
    public static void Main(string[] args){
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (Mutex mx=new Mutex(false,@"Local\DianDeng_"+AppDomain.CurrentDomain.BaseDirectory.ToUpperInvariant().GetHashCode().ToString("X"))) {
            bool ok=false;
            try {ok=mx.WaitOne(0);} catch(AbandonedMutexException){ok=true;}
            if(!ok){
                foreach (Process p in Process.GetProcessesByName(Process.GetCurrentProcess().ProcessName)){
                    try {
                        if(p.Id!=Process.GetCurrentProcess().Id && string.Equals(p.MainModule.FileName,Application.ExecutablePath,StringComparison.OrdinalIgnoreCase)){
                            if(IsIconic(p.MainWindowHandle))ShowWindow(p.MainWindowHandle,9);
                            SetForegroundWindow(p.MainWindowHandle);return;
                        }
                    } catch{}
                }
                return;
            }
            try { Application.Run(new Studio(args)); }
            catch(Exception e) { MessageBox.Show("启动失败，请确认已经完整解压点灯。\n"+e.Message,"点灯",MessageBoxButtons.OK,MessageBoxIcon.Warning); }
            finally { mx.ReleaseMutex(); }
        }
    }
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h,int n);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
}

sealed class Group : IDisposable {
    [StructLayout(LayoutKind.Sequential)]
    struct Basic { public long A,B;public uint LimitFlags;public UIntPtr C,D;public uint E;public UIntPtr F;public uint G,H; }
    [StructLayout(LayoutKind.Sequential)]
    struct Io { public ulong A,B,C,D,E,F; }
    [StructLayout(LayoutKind.Sequential)]
    struct Ext { public Basic Basic; public Io Io;public UIntPtr A,B,C,D; }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a,string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job,int type,ref Ext info,int n);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    IntPtr h;
    public Group(){
        h=CreateJobObject(IntPtr.Zero,null);
        Ext e=new Ext();e.Basic.LimitFlags=0x2000;
        if(h!=IntPtr.Zero && !SetInformationJobObject(h,9,ref e,Marshal.SizeOf(typeof(Ext))))Dispose();
    }
    public void Add(Process p){if(h!=IntPtr.Zero)AssignProcessToJobObject(h,p.Handle);}
    public void Dispose(){if(h!=IntPtr.Zero)CloseHandle(h);h=IntPtr.Zero;}
}

sealed class Studio : Form {
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    const string AppHost="https://app.diandeng.local/";
    const string Media="https://media.diandeng.local/";
    readonly string root=AppDomain.CurrentDomain.BaseDirectory;
    readonly string app,home,cache;
    readonly JavaScriptSerializer json=new JavaScriptSerializer{MaxJsonLength=48*1024*1024,RecursionLimit=95};
    readonly WebView2 view=new WebView2();
    readonly Group group=new Group();
    readonly Process engine=new Process();
    readonly UTF8Encoding utf8=new UTF8Encoding(false);
    readonly HashSet<string> folders=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    readonly HashSet<string> packages=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    readonly HashSet<string> allowed=new HashSet<string>{"hello","inspect","analyze","open","forget","save","music","clean","cache","posters","read","preview","plan","export","cancel","strip","waveform","narrow","insideSpan","rankSpan","spanEvidence","digestExport","pluginsList","pluginsRead","pluginsAdd","pluginsRemove","pluginsExport","speechSample","speechSplit","assetList","assetCue","assetPack","assetImport","assetEdit","assetWindow","grade","savePreset"};
    readonly string input;
    string lastOutput="";
    bool ready=false,closing=false,asked=false;
    // Worker replies can arrive between DOMContentLoaded and NavigationCompleted.
    // This queue is used only by the window thread, including BeginInvoke callbacks.
    readonly Queue<string> startupReplies=new Queue<string>();
    readonly object gate=new object();
    Task writes=Task.FromResult(0);
    public Studio(string[] args){
        Text="点灯  ·  直播切片";
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor=Color.FromArgb(20,22,25);
        StartPosition=FormStartPosition.CenterScreen;
        Size area=Screen.PrimaryScreen.WorkingArea.Size;
        float scale;using(Graphics g=Graphics.FromHwnd(IntPtr.Zero))scale=g.DpiX/96f;
        Width=Math.Min((int)(1580*scale),Math.Max(900,(int)(area.Width*.925)));
        Height=Math.Min((int)(985*scale),Math.Max(620,(int)(area.Height*.929)));
        MinimumSize=new Size(Math.Min(area.Width,(int)(970*scale)),Math.Min(area.Height,(int)(645*scale)));
        if(area.Width/scale<=1330 || area.Height/scale<=790)WindowState=FormWindowState.Maximized;
        app=Path.Combine(root,"应用");
        string data=Path.Combine(root,"我的回放");
        try {Directory.CreateDirectory(data);using(var f=new FileStream(Path.Combine(data,".write"),FileMode.Create,FileAccess.Write,FileShare.None,2,FileOptions.DeleteOnClose)){} }
        catch {data=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"DianDeng","我的回放");Directory.CreateDirectory(data);}
        home=data;
        cache=Path.Combine(home,"预览");
        Directory.CreateDirectory(cache);
        input=(args.Length>0 && File.Exists(args[0]))?Path.GetFullPath(args[0]):"";
        view.DefaultBackgroundColor=BackColor;
        view.Dock=DockStyle.Fill;
        Controls.Add(view);
        Shown+=Start;
        FormClosing+=Quit;
        FormClosed+=delegate {StopEngine();};
    }
    protected override void OnHandleCreated(EventArgs e){
        base.OnHandleCreated(e);
        try {
            int dark=1;DwmSetWindowAttribute(Handle,20,ref dark,4);
            int col=0x00191614;DwmSetWindowAttribute(Handle,35,ref col,4);
        } catch{}
    }
    async void Start(object sender,EventArgs evt){
        try {
            StartEngine();
            string browserFlags="--disable-background-networking --no-first-run --disable-sync";
            var opt=new CoreWebView2EnvironmentOptions(browserFlags);
            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(home,"界面"),opt);
            await view.EnsureCoreWebView2Async(env);
            var w=view.CoreWebView2;
            w.Settings.AreDevToolsEnabled=false;
            w.Settings.AreDefaultContextMenusEnabled=false;
            w.Settings.IsStatusBarEnabled=false;
            w.Settings.AreBrowserAcceleratorKeysEnabled=false;
            w.Settings.IsPasswordAutosaveEnabled=false;
            w.Settings.IsGeneralAutofillEnabled=false;
            w.Settings.IsZoomControlEnabled=false;
            w.Settings.AreHostObjectsAllowed=false;
            w.Settings.IsPinchZoomEnabled=false;
            w.SetVirtualHostNameToFolderMapping("app.diandeng.local",Path.Combine(app,"web"),CoreWebView2HostResourceAccessKind.DenyCors);
            w.SetVirtualHostNameToFolderMapping("media.diandeng.local",cache,CoreWebView2HostResourceAccessKind.Allow);
            string binCache=Path.Combine(home,@"素材库\预览");
            Directory.CreateDirectory(binCache);
            w.SetVirtualHostNameToFolderMapping("assets.diandeng.local",binCache,CoreWebView2HostResourceAccessKind.Allow);
            w.NavigationStarting+=delegate(object s,CoreWebView2NavigationStartingEventArgs a){
                if(!a.Uri.StartsWith(AppHost,StringComparison.OrdinalIgnoreCase))a.Cancel=true;
            };
            w.NewWindowRequested+=delegate(object s,CoreWebView2NewWindowRequestedEventArgs a){a.Handled=true;};
            w.PermissionRequested+=delegate(object s,CoreWebView2PermissionRequestedEventArgs a){a.State=CoreWebView2PermissionState.Deny;};
            w.DownloadStarting+=delegate(object s,CoreWebView2DownloadStartingEventArgs a){a.Cancel=true;};
            w.WebMessageReceived+=Received;
            w.NavigationCompleted+=delegate(object s,CoreWebView2NavigationCompletedEventArgs a){
                if(!a.IsSuccess)return;
                ready=true;
                if(!string.IsNullOrEmpty(input))Send(new{type="file",path=input});
                while(startupReplies.Count!=0)SendString(startupReplies.Dequeue());
            };
            w.Navigate(AppHost+"index.html");
        }catch(Exception e){
            Log("启动失败 "+e.ToString());
            Fail("点灯没有成功启动。\n请解压全部文件，确认 Windows 已安装 Microsoft Edge WebView2 运行时。\n\n"+e.Message);
        }
    }
    void Log(string text) {
        try{lock(gate){File.AppendAllText(Path.Combine(home,"运行日志.txt"),DateTime.Now.ToString("s")+"  "+text+"\r\n",utf8);}}catch{}
    }
    void StartEngine(){
        var info=engine.StartInfo;
        info.FileName=Path.Combine(app,@"python\python.exe");
        info.Arguments="-X utf8 -B -u \""+Path.Combine(app,@"src\worker.py")+"\" \""+home+"\"";
        info.WorkingDirectory=app;
        info.UseShellExecute=false;
        info.CreateNoWindow=true;
        info.RedirectStandardInput=true;
        info.RedirectStandardOutput=true;
        info.RedirectStandardError=true;
        info.StandardOutputEncoding=utf8;
        info.StandardErrorEncoding=utf8;
        info.EnvironmentVariables["OPENBLAS_NUM_THREADS"]="1";
        info.EnvironmentVariables["PYTHONDONTWRITEBYTECODE"]="1";
        engine.EnableRaisingEvents=true;
        engine.Exited+=delegate {
            if(!closing && !IsDisposed)try{BeginInvoke((Action)(()=>{if(!closing){Log("处理引擎意外退出");Send(new{type="fatal",error="处理引擎已退出。请关闭后重新打开点灯，已保存的剪辑会保留。"});}}));}catch{}
        };
        engine.Start();group.Add(engine);
        Task.Run(async delegate {
            try{
                while(true){
                    string line=await engine.StandardOutput.ReadLineAsync().ConfigureAwait(false);
                    if(line==null)break;
                    if(!line.StartsWith("{")){ Log(line.Substring(0,Math.Min(400,line.Length))); continue;}
                    string payload=line;
                    if(!IsDisposed)BeginInvoke((Action)(()=>SendString(payload)));
                }
            }catch(Exception e){if(!closing)Log(e.Message);}
        });
        Task.Run(async delegate {
            try{string line;while((line=await engine.StandardError.ReadLineAsync().ConfigureAwait(false))!=null)if(line.Length>0)Log(line.Substring(0,Math.Min(850,line.Length)));}catch{}
        });
    }
    void QueueWrite(string raw) {
        if(closing)return;
        lock(gate) { writes=writes.ContinueWith(delegate(Task prior){
            try{
                byte[] b=utf8.GetBytes(raw+"\n");
                Stream stream=engine.StandardInput.BaseStream;
                stream.Write(b,0,b.Length);stream.Flush();
            }catch(Exception e){if(!closing)Log(e.Message);}
        });}
    }
    void StopEngine(){
        closing=true;
        try {
            writes.Wait(1300);
            if(!engine.HasExited){
                engine.StandardInput.BaseStream.Close();
                if(!engine.WaitForExit(1800))engine.Kill();
            }
        }catch{}
        group.Dispose();engine.Dispose();
    }
    void Fail(string text){
        MessageBox.Show(this,text,"点灯",MessageBoxButtons.OK,MessageBoxIcon.Warning);
        closing=true;Close();
    }
    void SendString(string raw){
        if(closing||view.IsDisposed)return;
        if(!ready){startupReplies.Enqueue(raw);return;}
        try{view.CoreWebView2.PostWebMessageAsJson(raw);}catch(Exception e){Log(e.Message);}
    }
    void Send(object msg){ SendString(json.Serialize(msg)); }
    void Reply(string id,object value){ Send(new{id=id,ok=true,result=value}); }
    void Error(string id,string text){Send(new{id=id,ok=false,error=text});}
    string FilePick(string usage) {
        using(OpenFileDialog d=new OpenFileDialog()){
            d.Multiselect=false;d.CheckFileExists=true;d.RestoreDirectory=true;d.DereferenceLinks=true;
            if(usage=="music"){d.Title="选取有权使用的配乐";d.Filter="音乐|*.mp3;*.wav;*.flac;*.m4a;*.aac;*.ogg;*.opus;*.aiff;*.wma;*.mp4";}
            else if(usage=="plugin"){d.Title="导入点灯配方或识别 AE 预设";d.Filter="效果配方|*.ddplugin;*.ffx|点灯效果配方|*.ddplugin|AE 动画预设|*.ffx";}
            else if(usage=="subtitle"){d.Title="选择回放字幕";d.Filter="字幕文件|*.srt;*.vtt;*.ass;*.ssa;*.lrc";}
            else if(usage=="chat"){d.Title="导入本场弹幕";d.Filter="弹幕文件|*.xml;*.ass";}
            else {d.Title="选择直播回放";d.Filter="直播回放|*.mkv;*.mp4;*.flv;*.mov;*.m4v;*.avi;*.ts;*.webm;*.m2ts;*.mts;*.wmv;*.f4v;*.mpg;*.mpeg;*.vob;*.3gp;*.mxf";}
            return d.ShowDialog(this)==DialogResult.OK?d.FileName:"";
        }
    }
    string[] AssetPick(string kind){
        using(OpenFileDialog d=new OpenFileDialog()){
            const string clips="*.mp4;*.mov;*.mkv;*.webm;*.avi;*.m4v;*.flv;*.ts;*.m2ts;*.mts;*.wmv;*.f4v;*.mpg;*.mpeg;*.vob;*.3gp;*.mxf;*.gif";
            const string pictures="*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.tiff;*.tif;*.tga;*.avif";
            const string music="*.wav;*.mp3;*.flac;*.m4a;*.aac;*.ogg;*.opus;*.wma;*.aif;*.aiff;*.m4b;*.mka";
            const string fx="*.ddfx;*.cube;*.gif;*.webm;*.mov;*.mp4;*.png";
            d.Filter="全部支持的素材|"+clips+";"+pictures+";"+music+";*.ddfx;*.cube|视频和动画|"+clips+"|图片|"+pictures+"|音频|"+music+"|特效和调色|"+fx+"|调色 LUT|*.cube";
            d.FilterIndex=kind=="video"?2:kind=="image"?3:kind=="audio"?4:kind=="effect"?5:kind=="lut"?6:1;
            d.Title=kind=="link"?"重新链接原始素材":kind=="effect"?"导入特效素材或预设":"导入素材 · 可多选";
            d.Multiselect=kind!="link";d.CheckFileExists=true;d.RestoreDirectory=true;d.DereferenceLinks=true;
            return d.ShowDialog(this)==DialogResult.OK?d.FileNames:new string[0];
        }
    }
    string FolderPick(){
        using(FolderBrowserDialog d=new FolderBrowserDialog()){
            d.Description="选择导出位置。点灯会为本次导出新建一个文件夹。";
            d.ShowNewFolderButton=true;
            d.SelectedPath=Directory.Exists(lastOutput)?lastOutput:Environment.GetFolderPath(Environment.SpecialFolder.MyVideos);
            if(d.ShowDialog(this)!=DialogResult.OK)return "";
            lastOutput=d.SelectedPath;folders.Add(lastOutput);return lastOutput;
        }
    }
    bool InsidePackage(string path) {
        if(!Directory.Exists(path)||path.StartsWith(@"\\")||(new DirectoryInfo(path).Attributes&FileAttributes.ReparsePoint)!=0)return false;
        if(packages.Contains(path))return true;
        var parent=Directory.GetParent(path);
        return parent!=null && folders.Any(p=>string.Equals(p.TrimEnd('\\'),parent.FullName.TrimEnd('\\'),StringComparison.OrdinalIgnoreCase))
            && Path.GetFileName(path).StartsWith("点灯接剪_",StringComparison.Ordinal) && File.Exists(Path.Combine(path,"DD_Cuts.json"));
    }
    string[] TransferFiles(Dictionary<string,object> data){
        string folder=Path.GetFullPath((string)data["folder"]).TrimEnd('\\');
        if(!InsidePackage(folder))throw new ArgumentException("请先导出或重新定位接剪包。");
        string what=(string)data["part"];
        string[] files;
        if(what=="media" || what=="audio"){
            string dir=Path.Combine(folder,what=="media"?"Media":"Audio");
            if(!Directory.Exists(dir)||(new DirectoryInfo(dir).Attributes&FileAttributes.ReparsePoint)!=0)throw new ArgumentException("找不到素材文件夹。");
            files=Directory.GetFiles(dir).Where(p=>Path.GetFileName(p).StartsWith(what=="media"?"DD_":"A",StringComparison.Ordinal)
                && (p.EndsWith(".wav",StringComparison.OrdinalIgnoreCase)||(what=="media"&&p.EndsWith(".mp4",StringComparison.OrdinalIgnoreCase))))
                .OrderBy(p=>p,StringComparer.OrdinalIgnoreCase).ToArray();
            if(data.ContainsKey("count")&&files.Length!=Convert.ToInt32(data["count"]))throw new ArgumentException("文件数量已经改变，请在文件夹中确认。");
        }else{
            if(what!=Path.GetFileName(what)||what.IndexOfAny(Path.GetInvalidFileNameChars())>=0
                || !(what=="Timeline.srt"||what=="Resolve_Markers.edl"||(what.StartsWith("Timeline",StringComparison.Ordinal)&&what.EndsWith(".xml",StringComparison.Ordinal))
                    ||(what.StartsWith("Resolve",StringComparison.Ordinal)&&what.EndsWith(".fcpxml",StringComparison.Ordinal))))
                throw new ArgumentException("请选择接剪包的时间线或字幕。");
            files=new[]{Path.Combine(folder,what)};
        }
        if(files.Length==0||files.Length>6000||files.Any(p=>!File.Exists(p)||(File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0))
            throw new ArgumentException("文件缺失，无法整批传送。");
        return files;
    }
    void Transfer(string id,Dictionary<string,object> data){
        string[] paths=TransferFiles(data);
        string action=(string)data["action"];
        if(action!="drag" && action!="copy" && action!="path")throw new ArgumentException("传送选项无效。");
        // A Windows multi-file Open dialog accepts a space-separated sequence of quoted absolute paths.
        // Keep CF_HDROP available as a separate option for applications with a paste-to-bin command.
        string selection="";
        if(action=="path"){
            selection=paths.Length==1?paths[0]:string.Join(" ",paths.Select(p=>"\""+p+"\"").ToArray());
            if(selection.Length>30000)throw new ArgumentException("路径太多，导入框可能放不下。请打开素材文件夹，按名称排序后全选。");
        }
        bool sent=true;
        if(action=="drag"){
            if((Control.MouseButtons&MouseButtons.Left)==0){Reply(id,new{count=paths.Length,sent=false});return;}
            var item=new DataObject(DataFormats.FileDrop,paths);
            sent=DoDragDrop(item,DragDropEffects.Copy|DragDropEffects.Link)!=DragDropEffects.None;
        }else if(action=="path"){
            Clipboard.SetText(selection,TextDataFormat.UnicodeText);
        }else{
            var batch=new System.Collections.Specialized.StringCollection();batch.AddRange(paths);
            Clipboard.SetFileDropList(batch);
        }
        Reply(id,new{count=paths.Length,sent=sent,chars=selection.Length});
    }
    void Received(object sender,CoreWebView2WebMessageReceivedEventArgs arg){
        if(!arg.Source.StartsWith(AppHost,StringComparison.OrdinalIgnoreCase))return;
        string id="";
        try{
            string raw=arg.WebMessageAsJson;
            if(raw.Length>24000000)throw new ArgumentException("项目内容过大。");
            var msg=json.Deserialize<Dictionary<string,object>>(raw);
            id=(string)msg["id"];
            string cmd=(string)msg["cmd"];
            var data=msg.ContainsKey("data")?(Dictionary<string,object>)msg["data"]:new Dictionary<string,object>();
            if(cmd=="exchangeTransfer"){
                // OLE drag owns a nested message loop. Start it after the WebView message returns.
                BeginInvoke((Action)delegate{
                    try {Transfer(id,data);}
                    catch(Exception failure){Error(id,failure.Message);}
                });
                return;
            }
            if(cmd=="exchangePick"){
                using(var d=new OpenFileDialog()){
                    d.Title="选择移动后的接剪包清单";d.Filter="点灯接剪包|DD_Cuts.json";d.Multiselect=false;d.CheckFileExists=true;d.RestoreDirectory=true;
                    if(d.ShowDialog(this)!=DialogResult.OK){Reply(id,"");return;}
                    var p=Path.GetFullPath(d.FileName);
                    if(Path.GetFileName(p)!="DD_Cuts.json" || p.StartsWith(@"\\") || (File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0)
                        throw new ArgumentException("请选择本机的 DD_Cuts.json 文件。");
                    packages.Add(Path.GetDirectoryName(p));Reply(id,p);return;
                }
            }
            if(cmd=="choose"){Reply(id,FilePick((string)data["kind"]));return;}
            if(cmd=="chooseAssets"){Reply(id,AssetPick((string)data["kind"]));return;}
            if(cmd=="droppedAssets"){
                List<string> fileList=new List<string>();
                foreach(object item in arg.AdditionalObjects){
                    var f=item as CoreWebView2File;
                    if(f!=null && File.Exists(f.Path))fileList.Add(f.Path);
                }
                Reply(id,fileList);return;
            }
            if(cmd=="folder"){Reply(id,FolderPick());return;}
            if(cmd=="dropped"){
                foreach(object item in arg.AdditionalObjects) {
                    var f=item as CoreWebView2File;
                    if(f!=null && File.Exists(f.Path)){Reply(id,f.Path);return;}
                }
                Reply(id,"");return;
            }
            if(cmd=="reveal"){
                string dest=Path.GetFullPath((string)data["path"]).TrimEnd('\\');
                if(!Directory.Exists(dest)||(!folders.Any(p=>dest.StartsWith(p.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase))
                    &&!packages.Any(p=>dest.Equals(p,StringComparison.OrdinalIgnoreCase)||dest.StartsWith(p+"\\",StringComparison.OrdinalIgnoreCase))))
                    throw new ArgumentException("无法打开该文件夹。");
                Process.Start(new ProcessStartInfo("explorer.exe","\""+dest+"\""){UseShellExecute=false});
                Reply(id,true);return;
            }
            if(cmd=="exit"){closing=true;Close();return;}
            if(cmd=="stay"){asked=false;Reply(id,true);return;}
            if(cmd=="exchangeLocate"){
                var path=Path.GetFullPath((string)data["path"]);
                if(Path.GetFileName(path)!="DD_Cuts.json"||!packages.Contains(Path.GetDirectoryName(path))||!InsidePackage(Path.GetDirectoryName(path)))
                    throw new ArgumentException("请从文件选择器打开接剪清单。");
            }
            if(!allowed.Contains(cmd)&&!new[]{"exchange","exchangePlan","exchangeLocate","boardList","boardOpen","boardSave","boardFocus","boardPlans",
                 "boardContext","boardWindow","boardPeaks","boardFilm","boardLoudness","boardPreview","boardExport","boardCompound","boardCaptions","boardSilence"}.Contains(cmd))
                throw new ArgumentException("不支持此操作。");
            if(cmd=="speechSplit" && data.ContainsKey("folder") && !String.IsNullOrEmpty((string)data["folder"]) && !folders.Contains((string)data["folder"]))
                throw new ArgumentException("请先选择分轨保存位置。");
            if((cmd=="digestExport" || cmd=="exchange" || cmd=="export" || cmd=="savePreset" || cmd=="boardExport") && !folders.Contains((string)data["folder"]))
                throw new ArgumentException("请先选择导出位置。");
            if(engine.HasExited){Error(id,"处理引擎没有运行，请重新打开点灯。");return;}
            QueueWrite(raw);
        }catch(Exception e){Log(e.Message);Error(id,e.Message);}
    }
    void Quit(object sender,FormClosingEventArgs e){
        if(closing || !ready || e.CloseReason==CloseReason.WindowsShutDown)return;
        if(asked){closing=true;return;}
        e.Cancel=true;asked=true;Send(new{type="closing"});
        var timer=new System.Windows.Forms.Timer(){Interval=3900};
        timer.Tick+=delegate {timer.Stop();timer.Dispose();if(asked&&!closing){closing=true;Close();}};
        timer.Start();
    }
}
}
