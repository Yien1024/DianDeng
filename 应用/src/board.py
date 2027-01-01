"""Multiple independent, non-destructive timelines. All times except source offsets are frames."""
from pathlib import Path
import math,json,threading,time,re,hashlib,uuid,os,shutil,tempfile
import numpy as np
from media import (read_json,save_json,proxy,audioref,input_args,FFPROBE,Stopped,
                   music_track,safe_name,SAFE_PROTOCOLS,path_id)
from grading import n
import pool,cut
from composite import EFFECTS
LOCK=threading.RLock()
PEAK_LOCK=threading.Lock()
MEDIA_LOCK=threading.Lock()
KEY=re.compile(r'[0-9a-f]{24}')
SOURCE=re.compile(r'(?:@main|@a:\d{1,2}|@t:[a-f0-9]{20}:\d{1,2}|@bed:(?:bounce|mystery|music_[0-9a-f]{20}\.mp3)|[a-f0-9]{20})')
TRACK=re.compile(r'[a-z0-9_-]{1,48}')
KINDS={'title','video','audio','fx'}
RATIOS={'16:9':16/9,'4:3':4/3,'1:1':1,'9:16':9/16,'2.35:1':2.35}
POINTS={'x':(-180,180),'y':(-180,180),'scale':(3,300),'db':(-60,18),'opacity':(0,100)}
def storepath(store):return store.base/'多轨项目'
def ident(value):
    if not KEY.fullmatch(str(value)):raise ValueError('时间线标识不正确。')
    return str(value)
def file(store,value):return storepath(store)/ident(value)/'工程.json'
def validate(doc):
    if not isinstance(doc,dict) or doc.get('version')!=1:raise ValueError('无法识别这条时间线。')
    ident(doc.get('id'))
    if doc.get('owner') and not re.fullmatch(r'[a-f0-9]{20}',str(doc['owner'])):raise ValueError('回放项目标识错误。')
    fps=doc.get('fps')
    if fps not in (30,60) or doc.get('ratio') not in RATIOS:raise ValueError('帧率或画幅不正确。')
    rows=doc.get('tracks')
    if not isinstance(rows,list) or not 1<=len(rows)<=64:raise ValueError('轨道数量无效。')
    tracks={}
    for t in rows:
        k=t.get('id')
        if not TRACK.fullmatch(str(k)) or k in tracks or t.get('kind') not in KINDS:raise ValueError('轨道数据无效。')
        tracks[k]=t['kind']
    if not isinstance(doc.get('items'),list) or len(doc['items'])>6000:raise ValueError('每条时间线支持 6000 个片段。')
    ids=set()
    for c in doc['items']:
        z=c.get('id')
        if not TRACK.fullmatch(str(z)) or z in ids or c.get('track') not in tracks:raise ValueError('片段标识或所属轨道异常。')
        ids.add(z)
        start,length=c.get('start'),c.get('len')
        if not isinstance(start,int) or not isinstance(length,int) or start<0 or length<=0 or start+length>4*3600*fps:raise ValueError('请检查片段时间或总长度。')
        if tracks[c['track']] in ('audio','video'):
            if not SOURCE.fullmatch(str(c.get('asset',''))):raise ValueError('找不到素材索引。请重新链接。')
            if not 0<=float(c.get('off',0))<=86400 or not .25<=float(c.get('rate',1))<=4:raise ValueError('入点或速度超出范围。')
        elif tracks[c['track']]=='fx' and c.get('effect') not in EFFECTS|{'punch'}:raise ValueError('特效类型无效。')
        for key,points in (c.get('anim') or {}).items():
            if key not in POINTS or not isinstance(points,list) or len(points)>80:raise ValueError('关键帧数量或类型无效。')
            f=-1
            for p in points:
                if not isinstance(p['f'],int) or not f<p['f']<length or not math.isfinite(float(p['v'])):raise ValueError('请检查关键帧位置。')
                f=p['f']
    if len(doc.get('markers',[]))>2500:raise ValueError('时间线上的标记数量过多。')
    return max((c['start']+c['len'] for c in doc['items']),default=0)
def recent(store):
    try:
        v=read_json(storepath(store)/'焦点.json',{}).get('id')
        return v if v and file(store,v).is_file() else ''
    except (ValueError,AttributeError):return ''
def focus(store,uid):
    with LOCK:
        if uid and not file(store,uid).is_file():raise ValueError('找不到时间线。')
        save_json(storepath(store)/'焦点.json',{'id':uid or ''})
        return True
def save(store,d):
    doc=d['doc']
    frames=validate(doc)
    if len(json.dumps(doc,ensure_ascii=False,allow_nan=False))>16000000:raise ValueError('时间线较大，请分成两个项目再保存。')
    target=file(store,doc['id'])
    with LOCK:
        prev=read_json(target) if target.exists() else None
        if target.exists() and (not prev or prev.get('id')!=doc['id']):raise ValueError('项目文件需要修复，已停止覆盖。')
        if prev and int(d.get('rev',0))!=int(prev.get('revision',0)):raise ValueError('这条时间线已有更新。请另存一份以保留当前修改。')
        rev=int((prev or {}).get('revision',0))+1
        if prev and (rev%15==0 or not (target.parent/'上一版.json').exists()):
            save_json(target.parent/'上一版.json',prev)
        doc['revision']=rev
        save_json(target,doc)
        info={k:doc.get(k) for k in ('name','fps','id','owner','ratio','revision')}
        info.update(frames=frames,count=len(doc['items']),modified=round(time.time()*1000))
        save_json(target.parent/'摘要.json',info)
        if d.get('focus'):focus(store,doc['id'])
        return info
def listing(store):
    with LOCK:
        found=[]
        for p in storepath(store).glob('*/摘要.json'):
            row=read_json(p)
            if row and p.parent.name==row.get('id') and KEY.fullmatch(p.parent.name) and (p.parent/'工程.json').is_file():found.append(row)
        return sorted(found,key=lambda x:x.get('modified',0),reverse=True)
def open_doc(store,d):
    target=file(store,d['id'])
    with LOCK:
        if d.get('previous'):target=target.parent/'上一版.json'
        v=read_json(target)
        if not v:raise ValueError('找不到时间线的记录。')
        validate(v)
        return v
def source(job,store,owner,uid,db=None,verify=True):
    if not SOURCE.fullmatch(str(uid)):raise ValueError('素材编号无效。')
    if not uid.startswith('@'):return pool.resolve(db if db is not None else pool.catalog(store.base),uid,check=verify)
    if uid.startswith('@t:'):
        _,base,num=uid.split(':')
        m=pool.resolve(db if db is not None else pool.catalog(store.base),base,check=verify)
        tracks=m.get('tracks',[])
        if int(num)>=len(tracks):raise ValueError('找不到所需的录音轨。请检查源文件，必要时在素材库重新链接。')
        t=tracks[int(num)]
        sig=hashlib.sha256((m['hash']+uid).encode()).hexdigest()[:20]
        return dict(m,id=uid,hash=sig,ai=t['stream'],name=m['name']+' · '+t['name'],kind='audio',audio=True,alpha=False,proxy='',thumb='')
    if uid.startswith('@bed:'):
        music=music_track(dict(music=uid[5:]),store.cache)
        return pool.inspect(job,music)
    if not owner:raise ValueError('这条时间线还没有主回放。')
    meta=store.load(owner)['meta']
    if verify:input_args(meta)
    ai=audioref(meta)
    sig=owner
    if uid.startswith('@a:'):
        j=int(uid[3:])
        if j>=len(meta['tracks']):raise ValueError('回放没有这条音轨。')
        ai=meta['tracks'][j]['stream']
        sig=hashlib.sha256((owner+uid).encode()).hexdigest()[:20]
    return dict(id=uid,hash=sig,path=meta['path'],name=meta['name'],kind='video' if uid=='@main' else 'audio',
                duration=meta['duration'],audio=ai is not None,alpha=False,ai=ai,vi=meta['vindex'],width=meta['width'],height=meta['height'])
def context(job,store,d):
    owner=d.get('owner')
    if not owner:return {}
    project=store.load(owner)
    m=project['meta']
    posters=[dict(t=float(x['t'])+.16,image=x['image']) for x in project.get('markers',[])
             if re.fullmatch(r'still_[a-f0-9]{20}_\d+\.jpg',str(x.get('image','')))]
    return dict(meta={k:m.get(k) for k in ('name','duration','width','height','tracks','track','fps','id')},
                exists=Path(m['path']).is_file(),wave=project.get('wave',[]),posters=posters)
def make_plan(job,store,d):
    doc=store.load(d['owner'])
    data=[]
    if len(d['clips'])>400:raise ValueError('请分批添加高光。')
    for c in d['clips']:
        job.check()
        cfg=c.get('settings') or {}
        plan=cut.plan(doc['meta'],c,doc['lines'],cfg,doc.get('quiet',[]),continuous=c.get('continuous') is True)
        if c.get('continuous') is True or c.get('members'):
            import fullspan
            plan['lamps']=fullspan.landmarks(doc,plan['a'],plan['b'],c)
        data.append(plan)
    return data
def window(job,store,d):
    owner=d.get('owner')
    uid=d.get('asset')
    at=n(d.get('at'),0,0,86400)
    m=source(job,store,owner,uid)
    dur=m['duration']
    if uid=='@main':
        meta=store.load(owner)['meta']
        a=min(max(0,dur-1),max(0,math.floor(at/36)*36))
        b=min(dur,a+37)
        with MEDIA_LOCK:
            job.check()
            v=proxy(job,meta,a,b,store.cache,d.get('compatible',False),windowed=True)
        return dict(file=v['file'],base=v['a'],seconds=v['b']-v['a'],cache=True,original=v['original'])
    if uid.startswith('@bed:'):
        return dict(file=Path(m['path']).name,base=0,seconds=dur,cache=True)
    if uid.startswith(('@a:','@t:')):
        a=max(0,min(max(0,dur-1),math.floor(at/36)*36)-.5)
        length=min(dur-a,38)
        f=pool.proxy_file(job,store.base,m,a,length,lambda v:None)
        with pool.MUTEX:
            db=pool.catalog(store.base)
            if f not in db.get('extra',{}):
                pool.remember_extra(store.base,db,f);pool.commit(store.base,db)
        return dict(file=f,base=a,seconds=length)
    start=max(0,min(max(0,dur-.25),math.floor(at/36)*36))
    v=pool.window(job,store.base,dict(id=uid,start=start,length=min(37,dur-start)))
    return dict(file=v['proxy'],base=v['start'],seconds=v['seconds'])
def loudness(job,store,d):
    m=source(job,store,d.get('owner'),d['asset'])
    if not m.get('audio'):raise ValueError('该素材没有声音。')
    a=n(d.get('off'),0,0,m['duration'])
    sec=min(m['duration']-a,n(d.get('seconds'),30,.01,14400))
    if sec<.4:raise ValueError('响度测量需要至少 0.4 秒声音。')
    _,msg=job.run(['-v','info',*pool.inargs(m,a),'-t',sec,'-map','0:'+str(m['ai']),'-vn','-sn',
                   '-af',f'atrim=duration={sec:.6f},ebur128=peak=true:framelog=verbose','-f','null','-'],
                   seconds=sec,progress=lambda v:job.report(v,'测量综合响度',m['name']),timeout=max(120,sec*2))
    summary=msg.split('Summary:')[-1]
    val=re.search(r'I:\s*([-\d.]+)\s*LUFS',summary)
    peak=re.search(r'Peak:\s*([-\d.]+)\s*dBFS',summary)
    if not val or not peak or float(val[1])<=-69:raise ValueError('这段音频太安静，无法可靠测量响度。')
    return dict(lufs=float(val[1]),peak=float(peak[1]))
def pcm_peaks(job,m,a,sec,step):
    """Direct, bounded PCM reads for the WAVs we produce. Preserve stereo transients."""
    import wave
    if m.get('ai')!=0 or Path(m['path']).suffix.lower()!='.wav':return None
    try:
        with wave.open(str(m['path']),'rb') as f:
            rate=f.getframerate();channels=f.getnchannels()
            if (f.getsampwidth()!=2 or channels not in (1,2) or f.getcomptype()!='NONE'
                    or not 8000<=rate<=96000 or rate%80):return None
            start=round(rate*a)
            remaining=min(round(rate*sec),f.getnframes()-start)
            if remaining<1:return None
            f.setpos(start)
            block=rate//80*step
            chunk=block*channels
            batch=block*max(1,262144//chunk)
            rows=[]
            while remaining>0:
                job.check()
                take=min(remaining,batch)
                data=f.readframes(take)
                if len(data)!=take*channels*2:return None
                samples=np.frombuffer(data,'<i2')
                if len(samples)%chunk:samples=np.pad(samples,(0,(-len(samples))%chunk))
                samples=samples.reshape(-1,chunk)
                # Convert before negating to represent -32768 exactly.
                rows.append(np.maximum(samples.max(1).astype('float32'),-samples.min(1).astype('float32')))
                remaining-=take
            return np.concatenate(rows)
    except (wave.Error,EOFError,OSError):
        return None


def peaks(job,store,d):
    m=source(job,store,d.get('owner'),d['asset'])
    if not m['audio']:return {}
    # Preserve a fixed level reference so relative levels remain visible between clips.
    a=max(0,math.floor(n(d.get('off'),0,0,m['duration'])))
    sec=min(m['duration']-a,max(5,math.ceil(n(d.get('seconds'),60,.05,14400))+1))
    if sec<.01:return {}
    tag=hashlib.sha256(str((m['hash'],a,sec,m.get('ai'),'stereo1')).encode()).hexdigest()[:24]
    file=store.cache/('mb_'+tag+'.json')
    with PEAK_LOCK:
        job.check()
        if file.exists():return read_json(file,{})
        step=max(1,math.ceil(sec*80/24000))
        level=pcm_peaks(job,m,a,sec,step)
        if level is None:
            sr=8000 if sec<1800 else 2000
            data,_=job.run([*pool.inargs(m,a),'-t',sec,'-map','0:'+str(m['ai']),'-vn','-sn','-ac',1,'-ar',sr,'-f','s16le','pipe:1'],timeout=max(80,sec*2))
            arr=np.abs(np.frombuffer(data,'<i2').astype('float32'))
            chunk=sr//80*step
            arr=np.pad(arr,(0,(-len(arr))%chunk)).reshape(-1,chunk)
            level=arr.max(axis=1)
        value=np.clip(100*(level/32768)**.60,0,100).round().astype('int16')
        job.check()
        info=dict(base=a,hz=80/step,values=value.tolist())
        save_json(file,info)
        return info

def film(job,store,d):
    m=source(job,store,d.get('owner'),d['asset'])
    if m['kind']!='video':raise ValueError('只有视频可以显示胶片。')
    off=n(d.get('off'),0,0,max(0,m['duration']-.05))
    sec=min(m['duration']-off,n(d.get('seconds'),20,.05,86400))
    count=1 if sec<=.06 else min(int(n(d.get('budget'),24,3,24)),max(3,round(sec/2.5)))
    tag=hashlib.sha256(str((m['hash'],off,sec,m['vi'],'film3',count)).encode()).hexdigest()[:24]
    name='mb_'+tag+'.jpg';target=store.cache/name
    if not target.exists():
        tmp=store.cache/(uuid.uuid4().hex+'.jpg')
        try:
            vf='scale=144:81:flags=fast_bilinear,setsar=1'
            if sec>90:
                # Sparse, bounded seeks: zooming out should not decode an entire 3-hour recording.
                with tempfile.TemporaryDirectory(prefix='mb_tile_',dir=store.work) as dtmp:
                    path=Path(dtmp)/'frames.rgb'
                    with path.open('wb') as f:
                        for j in range(count):
                            job.check()
                            point=off+(j+.5)*sec/count
                            args=pool.inargs(m,point)
                            data,_=job.run(['-noaccurate_seek',*args,'-an','-map','0:'+str(m['vi']),'-vf',vf,'-frames:v',1,'-pix_fmt','rgb24','-f','rawvideo','pipe:1'],timeout=50)
                            if len(data)!=144*81*3:raise ValueError('无法定位到视频帧。')
                            f.write(data)
                    job.run(['-f','rawvideo','-pix_fmt','rgb24','-s','144x81','-i',path,'-vf',f'tile={count}x1','-frames:v',1,'-q:v',4,'-update',1,tmp],timeout=60)
            else:
                args=pool.inargs(m,off)
                if sec>15 and m.get('path','').lower().endswith(('.mp4','.mov','.mkv','.ts')):
                    args=['-skip_frame','nokey',*args]
                args=args[:-2]+['-t',sec+.2]+args[-2:]
                if count>1:
                    vf+=(f',tpad=stop_mode=clone:stop_duration={sec+.5:.3f},'
                         f'fps={count/sec:.9f}:start_time=0:round=up,tile={count}x1')
                job.run([*args,'-an','-map','0:'+str(m['vi']),'-vf',vf,'-frames:v',1,'-q:v',4,'-update','1',tmp],timeout=max(sec,100))
            if not tmp.is_file():raise ValueError('缩略图生成失败。')
            job.check()
            tmp.replace(target)
        finally:tmp.unlink(missing_ok=True)
    return dict(file=name,n=count,off=off,seconds=sec)


def silence(job,store,d):
    """Measure 10 ms stereo RMS in the requested edit. Return inner gaps without changing the edit."""
    from board_render import Render
    import wave
    doc=d['doc']
    validate(doc)
    channel=d.get('channel')
    bus=next((q for q in doc['tracks'] if q['id']==channel and q['kind']=='audio' and not q.get('mute')),None)
    if not bus:raise ValueError('请选择未静音的音频轨。')
    clips=[x for x in doc['items'] if x['track']==channel and x.get('enabled',True)]
    # Exclude master processing and other tracks. Clip automation and the selected bus remain active.
    doc={**doc,'items':clips,'master':dict(limit=False)}
    if not clips:raise ValueError('这一轨没有启用的声音。')
    start=max(0,int(d.get('start',0)),min(c['start'] for c in clips))
    end=min(max(c['start']+c['len'] for c in clips),int(d.get('end',14400*doc['fps'])))
    if end-start<doc['fps']*.5:raise ValueError('请在音轨内选择至少半秒钟。')
    threshold=n(d.get('threshold'),-39,-75,-10)
    minimum=n(d.get('minimum'),.7,.15,30)
    pad=n(d.get('pad'),.14,0,4)
    with tempfile.TemporaryDirectory(prefix='mb_pause_',dir=store.work) as tmp:
        work=Path(tmp)
        r=Render(job,store,dict(doc=doc,start=start,end=end),work)
        if not r.has_sound:raise ValueError('所选范围没有声音片段。')
        if shutil.disk_usage(work).free<r.length*480000+128_000_000:raise ValueError('可用空间不足，请缩小分析范围。')
        r.sound(False,0,.82)
        levels=[]
        with wave.open(str(r.master),'rb') as f:
            while True:
                job.check()
                raw=f.readframes(48000*5)
                if not raw:break
                x=np.frombuffer(raw,'<i2').astype('float32')/32768.
                # Either channel over the threshold means speech must be preserved.
                x=np.pad(x,(0,(-len(x))%960)).reshape((-1,480,2))
                levels.append(np.max(np.mean(x*x,axis=1),axis=1))
                job.report(.82+.17*f.tell()/f.getnframes(),'检测低音量停顿',bus.get('name',''))
        a=np.concatenate(levels)
    empty=a<10**(threshold/10)
    changes=np.flatnonzero(np.diff(np.r_[False,empty,False])).reshape((-1,2))
    spans=[]
    for i,j in changes:
        if i==0 or j==len(a) or j-i<minimum*100:continue
        x=start+math.ceil((i/100+pad)*r.fps)
        y=start+math.floor((j/100-pad)*r.fps)
        if y<=x:continue
        flagged=any(x<=m['f']<y for m in doc.get('markers',[]))
        spans.append(dict(a=x,b=y,marker=flagged))
    if len(spans)>1400:raise ValueError('停顿过多，请延长最短停顿或缩小检测范围。')
    return dict(ranges=spans,frames=sum(q['b']-q['a'] for q in spans),fps=r.fps)

def captions(job,store,d):
    """Generate editable, timeline-relative caption rows from the selected bus or a file."""
    import signal_scan,words
    if d.get('file'):
        return signal_scan.read_text_track(d['file'],4*3600)
    if not store.voice:raise ValueError('纯规则版可导入字幕。使用离线听写请启动带模型的版本。')
    import voice
    from board_render import Render
    from media import ASSETS
    doc=d['doc']
    validate(doc)
    focus=d.get('channel')
    if focus:
        bus=next((q for q in doc['tracks'] if q['id']==focus and q['kind']=='audio'),None)
        if not bus:raise ValueError('请选择可用的音轨。')
        doc={**doc,'items':[x for x in doc['items'] if x['track']==focus]}
    with tempfile.TemporaryDirectory(prefix='mb_text_',dir=store.work) as tmp:
        work=Path(tmp)
        r=Render(job,store,{**d,'doc':doc,'solo':False},work)
        if not r.has_sound:raise ValueError('所选区间没有开启的音频片段。')
        if shutil.disk_usage(work).free<r.length*480000+128_000_000:
            raise ValueError('空间不足，请缩短识别范围或清理本机缓存。')
        r.sound(False,0,.28)
        signalfile=work/'listen.pcm'
        job.run([*SAFE_PROTOCOLS,'-i',r.master,'-ac',1,'-ar',16000,'-f','s16le',signalfile],
                timeout=max(90,r.length),seconds=r.length,progress=lambda p:job.report(.28+.01*p,'读取音频'))
        sig=np.memmap(signalfile,mode='r',dtype='<i2')
        try:
            intervals=voice.segments(sig,ASSETS,lambda p,i:job.report(.29+.08*p,'寻找人声',f'{i} 段'),job.check)
            parts=voice.transcribe(sig,intervals,ASSETS,work/'text.jsonl',
                lambda p,i,total:job.report(.37+.62*p,'离线听写',f'{i} / {total} 段'),job.check,d.get('lang','zh'))
            lines=words.captions(words.sentences(parts)) if parts else []
        finally:sig._mmap.close()
        if not lines:raise ValueError('没听到清晰的台词。请切换原声音轨或调整范围。')
        return [[a,min(b,r.length),text] for a,b,text in lines if a<r.length]

def dispatch(job,store,cmd,d):
    if cmd=='boardList':return listing(store)
    if cmd=='boardSave':return save(store,d)
    if cmd=='boardOpen':return open_doc(store,d)
    if cmd=='boardFocus':return focus(store,d.get('id',''))
    if cmd=='boardContext':return context(job,store,d)
    if cmd=='boardWindow':return window(job,store,d)
    if cmd=='boardPeaks':return peaks(job,store,d)
    if cmd=='boardFilm':return film(job,store,d)
    if cmd=='boardLoudness':return loudness(job,store,d)
    if cmd=='boardPlans':return make_plan(job,store,d)
    if cmd=='boardCaptions':return captions(job,store,d)
    if cmd=='boardSilence':return silence(job,store,d)
    if cmd in ('boardExport','boardPreview','boardCompound'):
        from board_render import deliver
        return deliver(job,store,cmd,d)
    raise ValueError('未识别的时间线操作。')
