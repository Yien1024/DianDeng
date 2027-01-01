"""Local FFmpeg operations. Only project-owned working files are ever overwritten."""
import os
import subprocess
import shutil
import time
import re
import math
import sys
import datetime
import threading
import tempfile
import hashlib
import json
import uuid
import csv
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed

ROOT=Path(__file__).resolve().parents[1]
ASSETS=ROOT/'resources'
BIN=ROOT/'video'
FFMPEG=str(BIN/'ffmpeg.exe') if (BIN/'ffmpeg.exe').is_file() else shutil.which('ffmpeg')
FFPROBE=str(BIN/'ffprobe.exe') if (BIN/'ffprobe.exe').is_file() else shutil.which('ffprobe')
NO_WIN=getattr(subprocess,'CREATE_NO_WINDOW',0)
VIDEO_TYPES={'.mkv','.mp4','.flv','.mov','.m4v','.avi','.ts','.webm','.m2ts','.mts','.wmv','.f4v','.mpg','.mpeg','.vob','.3gp','.mxf'}
AUDIO_TYPES={'.mp3','.wav','.flac','.ogg','.m4a','.opus','.aac','.wma','.aiff','.mp4'}
SAFE_PROTOCOLS=['-protocol_whitelist','file,pipe,crypto']
BASE=['-nostdin','-hide_banner','-v','error','-y','-threads','5','-filter_complex_threads','4','-filter_threads','3']
BAD_FN=re.compile(r'[\x00-\x1f\\/:*?"<>|~]+')
DUR_LIMIT=360
LOCKS={}
GUARD=threading.RLock()


class Stopped(Exception):
    pass


class Job:
    def __init__(self,report=None):
        self.event=threading.Event()
        self.report=report or (lambda *args,**kwargs:None)
        self.procs=set()
        self.lock=threading.Lock()

    def check(self):
        if self.event.is_set(): raise Stopped()

    def abort(self):
        self.event.set()
        with self.lock:
            for proc in self.procs.copy():
                try: proc.terminate()
                except OSError: pass

    def run(self,args,*,cwd=None,timeout=600,progress=None,seconds=None,tool=None,ok=False):
        self.check()
        if not (tool or FFMPEG): raise FileNotFoundError('缺少视频组件，请完整解压后再运行。')
        cmd=[tool] if tool else [FFMPEG]+BASE
        if progress is not None and not tool: cmd+=['-progress','pipe:1','-nostats']
        cmd+=[str(v) for v in args]
        with tempfile.TemporaryFile(mode='w+b') as errors:
            proc=subprocess.Popen(cmd,cwd=cwd,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=errors,creationflags=NO_WIN)
            with self.lock: self.procs.add(proc)
            try:
                self.check()
                if progress is not None and not tool:
                    stamp=time.monotonic()
                    for raw in proc.stdout:
                        self.check()
                        if time.monotonic()-stamp>timeout: raise TimeoutError('视频处理超时。')
                        if raw.startswith(b'out_time_us='):
                            try: v=int(raw[12:].strip())/1_000_000
                            except ValueError: continue
                            progress(max(0,min(.999,v/max(.01,seconds or 1))))
                    proc.wait(timeout=15)
                    data=b''
                else:
                    data,_=proc.communicate(timeout=timeout)
                self.check()
            except BaseException:
                if proc.poll() is None: proc.kill()
                proc.wait()
                raise
            finally:
                if proc.stdout: proc.stdout.close()
                with self.lock: self.procs.discard(proc)
            errors.seek(0)
            msg=errors.read().decode('utf8',errors='replace')
            if proc.returncode and not ok:
                if 'no space left' in msg.lower() or 'disk full' in msg.lower():
                    raise ValueError('没有足够的磁盘空间。请清理预览缓存或更换导出位置。')
                if 'unknown encoder' in msg.lower() or 'no such filter' in msg.lower():
                    raise ValueError('视频组件缺少编码器或字幕支持，请使用完整安装包。')
                clean=re.sub(r'\[.*? @ [a-f0-9]+?\]','',msg,flags=re.I)
                raise RuntimeError('视频处理失败。'+(clean[-620:].strip() or '文件可能已移动、损坏或格式不兼容。'))
            return data,msg


def safe_name(s,limit=48):
    s=BAD_FN.sub('',str(s)).strip(' .\t\n')[:limit].strip(' .')
    if re.match(r'^(con|com[0-9]|aux|nul|prn|lpt[0-9])(?:\.|$)',s,re.I): s='_'+s
    return s or '精彩片段'


def require_file(file,extensions=None):
    p=Path(file)
    if not p.is_absolute() or str(p).startswith(('\\\\','//')) or (extensions and p.suffix.lower() not in extensions):
        raise ValueError('请从本机选择支持的媒体文件。')
    if not p.is_file(): raise FileNotFoundError('原文件不在当前位置，请重新选择。')
    return p.resolve()


def path_id(path,track=0,lang='zh',chat=None):
    p=Path(path)
    st=p.stat()
    sig=f'{os.path.normcase(str(p.resolve()))}::{st.st_size}::{st.st_mtime_ns}::{track}::{lang}'
    if chat:
        f=Path(chat)
        sig+='::'+str(f.resolve())+'::'+str(f.stat().st_mtime_ns)
    return hashlib.sha256(sig.encode('utf8')).hexdigest()[:20]


def save_json(path,value):
    path=Path(path)
    path.parent.mkdir(parents=True,exist_ok=True)
    t=path.with_suffix('.'+uuid.uuid4().hex[:10]+'.tmp')
    try:
        t.write_text(json.dumps(value,ensure_ascii=False,separators=(',',':'),allow_nan=False),encoding='utf8')
        t.replace(path)
    finally:
        t.unlink(missing_ok=True)


def read_json(path,default=None):
    try: return json.loads(Path(path).read_text(encoding='utf8'))
    except (OSError,ValueError): return default


def probe(job,path,video=True):
    p=require_file(path,VIDEO_TYPES if video else AUDIO_TYPES)
    data,_=job.run(['-v','error',*SAFE_PROTOCOLS,'-show_entries',
          'format=duration,start_time,bit_rate:format_tags=dd_review:chapter=start_time,end_time:stream=index,codec_type,codec_name,profile,pix_fmt,width,height,avg_frame_rate,r_frame_rate,start_time,duration,sample_rate,channels:stream_tags=title,language,rotate:stream_side_data=rotation:stream_disposition=attached_pic,default',
        '-of','json',p],tool=FFPROBE,timeout=55)
    meta=json.loads(data)
    streams=meta.get('streams',[])
    pic=next((s for s in streams if s['codec_type']=='video' and not s.get('disposition',{}).get('attached_pic')),None)
    tracks=[s for s in streams if s['codec_type']=='audio']
    if video and not pic: raise ValueError('没有找到可用的视频画面。')
    if not video and not tracks: raise ValueError('音乐文件没有可用的音轨。')
    possible=[meta.get('format',{}).get('duration'),(pic or {}).get('duration')]+[s.get('duration') for s in tracks]
    duration=0
    for v in possible:
        try: duration=float(v)
        except (ValueError,TypeError): continue
        if math.isfinite(duration) and duration>0: break
    if not math.isfinite(duration) or duration<.25:
        raise ValueError('没有读到完整时长。若文件还在录制，请先结束录制。')
    if duration>86400: raise ValueError('单个文件超过 24 小时，请分场导入。')
    if pic:
        w,h=pic['width'],pic['height']
        rot=(pic.get('side_data_list') or [{}])[0].get('rotation',pic.get('tags',{}).get('rotate',0))
        if int(rot)%180: w,h=h,w
        try:
            num,den=(pic.get('avg_frame_rate') or pic.get('r_frame_rate')).split('/')
            fps=float(num)/float(den)
        except (ValueError,ZeroDivisionError,TypeError,AttributeError): fps=30
    else: w,h,fps=0,0,0
    review=None
    if video and meta.get('chapters'):
        from handoff import restore_listing
        review=restore_listing(meta,duration)
    return dict(path=str(p),name=p.name,bytes=p.stat().st_size,mtime=p.stat().st_mtime_ns,handoff=review,
                duration=round(duration,3),fps=round(fps,3),width=w,height=h,
                video=(pic or {}).get('codec_name',''),vindex=(pic or {}).get('index',0),
                format=(pic or {}).get('pix_fmt',''),profile=(pic or {}).get('profile',''),
                subtracks=[dict(stream=r['index'],name=r.get('tags',{}).get('title') or r.get('tags',{}).get('language') or '内嵌字幕')
                           for r in streams if r.get('codec_type')=='subtitle' and r.get('codec_name') in ('subrip','ass','ssa','mov_text','webvtt','text')],
                tracks=[dict(index=i,stream=r['index'],name=(r.get('tags',{}).get('title') or f'音轨 {i+1}')[:80],
                             codec=r.get('codec_name',''),channels=r.get('channels',0),language=r.get('tags',{}).get('language','')) for i,r in enumerate(tracks)])


def input_args(meta,a=None,b=None,fast=False):
    path=require_file(meta['path'],VIDEO_TYPES)
    st=path.stat()
    if st.st_size!=meta['bytes'] or abs(st.st_mtime_ns-meta.get('mtime',st.st_mtime_ns))>1000000:
        raise ValueError('检测到原视频已经变化，请重新导入分析。')
    extra=[]
    if a is not None: extra+=['-ss',f'{a:.6f}']
    if b is not None: extra+=['-t',f'{b-(a or 0.):.6f}']
    if fast: extra+=['-skip_frame','nokey']
    return [*SAFE_PROTOCOLS,*extra,'-i',str(path)]


def audioref(meta):
    return meta['tracks'][int(meta.get('track',0))]['stream'] if meta['tracks'] else None


def extract_sound(job,meta,dest,progress):
    if not meta['tracks']: progress(1);return
    duration=meta['duration']
    dest=Path(dest)
    if dest.is_file() and dest.stat().st_size>0: progress(1);return
    tmp=dest.with_suffix('.temp-pcm')
    try:
        job.run([*input_args(meta),'-map',f'0:{audioref(meta)}','-vn','-sn','-dn','-ac',1,'-ar',16000,
                 '-af','aresample=async=1:first_pts=0','-f','s16le',tmp],
                 progress=progress,seconds=duration,timeout=max(220,duration*.65))
        if tmp.stat().st_size==0: raise ValueError('没有读到声音，请尝试其他音轨。')
        tmp.replace(dest)
        progress(1)
    finally:
        tmp.unlink(missing_ok=True)


def extract_picture(job,meta,dest,progress):
    duration=meta['duration']
    dest=Path(dest)
    if dest.is_file() and dest.stat().st_size>0: progress(1);return
    tmp=dest.with_suffix('.temp-gray')
    try:
        fast=duration>50 and meta['video'] in ('h264','hevc','vp9','av1','mpeg2video','mpeg4')
        job.run([*input_args(meta,fast=fast),'-map',f"0:{meta['vindex']}",'-an','-sn','-dn',
                 '-vf','fps=1:start_time=0,scale=128:72:flags=fast_bilinear,format=gray','-pix_fmt','gray',
                 '-t',duration,'-f','rawvideo',tmp],progress=progress,seconds=duration,timeout=max(180,duration*1.5))
        if tmp.stat().st_size>0: tmp.replace(dest)
        progress(1)
    finally:
        tmp.unlink(missing_ok=True)


def thumbnail(job,meta,t,dest,width=320):
    dest=Path(dest)
    if dest.exists() and dest.stat().st_size>300: return
    dest.parent.mkdir(parents=True,exist_ok=True)
    temp=dest.parent/(uuid.uuid4().hex+'.jpg')
    try:
        job.run([*input_args(meta,max(0,min(t,meta['duration']-.15))),'-map',f"0:{meta['vindex']}",
                 '-an','-frames:v','1','-vf',f'scale={width}:-2:flags=bicubic','-q:v','3','-update','1',temp],timeout=45)
        if temp.exists(): temp.replace(dest)
    finally:
        temp.unlink(missing_ok=True)


def clamp_time(v,duration):
    v=float(v)
    if not math.isfinite(v): raise ValueError('片段时间无效。')
    return round(max(0,min(v,duration)),3)


def validate_range(meta,a,b):
    a=clamp_time(a,meta['duration'])
    b=clamp_time(b,meta['duration'])
    if b-a<min(.45,meta['duration']*.7): raise ValueError('片段太短，请把起点和终点拉开。')
    if b-a>DUR_LIMIT+.01: raise ValueError('单条切片最长 6 分钟，请缩短范围或拆成多条。')
    return a,b


def proxy(job,meta,a,b,cache,compatible=False,windowed=False):
    a,b=validate_range(meta,a,b)
    # Leave handles around a cut. For large files only remux the part being watched.
    start,stop=a,b
    pad=4 if windowed else 9
    a=max(0,math.floor(a-pad))
    b=min(meta['duration'],math.ceil(b+pad))
    can_copy=not compatible and meta['video']=='h264' and meta['format'] in ('yuv420p','yuvj420p') and meta['width']<=4096
    use_copy=can_copy and (b-a)*meta['bytes']/max(1.,meta['duration'])<620_000_000
    base=f"p_{meta['id']}_{a}_{int(b*100)}_{int(use_copy)}.mp4"
    path=cache/base
    cache.mkdir(parents=True,exist_ok=True)
    if path.exists() and path.stat().st_size>1024:
        os.utime(path,None)
        return dict(file=base,a=a,b=b,original=use_copy)
    tmp=cache/(uuid.uuid4().hex+'.mp4')
    args=[*input_args(meta,a,b),'-map',f"0:{meta['vindex']}"]
    if meta['tracks']:
        args+=['-map',f'0:{audioref(meta)}']
    if use_copy: args+=['-c:v','copy']
    else:
        args+=['-vf',r"fps=25,scale=w='min(960,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,format=yuv420p",
               '-c:v','libx264','-preset','ultrafast','-crf',22,'-threads',5,'-g',45]
    if meta['tracks']:
        stream=meta['tracks'][meta.get('track',0)]
        if use_copy and stream['codec'] in ('aac','mp3') and stream['channels']<=2:
            args+=['-c:a','copy']
        else:
            args+=['-c:a','aac','-b:a','144k','-ar',48000,'-ac',2]
    args+=['-map_metadata',-1,'-map_chapters',-1,'-sn','-dn','-movflags','+faststart',tmp]
    try:
        try:
            job.run(args,progress=lambda p:job.report(p,'准备片段'),seconds=b-a,timeout=360)
            if not tmp.exists() or tmp.stat().st_size<1024: raise RuntimeError('预览没有画面。')
        except RuntimeError:
            if use_copy:return proxy(job,meta,start,stop,cache,True,windowed)
            raise
        if not path.exists(): tmp.replace(path)
    finally: tmp.unlink(missing_ok=True)
    if windowed:
        # Leave room for the source user's next export. Only generated proxies
        # are eligible for eviction, never project data or imported materials.
        cap=max(190_000_000,min(620_000_000,shutil.disk_usage(cache).free//4))
        trim_cache(cache,base,max_bytes=cap)
    else:trim_cache(cache,base)
    return dict(file=base,a=a,b=b,original=use_copy)


def trim_cache(cache,keep='',max_bytes=1_450_000_000):
    with GUARD:
        try:
            files=[p for p in cache.glob('*.mp4') if p.name.startswith(('p_','preview_'))]
            files.sort(key=lambda p:p.stat().st_mtime,reverse=True)
            total=0
            for p in files:
                try:
                    total+=p.stat().st_size
                    if total>max_bytes and p.name!=keep:
                        p.unlink()
                        p.with_name(p.stem+'_strip.jpg').unlink(missing_ok=True)
                        p.with_name(p.stem+'_peaks.json').unlink(missing_ok=True)
                except OSError: pass
        except OSError: pass


def strip_preview(job,meta,cache,source):
    """Small contact sheet from the local proxy. Cleared with its preview."""
    name=str(source.get('file',''))
    if not re.fullmatch(r'p_'+re.escape(meta['id'])+r'_\d+_\d+_[01]\.mp4',name):
        raise ValueError('预览名称不匹配。')
    movie=cache/name
    length=max(.25,min(385.,float(source['b'])-float(source['a'])))
    n=min(24,max(5,round(length/2.6)))
    jpg=cache/(movie.stem+'_strip.jpg')
    peaks_file=cache/(movie.stem+'_peaks.json')
    waveform=read_json(peaks_file,[])
    if meta['tracks'] and not waveform:
        import numpy as np
        data,_=job.run([*SAFE_PROTOCOLS,'-i',movie,'-vn','-sn','-map','0:a:0','-t',length,
            '-ac',1,'-ar',8000,'-f','s16le','pipe:1'],timeout=45)
        samples=np.frombuffer(data,dtype='<i2')
        if len(samples)>80:
            block=np.abs(samples[:len(samples)//80*80].astype('f4').reshape((-1,80)))
            value=np.max(block,axis=1)*.56+np.mean(block,axis=1)*.44
            waveform=np.clip((value/max(130,np.percentile(value,99.6)))**.62*93.,0,100).astype('i4').tolist()
            save_json(peaks_file,waveform)
    if jpg.exists() and jpg.stat().st_size>500:
        return dict(file=jpg.name,n=n,peaks=waveform)
    tmp=cache/(uuid.uuid4().hex+'.jpg')
    # Long-GOP input: sample keyframes only. Sample after downscaling.
    vf=(f'scale=160:90:flags=fast_bilinear,setsar=1,tpad=stop_mode=clone:stop_duration={length+2:.3f},'
        f'fps={n/length:.7f}:start_time=0:round=up,tile={n}x1')
    try:
        job.run([*SAFE_PROTOCOLS,'-skip_frame','nokey','-threads','2','-i',movie,'-an','-sn','-dn','-vf',vf,
                 '-frames:v',1,'-update',1,'-q:v',4,tmp],timeout=90)
        if not tmp.exists() or tmp.stat().st_size<500: return {}
        tmp.replace(jpg)
        return dict(file=jpg.name,n=n,peaks=waveform)
    finally:tmp.unlink(missing_ok=True)


def music_peaks(job,cache,selection):
    import numpy as np
    path=music_track({'music':selection},cache)
    if not path:return []
    dest=cache/('wave_'+path.stem+'.json')
    if dest.exists() and dest.stat().st_mtime_ns>path.stat().st_mtime_ns:
        data=read_json(dest)
        if data:return data
    raw,_=job.run([*SAFE_PROTOCOLS,'-i',path,'-t',DUR_LIMIT,'-ac',1,'-ar',4000,'-f','s16le','pipe:1'],timeout=30)
    sig=np.frombuffer(raw,dtype='<i2')
    if len(sig)<100:return []
    part=np.abs(sig[:len(sig)//100*100].astype('f4').reshape((-1,100)))
    peaks=.35*np.max(part,axis=1)+.65*np.sqrt(np.mean(part*part,axis=1))
    table=np.clip(peaks/max(40,float(np.percentile(peaks,99)))*96,0,100).astype('i4').tolist()
    save_json(dest,table)
    return table


def timecode(t,style='clock'):
    n=100 if style=='ass' else 1000
    s,f=divmod(round(max(0,t)*n),n)
    h,s=divmod(s,3600)
    m,s=divmod(s,60)
    if style=='ass': return f'{h}:{m:02}:{s:02}.{f:02}'
    return f'{h:02}:{m:02}:{s:02}'+(f',{f:03}' if style=='srt' else f'.{f:03}' if style=='exact' else '')


def normalize_custom_music(job,filename,cache):
    f=require_file(filename,AUDIO_TYPES)
    meta=probe(job,f,False)
    if meta['duration']<1: raise ValueError('音乐太短，请选择超过 1 秒的音频。')
    name='music_'+path_id(f)+'.mp3'
    dest=cache/name
    if not dest.exists():
        cache.mkdir(parents=True,exist_ok=True)
        tmp=cache/(uuid.uuid4().hex+'.mp3')
        try:
            job.run([*SAFE_PROTOCOLS,'-i',f,'-t',DUR_LIMIT,'-vn','-map','0:a:0','-ac',2,'-ar',48000,
                     '-af','loudnorm=I=-21:TP=-2.0:LRA=9','-map_metadata',-1,'-c:a','libmp3lame','-q:a',2,tmp],
                     progress=lambda p:job.report(p,'调整配乐音量'),seconds=min(DUR_LIMIT,meta['duration']),timeout=180)
            tmp.replace(dest)
        finally: tmp.unlink(missing_ok=True)
    return dict(name=f.stem[:70],file=name,duration=meta['duration'])


def music_track(settings,cache):
    music=settings.get('music','off')
    if music=='off': return None
    if music in ('bounce','mystery'): path=ASSETS/(music+'.mp3')
    elif isinstance(music,str) and re.fullmatch(r'music_[a-f0-9]{20}\.mp3',music): path=cache/music
    else: raise ValueError('请选择有效的配乐。')
    if not path.is_file(): raise FileNotFoundError('配乐缓存不存在，请重新选择本地音乐。')
    return path
