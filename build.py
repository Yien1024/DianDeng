"""Build a new local copy, using runtime files from a freshly unpacked standard release."""
from pathlib import Path
import sys,subprocess,shutil,os,hashlib
root=Path(__file__).resolve().parent
if len(sys.argv)<2:raise SystemExit('请在参数中提供标准版解压目录的路径。')
stock=Path(sys.argv[1]).resolve()
model_name='dpdfnet2_48khz_hr.onnx'
model=Path(sys.argv[2]).resolve() if len(sys.argv)>2 else stock/'应用/resources'/model_name
if not (stock/'应用/resources/model.int8.onnx').is_file():
    raise SystemExit('请使用含本地听写环境的 Windows x64 标准版。')
if not model.is_file():
    raise SystemExit('需要 0.16 标准版，或在命令末尾传入 dpdfnet2_48khz_hr.onnx 的本地路径。')
if hashlib.sha256(model.read_bytes()).hexdigest()!='0b399f8a58dc4d70d8cd97541f5c39869406145193b957d00a03b66070944928':
    raise SystemExit('人声模型校验失败。请核对随附组件说明中的原始文件。')
dest=root/'build/点灯'
dest.mkdir(exist_ok=True,parents=True)
if dest==stock:raise SystemExit('请提供另一份解压好的标准版。')
for name in ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','使用说明.txt','LICENSE']:
    shutil.copy2(stock/name,dest/name)
for folder in ['resources','python','video','许可','web','src']:
    parent=root if folder in ['web','src'] else stock
    shutil.copytree(parent/'应用'/folder,dest/'应用'/folder,dirs_exist_ok=True,ignore=shutil.ignore_patterns('*.pyc','__pycache__'))
shutil.copy2(model,dest/'应用/resources'/model_name)
shutil.copytree(root/'应用/许可',dest/'应用/许可',dirs_exist_ok=True)
native=root/'native'
csc=Path(os.environ.get('WINDIR',r'C:\Windows'))/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
args=[csc,'/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001','/r:System.dll','/r:System.Core.dll','/r:System.Drawing.dll','/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll','/r:'+str(dest/'Microsoft.Web.WebView2.Core.dll'),'/r:'+str(dest/'Microsoft.Web.WebView2.WinForms.dll'),'/out:'+str(dest/'点灯.exe'),'/win32manifest:'+str(native/'app.manifest'),'/win32icon:'+str(native/'app.ico'),native/'Launcher.cs']
subprocess.run(args,check=True)
for name in ['使用说明.txt','LICENSE']:
    shutil.copy2(root/name,dest/name)
print('编译完成',dest/'点灯.exe')
