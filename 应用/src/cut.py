"""One edit plan drives the preview, subtitle sidecar and the final encode."""
from media import *
from words import unit
import textwrap


def number(x,default,low,high):
    try: y=float(x)
    except (TypeError,ValueError): return default
    return max(low,min(y,high)) if math.isfinite(y) else default


def complement(a,b,gaps):
    merged=[]
    for start,end in sorted(gaps,key=lambda span:(float(span[0]),float(span[1]))):
        s,e=max(a,float(start)),min(b,float(end))
        if e<=s+.018: continue
        if merged and s-merged[-1][1]<.10: merged[-1][1]=max(merged[-1][1],e)
        else: merged.append([s,e])
    intervals=[]
    at=a
    for start,end in merged:
        if start-at>.10: intervals.append([round(at,3),round(start,3)])
        at=end
    if b-at>.10: intervals.append([round(at,3),round(b,3)])
    return intervals


def connected_ranges(intervals):
    """Razor marks without deleted samples should be inaudible and keep one subtitle."""
    merged=[]
    for a,b in intervals:
        if merged and abs(merged[-1][1]-a)<.0004:
            merged[-1][1]=b
        else: merged.append([a,b])
    return merged


def plan(meta,clip,all_lines,settings,quiet=(),*,continuous=False):
    if continuous:
        # A rough continuous range has one source interval. Only subtitle edits carry over.
        a,b=(clamp_time(clip[k],meta['duration']) for k in ('a','b'))
        if not .25<=round(b-a,3)<=1920.001:raise ValueError('连续选段须在原片内，含手动留边最长 32 分钟。')
        clip={k:v for k,v in clip.items() if k in ('a','b','t','edits','timing','extra')}
        settings={}
    else:a,b=validate_range(meta,clip['a'],clip['b'])
    edits=clip.get('edits',{}) or {}
    timing=clip.get('timing',{}) or {}
    excluded={str(k) for k in clip.get('removed',[]) if str(k).isdigit()}
    gaps=[]
    if settings.get('trim',False):
        for q in quiet:
            if q[0]>=a+.06 and q[1]<=b-.06 and q[1]>q[0]+.15:
                gaps.append([q[0],q[1]])
    candidates=[]
    for i,line in enumerate(all_lines):
        start,end,text=line[:3]
        adjust=timing.get(str(i))
        if adjust and isinstance(adjust,list) and len(adjust)==2:
            start=clamp_time(adjust[0],meta['duration'])
            end=clamp_time(adjust[1],meta['duration'])
        if start>=b: continue
        if end<=a: continue
        if str(i) in excluded:
            before=timing.get(str(i-1),all_lines[i-1])[1] if i else a
            after=timing.get(str(i+1),all_lines[i+1])[0] if i+1<len(all_lines) else b
            gaps.append((max(start-.085,before),min(end+.085,after)))
            continue
        text=edits.get(str(i),text)
        if not isinstance(text,str): continue
        text=text.replace('\r',' ').replace('\n',' ').strip()[:144]
        if text: candidates.append((max(start,a),min(b,end),text,i))
    for q in clip.get('cuts',[])[:128]:
        if isinstance(q,list) and len(q)==2:
            gaps.append([clamp_time(q[0],b),clamp_time(q[1],b)])
    for index,item in enumerate(clip.get('extra',[])[:100]):
        if not isinstance(item,dict): continue
        x=clamp_time(item.get('a',a),b)
        y=clamp_time(item.get('b',x+2),b)
        s=str(item.get('text','')).replace('\r',' ').replace('\n',' ').strip()[:144]
        if s and y>x and y>a: candidates.append((max(a,x),y,s,-index-1))
    intervals=complement(a,b,gaps)
    # Manual blade cuts are retained for interchange and linked selection.
    if clip.get('splits'):
        updated=[]
        points=sorted({clamp_time(z,b) for z in clip['splits'][:80]})
        for left,right in intervals:
            for p in points:
                if p-left>=.1 and right-p>=.1:
                    updated.append([left,p]);left=p
            updated.append([left,right])
        intervals=updated
    if len(intervals)>80: raise ValueError('这一段切点太多，请分成两条导出。')
    duration=sum(y-x for x,y in intervals)
    if duration<(.25 if continuous else .32): raise ValueError('剩余片段过短。请保留一些原声和画面。')
    captions=[]
    at=0
    marker=0
    t=number(clip.get('t',a),a,a,b)
    for left,right in connected_ranges(intervals):
        if left<=t: marker=at+max(0,min(t,right)-left)
        for x,y,text,i in sorted(candidates):
            start,end=max(x,left),min(y,right)
            if end-start<.07: continue
            captions.append([round(at+start-left,3),round(at+end-left,3),text,i])
        at+=right-left
    # An explicit custom subtitle wins over an overlapping automatic one.
    manual=[c for c in captions if c[3]<0]
    if manual:
        captions=[c for c in captions if c[3]<0 or not any(min(c[1],m[1])-max(c[0],m[0])>.08 for m in manual)]
    captions.sort(key=lambda c:c[0])
    for i in range(1,len(captions)):
        captions[i-1][1]=min(captions[i-1][1],captions[i][0])
    return dict(a=a,b=b,ranges=intervals,duration=round(duration,3),
                lines=[x for x in captions if x[1]>x[0]+.04],marker=round(marker,3),
                reduced=max(0,round((b-a)-duration,3)))


def srt_text(lines):
    return ''.join(f"{i}\n{timecode(a,'srt')} --> {timecode(b,'srt')}\n{s}\n\n" for i,(a,b,s,*_) in enumerate(lines,1))


def ass_text(text):
    return str(text).replace('\\','＼').replace('{','｛').replace('}','｝').replace('\n',' ').replace('\r',' ').replace('\t',' ')


def wrap_sub(text,width):
    text=ass_text(text).strip()
    if unit(text)<=width: return text
    lines=[]
    while text and len(lines)<3:
        if unit(text)<=width: lines.append(text);break
        target=unit(text)/max(1,math.ceil(unit(text)/width))
        best=1
        score=-10000.
        for i in range(1,len(text)):
            n=unit(text[:i])
            if n>width+.4: break
            v=-abs(target-n)+1.7*(text[i-1] in ' ，。?？！ …、')+.95*(text[i:i+2] in ('因为','所以','就是','但是','然后','结果','没想','不是','还是','一个','今天','其实','我的'))
            if v>score: score,best=v,i
        lines.append(text[:best].strip())
        text=text[best:].strip()
        if len(lines)==2 and unit(text)>width: lines.append(text);break
    return r'\N'.join(lines)


def geometry(meta,settings,quick):
    size=540 if quick else int(number(settings.get('pixels',1080),1080,720,1080))
    ratio=meta['width']/max(meta['height'],1)
    ratio=min(4.,max(.24,ratio))
    if ratio>=1:
        h=min(size,max(2,meta['height']//2*2))
        w=max(2,2*int(round(h*ratio/2)))
        if w>size*2.4:
            w=int(size*2.4)//2*2;h=round(w/ratio/2)*2
    else:
        w=min(size,max(2,meta['width']//2*2))
        h=max(2,round(w/ratio/2)*2)
    return int(w),int(h)


def make_ass(data,clip,settings,width,height,meta):
    # Match preview text proportions, with Chinese bold and rounded outline.
    ratio=width/height
    base=min(1080/height,1920/width) if ratio>=1 else min(1080/width,1920/height)
    w,h=round(width*base),round(height*base)
    small=min(w,h)
    font_scale=number(settings.get('size',100),100,76,134)/100
    font=round(min(.077*small,.086*h)*font_scale)
    outline=max(2,round(font*.071))
    style=settings.get('style','light')
    pos=settings.get('position','safe')
    y=.18 if pos=='top' else (.905 if pos=='low' else .829)
    y=int(y*h)
    white='&H00FFFFFF'
    amber='&H0048D8FF'
    primary=amber if style=='sun' else white
    bg='&H2910141A' if style=='card' else '&H68060000'
    edge='&H38101014' if style=='card' else '&H001A1414'
    border=3 if style=='card' else 1
    stroke=round(font*.18) if border==3 else outline
    lines=['[Script Info]','ScriptType: v4.00+','WrapStyle: 2','ScaledBorderAndShadow: yes',
        'YCbCr Matrix: TV.709',f'PlayResX: {w}',f'PlayResY: {h}','','[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
        f'Style: Main,Microsoft YaHei,{font},{primary},{white},{edge},{bg},-1,0,0,0,100,100,1,0,{border},{stroke},{0 if border==3 else 2},5,0,0,0,1',
        '','[Events]','Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text']
    prefix=r'{\an5\pos('+str(w//2)+','+str(y)+')}'
    if settings.get('captions',True):
        for a,b,txt,line_id in data['lines']:
            width_chars=max(7,math.floor(w*.87/font*1.08))
            # Long edits shrink gradually. Keep the text authored by the editor.
            scale=min(1,2.5*width_chars/max(1,unit(txt)))
            cmd=prefix
            if scale<1:
                cmd+=r'{\fs'+str(round(font*scale))+'}'
            emph=(str(line_id) in {str(x) for x in clip.get('highlight',[])} or settings.get('accent',True) and a-.075<=data['marker']<b-.075)
            if style=='light' and emph:
                cmd+=r'{\1c&H54DDFF&}'
            if style=='pop' and emph:
                cmd+=r'{\fscx93\fscy93\t(0,95,\fscx104\fscy104)\t(95,155,\fscx100\fscy100)}'
                if emph: cmd+=r'{\1c&H54DDFF&\fscx102\fscy102\t(0,86,\fscx112\fscy112)\t(86,172,\fscx106\fscy106)}'
            text=wrap_sub(txt,math.floor(width_chars/scale))
            lines.append(f"Dialogue: 0,{timecode(a,'ass')},{timecode(b,'ass')},Main,,0,0,0,,{cmd}{text}")
    return '\n'.join(lines)+'\n'


def select_video(data,fps):
    # Each transition is rounded on the cumulative output clock. A long string
    # of removals can otherwise accumulate one extra frame per edit.
    nearest=lambda s:int(math.floor(s*fps+.500001))
    expected=0.
    at=last=0
    windows=[]
    for a,b in connected_ranges(data['ranges']):
        expected+=b-a
        end=nearest(expected)
        start=max(last,nearest(a-data['a']))
        stop=start+end-at
        if stop>start:windows.append(f'between(n,{start},{stop-1})')
        at,last=end,stop
    if not windows:raise ValueError('保留的画面不足一帧。')
    return ",tpad=stop_mode=clone:stop=2,select='"+"+".join(windows)+f"',settb=1/{fps},setpts=N"


def select_sound(data):
    # Audio is cut at exact sample boundaries independently of the video clock.
    ranges=connected_ranges(data['ranges'])
    n=len(ranges)
    if n==1:
        start,end=ranges[0]
        return [f"[a0]atrim=start_sample={round((start-data['a'])*48000)}:end_sample={round((end-data['a'])*48000)},asetpts=PTS-STARTPTS[ac]"]
    chain=['[a0]asplit='+str(n)+''.join(f'[ax{i}]' for i in range(n))]
    refs=''
    for i,(s,e) in enumerate(ranges):
        start=round((s-data['a'])*48000)
        end=round((e-data['a'])*48000)
        tail=max(0,e-s-.012)
        chain.append(f'[ax{i}]atrim=start_sample={start}:end_sample={end},asetpts=PTS-STARTPTS,afade=t=in:d=0.009,afade=t=out:st={tail:.5f}:d=0.011[a{i}]')
        refs+=f'[a{i}]'
    chain.append(refs+f'concat=n={n}:v=0:a=1[ac]')
    return chain


def graph(meta,clip,data,settings,quick,music,width,height,composition=None):
    fps=60 if not quick and settings.get('smooth') and meta.get('fps',30)>48 else 30
    length=data['duration']
    focus=number(settings.get('focus',50),50,0,100)/100
    # One video stream, regardless of the number of cuts. Scale only kept frames.
    head=f"[0:{meta['vindex']}]setpts=PTS-STARTPTS,fps={fps}"+select_video(data,fps)
    if settings.get('crop',False):
        head+=r",crop=trunc(iw*0.928/2)*2:trunc(ih*0.928/2)*2:(iw-ow)/2:0"
    head+=f',scale={width}:{height}:flags=bicubic,setsar=1[vc]'
    chain=[head]
    spoken=bool(meta['tracks'])
    if spoken:
        chain.append(f"[0:{audioref(meta)}]aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS,apad=whole_dur={data['b']-data['a']+.1:.5f}[a0]")
        chain+=select_sound(data)
    master='vc'
    if settings.get('punch') and length>1.2:
        start=max(0,data['marker']-.11)
        stop=min(length,start+3.24)
        target_w,target_h,center=width,height,focus
        chain+=['[vc]split=2[still][zoom]',
                f"[zoom]crop=trunc(iw*.803/2)*2:trunc(ih*.803/2)*2:x='clip(iw*{center:.4f}-ow/2,0,iw-ow)':y=(ih-oh)*.45,scale={target_w}:{target_h}:flags=bicubic,setsar=1[cutin]",
                f"[still][cutin]overlay=0:0:enable='between(t,{start:.4f},{stop:.4f})':shortest=1[punch]"]
        master='punch'
    if composition:master=composition.compose(chain,master,fps)
    chain+=[f'[{master}]null[framed]']
    # A pass through RGB (LUT, key, or overlay) loses the YUV matrix hint.
    # Convert explicitly before the TV.709 subtitle stage, and tag the output.
    color='scale=out_color_matrix=bt709:out_range=tv:flags=bicubic,format=yuv420p,' if composition else ''
    chain+=[f'[framed]{color}ass=filename=captions.ass,format=yuv420p[vout]']
    if spoken:
        gain=number(settings.get('voice',100),100,0,190)/100
        chain.append(f'[ac]aresample=48000,apad,atrim=duration={length:.5f},volume={gain:.4f}[dry]')
    if music:
        volume=number(settings.get('volume',24),24,0,100)/100
        fadein=min(.32,length*.21)
        fadeout=min(.68,length*.30)
        chain.append(f'[1:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=N/SR/TB,atrim=end_sample={round(length*48000)},volume={volume:.4f},afade=t=in:d={fadein:.4f},afade=t=out:st={length-fadeout:.4f}:d={fadeout:.4f}[bed]')
        if spoken:
            if settings.get('duck',True):
                chain+=['[dry]asplit=2[voice][trigger]',*duck_graph(length),
                       '[voice][bedsoft]amix=inputs=2:duration=first:normalize=0[mix]']
            else:
                chain+=['[dry][bed]amix=inputs=2:duration=first:normalize=0[mix]']
        else:
            chain+=['[bed]anull[mix]']
    elif spoken:
        chain+=['[dry]anull[mix]']
    mixed=composition.mix(chain,music or spoken) if composition else 'mix'
    if music or spoken or (composition and composition.audio):
        chain+=[f'[{mixed}]alimiter=limit=0.92:attack=5:release=65:level=false:latency=true,afade=t=in:d=0.014,afade=t=out:st={max(0,length-.038):.4f}:d=0.036,aresample=48000[aout]']
    return ';\n'.join(chain),fps


def duck_graph(length,control='trigger',dest='bedsoft'):
    """Keep the last music block when the compressor consumes one input early.

    Feed both sides in 10 ms blocks with a short silent tail after the fade.
    Crop that tail on the 48 kHz sample clock after compression.
    """
    end=round(length*48000)
    blocks='apad=pad_len=24000,asetnsamples=n=480:p=1,asetpts=N/SR/TB'
    return [f'[bed]{blocks}[musicblocks]',f'[{control}]{blocks}[keyblocks]',
            '[musicblocks][keyblocks]sidechaincompress=threshold=0.038:ratio=3:attack=18:release=380:makeup=1:link=average,'
            f'atrim=end_sample={end},asetpts=N/SR/TB[{dest}]']


def encode(job,meta,clip,all_lines,quiet,settings,cache,output,quick=False,update=None):
    data=plan(meta,clip,all_lines,settings,quiet)
    w,h=geometry(meta,settings,quick)
    music=music_track(settings,cache)
    out=Path(output).resolve()
    if out.exists(): raise FileExistsError('导出文件名已经存在。')
    out.parent.mkdir(parents=True,exist_ok=True)
    cache.mkdir(parents=True,exist_ok=True)
    update=update or (lambda frac:job.report(frac,'合成预览' if quick else '导出视频'))
    with tempfile.TemporaryDirectory(prefix='cut_',dir=cache) as temp:
        sub=Path(temp)/'captions.ass'
        sub.write_text(make_ass(data,clip,settings,w,h,meta),encoding='utf-8-sig')
        from composite import uses_composition,Composition
        comp=Composition(cache.parent,temp,clip,data['duration'],1+int(bool(music)),w,h) if uses_composition(clip) else None
        filters,fps=graph(meta,clip,data,settings,quick,music,w,h,comp)
        (Path(temp)/'filter.txt').write_text(filters,encoding='utf8')
        args=[*input_args(meta,data['a'],data['b'])]
        if music: args += [*SAFE_PROTOCOLS,'-stream_loop',-1,'-i',music]
        if comp:args+=comp.inputs
        args+=['-/filter_complex','filter.txt','-map','[vout]']
        audible=music or meta['tracks'] or (comp and comp.audio)
        if audible: args+=['-map','[aout]','-c:a','aac','-b:a','144k' if quick else '192k','-ar',48000]
        args+=['-t',data['duration'],'-map_metadata','-1','-map_chapters','-1','-c:v','libx264','-preset','ultrafast' if quick else 'veryfast',
               '-crf',24 if quick else 18,'-threads',min(8,max(2,(os.cpu_count() or 6)//2)),'-pix_fmt','yuv420p','-r',fps,
               '-movflags','+faststart','-metadata','title='+safe_name(clip.get('title',''),60),'-metadata','comment=点灯 · 本地切片']
        if comp:args+=['-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv']
        tmp=out.parent/('.working_'+uuid.uuid4().hex+'.mp4')
        try:
            job.run([*args,tmp],cwd=temp,progress=update,seconds=data['duration'],timeout=max(240,data['duration']*12))
            job.check()
            check=probe(job,tmp)
            if (check['width'],check['height'])!=(w,h) or abs(check['duration']-data['duration'])>.11:
                raise RuntimeError('导出片长或画面尺寸异常，未写入成片。')
            if audible and not check['tracks']: raise RuntimeError('没有生成音轨。')
            tmp.rename(out)
        finally: tmp.unlink(missing_ok=True)
    update(1)
    return data


def write_srt(dest,lines):
    if lines:
        with Path(dest).open('x',encoding='utf-8-sig',newline='\n') as f:
            f.write(srt_text(lines))


def csv_safe(value):
    x=str(value).replace('\n',' ').replace('\r',' ')
    if x.lstrip().startswith(('=','+','-','@','\t')): x="'"+x
    return x


def write_markers(dest,spots):
    with Path(dest).open('x',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['序号','标题','类别','高光时刻','建议入点','建议出点','原始时长（秒）','识别依据','原声摘录（自动转写）','已收藏'])
        for i,x in enumerate(spots,1):
            shift=x.get('origin',x['a'])-x.get('originAnchor',x['a'])
            w.writerow([i,csv_safe(x.get('title','')),csv_safe(x.get('kind','手动')),
                        timecode(x['t']+shift,'exact'),timecode(x['a']+shift,'exact'),timecode(x['b']+shift,'exact'),round(x['b']-x['a'],2),
                        csv_safe(' / '.join(x.get('signals',[]))),csv_safe(x.get('reason','')),'是' if x.get('starred') else ''])


def write_review_points(dest,project,clips):
    """Save a second source-time index without turning lamps into cuts."""
    import fullspan
    rows=[]
    for chapter,clip in enumerate(clips,1):
        if not (clip.get('continuous') or clip.get('members')):continue
        a,b=clip['a'],clip['b']
        shift=clip.get('origin',a)-a
        lamps=fullspan.landmarks(project,a,b,clip)
        for m in lamps:
            rows.append([chapter,csv_safe(clip.get('title','')),csv_safe(m['title']),
                         timecode(shift+m['t'],'exact'),timecode(m['t']-a,'exact'),
                         timecode(shift+a,'exact'),timecode(shift+b,'exact')])
    if not rows:return False
    with Path(dest).open('x',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['章节','章节标题','看点','原片看点时间','章内位置','原片入点','原片出点'])
        w.writerows(rows)
    return True


def export_batch(job,project,clips,settings,cache,folder,mode='videos'):
    if mode not in ('markers','fullsub','timeline','srt','videos','handoff'): raise ValueError('导出方式无效。')
    root=Path(folder).resolve()
    if not root.is_dir(): raise ValueError('请选择一个可以写入的导出文件夹。')
    if not clips and mode!='fullsub': raise ValueError('请选择要导出的切片。')
    if len(clips)>150: raise ValueError('一次最多导出 150 条。')
    now=datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
    name='点灯_'+safe_name(Path(project['meta']['name']).stem,24)+'_'+now
    destination=root/name
    i=1
    while destination.exists():
        i+=1
        destination=root/(name+'_'+str(i))
    destination.mkdir()
    delivered=[]
    try:
        if mode=='handoff':
            from handoff import export_handoff
            delivered=export_handoff(job,project,clips,settings,destination)
        elif mode=='timeline':
            from interchange import export_timeline
            delivered=export_timeline(job,project,clips[0],settings,cache,destination)
        elif mode=='markers':
            dest=destination/'高光时间码.csv'
            write_markers(dest,clips)
            delivered.append(str(dest))
            if any(c.get('continuous') or len(c.get('members') or [])>1 for c in clips):
                points=destination/'段内看点.csv'
                if write_review_points(points,project,clips):delivered.append(str(points))
        elif mode=='fullsub':
            dest=destination/'整场回放.srt'
            if not project['lines']: raise ValueError('这场回放没有识别出字幕。')
            write_srt(dest,project['lines'])
            delivered.append(str(dest))
        else:
            count=len(clips)
            for i,clip in enumerate(clips):
                job.check()
                tag=str(i+1).zfill(2)+'_'+safe_name(clip.get('title','片段'),36)
                f=destination/(tag+'.mp4')
                local={**settings,**clip.get('settings',{}),'pixels':settings.get('pixels',1080),'srt':settings.get('srt',True)}
                if mode=='srt':
                    data=plan(project['meta'],clip,project['lines'],local,project['quiet'])
                    if not data['lines']: continue
                else:
                    data=encode(job,project['meta'],clip,project['lines'],project['quiet'],local,cache,f,False,
                                lambda p:job.report((i+p)/count,f'正在导出第 {i+1} / {count} 条',clip.get('title','')))
                    delivered.append(str(f))
                if data['lines'] and (settings.get('srt',True) or mode=='srt'):
                    write_srt(f.with_suffix('.srt'),data['lines'])
                    delivered.append(str(f.with_suffix('.srt')))
            if not delivered: raise ValueError('选中的片段没有字幕。')
        return {'folder':str(destination),'files':delivered}
    except BaseException:
        if not any(destination.iterdir()): destination.rmdir()
        raise
