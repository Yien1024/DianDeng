"""Local media bin. Entries reference originals, previews are replaceable."""
from pathlib import Path
import json,hashlib,uuid,threading,os,time,math,re,shutil
from media import (read_json,save_json,path_id,safe_name,require_file,VIDEO_TYPES,AUDIO_TYPES,
                   SAFE_PROTOCOLS,FFPROBE,Stopped)
import grading as gr

IMAGE={'.png','.jpg','.jpeg','.bmp','.tif','.tiff','.tga','.webp','.avif'}
SUPPORTED=IMAGE|VIDEO_TYPES|AUDIO_TYPES|{'.gif','.aif','.mka','.m4b','.ddfx','.cube'}
MUTEX=threading.RLock()
PROXY_LOCK=threading.Lock()
MAX_ASSETS=1800
MAX_BATCH=100
PREVIEW=100


def root(base):return Path(base)/'素材库'


def catalog(base):
    p=root(base)/'索引.json'
    if not p.is_file():return {'items':{},'bins':{}}
    value=read_json(p,None)
    if not isinstance(value,dict) or not all(isinstance(value.get(k),dict) for k in ('bins','items')):
        raise ValueError('素材库索引损坏，已停止写入。请检查「我的回放 / 素材库 / 索引.json」。')
    return value


def commit(base,db):
    save_json(root(base)/'索引.json',db)


_preview_name=re.compile(r'[a-f0-9]{20}_(?:thumb|\d+_\d+)\.(?:mp4|m4a|png)')


def remember_extra(base,db,*names):
    """Track only the previews made by this app, never a glob of a user directory."""
    extras=db.setdefault('extra',{})
    for name in names:
        if not name or not _preview_name.fullmatch(name):continue
        try:stat=(root(base)/'预览'/name).stat()
        except OSError:continue
        extras[name]=[stat.st_size,stat.st_mtime_ns]


def preview_cache(base,clear=False):
    """Report or clear expendable windows and detached proxies. Keep the current bin playable."""
    with MUTEX:
        try:db=catalog(base)
        except (ValueError,OSError):return 0
        extras=db.get('extra')
        if not isinstance(extras,dict) or not extras:return 0
        current={m.get(k) for m in db['items'].values() for k in ('proxy','thumb')}
        sources={os.path.normcase(m['path']) for m in db['items'].values()}
        total=0
        folder=root(base)/'预览'
        if not folder.is_dir():return 0
        for name,stamp in list(extras.items()):
            if name in current or not _preview_name.fullmatch(name):continue
            p=folder/name
            try:
                stat=p.stat()
                if [stat.st_size,stat.st_mtime_ns]!=stamp or p.is_symlink() or os.path.normcase(str(p.resolve())) in sources:continue
                if clear:
                    p.unlink()
                    extras.pop(name)
                else:total+=stat.st_size
            except FileNotFoundError:
                if clear:extras.pop(name)
            except OSError:pass
        if clear:commit(base,db)
        return total


def resolve(db,uid,kinds=None,check=True):
    asset=db['items'].get(uid)
    if not asset:raise ValueError('素材已从库中移除，请重新导入或删除相应轨道。')
    if kinds and asset['kind'] not in kinds:raise ValueError('这类素材不能放到当前轨道。')
    if check:
        try: valid=path_id(require_file(asset['path'],SUPPORTED))==asset['hash']
        except (ValueError,OSError):valid=False
        if not valid:raise ValueError('素材已移动或修改，请在素材库重新链接「'+asset['name']+'」。')
    return asset


def external_lut(db,uid):
    if not uid:return None
    item=resolve(db,uid,('lut','preset'))
    if item['kind']=='lut':return gr.read_cube(item['path'])
    value=gr.read_preset(item['path'])
    if not value.get('cube'):raise ValueError('预设不含 LUT。')
    return gr.from_encoded(value['cube'])


def snapshot(base):
    with MUTEX:db=catalog(base)
    items=[]
    for uid,m in reversed(db['items'].items()):
        r=m.copy()
        try:resolve(db,uid)
        except ValueError:r['offline']=True
        if m.get('proxy') and not (root(base)/'预览'/m['proxy']).is_file():r['proxy']=''
        items.append(r)
    return dict(items=items,bins=db['bins'])


def paths(p):
    # Fixed demuxers prevent a renamed local playlist from opening other files.
    args=[*SAFE_PROTOCOLS,'-format_whitelist',
            'mov,mp4,m4a,3gp,3g2,mj2,avi,flv,live_flv,mpeg,mpegts,mpegvideo,mxf,asf,matroska,webm,gif,ogg,aac,mp3,wav,flac,aiff,ape,wv,tta,ac3,opus,amr,sox,'
            'image2,image2pipe,png_pipe,jpeg_pipe,mjpeg,bmp_pipe,webp_pipe,tiff_pipe,tga_pipe,avif,apng,jpegls_pipe,heif']
    if p.suffix.lower()=='.tga':args+=['-pattern_type','none']
    return args


def inargs(m,start=0,repeat=False):
    p=Path(m['path'])
    args=paths(p)
    if m.get('vpx'): args+=['-c:v',m['vpx']]
    if repeat and m['kind']=='image':args+=['-loop','1','-framerate',30]
    if start>0 and m['duration']:args+=['-ss',round(start,4)]
    return args+['-i',p]


def inspect(job,path):
    p=require_file(path,SUPPORTED)
    sig=path_id(p)
    m=dict(id=sig,hash=sig,path=str(p),name=p.stem[:100],suffix=p.suffix[1:].upper(),size=p.stat().st_size,
           duration=0,width=0,height=0,alpha=False,audio=False,proxy='',thumb='',bin='',effect=False)
    ext=p.suffix.lower()
    if ext=='.cube':
        m.update(kind='lut',order=len(gr.read_cube(p)[0]))
    elif ext=='.ddfx':
        data=gr.read_preset(p)
        m.update(kind='preset',grade=data['grade'],key=data['key'],hasCube='cube' in data)
        if m['hasCube']:m['grade']['lut']=m['id']
    else:
        data,_=job.run(['-v','error',*paths(p),'-show_entries',
            'format=duration:stream=index,codec_type,codec_name,width,height,pix_fmt,duration,avg_frame_rate,channels,sample_rate:stream_tags=alpha_mode,rotate,title,language:stream_side_data=rotation:stream_disposition=attached_pic',
            '-of','json',p],tool=FFPROBE,timeout=45)
        probe=json.loads(data)
        streams=probe.get('streams',[])
        v=next((s for s in streams if s.get('codec_type')=='video' and not s.get('disposition',{}).get('attached_pic')),None)
        a=next((s for s in streams if s.get('codec_type')=='audio'),None)
        if not a and not v:raise ValueError('没有找到可播放的画面或声音。')
        if v:
            w,h=v.get('width',0),v.get('height',0)
            rot=(v.get('side_data_list') or [{}])[0].get('rotation',v.get('tags',{}).get('rotate',0))
            if int(rot)%180:w,h=h,w
            if not w or not h or max(w,h)>16384 or w*h>80_000_000:raise ValueError('素材尺寸无效或过大。')
            codec=v.get('codec_name')
            alpha=bool(str(v.get('pix_fmt','')).startswith(('yuva','rgba','bgra','abgr','argb','gbrap','ya','pal8','ayuv')) or
                       any(str(k).lower()=='alpha_mode' and str(z)=='1' for k,z in v.get('tags',{}).items()) or ext=='.gif')
            if alpha and codec in ('vp8','vp9'):m['vpx']='libvpx-vp9' if codec=='vp9' else 'libvpx'
            m.update(kind='image' if ext in IMAGE else 'video',width=w,height=h,vi=v['index'],alpha=alpha,codec=codec)
        else:m.update(kind='audio',codec=a.get('codec_name',''))
        if a:
            tracks=[dict(stream=s['index'],name=str(s.get('tags',{}).get('title') or ('音轨 '+str(i+1)))[:80],
                         codec=s.get('codec_name',''),channels=s.get('channels',0),hz=s.get('sample_rate',0))
                    for i,s in enumerate(q for q in streams if q.get('codec_type')=='audio')][:64]
            m.update(audio=True,ai=a['index'],tracks=tracks)
        if m['kind']!='image':
            d=[gr.n(x.get('duration'),0,0,90001) for x in [v or {},probe.get('format',{}),a or {}]]
            dur=next((x for x in d if x),0)
            if not .019<=dur<=86400:raise ValueError('无法读取时长，或文件超过 24 小时。')
            m['duration']=round(dur,5)
    return m



def resize(width,height):
    return f"scale=w='min({width},iw)':h='min({height},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=bicubic,setsar=1"


def proxy_key(m):
    # Older releases missed uppercase Matroska ALPHA_MODE tags and wrote opaque proxies.
    if m.get('vpx') and m.get('alpha'):
        return hashlib.sha256((m['hash']+'-rgba').encode()).hexdigest()[:20]
    return m['hash']


def proxy_file(job,base,m,start,seconds,report):
    if m['kind'] not in ('audio','video','image'):return ''
    folder=root(base)/'预览'
    folder.mkdir(parents=True,exist_ok=True)
    image=m['kind']=='image'
    audio=m['kind']=='audio'
    suffix='.png' if image else '.m4a' if audio else '.mp4'
    path=folder/(proxy_key(m)+'_'+str(round(start*1000))+'_'+str(round(seconds*1000))+suffix)
    with PROXY_LOCK:
        job.check()
        if path.is_file() and path.stat().st_size>0:return path.name
        temp=folder/(uuid.uuid4().hex+suffix)
        args=inargs(m,start)
        if not image:args+=['-t',max(.025,seconds)]
        if not audio:
            stream='0:'+str(m['vi'])
            if image:
                args+=['-map',stream,'-vf',resize(1920,1200)+',format=rgba','-frames:v',1,'-update','1']
            else:
                filters='fps=30,'+resize(960,720)
                if m['alpha']:
                    # Ship RGB and its matte side by side in a single synchronised H.264 proxy.
                    filters+=',format=rgba,split[rgb][mat];[mat]alphaextract,format=rgb24[a];[rgb]format=rgb24[c];[c][a]hstack'
                args+=['-filter_complex','['+stream+']'+filters+',format=yuv420p[proxy]','-map','[proxy]',
                       '-c:v','libx264','-threads',4,'-g',30,'-crf',17 if m['alpha'] else 20,'-preset','ultrafast']
        if m['audio']:
            args+=['-map','0:'+str(m['ai']),'-c:a','aac','-ar',48000,'-ac',2,'-b:a','160k']
        if not image:args+=['-movflags','+faststart']
        try:
            job.run([*args,'-sn','-dn','-map_metadata','-1','-map_chapters','-1',temp],seconds=seconds,
                    progress=report if not image else None,timeout=max(120,seconds*4))
            if not temp.exists() or not temp.stat().st_size:raise ValueError('无法为素材生成预览。')
            job.check()
            temp.replace(path)
        finally:temp.unlink(missing_ok=True)
    return path.name


def prepare(job,base,m,report):
    if m['kind'] in ('lut','preset'):return
    folder=root(base)/'预览'
    folder.mkdir(parents=True,exist_ok=True)
    seconds=m['duration'] if m['duration']<=PREVIEW else 24
    m['proxy']=proxy_file(job,base,m,0,seconds,report)
    m['seconds']=seconds
    temp=folder/(uuid.uuid4().hex+'.png')
    thumb=folder/(proxy_key(m)+'_thumb.png')
    if not thumb.is_file():
        args=inargs(m)
        if m['kind']=='audio':
            args+=['-filter_complex',f"[0:{m['ai']}]atrim=0:{min(seconds,90)},aresample=4000,aformat=channel_layouts=mono,showwavespic=s=320x108:colors=0x64cfbb:scale=sqrt[wave]",'-map','[wave]']
        else:
            if m['kind']=='video' and m['duration']>.5:
                args=inargs(m,min(m['duration']*.24,1.25))
            args+=['-map','0:'+str(m['vi']),'-vf',resize(352,210)+',format=rgba']
        try:
            job.run([*args,'-frames:v',1,'-update',1,temp],timeout=60)
            if temp.exists():temp.replace(thumb)
        except RuntimeError:pass
        finally:temp.unlink(missing_ok=True)
    m['thumb']=thumb.name if thumb.exists() else (m['proxy'] if m['kind']=='image' else '')


def import_many(job,base,d,builtins=None):
    files=d.get('paths') or []
    if not isinstance(files,list) or not 1<=len(files)<=MAX_BATCH:raise ValueError('一次可以选择 1～100 个文件。')
    done,errors=[],[]
    link=d.get('link')
    if link and len(files)!=1:raise ValueError('请为要重新链接的素材选择一个文件。')
    for i,file in enumerate(files):
        job.check()
        name=Path(file).name
        caption=f'导入素材 {i+1} / {len(files)}'
        def show(value):job.report((i+value)/len(files),caption,name)
        show(0)
        try:
            info=inspect(job,file)
            uid=info['id']
            pack=(builtins or {}).get(str(file))
            if pack:info.update(pack)
            with MUTEX:
                db=catalog(base)
                old=resolve(db,link,check=False) if link else next((x for x in db['items'].values() if x['hash']==uid),None)
                if old and info['kind']!=old['kind']:raise ValueError('请重新选择同一类型的素材。')
                if not old and len(db['items'])>=MAX_ASSETS:raise ValueError('素材库已满，请先移除不再使用的条目。')
            prepare(job,base,info,show)
            job.check()
            with MUTEX:
                db=catalog(base)
                folder=d.get('bin','')
                if pack:
                    name='VUP 动效' if pack.get('effect') else '切片音效'
                    folder=next((k for k,v in db['bins'].items() if v==name),'')
                    if not folder and len(db['bins'])<120:
                        folder=uuid.uuid4().hex[:16]
                        db['bins'][folder]=name
                info['bin']=folder if folder in db['bins'] else ''
                if old:
                    uid=old['id']
                    if uid not in db['items']:raise ValueError('该素材已被移除。')
                    prev=db['items'][uid]
                    if prev['hash']!=info['hash']:remember_extra(base,db,prev.get('proxy'),prev.get('thumb'))
                    info.update({k:db['items'][uid][k] for k in ('name','id','bin','effect')})
                    if info.get('hasCube'):info['grade']['lut']=uid
                if d.get('effect') and info['kind'] in ('video','image'):info['effect']=True
                db['items'][uid]=info
                commit(base,db)
                done.append(uid)
        except Stopped:raise
        except Exception as e:errors.append({'name':name,'message':str(e)[:260]})
    job.report(1,'素材库已更新')
    return dict(**snapshot(base),added=list(dict.fromkeys(done)),errors=errors)


def window(job,base,d):
    db=catalog(base)
    m=resolve(db,d['id'],('video','audio','image'))
    start=gr.n(d.get('start'),0,0,max(m['duration']-.03,0))
    duration=min(m['duration']-start,gr.n(d.get('length'),15,.03,365))
    if m['kind']=='image' or start+duration<=m['seconds']+.01:
        start,duration=0,m['seconds']
    else:
        start2=max(0,math.floor(start)-1)
        duration=min(m['duration']-start2,math.ceil(duration+start-start2+1),370)
        start=start2
    name=proxy_file(job,base,m,start,duration,lambda v:job.report(v,'准备素材预览',m['name']))
    if name!=m.get('proxy'):
        with MUTEX:
            db=catalog(base)
            if name not in db.get('extra',{}):
                remember_extra(base,db,name)
                commit(base,db)
    return {'proxy':name,'start':start,'seconds':duration,'id':m['id']}


def edit(base,d):
    action=d.get('op')
    uid=d.get('id','')
    title=safe_name(d.get('name',''),68)
    with MUTEX:
        db=catalog(base)
        if action=='new':
            if len(db['bins'])>=120:raise ValueError('素材夹太多了。')
            uid=uuid.uuid4().hex[:16]
            db['bins'][uid]=title
        elif action=='renameBin' and uid in db['bins']:db['bins'][uid]=title
        elif action=='deleteBin' and uid in db['bins']:
            del db['bins'][uid]
            for m in db['items'].values():
                if m['bin']==uid:m['bin']=''
        else:
            m=resolve(db,uid,check=False)
            if action=='move':m['bin']=d['bin'] if d.get('bin') in db['bins'] else ''
            elif action=='rename':m['name']=title
            elif action=='effect' and m['kind'] in ('image','video'):m['effect']=bool(d.get('effect'))
            elif action=='remove':
                for saved in (Path(base)/'多轨项目').glob('*/工程.json'):
                    if uid in saved.read_text(encoding='utf8',errors='ignore'):
                        raise ValueError('有多轨时间线正在使用这项素材。请先移除引用，或重新链接素材。')
                for saved in (Path(base)/'项目').glob('*/编辑.json'):
                    if uid in saved.read_text(encoding='utf8',errors='ignore'):
                        raise ValueError('有项目正在使用该素材。请先移除对应的图层或调色，再从素材库移除。')
                remember_extra(base,db,m.get('proxy'),m.get('thumb'))
                del db['items'][uid]
            else:raise ValueError('未知素材操作。')
        commit(base,db)
    return dict(**snapshot(base),id=uid)



def make_table(base,d):
    g=gr.grade_values(d.get('grade'))
    u=g['lut']
    db=catalog(base) if u else {}
    v=gr.transform(g,d.get('key'),external_lut(db,u),gr.n(d.get('amount'),100,0,100)/100)
    return {'size':gr.SIZE,'rgb':gr.encoded(v)}


def save_preset(job,base,d):
    g,k=gr.grade_values(d.get('grade')),gr.key_values(d.get('key'))
    lut=external_lut(catalog(base),g['lut'])
    folder=Path(d['folder']).resolve()
    if not folder.is_dir() or str(folder).startswith('\\\\'):raise ValueError('请选择有效的本地输出位置。')
    name=safe_name(d.get('name','调色预设'))
    cube=d.get('type')=='lut'
    dirname=folder/('点灯预设_'+name)
    i=1
    while dirname.exists():
        i+=1
        dirname=folder/('点灯预设_'+name+'_'+str(i))
    dirname.mkdir()
    f=dirname/(name+('.cube' if cube else '.ddfx'))
    if cube:
        # A creative LUT never includes a matte or despill operation.
        gr.write_cube(f,gr.transform(g,None,lut))
    else:
        g['lut']=''
        data={'format':'diandeng-effect-1','grade':g,'key':k}
        if lut is not None:data['cube']=gr.encoded(gr.sample(lut,gr.grid()))
        save_json(f,data)
    result=import_many(job,base,{'paths':[str(f)],'bin':d.get('bin','')})
    return dict(**result,folder=str(dirname),path=str(f))


def stamp(base,clip):
    ids=set()
    for item in [clip]+[x for x in (clip.get('layers') or []) if x.get('enabled',True)]:
        if item.get('asset'):ids.add(item['asset'])
        uid=(item.get('grade') or {}).get('lut')
        if uid:ids.add(uid)
    if not ids:return ()
    db=catalog(base)
    return tuple((uid,resolve(db,uid)['hash']) for uid in sorted(ids))
