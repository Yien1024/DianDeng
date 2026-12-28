"""Offline, data-only effect recipes. Nothing in a preset is treated as executable."""
import hashlib
import json
import math
import re
import threading
from pathlib import Path
from media import read_json,save_json,safe_name
from composite import EFFECTS

FORMAT='diandeng.fx/1'
LOCK=threading.RLock()
LOCAL=EFFECTS|{'punch','hold'}
LABELS={'mono':'黑白','bloom':'柔光辉映','lift':'提亮','impact':'弹性推近','shake':'余震','fringe':'色差错位','edgefade':'暗角聚焦',
        'pixel':'马赛克','negative':'反相','mirror':'水平翻转','blur':'柔焦','cinema':'电影遮幅','warm':'暖调','cool':'冷调',
        'punch':'画面推近','flash':'闪白','black':'压暗','hold':'黑白定格'}
LOOKS={'clear','lemon','ink','mint','blue','peach','keep'}
FIELDS={'format','name','desc','kind','style','gap','steps','focus','weight'}
ALLOWED={'effect','at','len','amount','focus','when'}
CATEGORIES=('turn','chat','laugh','game','calm')
# Fixed identifiers only. A match enables a local approximation, never the source filter code.
MAPPINGS={
 'ADBE Gaussian Blur 2':('blur',35,1.4),'ADBE Gaussian Blur':('blur',35,1.4),
 'ADBE Box Blur2':('blur',22,1.25),'ADBE Box Blur':('blur',22,1.25),
 'ADBE Glo2':('bloom',65,1.6),'ADBE Glow':('bloom',65,1.6),
 'ADBE Mosaic':('pixel',44,.9),'ADBE Invert':('negative',100,.23),
 'ADBE Exposure2':('lift',50,1.8),'ADBE Exposure':('lift',50,1.8),
 'ADBE Tint':('mono',85,1.8),'ADBE Black&White':('mono',100,1.8),
 'ADBE Black and White':('mono',100,1.8),'ADBE Shift Channels':('fringe',46,.34),
 'ADBE Channel Blur':('fringe',32,.38),'ADBE Mirror':('mirror',100,.8),
 'S_Shake':('shake',65,.55),'S_Glow':('bloom',60,1.4),'S_Blur':('blur',38,1.3),
 'S_Vignette':('edgefade',46,1.7),'S_DissolveShake':('shake',44,.40),'S_Flicker':('flash',21,.16),
 'Twitch':('fringe',56,.29),'VIDEOCOPILOT Twitch':('fringe',56,.29),'Deep Glow':('bloom',72,1.65),
 'Deep Glow 2':('bloom',72,1.65),'uni.Glow':('bloom',62,1.4),'uni.Chromatic Aberration':('fringe',28,1.0)
}

def number(x,lo,hi):
    if not isinstance(x,(int,float)) or isinstance(x,bool) or x<lo or x>hi or not math.isfinite(x):
        raise ValueError(f'参数需在 {lo} 到 {hi} 之间。')
    return round(x,4)
def clean(s,limit):
    if not isinstance(s,str) or not 1<=len(s.strip())<=limit or re.search(r'[\x00-\x1f]',s):
        raise ValueError('请检查插件名称或说明。')
    return s.strip()
def recipe(obj):
    if not isinstance(obj,dict) or set(obj)-FIELDS or obj.get('format')!=FORMAT:
        raise ValueError('请选择点灯 .ddplugin 配方或能识别的 AE .ffx 预设。')
    kind=obj.get('kind','effect');style=obj.get('style','keep')
    if kind not in ('effect','template') or not isinstance(style,str) or style not in LOOKS:raise ValueError('模板类型或字幕样式不受支持。')
    steps=obj.get('steps',[])
    if not isinstance(steps,list) or len(steps)>8 or not steps and (kind=='effect' or style=='keep'):
        raise ValueError('单个配方最多有 8 步，至少包含一种效果或字幕样式。')
    result=[]
    for x in steps:
        if not isinstance(x,dict) or set(x)-ALLOWED or not isinstance(x.get('effect'),str) or x.get('effect') not in LOCAL:raise ValueError('配方包含未知效果或未支持的字段。')
        item=dict(effect=x['effect'],at=number(x.get('at',0),-5,5),len=number(x.get('len',1),.05,12),
                  amount=number(x.get('amount',50),0,100))
        if 'focus' in x:item['focus']=number(x['focus'],0,100)
        if 'when' in x:
            if kind!='template' or x['when'] not in CATEGORIES:raise ValueError('模板的看点类型无法识别。')
            item['when']=x['when']
        result.append(item)
    return dict(format=FORMAT,name=clean(obj.get('name'),36),desc=clean(obj.get('desc','本机效果组合'),110),kind=kind,style=style,
                gap=number(obj.get('gap',35),6,300),focus=number(obj.get('focus',50),0,100),weight=number(obj.get('weight',100),1,200),steps=result)

def native(obj):
    return recipe({k:v for k,v in obj.items() if k in FIELDS})

def ffx(path):
    # Only read the bounded FaFX preset section. Ignore thumbnails, expressions and embedded assets.
    with path.open('rb') as f:
        h=f.read(12)
        if len(h)!=12 or h[:4]!=b'RIFX' or h[8:12]!=b'FaFX':raise ValueError('无法识别这个 .ffx 文件的预设结构。')
        size=int.from_bytes(h[4:8],'big')
        if not 8<=size<=16*1024*1024 or size+8>path.stat().st_size:raise ValueError('预设文件不完整或效果数据超出 16 MB。')
        content=f.read(size-4)
    matches=[]
    for at in re.finditer(b'tdmn',content):
        i=at.end()
        ln=int.from_bytes(content[i:i+4],'big')
        if not 3<=ln<=256 or len(content)<i+4+ln:continue
        name=content[i+4:i+4+ln].split(b'\x00')[0].decode('ascii','ignore').strip()
        if not name or name in matches or re.search(r'-\d+$',name):continue
        if len(matches)<4096:matches.append(name)
    # Geometry is too general to treat as a shake unless the preset explicitly identifies one.
    hints=dict(MAPPINGS)
    if re.search(r'抖动|震动|震颤|摇晃|shake|jitter|wiggle',path.stem,re.I):hints['ADBE Geometry2']=('shake',48,.62)
    elif re.search(r'推近|缩放|弹入|蹦入|zoom|bounce|punch',path.stem,re.I):hints['ADBE Geometry2']=('impact',49,1.15)
    elif re.search(r'闪入|闪出|flash',path.stem,re.I):hints['ADBE Geometry2']=('flash',36,.2)
    steps=[];used=[];skipped=[]
    for name in matches:
        if name in hints:
            k,w,t=hints[name]
            if not any(x['effect']==k for x in steps) and len(steps)<6:
                steps.append(dict(effect=k,len=t,amount=w));used.append(name)
            continue
        if re.match(r'^(ADBE (?:Group|End of |Effect |Force |3DText|Vec3D|Vector|Root |Mask |Text |Material|Transform Group|.+ Control$)|ADBE$)',name):continue
        if re.match(r'^(?:ADBE |S_|uni\.|CC )',name) and len(skipped)<10:skipped.append(name[:52])
    if not steps:raise ValueError('未找到可映射的效果。支持柔光、模糊、马赛克、反相、部分变换等。表达式和原生插件无法直接运行。')
    label='、'.join(LABELS[x['effect']] for x in steps)
    result=recipe(dict(format=FORMAT,name=path.stem[:36],desc='AE 效果近似 · '+label,steps=steps))
    return result,dict(source='ffx',matches=used,missing=skipped)

def identify(obj):
    s=json.dumps(obj,sort_keys=True,ensure_ascii=False,separators=(',',':'))
    return hashlib.sha256(s.encode()).hexdigest()[:24]

def decode(path):
    if not path.is_file() or str(path).startswith('\\\\'):raise ValueError('请选择本机预设。')
    ext=path.suffix.lower()
    if ext=='.ffx':return ffx(path)
    if ext!='.ddplugin':raise ValueError('支持 .ddplugin 和部分 .ffx。点灯不启动 AE，也不加载 .aex、.dll 或脚本。')
    if path.stat().st_size>65536:raise ValueError('点灯配方最多 64 KB。')
    try:obj=json.loads(path.read_text('utf-8-sig'))
    except (ValueError,UnicodeError,RecursionError):raise ValueError('插件配方的 JSON 格式不正确。')
    return recipe(obj),dict(source='native')

def dispatch(store,cmd,d):
    path=store.base/'效果插件'/'配方.json'
    with LOCK:
        db=read_json(path,{})
        if not isinstance(db,dict):raise ValueError('请检查本机的配方索引。')
        if cmd=='pluginsList':return list(db.values())
        if cmd=='pluginsRead':
            obj,origin=decode(Path(d['path']))
            return dict(id=identify(obj),**obj,**origin)
        if cmd=='pluginsAdd':
            if d.get('path'):
                obj,origin=decode(Path(d['path']))
                if identify(obj)!=d.get('id'):raise ValueError('预设已变化，请重新预览。')
            else:obj,origin=recipe(d.get('recipe')),dict(source='native')
            k=identify(obj)
            if k not in db and len(db)>=250:raise ValueError('本机已有 250 个配方，请先移除不需要的条目。')
            db[k]=dict(id=k,**obj,**origin)
            save_json(path,db)
            return db[k]
        if cmd=='pluginsRemove':
            # Remove only our data entry, never delete a user's preset or change an existing edit.
            db.pop(d.get('id'),None)
            save_json(path,db)
            return list(db.values())
        if cmd=='pluginsExport':
            obj=recipe(d.get('recipe'))
            if not d.get('folder'):raise ValueError('请选择本地文件夹。')
            root=Path(d['folder']).resolve()
            if not root.is_dir() or str(root).startswith('\\\\'):raise ValueError('请选择本地文件夹。')
            name='点灯_'+safe_name(obj['name'],32)
            for i in range(999):
                file=root/(name+('_'+str(i+1) if i else '')+'.ddplugin')
                try:
                    with file.open('x',encoding='utf-8') as out:json.dump(obj,out,ensure_ascii=False,indent=2)
                    return dict(file=str(file),folder=str(root))
                except FileExistsError:continue
            raise ValueError('该位置同名文件过多。')
    raise ValueError('插件操作无法识别。')
