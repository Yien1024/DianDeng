"""Build a new local copy, using runtime files from a freshly unpacked standard release."""
from pathlib import Path
import sys,subprocess,shutil,os
root=Path(__file__).resolve().parent
if len(sys.argv)<2:raise SystemExit('请在参数中提供标准版解压目录的路径。')
stock=Path(sys.argv[1]).resolve()
dest=root/'build/点灯'
dest.mkdir(exist_ok=True,parents=True)
if dest==stock:raise SystemExit('请提供另一份解压好的标准版。')
for name in ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','使用说明.txt','LICENSE']:
    shutil.copy2(stock/name,dest/name)
for folder in ['resources','python','video','许可','web','src']:
    parent=root if folder in ['web','src'] else stock
    shutil.copytree(parent/'应用'/folder,dest/'应用'/folder,dirs_exist_ok=True,ignore=shutil.ignore_patterns('*.pyc','__pycache__'))
native=root/'native'
csc=Path(os.environ.get('WINDIR',r'C:\Windows'))/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
args=[csc,'/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001','/r:System.dll','/r:System.Core.dll','/r:System.Drawing.dll','/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll','/r:'+str(dest/'Microsoft.Web.WebView2.Core.dll'),'/r:'+str(dest/'Microsoft.Web.WebView2.WinForms.dll'),'/out:'+str(dest/'点灯.exe'),'/win32manifest:'+str(native/'app.manifest'),'/win32icon:'+str(native/'app.ico'),native/'Launcher.cs']
subprocess.run(args,check=True)
for name in ['使用说明.txt','LICENSE','应用/许可/第三方组件.md','应用/许可/Kenney.txt']:
    shutil.copy2(root/name,dest/name)
print('编译完成',dest/'点灯.exe')
