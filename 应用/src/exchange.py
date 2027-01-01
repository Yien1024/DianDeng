"""One export for media-first editors and XML-based workstations. No editor needs to be installed."""
from pathlib import Path
import math,shutil,time,tempfile,re,os,wave
import cut,board_render as br
import exchange_formats as fmt
from media import SAFE_PROTOCOLS,FFPROBE,safe_name,timecode,input_args,audioref,music_track
from composite import Composition,uses_composition

def frame(t,fps):return int(math.floor(t*fps+.500001))
def stamp(t):return f'{t:.9f}'
def clean_name(title):
    return re.sub(r'[\u202a-\u202e\u2066-\u2069%#;]','_',safe_name(fmt.label(title),34)).strip(' .') or '片段'

def options(d):
    if d.get('origin') not in ('review','precision','board') or d.get('target','any') not in fmt.APPS:raise ValueError('接剪来源或目标不可用。')
    if d.get('captions','srt') not in ('srt','burn','off'):raise ValueError('字幕选项不可用。')
    if d.get('split','cuts') not in ('cuts','marks','one','stories'):raise ValueError('请选择拆分方式。')
    if d.get('height',1080) not in (720,1080,1440,2160):raise ValueError('请选择导出分辨率。')
    return {**d,'height':int(d.get('height',1080)),'burn':d.get('captions')=='burn',
        'target':d.get('target','any'),'crf':int(cut.number(d.get('crf'),18,14,23)),'solo':False}

def project_plan(store,q):
    review=q['origin']=='review';proj=store.load(q['key']);meta=proj['meta']
    fps=60 if q.get('fps')==60 and meta.get('fps',30)>48 else 30
    raw=review or not q.get('edited',True)
    w,h=cut.geometry(meta,dict(pixels=q['height']),False)
    clips=q['clips']
    if not 1<=len(clips)<=150:raise ValueError('请选中 1 至 150 个片段。')
    continuous=review and len(clips)==1 and clips[0].get('continuous') is True
    if review:clips=sorted(clips,key=lambda c:(float(c['a']),str(c.get('id',''))))
    elapsed=0.;at=0;parts=[];lines=[];marks=[];groups=[]
    source={x['id']:x for x in proj.get('markers',[])}
    for i,clip in enumerate(clips,1):
        if review:
            clip={k:v for k,v in clip.items() if k in ('id','title','a','b','t','edits','timing','extra','members','chapterNames','pins')}
        s=dict(q.get('settings',{}))
        s.update(clip.get('settings') or {})
        if review:s={}
        s.update(pixels=q['height'],captions=q['burn'],smooth=fps==60)
        data=cut.plan(meta,clip,proj['lines'],s,proj.get('quiet',[]),continuous=continuous)
        title=fmt.label(clip.get('title') or '片段 '+str(i))
        base=at;pieces=[];src=source.get(clip.get('id'),{});duration=0.
        shift=src['origin']-src['a'] if 'origin' in src else 0.
        for j,(a,b) in enumerate(data['ranges'],1):
            elapsed+=b-a
            duration+=b-a
            stop=frame(elapsed,fps) if raw else base+frame(duration,fps)
            if stop<=at:raise ValueError('剪点之间不足一帧。')
            pieces.append(dict(at=at,frames=stop-at,src=[a,b],source=[round(a+shift,5),round(b+shift,5)]))
            at=stop
        if not pieces:raise ValueError('片段里没有保留的画面。')
        n=at-base
        if not review and q.get('split')=='stories' and not raw:
            pieces=[dict(at=base,frames=n,source=pieces[0]['source'] if len(pieces)==1 else None,src=None)]
        for j,p in enumerate(pieces,1):
            p.update(title=title if len(pieces)==1 else f'{title} · {j:02}',partOf=i-1)
            parts.append(p)
        before=len(marks)
        if continuous or review and clip.get('members'):
            import fullspan
            marks.extend(dict(at=base+max(0,min(n-1,frame(m['t']-data['a'],fps))),title=m['title'])
                         for m in fullspan.landmarks(proj,data['a'],data['b'],clip))
        if before==len(marks):marks.append(dict(at=base+max(0,min(n-1,frame(data['marker'],fps))),title=title))
        lines.extend([base/fps+a,min(at/fps,base/fps+b),text] for a,b,text,*_ in data['lines'])
        groups.append(dict(clip=clip,settings=s,data=data,at=base,frames=n,pieces=pieces,shift=shift))
    return dict(title=parts[0]['title'] if len(clips)==1 else ('直播初剪' if review else '精切合集'),
        fps=fps,parts=parts,lines=lines,marks=marks,frames=at,groups=groups,raw=raw,meta=meta,
        width=w,height=h,source=proj,picture=True,stems=False)

def board_plan(job,store,q,tmp):
    r=br.Render(job,store,q,tmp)
    if not (r.has_image or r.has_sound):raise ValueError('所选范围没有画面或录音。')
    primary=r.tracks_of('video')[::-1] if r.has_image else []
    if not any(r.track_items(t['id']) for t in primary):primary=r.tracks_of('audio')
    lane=next((t for t in primary if r.track_items(t['id'])),None)
    pieces=r.track_items(lane['id']) if lane else []
    marks=sorted((dict(at=m['f']-r.lo,title=fmt.label(m.get('name','标记'))) for m in r.doc.get('markers',[]) if r.lo<=m['f']<r.hi),key=lambda m:m['at'])
    starts={0,r.frames};how=q.get('split','cuts')
    if how=='marks':
        starts.update(m['at'] for m in marks)
    elif how=='cuts':
        starts.update(c['start']-r.lo for c in pieces if r.lo<c['start']<r.hi)
        # Leading gaps belong to the first image, not a separate black file.
        if pieces and pieces[0]['start']>r.lo:starts.discard(pieces[0]['start']-r.lo)
    edges=sorted(starts);parts=[];titles={m['at']:m['title'] for m in marks}
    for a,b in zip(edges,edges[1:]):
        hits=[c for c in pieces if br.visible(c,r.lo+a,r.lo+b)]
        c=hits[-1] if hits else None
        title=titles.get(a) or (c.get('name') if c else '') or r.doc['name']
        item=dict(at=a,frames=b-a,title=fmt.label(title))
        if c and len(hits)==1 and c['start']<=r.lo+a and br.end(c)>=r.lo+b and not c.get('loop'):
            off=c.get('off',0);rate=0 if c.get('freeze') else c.get('rate',1)
            item['source']=[round(off+(r.lo+t-c['start'])*rate/r.fps,6) for t in (a,b)]
        parts.append(item)
    if not marks:marks=[dict(at=p['at'],title=p['title']) for p in parts]
    return dict(title=r.doc['name'],fps=r.fps,parts=parts,lines=[[a,b,text] for _,c,a,b,text in r.subtitles() if not c.get('graphic')],
        marks=marks,frames=r.frames,width=r.w,height=r.h,renderer=r,picture=r.has_image,raw=False,
        stems=bool(q.get('stems',True) and r.has_sound and r.has_image),
        lane=lane['name'] if lane else '')

def build(job,store,q,tmp):
    p=board_plan(job,store,q,tmp) if q['origin']=='board' else project_plan(store,q)
    if not 1<=len(p['parts'])<=fmt.LIMIT:raise ValueError('请缩小范围或按章节拆分，每次最多 6000 段。')
    if p['frames']>4*3600*p['fps']:raise ValueError('所选时间线超过四小时。')
    p['cc']=fmt.captions(p['lines'],p['frames'],p['fps']) if q.get('captions')!='off' else []
    return p

def preview(job,store,d):
    q=options(d)
    p=build(job,store,q,store.work)
    length=p['frames']/p['fps']
    return dict(count=len(p['parts']),frames=p['frames'],fps=p['fps'],subs=len(p['cc']),seconds=length,
        width=p['width'],height=p['height'],picture=p['picture'],lane=p.get('lane',''),
        stems=len(p['renderer'].buses) if p['stems'] else 0,
        sample=[[c['title'],c['frames']] for c in p['parts'][:4]])

def video_opts(q,fps):
    return ['-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-crf',q['crf'],'-g',fps,
            '-bf',0,'-r',fps,'-fps_mode','cfr','-threads',min(8,max(2,(os.cpu_count() or 6)//2)),
            '-video_track_timescale',fps*1000,'-movie_timescale','48000']
def audio_opts(frames,fps):
    total=frames*(48000//fps)
    return ['-af',f'aresample=48000:async=1:first_pts=0,apad,atrim=end_sample={total},asetpts=N/SR/TB',
        '-ar','48000','-ac','2','-c:a','aac','-profile:a','aac_low','-b:a','256k']
def movie_tail():
    return ['-map_chapters','-1','-map_metadata','-1','-sn','-dn','-movflags','+faststart']

def render_orig(job,tmp,p,q,unit,out,progress):
    fps=p['fps'];meta=p['meta'];start,stop=unit['src']
    n=unit['frames'];w=p['width'];h=p['height']
    duration=n/fps
    vf=f'setpts=PTS-STARTPTS,fps={fps},tpad=stop_mode=clone:stop_duration=0.35,trim=end_frame={n},scale={w}:{h}:flags=bicubic,setsar=1,format=yuv420p'
    if q['burn'] and p['cc']:
        a=unit['at']/fps
        local=[[max(0,t-a),min(duration,z-a),s,i] for i,(t,z,s) in enumerate(p['lines']) if t<a+duration and z>a]
        if local:
            doc=dict(marker=-10,lines=local)
            (tmp/'plain.ass').write_text(cut.make_ass(doc,{},dict(style='light',accent=False),w,h,meta),encoding='utf-8-sig')
            vf+=',ass=filename=plain.ass'
    args=[*input_args(meta,start,stop),'-map',f'0:{meta["vindex"]}','-vf',vf,*video_opts(q,fps)]
    audio=bool(meta.get('tracks'))
    if audio:args+=['-map',f'0:{audioref(meta)}',*audio_opts(n,fps)]
    else:args+=['-an']
    job.run([*args,*movie_tail(),out],cwd=tmp,seconds=duration,timeout=max(180,duration*19),progress=progress)
    return audio

def render_precise(job,store,tmp,p,q,group,progress):
    """Render once per story, forcing a random access point on every blade cut.
    PCM avoids adding a second generation of AAC delay when we split the story later."""
    cfg=group['settings'];data=group['data'];clip=group['clip'];meta=p['meta'];fps=p['fps']
    w,h=p['width'],p['height']
    (tmp/'captions.ass').write_text(cut.make_ass(data,clip,cfg,w,h,meta),encoding='utf-8-sig')
    music=music_track(cfg,store.cache)
    comp=Composition(store.base,tmp,clip,data['duration'],1+int(bool(music)),w,h) if uses_composition(clip) else None
    filters,fr=cut.graph(meta,clip,data,cfg,False,music,w,h,comp)
    if fr!=fps:raise ValueError('精切的帧率与接剪帧率不一致。')
    path=tmp/'story.mov';n=group['frames']
    filters+=f';\n[vout]tpad=stop_mode=clone:stop=3,trim=end_frame={n},settb=1/{fps},setpts=N[video]'
    audio=bool(music or meta['tracks'] or (comp and comp.audio))
    if audio:filters+=f';\n[aout]aresample=48000,apad,atrim=end_sample={n*(48000//fps)},asetpts=N/SR/TB[dialogue]'
    (tmp/'story.txt').write_text(filters,encoding='utf8')
    args=input_args(meta,data['a'],data['b'])
    if music:args+=[*SAFE_PROTOCOLS,'-stream_loop','-1','-i',music]
    if comp:args+=comp.inputs
    args+=['-/filter_complex','story.txt','-map','[video]',*video_opts(q,fps)]
    force=','.join(stamp((c['at']-group['at'])/fps) for c in group['pieces'][1:])
    if force:args+=['-force_key_frames',force]
    if audio:args+=['-map','[dialogue]','-c:a','pcm_s16le','-ac',2,'-ar',48000]
    else:args+=['-an']
    if comp:args+=['-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv']
    args+=['-map_metadata','-1','-map_chapters','-1','-sn','-dn',path]
    job.run(args,cwd=tmp,progress=progress,seconds=n/fps,timeout=max(240,n/fps*28))
    br.checked(job,path,n,fps)
    return path,audio

def render_part(r,tmp,a,b,progress):
    """Limit active inputs and preserve all global effect and animation clocks."""
    prev=r.lo,r.hi
    try:
        r.lo,r.hi=a,b
        paths=[]
        for i,(left,right) in enumerate(r.parts('video')):
            dest=tmp/f'ex_part{i}.mp4'
            r.picture(dest,left,right,progress=lambda v:progress((left-a+v*(right-left))/(b-a)))
            paths.append(dest)
        vid=tmp/'render_part.mp4'
        r.join(paths,vid,'v')
        if len(paths)>1:
            for p in paths:p.unlink(missing_ok=True)
        return vid
    finally:r.lo,r.hi=prev

def combine(job,vpath,seek,master,aseek,n,fps,out):
    """Copy video from an intra frame, and trim independent PCM to an exact sample count."""
    duration=stamp(n/fps)
    if not vpath:
        with wave.open(str(master),'rb') as inp,wave.open(str(out),'wb') as dst:
            count=n*(48000//fps)
            dst.setnchannels(2);dst.setsampwidth(2);dst.setframerate(48000)
            inp.setpos(aseek*(48000//fps))
            while count:
                job.check();take=min(count,48000*5)
                pcm=inp.readframes(take)
                if len(pcm)!=take*4:raise ValueError('导出的声音不完整。')
                dst.writeframesraw(pcm);count-=take
        return
    args=[*SAFE_PROTOCOLS,'-ss',stamp(seek/fps),'-t',duration,'-i',vpath]
    if master:
        args+=[*SAFE_PROTOCOLS,'-ss',stamp(aseek/fps),'-t',duration,'-i',master]
    args+=['-map','0:v:0','-c:v','copy','-video_track_timescale',fps*1000,'-movie_timescale',48000]
    if master:args+=['-map','1:a:0',*audio_opts(n,fps)]
    else:args+=['-an']
    job.run([*args,*movie_tail(),out],timeout=max(120,n/fps*5))

def note_rows(p,part,file):
    r=p.get('renderer')
    if r is None:
        if p['raw']:return
        g=p['groups'][part['partOf']]
        at=g['at'];pos=0.
        for a,b in g['data']['ranges']:
            pos+=b-a
            end=g['at']+frame(pos,p['fps'])
            if at>=part['at'] and end<=part['at']+part['frames']:
                yield [file,['主画面',fmt.label(g['clip'].get('title',''))],at,end,a+g['shift'],b+g['shift'],1.]
            at=end
        return
    first=r.lo+part['at'];last=first+part['frames']
    for c in r.items:
        if r.kind(c) not in ('video','audio') or not br.visible(c,first,last):continue
        left=max(first,c['start']);right=min(last,br.end(c))
        rate=0 if c.get('freeze') or c.get('still') else c.get('rate',1.)
        source=lambda f:c.get('off',0)+(f-c['start'])*rate/r.fps
        yield [file,[fmt.label(r.rows[c['track']]['name']),fmt.label(c.get('name',''))],left-r.lo,right-r.lo,source(left),source(right),rate]

def deliver(job,store,d):
    q=options(d);root=Path(d['folder']).resolve()
    if not root.is_dir() or str(root).startswith('\\\\'):raise ValueError('请选择一个本机输出目录。')
    job.report(.005,'检查分段和字幕')
    with tempfile.TemporaryDirectory(prefix='dd_x_',dir=root) as scratch:
        tmp=Path(scratch)
        out=tmp/'complete'
        (out/'Media').mkdir(parents=True)
        p=build(job,store,q,tmp)
        fps=p['fps'];frames=p['frames'];r=p.get('renderer');count=len(p['parts'])
        title=fmt.label(d.get('name') or p['title']) or '我的剪辑'
        name='点灯接剪_'+time.strftime('%Y%m%d-%H%M%S')
        folder=root/name
        for i in range(2,10000):
            if not folder.exists():break
            folder=root/(name+'_'+str(i))
        if len(str(folder))>175:raise ValueError('目录路径过长，请选择靠近磁盘根目录的文件夹。')
        meta=dict(format=fmt.FORMAT,name=title,target=q['target'],origin=q['origin'],edited=not p['raw'],
            width=p['width'],height=p['height'],fps=fps,frames=frames,picture=p['picture'],
            burn=q['burn'] and bool(p['cc']) and p['picture'],clips=[],stems=[],markers=p['marks'],notes=[])
        needed=64*1024**2+frames/fps*((1_100_000*p['width']*p['height']/2073600*fps/30) if p['picture'] else 0)
        if r and r.has_sound:needed+=frames/fps*385000*(1+(len(r.buses) if p['stems'] else 0))
        if shutil.disk_usage(root).free<needed:
            raise ValueError(f'预计需要至少 {needed/1024**3:.2f} GiB 空间，请换个输出位置。')
        low=.018
        if r:
            for c in r.items:
                if r.kind(c) in ('video','audio'):r.src(c)
            if r.has_sound:
                r.sound(p['stems'],.012,.205);low=.22
        current=-1
        for i,part in enumerate(p['parts'],1):
            job.check()
            n=part['frames'];start=part['at']
            tag=f'DD_{i:04d}'
            if not q.get('ascii',False):tag+='_'+clean_name(part['title'])
            path=out/'Media'/(tag+('.mp4' if p['picture'] else '.wav'))
            if len(str(folder/'Media'/path.name).encode('utf-16-le'))//2>240:raise ValueError('文件路径过长，请选更短的目录或使用纯编号文件名。')
            def update(v):
                job.report(low+(.945-low)*(start+n*v)/frames,f'生成可导入素材  {i} / {count}',part['title'])
            update(0)
            if r:
                src=render_part(r,tmp,r.lo+start,r.lo+start+n,update) if p['picture'] else None
                combine(job,src,0,r.master,start,n,fps,path)
                if src:src.unlink(missing_ok=True)
                audio=bool(r.master)
            elif p['raw']:audio=render_orig(job,tmp,p,q,part,path,update)
            else:
                group=p['groups'][part['partOf']]
                if current!=part['partOf']:
                    current=part['partOf']
                    src,audio=render_precise(job,store,tmp,p,q,group,lambda v:update(v*group['frames']/n*.9))
                seek=start-group['at']
                combine(job,src,seek,src if audio else None,seek,n,fps,path)
            size=fmt.check_part(job,path,n,fps,p['width'],p['height'],audio)
            meta['clips'].append(dict(file=path.name,title=part['title'],frames=n,at=start,
                source=part.get('source'),audio=audio,bytes=size,sha256=fmt.digest(job,path)))
            if len(meta['notes'])<90000:meta['notes'].extend(note_rows(p,part,path.name))
            if r or p['raw'] or part==group['pieces'][-1]:update(1)
        if p['stems']:
            (out/'Audio').mkdir()
            for i,t in enumerate(r.buses,1):
                filename=f'A{i:02}.wav' if q.get('ascii') else f'A{i:02}_'+clean_name(t['name'])+'.wav'
                path=out/'Audio'/filename
                r.stems[t['id']].replace(path)
                size=fmt.check_part(job,path,frames,fps,r.w,r.h,True)
                meta['stems'].append(dict(file=filename,title=fmt.label(t['name']),bytes=size,sha256=fmt.digest(job,path)))
        job.report(.958,'校准总字幕和分段字幕')
        meta['subCount']=len(p['cc']);meta['subFiles']=fmt.write_subs(out,p['cc'],meta)
        job.check()
        job.report(.975,'创建可编辑时间线')
        names=fmt.make_timelines(out,folder,meta,job=job)
        fmt.save_list(out,meta);fmt.readme(out,meta)
        job.check()
        out.rename(folder)
        job.report(1,'接剪包已完成',folder.name)
        return fmt.result(folder,meta,names)
