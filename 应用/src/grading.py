"""A common colour transform for the monitor, exported movies, LUTs and effect presets.
Cube indexing is B,G,R (red fastest) in normalized full-range RGB.
"""
from pathlib import Path
import json,math,re,base64,functools
import numpy as np

SIZE=33
BANDS=['lift','gamma','gain','offset']
PARAMS={'exposure':(-3,3),'contrast':(-100,100),'saturation':(-100,150),'temperature':(-100,100),
        'tint':(-100,100),'vibrance':(-100,100),'hue':(-180,180),'pivot':(0,100)}
DEFAULTS={'pivot':45,'mix':100}
ID=re.compile(r'^[a-f0-9]{20}$')
COLOR=re.compile(r'^#[0-9a-fA-F]{6}$')


def n(x,default=0,low=-100,high=100):
    try: v=float(x)
    except (ValueError,TypeError):return default
    return max(low,min(v,high)) if math.isfinite(v) else default


def grade_values(g):
    g=g if isinstance(g,dict) else {}
    v={k:n(g.get(k),DEFAULTS.get(k,0),a,b) for k,(a,b) in PARAMS.items()}
    for b in BANDS:
        w=g.get(b) or {}
        if not isinstance(w,dict): w={}
        v[b]={'x':n(w.get('x'),0,-1,1),'y':n(w.get('y'),0,-1,1),'l':n(w.get('l'))}
    v['mix']=n(g.get('mix'),100,0,100)
    v['lut']=g['lut'] if ID.fullmatch(str(g.get('lut',''))) else ''
    return v


def key_values(k):
    k=k if isinstance(k,dict) else {}
    color=k.get('color','#00ff00')
    return dict(enabled=bool(k.get('enabled')),color=color if COLOR.fullmatch(str(color)) else '#00ff00',
                similarity=n(k.get('similarity'),28,.01,99),softness=n(k.get('softness'),12,0,100),
                spill=n(k.get('spill'),52,0,100))


def rgb(color):
    return np.array([int(color[i:i+2],16) for i in (1,3,5)],np.float32)/255


def active(g=None,k=None):
    g=grade_values(g)
    key=key_values(k)
    return bool(key['enabled'] and key['spill'] or g['lut'] and g['mix'] or
                any(g[x]!=DEFAULTS.get(x,0) for x in PARAMS) or any(any(g[b].values()) for b in BANDS))


@functools.lru_cache(maxsize=4)
def grid(size=SIZE):
    axis=np.linspace(0,1,size,dtype=np.float32)
    b,g,r=np.meshgrid(axis,axis,axis,indexing='ij')
    return np.stack((r,g,b),axis=-1).reshape((-1,3))


@functools.lru_cache(maxsize=8)
def _read_cube(path,stamp):
    size=0
    low=np.zeros(3,np.float32)
    high=np.ones(3,np.float32)
    rows=[]
    try:
        for line in Path(path).read_text(encoding='utf-8-sig').splitlines():
            line=line.partition('#')[0].strip()
            if not line:continue
            tag,*values=line.split()
            if tag=='TITLE':continue
            if tag=='LUT_3D_SIZE':
                if size or len(values)!=1:raise ValueError()
                size=int(values[0])
                if not 2<=size<=65:raise ValueError()
            elif tag in ('DOMAIN_MIN','DOMAIN_MAX'):
                if len(values)!=3:raise ValueError()
                if tag.endswith('MIN'): low[:]=values
                else:high[:]=values
            elif tag=='LUT_3D_INPUT_RANGE':
                if len(values)!=2:raise ValueError()
                low[:]=values[0]
                high[:]=values[1]
            else:
                if not size or len(values)!=2 or len(rows)>=size**3:raise ValueError()
                rows.append(line)
        if not size or len(rows)!=size**3 or not np.all(high>low):raise ValueError()
        table=np.loadtxt(rows,dtype=np.float32,ndmin=2).reshape((size,size,size,3))
        if not all(np.isfinite(x).all() for x in (table,low,high)) or np.max(abs(table))>128:raise ValueError()
        return table,low,high
    except (ValueError,UnicodeError,IndexError,OverflowError):
        raise ValueError('请选择 2～65 阶的 RGB 3D .cube 文件，检查色点数量和取值。') from None


def read_cube(path):
    p=Path(path)
    if p.stat().st_size>18*1024**2:raise ValueError('调色文件过大，请选用 65 阶或更小的 .cube。')
    return _read_cube(str(p),p.stat().st_mtime_ns)


def sample(cube,points):
    table,low,high=cube
    scale=table.shape[0]-1
    p=((points-low)/(high-low)).clip(0,1)*scale
    base=np.minimum(p.astype(np.int32),scale-1)
    f=(p-base).astype(np.float32)
    r,g,b=base.T
    out=np.zeros_like(points)
    for k in (0,1):
        w=(f[:,2] if k else 1-f[:,2])
        for j in (0,1):
            ww=w*(f[:,1] if j else 1-f[:,1])
            out+=ww[:,None]*(table[b+k,g+j,r]*(1-f[:,:1])+table[b+k,g+j,r+1]*f[:,:1])
    return out


def wheel(w):
    # Red at 12 o'clock, blue bottom left, green bottom right.
    x,y=w['x'],w['y']
    d=max(1,math.hypot(x,y))
    return np.array([-y,.8660254*x+.5*y,-.8660254*x+.5*y],np.float32)/d*.56+w['l']*.006


def transform(g=None,k=None,lut=None,amount=1,points=None):
    g=grade_values(g)
    k=key_values(k)
    src=grid() if points is None else points
    v=src.copy()
    if k['enabled'] and k['spill']:
        key=rgb(k['color'])
        peak=key.argmax()
        other=np.delete(v,peak,axis=1).max(axis=1)
        chroma=np.clip((key.max()-key.min())*2,0,1)
        # Fade out correction for hues far from the key so skin stays intact.
        diff=np.sqrt(np.mean((src-key)**2,axis=1))
        near=np.clip(1-(diff-(k['similarity']+k['softness'])*.01)/.38,0,1)
        v[:,peak]-=np.maximum(v[:,peak]-other,0)*k['spill']*.01*chroma*near
    v*=2**g['exposure']
    t,m=g['temperature']*.0026,g['tint']*.0023
    v*=np.array([1+t+m*.55,1-m,1-t+m*.55],np.float32)
    # Lift, gamma, gain, offset with the three channel displacements from each wheel.
    lift,gamma,gain,offset=[wheel(g[b]) for b in BANDS]
    v=v*(1+gain)+lift*(1-v)
    v=np.power(np.maximum(v,0),np.exp(-gamma*1.6))+offset
    pivot=g['pivot']*.01
    v=(v-pivot)*(2**(g['contrast']*.014))+pivot
    luma=(v*np.array([.2126,.7152,.0722],np.float32)).sum(axis=1,keepdims=True)
    delta=v-luma
    if g['hue']:
        a=math.radians(g['hue'])
        u,vv=delta[:,2]/1.8556,delta[:,0]/1.5748
        cr=vv*math.cos(a)-u*math.sin(a)
        cb=vv*math.sin(a)+u*math.cos(a)
        delta=np.column_stack((1.5748*cr,-.18732*cb-.46812*cr,1.8556*cb))
    sat=(1+g['saturation']*.01)
    if g['vibrance']:
        sat=sat*(1+g['vibrance']*.01*(1-np.clip(np.ptp(delta,axis=1,keepdims=True),0,1)))
    v=(luma+delta*sat).clip(0,1)
    if lut is not None and g['mix']>0:
        v+=(sample(lut,v)-v)*(g['mix']*.01)
    if amount!=1:v=src+(v-src)*amount
    return v.clip(0,1)


def write_cube(out,v):
    size=round(len(v)**(1/3))
    with Path(out).open('w',encoding='ascii',newline='\n') as f:
        f.write('TITLE "DianDeng RGB"\nLUT_3D_SIZE '+str(size)+'\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n')
        np.savetxt(f,v,fmt='%.7f')


def encoded(v):
    return base64.b64encode((v.clip(0,1)*255+.5).astype(np.uint8).tobytes()).decode('ascii')


def from_encoded(value):
    if not isinstance(value,str) or len(value)!=SIZE**3*4:raise ValueError('预设中的调色数据损坏。')
    try:
        values=np.frombuffer(base64.b64decode(value,validate=True),dtype=np.uint8).reshape((SIZE,SIZE,SIZE,3))
    except ValueError:raise ValueError('预设中的调色数据不完整。') from None
    return values.astype(np.float32)/255,0,1


def read_preset(path):
    p=Path(path)
    if p.stat().st_size>190000:raise ValueError('特效预设过大。')
    try:
        d=json.loads(p.read_text('utf-8-sig'))
        if d.get('format')!='diandeng-effect-1':raise ValueError()
        g=grade_values(d.get('grade'))
        g['lut']=''
        obj={'format':'diandeng-effect-1','grade':g,'key':key_values(d.get('key'))}
        if d.get('cube'):
            from_encoded(d['cube'])
            obj['cube']=d['cube']
        return obj
    except (TypeError,AttributeError,ValueError,RecursionError):
        raise ValueError('不是有效的点灯特效文件，请选择本程序保存的 .ddfx 预设。') from None
