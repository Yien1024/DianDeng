"""Analysis jobs and persistent projects. No hosted services or HTTP clients."""
import math
import json
import re
import os
import gc
import sys
import threading
import hashlib
import shutil
import time
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from media import *
import signal_scan as scan
import spots
import words
import profiles
import fullspan
import reviewpage
import numpy as np

ALGO='dd114'
INPUTS=('listen','signal','sub','embedded','chapters')
LOCK=threading.RLock()


def check_tag(key):
    if not isinstance(key,str) or not re.fullmatch(r'[a-f0-9]{20}',key):
        raise ValueError('项目编号无效。')
    return key


def make_key(meta,opts):
    mode=opts.get('mode','listen')
    track=int(opts.get('track',0))
    lang=opts.get('lang','zh')
    if mode not in INPUTS: raise ValueError('请选择分析方式。')
    if mode=='chapters' and not meta.get('handoff'): raise ValueError('交接章节已丢失，请按普通回放导入。')
    if not meta['tracks'] and mode=='listen': mode='signal'
    if meta['tracks'] and not 0<=track<len(meta['tracks']): raise ValueError('未找到选择的音轨。')
    if lang not in ('zh','auto','en','yue','ja','ko'):lang='zh'
    ch=None
    if opts.get('chat'): ch=require_file(opts['chat'],{'.xml','.ass'})
    options=dict(mode=mode,lang=lang,track=track,motion=bool(opts.get('motion',True)) or not meta['tracks'],
                 chat=str(ch) if ch else '',sub='',embedded=None)
    strip=''
    if mode=='sub':
        f=require_file(opts.get('sub',''),scan.FORMATS)
        options['sub']=str(f)
        strip=str(f.stat().st_mtime_ns)
    if mode=='embedded':
        options['embedded']=int(opts['embedded'])
    source=path_id(meta['path'],track,lang,ch)
    sig=ALGO+'::'+source+json.dumps(options,ensure_ascii=False,sort_keys=True)+strip
    return hashlib.sha256(sig.encode()).hexdigest()[:20],options


def reaction_bins(chat):
    """Sparse anonymous per-second totals and reaction-word counts, no message data."""
    _,counts,reactions=chat
    return [[int(i),int(counts[i]),int(reactions[i])] for i in np.flatnonzero(counts)]


def restore_chat(data):
    """Old projects may only have a total. Reuse the original, unchanged local input."""
    if 'chatBins' in data or not data.get('chatcount'):return
    data['chatBins']=[]
    opts=data.get('options') or {}
    file=opts.get('chat')
    if not file or opts.get('mode')=='chapters':return
    try:
        meta=data['meta']
        # The key covers both the media and chat path and modification time.
        # Never guess which other recording a missing chat log belongs to.
        if make_key(meta,opts)[0]!=meta['id']:return
        chat=spots.read_comments(file,meta['duration'])
        if int(chat[1].sum())==data['chatcount']:data['chatBins']=reaction_bins(chat)
    except (OSError,ValueError,RuntimeError,KeyError,TypeError):
        pass  # Preview, transcript and editing remain usable without chat.


def standby_spot(duration):
    t=min(duration*.5,15.)
    return {'id':'manual0','t':round(t,3),'a':0.,'b':min(duration,30.),'title':'从这里开始剪','reason':'没有足够明确的信号，点时间轴可以自己标记。',
          'setup':'','kind':'手动','via':'手动','signals':['手动片段'],'pts':0.,'rank':1,'at':-1,'chat':0}

def review_titles(data):
    """Give signal-only peaks a readable caption when one is available nearby."""
    if data['options']['mode']=='chapters':return
    repeated=re.compile(r'(.)\1{4,}|(.{2,6})\2{2,}|(?:你妈|他妈的|我操|我艹|卧槽)')
    for x in data['markers']:
        if x.get('via')!='信号' or not data['lines']:continue
        options=[]
        for a,b,text,*_ in data['lines']:
            if b<x['a']:continue
            if a>x['b']:break
            if repeated.search(text) or spots.PRIVACY.search(text) or spots.PROMO.search(text):continue
            title=spots.display_title(text)
            plain=spots.text_norm(title)
            if len(plain)<5 or len(set(plain))<4 or spots.FILLER.fullmatch(plain):continue
            score=(1.4*int('？' in title or '?' in title)+min(13,len(set(plain)))*.27
                   +.9*int(bool(spots.TWIST.search(title)))-.25*abs(x['t']-(a+b)*.5))
            options.append((score,title))
        if options:x['title']=max(options)[1]
        elif repeated.search(x['title']):x['title']='，'.join(x.get('signals',[])[:2]) or x['kind']


def make_candidates(parts,sig,fx,scene,side,chats,duration):
    maximum=min(48,max(1,math.ceil(duration/220)))
    if not parts:
        return scan.signal_lights(sig,fx,scene,side,chats,duration,maximum)
    result=spots.pick_spots(parts,sig,scene,side,chats,duration,maximum=maximum,patterns=fx)
    if len(result)<maximum or (duration>900 and maximum>5):
        aux=scan.signal_lights(sig,fx,scene,side,chats,duration,max(2,maximum//5),result,parts)
        if len(result)>=maximum and aux:
            # Reserve a few places for events that have no words.
            aux=[x for x in aux if (x['at']<0 or x['chat']>3 or x['kind']=='画面' or x['pts']>7.2)]
            aux=spots.spread_ranked(aux,max(1,maximum//10),duration,result)
            if aux: result=spots.spread_ranked(result,maximum-len(aux),duration,aux)
        result+=spots.spread_ranked(aux,max(0,maximum-len(result)),duration,result)
    for i,item in enumerate(result): item['rank']=i+1
    return result


class Store:
    def __init__(self,base):
        self.base=Path(base).resolve()
        self.projects=self.base/'项目'
        self.cache=self.base/'预览'
        self.work=self.base/'分析中'
        self.pref=self.base/'记录.json'
        for f in (self.projects,self.cache,self.work): f.mkdir(exist_ok=True,parents=True)
        for name in ('bounce.mp3','mystery.mp3'):
            src=ASSETS/name
            dst=self.cache/name
            if src.is_file() and (not dst.exists() or src.stat().st_size!=dst.stat().st_size):
                shutil.copyfile(src,dst)
        self.voice=all((ASSETS/x).is_file() for x in ['model.int8.onnx','tokens.txt','silero_vad.onnx'])
        self.open_cache={}
        self.revisions={}
        trim_cache(self.cache)

    def info(self):
        from pool import preview_cache
        from dialogue import available
        history=read_json(self.pref,{})
        recents=[]
        for key in history.get('recent',[]):
            f=self.projects/check_tag(key)
            summary=read_json(f/'摘要.json')
            if not summary: continue
            summary['exists']=Path(summary['path']).is_file()
            recents.append(summary)
        return dict(recent=recents[:25],last=history.get('last',''),voice=self.voice,
                    cache=sum(p.stat().st_size for p in self.cache.glob('*.mp4') if p.is_file())+preview_cache(self.base),
                    version='0.16.1',stems=available())

    def remember(self,key):
        with LOCK:
            history=read_json(self.pref,{})
            history['last']=key
            history['recent']=([key]+[x for x in history.get('recent',[]) if x!=key])[:30]
            save_json(self.pref,history)

    def forget(self,key):
        with LOCK:
            history=read_json(self.pref,{})
            history['recent']=[x for x in history.get('recent',[]) if x!=key]
            if history.get('last')==key:history['last']=''
            save_json(self.pref,history)
        return self.info()

    def load(self,key):
        key=check_tag(key)
        with LOCK:
            if key in self.open_cache: return self.open_cache[key]
            data=read_json(self.projects/key/'分析.json')
            if not data or data['meta']['id']!=key: raise FileNotFoundError('找不到这份分析。请重新导入回放。')
            if len(self.open_cache)>2:self.open_cache.pop(next(iter(self.open_cache)))
            self.open_cache[key]=data
            return data

    def open(self,key):
        data=self.load(key)
        f=self.projects/key
        meta=data['meta']
        state=read_json(f/'编辑.json',{})
        self.remember(key)
        if 'profiles' not in data or (data['options']['mode']!='chapters' and 'tight20' not in data['profiles']):
            review_titles(data)
            data['profiles']=profiles.build_profiles(data)
        restore_chat(data)
        fullspan.attach(data)
        data['reviewRef']=reviewpage.reference(key)
        return dict(project=data,state=state,exists=Path(meta['path']).is_file())

    def save(self,key,state,rev=0):
        key=check_tag(key)
        if not (self.projects/key/'分析.json').is_file(): raise ValueError('请先导入回放。')
        if not isinstance(state,dict) or len(state.get('clips',[]))>850:
            raise ValueError('编辑数据无法保存。')
        with LOCK:
            if rev and rev<self.revisions.get(key,0): return False
            save_json(self.projects/key/'编辑.json',state)
            if rev:self.revisions[key]=rev
        return True

    def document(self,meta,options,lines,quiet,markers,sig,chatcount,warnings,job,draw=True,features=None,picture=None):
        key=check_tag(meta['id'])
        f=self.projects/key
        f.mkdir(parents=True,exist_ok=True)
        doc={'version':ALGO,'meta':meta,'options':options,'lines':lines,'quiet':quiet,
             'markers':markers,'wave':sig['amp'],'chatcount':chatcount,'warnings':warnings}
        if options.get('mode')!='chapters':
            if picture:doc['picture']=picture
            if chatcount and features:doc['chatBins']=reaction_bins(features[3])
            doc['continuity']=fullspan.measure(doc,sig,*(features or ()))
        if draw:
            self.prepare_covers(meta,markers or [standby_spot(meta['duration'])],job)
        job.check()
        summary=dict(id=key,path=meta['path'],name=meta['name'],duration=meta['duration'],
                     mode=options.get('mode'),count=len(markers),time=int(time.time()),
                     cover=markers[0].get('image','') if markers else '')
        save_json(f/'摘要.json',summary)
        save_json(f/'分析.json',doc)
        self.open_cache[key]=doc
        self.remember(key)
        return doc

    def prepare_covers(self,meta,markers,job):
        def grab(item):
            t=max(.02,item['t']+.16)
            name='still_'+meta['id']+'_'+str(int(t*1000))+'.jpg'
            try:
                thumbnail(job,meta,t,self.cache/name,352)
                if (self.cache/name).exists(): item['image']=name
            except (RuntimeError,OSError,subprocess.TimeoutExpired): pass
        with ThreadPoolExecutor(max_workers=2) as pool:
            tasks=[pool.submit(grab,x) for x in markers]
            for i,f in enumerate(as_completed(tasks)):
                job.check()
                f.result()
                job.report(.94+.056*((i+1)/len(tasks)),'生成预览图',f'{i+1} / {len(tasks)}')

    def analyze(self,job,path,opts):
        start=time.monotonic()
        meta=probe(job,path)
        key,options=make_key(meta,opts)
        if (self.projects/key/'分析.json').is_file():
            return self.open(key)
        mode=options['mode']
        if mode=='listen' and not self.voice: raise ValueError('未安装离线听写组件。请选择纯规则或导入字幕。')
        meta.update(id=key,track=options['track'])
        duration=meta['duration']
        chat=spots.read_comments(options['chat'],duration)
        lines=[]
        if mode=='sub': lines=scan.read_text_track(options['sub'],duration)
        if mode=='embedded': lines=scan.embedded_subtitles(job,meta,options['embedded'])
        if mode=='chapters' and meta.get('subtracks'):
            try:lines=scan.embedded_subtitles(job,meta,meta['subtracks'][0]['stream'])
            except (RuntimeError,ValueError):pass
        cache=self.work/key
        cache.mkdir(parents=True,exist_ok=True)
        estimate=duration*(32000*bool(meta['tracks'])+9216*options['motion'])+1024*1024*65
        if shutil.disk_usage(cache).free<estimate:
            raise OSError(f'分析需要约 {estimate/1024**3:.1f} GB 可用空间，请先清理预览。')
        pcm_path=cache/'source.pcm'
        frames_path=cache/'frames.gray'
        if mode=='chapters':
            pcm=None
            try:
                if meta['tracks']:
                    extract_sound(job,meta,pcm_path,lambda v:job.report(v*.87,'读取交接视频','保留原始章节和时间码'))
                    pcm=np.memmap(pcm_path,dtype='<i2',mode='r')
                sg=spots.signal_features(pcm,duration)
                selected=meta['handoff']['items']+meta['handoff'].get('lamps',[])
                q=scan.quiet_spans(sg,scan.from_lines(lines))
                self.document(meta,options,lines,q,selected,sg,0,[],job)
            finally:
                del pcm
                try:pcm_path.unlink(missing_ok=True)
                except OSError:pass
            try:cache.rmdir()
            except OSError:pass
            job.report(1,'已恢复章节',f"{len(meta['handoff']['items'])} 章 · {len(selected)} 处看点")
            return self.open(key)
        failed_picture=[]
        weights=[.12,.30,.10,.10,.30] if mode=='listen' else [.22,.49,.21,0.,0.]
        if not options['motion']:
            w=weights[1];weights[1]=0.
            weights[4 if mode=='listen' else 0]+=w
        if not meta['tracks']:
            weights=[0.,.92,0.,0.,0.]
        done=[0.]*len(weights)
        lock=threading.Lock()
        def tick(index,v,title,detail=''):
            job.check()
            with lock:
                done[index]=v
                if index==1 and done[4]<1 and mode=='listen' and 0<done[4]<1:
                    title='听写与画面分析'
                    detail=f'语音 {round(done[4]*100)}%   ·   画面 {round(done[1]*100)}%'
                elif index==1 and done[0]<1 and meta['tracks']:
                    title='读取音轨与画面'
                    detail=f'音轨 {round(done[0]*100)}%   ·   画面 {round(done[1]*100)}%'
                job.report(.008+sum(a*b for a,b in zip(done,weights)),title,detail)
        def video():
            if not options['motion']: return
            try:
                extract_picture(job,meta,frames_path,lambda v:tick(1,v,'扫描画面变化',f'{round(v*100)}%'))
            except (RuntimeError, OSError,subprocess.TimeoutExpired):
                failed_picture.append('画面采样不可用，已依据其他线索标记。')
                if not meta['tracks'] and not lines:raise
            tick(1,1,'画面分析完成')
        job.report(.005,'读取回放',meta['name'])
        rows=[]
        signal=None
        frames=None
        with ThreadPoolExecutor(max_workers=1) as pool:
            video_future=pool.submit(video)
            try:
                if meta['tracks']:
                    extract_sound(job,meta,pcm_path,lambda v:tick(0,v,'读取声音',timecode(v*duration)+' / '+timecode(duration)))
                    signal=np.memmap(pcm_path,dtype='<i2',mode='r')
                sig=spots.signal_features(signal,duration)
                fx=scan.audio_patterns(signal,sig,lambda v:tick(2,v,'寻找语气和节奏变化'),job.check)
                if mode=='listen':
                    import voice
                    intervals=read_json(cache/'intervals.json')
                    if intervals is None:
                        intervals=voice.segments(signal,ASSETS,lambda v,c:tick(3,v,'分辨人声与停顿',f'找到 {c} 段人声'),job.check)
                        save_json(cache/'intervals.json',intervals)
                    tick(3,1,'准备离线听写')
                    rows=voice.transcribe(signal,intervals,ASSETS,cache/'transcript.jsonl',
                      lambda v,i,total:tick(4,v,'生成本地字幕',f'{i} / {total} 段   ·   {timecode(v*duration)}'),job.check,options['lang'])
                    tick(4,1,'听写完成')
                    parts=words.sentences(rows)
                    lines=words.captions(parts)
                else: parts=scan.from_lines(lines)
                job.check()
                if not video_future.done():
                    tick(1,done[1],'扫描画面变化',f'{round(done[1]*100)}%')
                video_future.result()
                if frames_path.exists() and frames_path.stat().st_size>=9216:
                    frames=np.memmap(frames_path,dtype=np.uint8,mode='r').reshape((-1,72,128))
                if options['motion'] and frames is None and not failed_picture:failed_picture.append('没有读取到足够的画面变化。')
                picture={}
                scene,side=spots.scene_features(frames,len(sig['voice']),picture)
                if mode=='listen' and not lines: failed_picture.append('没有识别到可用台词，已保留声音和画面线索。')
                job.report(.933,'比较整场连续时段','覆盖 00:00:00 至 '+timecode(duration))
                markers=make_candidates(parts,sig,fx,scene,side,chat,duration)
                quiet=scan.quiet_spans(sig,rows or parts)
                doc=self.document(meta,options,lines,quiet,markers,sig,int(chat[1].sum()),failed_picture,job,features=(fx,scene,side,chat,parts),picture=picture)
            except BaseException:
                job.abort()
                raise
            finally:
                if signal is not None: del signal
                if frames is not None: del frames
        # Successful scans only retain the compact project. Cancelled scans can resume.
        for name in ['frames.gray','source.pcm','intervals.json','transcript.jsonl']:
            try: (cache/name).unlink(missing_ok=True)
            except OSError: pass
        try: cache.rmdir()
        except OSError: pass
        job.report(1.,'已经点亮',f'{len(doc["markers"])} 处候选')
        return self.open(key)
