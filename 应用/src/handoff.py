"""One portable, chaptered MP4. No project path or unselected transcript in the file."""
import base64
import os
import json
import math
import shutil
import tempfile
import re
from pathlib import Path
from media import input_args,probe,audioref,SAFE_PROTOCOLS,safe_name,timecode,clamp_time
from cut import write_srt,geometry,plan

FPS=30
VERSION='DD1.'
STAGES={'rough30':'初剪','rough20':'初剪','fine10':'细切','auto':'自选','received':'交接','continuous':'连续选段','scan':'全场速看'}
def units(t):return int(math.floor(float(t)*FPS+.500001))
def ms(t):return int(round(float(t)*1000))

def esc(s):
    body=re.sub(r'[\r\n\x00-\x1f]+',' ',s)
    return re.sub(r'([\\#=;])',r'\\\1',body)

def short(s,n=42):
    return re.sub(r'[\x00-\x1f]+',' ',str(s)).strip()[:n]

def restore_listing(info,duration):
    """Validate the embedded chapter table; accept no commands, filenames, or file references."""
    encoded=info.get('format',{}).get('tags',{}).get('dd_review','')
    if not encoded.startswith(VERSION) or len(encoded)>95000:return None
    try:
        data=json.loads(base64.b64decode(encoded[len(VERSION):],altchars=b'-_',validate=True).decode('utf8'))
        chapters=info.get('chapters',[])
        stage,items=data['stage'],data['items']
        if stage not in STAGES or not 1<=len(items)==len(chapters)<=150:return None
        rows=[];end=0
        for j,(ch,item) in enumerate(zip(chapters,items),1):
            frames,orig,peak,core_a,core_b,points,kind,name=item
            if any(type(n)!=int for n in (frames,orig,peak,core_a,core_b,points)):return None
            if not ((7 if stage=='continuous' else 10)<=frames<=10802 and 0<=orig<=86400000 and 0<=peak<=ms(frames/FPS)+1):return None
            a=round(end/FPS,3);end+=frames;b=round(end/FPS,3)
            if abs(float(ch['start_time'])-a)>.04 or abs(float(ch['end_time'])-b)>.041:return None
            t=round(min(b-.01,a+peak/1000),3)
            core0=round(max(a,min(t,a+core_a/1000)),3)
            core1=round(min(b,max(t,a+core_b/1000)),3)
            if core1-core0<.42:core0,core1=a,b
            name=short(name,64) or f'第 {j} 段'
            rows.append(dict(id=f'c{j:03}',a=a,b=b,t=t,title=name,kind=short(kind,8) or '交接',setup='',
                reason=name,signals=['原片章节','可继续剪辑'],pts=max(0,min(30,points/100)),via='章节',
                rank=j,chat=0,at=-1,origin=orig/1000,core=[core0,core1]))
        if abs(end/FPS-duration)>.12:return None
        # Optional secondary lamps live outside the DD1 item tuple. Older
        # readers can ignore this table and still recover every chapter.
        secondary=[]
        cues=data.get('lamps',[])
        if not isinstance(cues,list) or len(cues)>150:return None
        for j,(chapter,peak,left,right,points,kind,title) in enumerate(cues,1):
            if any(type(x)!=int for x in (chapter,peak,left,right,points)):return None
            if not 0<=chapter<len(rows) or not isinstance(kind,str) or not isinstance(title,str):return None
            parent=rows[chapter];a=parent['a'];b=parent['b']
            if not 0<=left<=peak<=right<=ms(b-a)+2:return None
            t=round(min(b-.01,a+peak/1000),3)
            lo=round(max(a,min(t,a+left/1000)),3)
            hi=round(min(b,max(t,a+right/1000)),3)
            if hi-lo<.42:continue
            key=f's{j:03}'
            parent.setdefault('members',[parent['id']]).append(key)
            label=short(title,42) or '段内看点'
            secondary.append(dict(id=key,subOf=parent['id'],a=lo,b=hi,t=t,title=label,
                core=[lo,hi],kind=short(kind,8) or '交接',setup='',reason=label,
                signals=['段内看点','可继续剪辑'],pts=max(0,min(30,points/100)),via='章节',
                rank=len(rows)+j,chat=0,at=-1,origin=round(parent['origin']+lo-a,3)))
        return {'stage':stage,'items':rows,'lamps':secondary}
    except (KeyError,IndexError,ValueError,AttributeError,UnicodeError,OverflowError,TypeError,RecursionError):
        return None

def outline(project,clips):
    """Round on one accumulated frame clock, keeping each approved range independent."""
    meta=project['meta']
    source={m['id']:m for m in project['markers']}
    rows=[]
    captions=[]
    written=0.;clock=0
    for c in sorted(clips,key=lambda x:(float(x['a']),str(x.get('id','')))):
        a=clamp_time(c['a'],meta['duration']);b=clamp_time(c['b'],meta['duration'])
        if b-a<.44 or b-a>360.01:raise ValueError('交接的每个片段应在半秒到六分钟内。')
        orig=source.get(c.get('id'),c)
        duration=b-a
        old=clock
        written+=duration
        clock=units(written);frames=clock-old
        fsecs=frames/FPS
        t=min(max(float(orig.get('t',a)),a),a+fsecs-.01)
        base=float(orig.get('origin',orig.get('a',a)))+a-float(orig.get('a',a))
        core0,core1=orig.get('core',[orig.get('a',a),orig.get('b',b)])
        core0=max(0,min(fsecs,core0-a))
        core1=max(core0,min(fsecs,core1-a))
        title=short(c.get('title',orig.get('title','')),42) or f'标记 {len(rows)+1}'
        info=[frames,ms(max(0.,base)),ms(t-a),ms(core0),ms(core1),round(100*float(orig.get('pts',0))),short(orig.get('kind','高光'),8),title]
        lamps=[]
        for uid in dict.fromkeys(c.get('members') or orig.get('members') or []):
            m=source.get(uid)
            if not m or uid==orig.get('id') or not a<=m['t']<b:continue
            lo,hi=m.get('core',[m['a'],m['b']])
            peak=max(0,min(m['t']-a,fsecs-.01))
            lo=max(0,min(peak,lo-a));hi=min(fsecs,max(peak,hi-a))
            if hi-lo<.42:continue
            name=(c.get('chapterNames') or {}).get(uid,m.get('title',''))
            lamps.append([ms(peak),ms(lo),ms(hi),round(100*float(m.get('pts',0))),short(m.get('kind',''),8),short(name,42)])
        rows.append(dict(a=a,b=b,n=frames,offset=old,meta=info,title=title,lamps=lamps))
        # Carry text corrections but do not bake captions, music, crops or later cuts into the handoff.
        inputs={k:c[k] for k in ('edits','timing','extra') if c.get(k)}
        data=plan(meta,dict(a=a,b=b,t=t,**inputs),project['lines'],{},())
        for s,e,txt,*_ in data['lines']:
            start=max(s,0.)
            stop=min(fsecs,e)
            if stop-start>=.069:
                captions.append([round(old/FPS+start,3),round(old/FPS+stop,3),txt])
    if not rows:raise ValueError('至少保留一段后再交接。')
    if clock>60*90*FPS:raise ValueError('本次交接超过 90 分钟，请减少片段。')
    return rows,captions,clock

def metadata(rows,stage):
    payload=dict(stage=stage,items=[row['meta'] for row in rows])
    lights=[[i,*x] for i,row in enumerate(rows) for x in row.get('lamps',[])]
    if lights:payload['lamps']=lights
    pack=json.dumps(payload,ensure_ascii=False,separators=(',',':')).encode()
    code=VERSION+base64.urlsafe_b64encode(pack).decode()
    text=[';FFMETADATA1',f'title=点灯 · {STAGES[stage]} · {len(rows)} 个章节','dd_review='+code]
    for i,row in enumerate(rows,1):
        source=timecode(row['meta'][1]/1000)
        name=esc(f'{i:02}  {row["title"]}  ·  {source}')
        text+=['[CHAPTER]',f'TIMEBASE=1/{FPS}',f"START={row['offset']}",f"END={row['offset']+row['n']}",'title='+name]
    return '\n'.join(text)+'\n'

def render_one(job,meta,span,wh,dest,notify,quick=False):
    dur=span['n']/FPS
    w,h=wh
    # Exact video frame and PCM sample counts keep chapter ticks in sync even after many edits.
    vf=f"setpts=PTS-STARTPTS,fps={FPS},tpad=stop_mode=clone:stop_duration=0.4,trim=end_frame={span['n']},scale={w}:{h}:flags=bicubic,setsar=1,format=yuv420p"
    args=[*input_args(meta,span['a'],span['b']),'-map',f"0:{meta['vindex']}",'-dn','-sn','-vf',vf]
    if meta['tracks']:
        af=f"aresample=48000:async=1:first_pts=0,apad,atrim=end_sample={span['n']*1600},asetpts=PTS-STARTPTS,afade=t=in:d=0.009,afade=t=out:st={dur-.015:.7f}:d=0.014"
        args+=['-map',f'0:{audioref(meta)}','-af',af,'-ar',48000,'-ac',2,'-c:a','pcm_s16le']
    args+=['-map_metadata',-1,'-map_chapters',-1,'-c:v','libx264','-preset','veryfast','-threads',min(8,max(2,(os.cpu_count() or 6)//2)),
           '-crf',20 if quick else 18,'-r',FPS,'-g',60,'-video_track_timescale',30000,'-pix_fmt','yuv420p',dest]
    job.run(args,seconds=dur,timeout=max(140,dur*12),progress=notify)

def scratch_for(destination,needed):
    """Only stage on another fixed local drive when the chosen folder is tight."""
    free=shutil.disk_usage(destination).free
    if free>=needed:return destination
    if free>=(needed-120*1024**2)/2.6+96*1024**2:
        try:
            scratch=Path(tempfile.gettempdir()).resolve()
            if os.name=='nt' and scratch.drive!=destination.drive and not str(scratch).startswith('\\\\'):
                import ctypes
                if (ctypes.windll.kernel32.GetDriveTypeW(str(scratch.anchor))==3 and
                        shutil.disk_usage(scratch).free>=needed+256*1024**2):
                    return scratch
        except (OSError,AttributeError):pass
    raise OSError(f'本次导出预计需要约 {needed/1024**3:.1f} GB 可用空间，请换个位置。')


def publish_video(job,source,path,copy=False):
    """Only a complete, verified file becomes visible at the final path."""
    job.check()
    if path.exists():raise FileExistsError('交接文件已存在。')
    if not copy:
        source.rename(path)
        return
    size=source.stat().st_size
    if shutil.disk_usage(path.parent).free<size+48*1024**2:
        raise OSError(f'成片需要 {size/1024**2:.0f} MB，目标磁盘空间不足。请换一个位置。')
    with tempfile.TemporaryDirectory(dir=path.parent,prefix='.saving_') as tmp:
        partial=Path(tmp)/'complete.mp4'
        with source.open('rb') as src,partial.open('xb') as dest:
            while True:
                job.check()
                data=src.read(4*1024**2)
                if not data:break
                dest.write(data)
                job.report(.995+.004*min(1.,src.tell()/max(size,1)),'正在保存交接视频')
        if partial.stat().st_size!=size:raise OSError('拷贝视频没有完成，请检查磁盘空间。')
        job.check()
        if path.exists():raise FileExistsError('交接文件已存在。')
        partial.rename(path)


def export_handoff(job,project,clips,settings,destination):
    meta=project['meta']
    if settings.get('profile') in ('span20','span30','span10','inside10'):
        return export_continuous(job,project,clips,settings,destination)
    stage=settings.get('profile','rough20')
    if stage not in STAGES:stage='received'
    rows,lines,total=outline(project,clips)
    if settings.get('soft') is False:lines=[]
    duration=total/FPS
    wh=geometry(meta,settings,False)
    filename=f'点灯_{STAGES[stage]}_{len(rows)}章.mp4'
    path=destination/filename
    companion=None
    if stage=='scan' and settings.get('reviewPage') is True:
        from reviewpage import render
        companion=render(meta['id'],filename,clips,rows,lines,FPS)
    sheet=path.with_suffix('.html')
    if path.exists() or (companion and sheet.exists()):raise FileExistsError('交接文件已存在。')
    needed=int(duration*(.50 if wh[1]<=720 else 1.15)*1024**2*2.6)+120*1024**2
    scratch=scratch_for(destination,needed)
    if scratch!=destination:
        job.report(0,'工作空间不足，使用本机临时目录合并','完成后只在选定位置保留交接视频。')
    with tempfile.TemporaryDirectory(dir=scratch,prefix='.review_') as tmp:
        folder=Path(tmp)
        (folder/'chapters.txt').write_text(metadata(rows,stage),encoding='utf8')
        text=['ffconcat version 1.0']
        if lines:write_srt(folder/'captions.srt',lines)
        for i,row in enumerate(rows,1):
            job.check()
            name=f'c{i:03d}.mov'
            progress=lambda v:job.report(.93*(row['offset']+v*row['n'])/total,f'{STAGES[stage]} · {i} / {len(rows)}',row['title'])
            progress(0.)
            render_one(job,meta,row,wh,folder/name,progress,wh[1]<=720)
            text.extend([f'file {name}',f"duration {row['n']/FPS:.9f}"])
        (folder/'media.ffconcat').write_text('\n'.join(text)+'\n',encoding='ascii')
        args=[*SAFE_PROTOCOLS,'-f','concat','-safe','1','-i','media.ffconcat',*SAFE_PROTOCOLS,'-f','ffmetadata','-i','chapters.txt']
        if lines:args+=[*SAFE_PROTOCOLS,'-f','srt','-i','captions.srt']
        args+=['-map','0:v:0','-map','0:a:0?','-map_metadata','1','-map_chapters','1','-c:v','copy','-video_track_timescale',30000]
        if meta['tracks']:args+=['-c:a','aac','-ar',48000,'-b:a','192k']
        if lines:args+=['-map','2:s:0','-c:s','mov_text','-metadata:s:s:0','language=zho','-metadata:s:s:0','handler_name=点灯字幕','-disposition:s:0','0']
        args+=['-movflags','+faststart+use_metadata_tags','joined.mp4']
        job.report(.93,'写入可跳转章节','正在合并标记片段')
        job.run(args,cwd=folder,progress=lambda v:job.report(.93+.065*v,'写入可跳转章节','字幕和原片位置会随视频保留'),seconds=duration,timeout=max(160,duration*.6))
        job.check()
        result=probe(job,folder/'joined.mp4')
        if (result['width'],result['height'])!=wh or abs(result['duration']-duration)>.09 or bool(result['tracks'])!=bool(meta['tracks']):
            raise ValueError('交接文件的画面、声音或时长与片段不符，请重试。')
        if (not result.get('handoff') or len(result['handoff']['items'])!=len(rows)
                or len(result['handoff'].get('lamps',[]))!=sum(len(r['lamps']) for r in rows)
                or (lines and not result['subtracks'])):
            raise ValueError('没有通过章节与字幕检查，未写出交接文件。')
        job.check()
        if companion:
            with tempfile.TemporaryDirectory(dir=destination,prefix='.sheet_') as staging:
                page=Path(staging)/'review.html'
                page.write_text(companion,encoding='utf8',newline='\n')
                publish_video(job,folder/'joined.mp4',path,scratch!=destination)
                page.rename(sheet)
        else:
            publish_video(job,folder/'joined.mp4',path,scratch!=destination)
    job.report(1,'交接视频已完成')
    return [str(path)]+([str(sheet)] if companion else [])

def chapter_rows(project,clip,data):
    """Navigation only. Never feed these boundaries back into FFmpeg's source input."""
    from fullspan import landmarks
    a,b=data['a'],data['b']
    total=units(data['duration'])
    chapters=[[0,None]]
    for m in landmarks(project,a,b,clip):
        peak=min(total-1,max(0,units(m['t']-a)))
        lead=units(max(0.,min(m['t']-a,max(m['a']-a,m['t']-a-28.))))
        last,prev=chapters[-1]
        if prev:lead=max(lead,units(prev['t']-a)+FPS*3)
        if lead-last<18*FPS or total-lead<17*FPS or lead>peak:
            if not prev or m.get('pts',0)>prev.get('pts',0):chapters[-1][1]=m
        else:chapters.append([lead,m])
    # A long interval with few events gets extra seek points, for round trips to the short editor.
    expanded=[]
    for i,(start,mark) in enumerate(chapters):
        end=chapters[i+1][0] if i+1<len(chapters) else total
        blocks=math.ceil((end-start)/(300*FPS))
        for j in range(blocks):
            base=start+round((end-start)*j/blocks)
            limit=start+round((end-start)*(j+1)/blocks)
            if mark and base<=min(total-1,units(mark['t']-a))<limit:expanded.append((base,limit,mark))
            else:expanded.append((base,limit,None))
    rows=[]
    for i,(start,end,m) in enumerate(expanded):
        origin=a+start/FPS;n=end-start
        if m:
            title=short(m['title']);kind=short(m.get('kind','看点'),8)
            peak=max(0.,min((n-1)/FPS,m['t']-origin))
            left=max(0.,m['a']-origin);right=min(n/FPS,m['b']-origin)
        else:
            title=short(clip.get('intro') or '选段开始') if not i else '继续观看 · '+timecode(start/FPS)
            kind='连续';peak=left=0.;right=n/FPS
        info=[n,ms(origin),ms(peak),ms(left),ms(right),round(100*float((m or {}).get('pts',0))),kind,title]
        rows.append(dict(a=origin,b=origin+n/FPS,n=n,offset=start,title=title,meta=info))
    return rows

def export_continuous(job,project,clips,settings,destination):
    """One seek, one encode, no concatenation, silence deletion or inter-chapter fades."""
    import fullspan
    from cut import write_markers
    if len(clips)!=1:raise ValueError('连续选段每次只导出一段。')
    clip=clips[0];meta=project['meta']
    data=plan(meta,clip,project['lines'],{},continuous=True)
    extra=120 if clip.get('free') is True else 0
    if data['duration']>fullspan.LENGTHS[settings['profile']]+extra+.001:raise ValueError('选段超出所选时长和手动留边。')
    a,b=data['a'],data['b'];total=units(data['duration']);duration=total/FPS
    rows=chapter_rows(project,clip,data)
    lines=[[s,min(e,duration),text] for s,e,text,*_ in data['lines'] if min(e,duration)-s>=.05]
    burn=bool(lines and settings.get('burn') is True)
    if settings.get('soft') is False and not burn:lines=[]
    w,h=geometry(meta,settings,False)
    title='点灯_连续选段_'+timecode(a,'exact').replace(':','-')+'至'+timecode(b,'exact').replace(':','-')
    if burn:title+='_画面字幕'
    path=destination/(title+'.mp4')
    if path.exists():raise FileExistsError('交接文件已存在。')
    needed=int(duration*max(.4,1.1*w*h/2073600)*1024**2)+120*1024**2
    if shutil.disk_usage(destination).free<needed:raise OSError(f'请预留约 {needed/1024**3:.1f} GB 可用空间。')
    with tempfile.TemporaryDirectory(dir=destination,prefix='.continuous_') as tmp:
        folder=Path(tmp)
        (folder/'chapters.txt').write_text(metadata(rows,'continuous'),encoding='utf8')
        args=[*input_args(meta,a,b),*SAFE_PROTOCOLS,'-f','ffmetadata','-i','chapters.txt']
        if lines:
            write_srt(folder/'captions.srt',lines)
            if not burn:args+=[*SAFE_PROTOCOLS,'-f','srt','-i','captions.srt']
        vf=f"setpts=PTS-STARTPTS,fps={FPS},tpad=stop_mode=clone:stop_duration=0.4,trim=end_frame={total},scale={w}:{h}:flags=bicubic,setsar=1,format=yuv420p"
        if burn:
            from board_render import Render
            given=settings.get('captionStyle') or {}
            style=dict(start=0,len=total,**{k:given[k] for k in ('color','edge','box','stroke','bold','shadow','size','x','y') if k in given})
            # Keep literal timings for the sidecar. Round the burned overlay to
            # the first frame at or after each cue time, just like preview playback.
            ceil=lambda t:math.ceil(t*FPS-.00001)/FPS
            entries=((0,style,ceil(s),ceil(e),txt) for s,e,txt in lines if ceil(s)<ceil(e))
            if not Render.write_subtitle_file(folder,w,h,FPS,0,entries):
                raise ValueError('没有可压入画面的字幕，请先检查时间范围。')
            vf+=',ass=filename=board.ass'
        args+=['-map',f"0:{meta['vindex']}",'-vf',vf,'-c:v','libx264','-pix_fmt','yuv420p','-crf',18 if h>720 else 20,
               '-preset','veryfast','-threads',min(8,max(2,(os.cpu_count() or 6)//2)),'-g',60,'-r',FPS,'-video_track_timescale',30000]
        if meta['tracks']:
            af=f'aresample=48000:async=1:first_pts=0,apad,atrim=end_sample={total*1600},asetpts=N/SR/TB'
            args+=['-map',f'0:{audioref(meta)}','-af',af,'-ar',48000,'-ac',2,'-c:a','aac','-b:a','224k']
        if lines and not burn:
            args+=['-map','2:s:0','-c:s','mov_text','-metadata:s:s:0','language=zho','-metadata:s:s:0','handler_name=点灯字幕','-disposition:s:0','0']
        args+=['-map_metadata','1','-map_chapters','1','-movflags','+faststart+use_metadata_tags','result.mp4']
        progress=lambda v:job.report(.985*v,'导出一段连续原片',timecode(a,'exact')+' → '+timecode(b,'exact'))
        progress(0.)
        job.run(args,cwd=folder,progress=progress,seconds=duration,timeout=max(180,duration*17))
        job.check()
        result=probe(job,folder/'result.mp4')
        restored=result.get('handoff') or {}
        if ((result['width'],result['height'])!=(w,h) or abs(result['duration']-duration)>.09 or
            bool(result['tracks'])!=bool(meta['tracks']) or bool(lines and not burn)!=bool(result['subtracks']) or
            restored.get('stage')!='continuous' or len(restored['items'])!=len(rows)):
            raise ValueError('连续导出的画面、声音、时长或章节未通过校验。')
        if any(abs(x['origin']-x['a']-a)>.0012 for x in restored['items']):
            raise ValueError('原片时间码不连续，文件未交付。')
        write_markers(folder/'range.csv',[dict(clip,origin=a,originAnchor=a,a=a,b=b,t=a+data['marker'],kind='连续选段')])
        job.check()
        paths=[path]
        (folder/'result.mp4').rename(path)
        if lines:
            (folder/'captions.srt').rename(path.with_suffix('.srt'))
            paths.append(path.with_suffix('.srt'))
        (folder/'range.csv').rename(destination/'原片范围.csv')
        paths.append(destination/'原片范围.csv')
    job.report(1,'已导出一段连续原片',f'{len(rows)} 个跳转章节')
    return [str(x) for x in paths]
