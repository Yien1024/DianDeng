"""Offline editor exchange: FCP 7 XML, ordered media, subtitles and a relocatable shot list."""
import csv,json,re,math,uuid,hashlib
from pathlib import Path
import xml.etree.ElementTree as ET
from media import timecode,FFPROBE,SAFE_PROTOCOLS,require_file
from cut import srt_text,csv_safe
from interchange import el,tc,rate,samples
PROJECT='DD_Cuts.json'
TIMELINE='Timeline.xml'
STEM_TIMELINE='Timeline_Tracks.xml'
RESOLVE='Resolve.fcpxml'
STEM_RESOLVE='Resolve_Tracks.fcpxml'
RESOLVE_MARKS='Resolve_Markers.edl'
FORMAT='diandeng-portable-cuts-1'
APPS={'any':'通用','pr':'Premiere Pro','resolve':'DaVinci Resolve','jy':'剪映专业版','bcut':'必剪'}
LIMIT=6000
def digest(job,path):
    # FFprobe verifies the stream layout. This also detects same-length substitutions after a move.
    h=hashlib.sha256()
    with path.open('rb') as src:
        while block:=src.read(2**20):
            job.check()
            h.update(block)
    return h.hexdigest()

def make_timelines(root,folder,data,suffix='',job=None):
    paths=[];made=[]
    try:
        for ext,name,write in (('xml','Timeline',write_xml),('fcpxml','Resolve',write_fcp)):
            for use_stems in range(1+bool(data['stems'])):
                if job:job.check()
                path=root/(name+('_Tracks' if use_stems else '')+suffix+'.'+ext)
                write(path,folder,data,bool(use_stems))
                made.append(path);paths.append(path.name)
        if job:job.check()
    except BaseException:
        for path in made:path.unlink(missing_ok=True)
        raise
    return paths

def label(text,limit=90):
    return re.sub(r'[\x00-\x1f\x7f\ud800-\udfff\ufffe\uffff]+',' ',str(text)).strip()[:limit].strip()

def check_part(job,path,frames,fps,w,h,audio):
    """Check the sample clock and frames independently. Avoid trusting rounded container duration."""
    job.check()
    if not path.is_file() or path.stat().st_size<40:raise ValueError('缺少素材 '+path.name)
    raw,_=job.run(['-v','error',*SAFE_PROTOCOLS,'-show_entries',
        'stream=codec_type,codec_name,codec_tag_string,pix_fmt,width,height,nb_frames,channels,sample_rate,duration_ts,time_base,avg_frame_rate,r_frame_rate,duration,start_time',
        '-of','json',path],tool=FFPROBE,timeout=90)
    streams=json.loads(raw)['streams']
    vid=next((x for x in streams if x['codec_type']=='video'),None)
    snd=next((x for x in streams if x['codec_type']=='audio'),None)
    wav=path.suffix.lower()=='.wav'
    if not wav:
        if not vid or (vid['codec_name'],vid['width'],vid['height'],vid.get('pix_fmt'))!=('h264',w,h,'yuv420p'):
            raise ValueError('画面编码或尺寸不符，请检查 '+path.name)
        if int(vid.get('nb_frames',-1))!=frames or abs(float(vid.get('start_time',0)))>.0015 or abs(float(vid['duration'])-frames/fps)>.0011:
            raise ValueError('画面时码或帧数不符，已停止导出。'+path.name)
        if frames>1 and vid.get('avg_frame_rate')!=f'{fps}/1':raise ValueError('片段帧率不一致。'+path.name)
    if bool(snd)!=bool(audio) or len(streams)!=int(not wav)+int(audio):raise ValueError('音视频轨数不符。'+path.name)
    if snd:
        if (snd['codec_name'],snd['channels'],int(snd['sample_rate']))!=('pcm_s16le' if wav else 'aac',2,48000):
            raise ValueError('音频编码不符。'+path.name)
        if abs(float(snd.get('start_time',0)))>.0011 or abs(float(snd['duration'])-frames/fps)>(.00003 if wav else .0011):
            raise ValueError('音频时长和剪点不匹配。'+path.name)
    return path.stat().st_size

def captions(lines,frames,fps):
    """Flatten overlaps across caption lanes without discarding either line."""
    events={}
    for i,(a,b,text,*_) in enumerate(lines):
        a=max(0,round(a*1000))
        b=min(round(frames*1000/fps),round(b*1000))
        body='\n'.join(filter(None,(label(x,1000) for x in text.splitlines())))
        if a>=b or not body:continue
        events.setdefault(a,[]).append((i,body))
        events.setdefault(b,[]).append((i,''))
    result=[];live={};last=0
    for ms,changes in sorted(events.items()):
        if ms>last and live:
            body='\n'.join(dict.fromkeys(live.values()))
            if result and result[-1][2]==body and result[-1][1]==last:result[-1][1]=ms
            else:result.append([last,ms,body])
        for i,t in changes:
            if t:live[i]=t
            else:live.pop(i,None)
        last=ms
    return result

def write_subs(out,lines,data):
    if not lines:return 0
    fps=data['fps']
    def srt(file,cues):
        file.write_text(srt_text((a/1000,b/1000,text) for a,b,text in cues),encoding='utf-8-sig')
    srt(out/'Timeline.srt',lines)
    sub=out/'Subtitles';sub.mkdir()
    i=count=0
    for c in data['clips']:
        start=round(c['at']*1000/fps)
        stop=round((c['at']+c['frames'])*1000/fps)
        cap=round(c['frames']*1000/fps)
        while i<len(lines) and lines[i][1]<=start:i+=1
        rows=[];j=i
        while j<len(lines) and lines[j][0]<stop:
            a,b,body=lines[j]
            a=max(a-start,0);b=min(stop-start,b-start,cap)
            if b>a:rows.append([a,b,body])
            j+=1
        if rows:
            srt(sub/(Path(c['file']).stem+'.srt'),rows)
            count+=1
    return count

def write_xml(dest,folder,data,stems=False):
    """PR expects two physical channel tracks per stereo lane in legacy XMEML."""
    fps=data['fps'];wh=data['width'],data['height'];frames=data['frames']
    root=ET.Element('xmeml',version='5')
    seq=el(root,'sequence',id='sequence-1',explodedTracks='true')
    el(seq,'name',label(data['name'])+(' • 分轨' if stems else ''))
    el(seq,'duration',frames);rate(seq);tc(seq)
    section=el(seq,'media')
    video=el(section,'video')
    samples(el(video,'format'),wh)
    vtrack=el(video,'track') if data['picture'] else None
    audio=el(section,'audio');el(audio,'numOutputChannels',2);samples(el(audio,'format'))
    def channels():
        return [el(audio,'track',premiereTrackType='Stereo',currentExplodedTrackIndex=str(ch),
                   totalExplodedTrackCount='2') for ch in range(2)]
    atracks=[]
    if not stems and any(c['audio'] for c in data['clips']):
        atracks=channels()
    def put(track,k,c,channel,first,serial,peer=0,base=0):
        visual=channel==0
        tag=('v','l','r')[channel]
        count=c['frames']
        node=el(track,'clipitem',id='clip-'+tag+str(k))
        if not visual:node.set('premiereChannelType','stereo')
        el(node,'masterclipid','master-'+str(k))
        el(node,'name',label(c['title']) or c['file']);el(node,'enabled','TRUE');el(node,'duration',count)
        rate(node)
        for key,value in (('start',c['at']),('end',c['at']+count),('in',0),('out',count)):el(node,key,value)
        if visual:
            el(node,'anamorphic','FALSE');el(node,'pixelaspectratio','square')
        f=el(node,'file',id='ddf-'+str(k))
        if first:
            el(f,'name',c['file'])
            path=folder/('Audio' if stems and not visual else 'Media')/c['file']
            el(f,'pathurl',path.resolve().as_uri().replace('file:///','file://localhost/',1))
            rate(f);el(f,'duration',count);tc(f)
            m=el(f,'media')
            if visual:
                vis=el(m,'video');samples(vis,wh);el(vis,'duration',count)
            if c['audio']:
                snd=el(m,'audio');samples(snd);el(snd,'channelcount',2)
        st=el(node,'sourcetrack')
        el(st,'mediatype','video' if visual else 'audio');el(st,'trackindex',channel or 1)
        if visual and not peer:return
        for letter,kind,lane,idx in (('v','video',1,serial if visual else peer),
              ('l','audio',base+1,peer if visual else serial),('r','audio',base+2,peer if visual else serial)):
            if not idx:continue
            ln=el(node,'link')
            el(ln,'linkclipref','clip-'+letter+str(k))
            el(ln,'mediatype',kind);el(ln,'trackindex',lane);el(ln,'clipindex',idx)
            if kind=='audio':el(ln,'groupindex',1)
    def flags(track,ch=0):
        if track is not None:
            el(track,'enabled','TRUE');el(track,'locked','FALSE')
            if ch:el(track,'outputchannelindex',ch)
    ai=0
    for i,c in enumerate(data['clips'],1):
        active=c['audio'] and not stems
        if active:ai+=1
        if vtrack is not None:put(vtrack,i,c,0,True,i,ai if active else 0)
        if active:
            for ch,track in enumerate(atracks,1):
                put(track,i,c,ch,vtrack is None and ch==1,ai,i if vtrack is not None else 0)
    flags(vtrack)
    for ch,track in enumerate(atracks,1):flags(track,ch)
    if stems:
        for j,stem in enumerate(data['stems'],1):
            for ch,lane in enumerate(channels(),1):
                el(lane,'name',label(stem['title']))
                put(lane,len(data['clips'])+j,dict(stem,at=0,frames=frames,audio=True),ch,ch==1,1,base=(j-1)*2)
                flags(lane,ch)
    for mark in data['markers']:
        node=el(seq,'marker')
        el(node,'name',label(mark['title']))
        el(node,'in',mark['at']);el(node,'out',-1)
    for tag in root.iter('timebase'):tag.text=str(fps)
    ET.indent(root,space='  ')
    doc=b'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n'+ET.tostring(root,encoding='utf-8')
    check=ET.fromstring(doc)
    if len(check.findall('.//pathurl'))!=(len(data['clips']) if not stems or vtrack is not None else 0)+(len(data['stems']) if stems else 0):
        raise ValueError('时间线引用与素材数量不符。')
    with dest.open('xb') as file:file.write(doc)

def write_fcp(dest,folder,data,stems=False):
    """FCPXML uses one linked, two-channel audio component for each stereo source."""
    fps=data['fps'];frames=data['frames']
    def sec(n):
        g=math.gcd(n,fps)
        return (str(n//g) if g==fps else f'{n//g}/{fps//g}')+'s'
    root=ET.Element('fcpxml',version='1.8')
    resources=el(root,'resources')
    el(resources,'format',id='r1',frameDuration=sec(1),width=str(data['width']),
       height=str(data['height']),fieldOrder='progressive',paspH='1',paspV='1')
    def asset(clip,number,video,sound,stem=False):
        duration=sec(frames if stem else clip['frames'])
        p=folder/('Audio' if stem else 'Media')/clip['file']
        key='r'+str(number+2)
        attrs=dict(id=key,name=clip['file'],src=p.resolve().as_uri(),start='0s',duration=duration)
        if video:attrs.update(hasVideo='1',format='r1')
        if sound:attrs.update(hasAudio='1',audioSources='1',audioChannels='2',audioRate='48000')
        el(resources,'asset',**attrs)
        return key
    name=label(data['name'])+(' · 分轨' if stems else '')
    ev=el(el(root,'library'),'event',name='点灯')
    project=el(ev,'project',name=name)
    seq=el(project,'sequence',format='r1',duration=sec(frames),tcStart='0s',
           tcFormat='NDF',audioLayout='stereo',audioRate='48k')
    spine=el(seq,'spine')
    sources=[asset(c,i,data['picture'],c['audio'] and not stems) for i,c in enumerate(data['clips'])]
    marks=sorted(data['markers'],key=lambda m:m['at']);cursor=0
    for i,c in enumerate(data['clips']):
        at=c['at'];stop=at+c['frames']
        key=sources[i]
        elem=el(spine,'asset-clip',ref=key,offset=sec(at),start='0s',duration=sec(c['frames']),
                name=label(c['title']) or c['file'],**({'format':'r1'} if data['picture'] else {}))
        if stems or not c['audio']:elem.set('srcEnable','video')
        if i==0 and stems:
            for j,stem in enumerate(data['stems']):
                key=asset(stem,len(data['clips'])+j,False,True,True)
                el(elem,'asset-clip',ref=key,lane=str(-1-j),name=label(stem['title']) or stem['file'],
                        offset='0s',start='0s',duration=sec(frames),srcEnable='audio')
        while cursor<len(marks) and marks[cursor]['at']<stop:
            m=marks[cursor];cursor+=1
            ET.SubElement(elem,'marker',start=sec(m['at']-at),duration=sec(1),value=label(m['title']) or '标记')
    ET.indent(root,space='  ')
    doc=b'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n'+ET.tostring(root,encoding='utf-8')
    ET.fromstring(doc)
    with dest.open('xb') as file:file.write(doc)

def tc_ndf(f,fps):
    seconds,part=divmod(f,fps)
    minutes,sec=divmod(seconds,60)
    hours,minute=divmod(minutes,60)
    return f'{hours:02}:{minute:02}:{sec:02}:{part:02}'

def write_marks(out,data):
    """Resolve marker EDL is independent of asset paths. Use the same zero based NDF clock as FCPXML."""
    if not data.get('markers'):return
    fps=data['fps']
    spots={}
    for m in sorted(data['markers'],key=lambda item:item['at']):
        spot=spots.setdefault(m['at'],[])
        title=label(m['title']) or '标记'
        if title not in spot:spot.append(title)
    rows=['TITLE: DianDeng','FCM: NON-DROP FRAME','']
    cursor=0
    clips=data['clips']
    with (out/'高光标记.csv').open('x',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['序号','标记','串联时间码','串联帧号','素材文件','段内时间码','每秒帧数'])
        for i,(at,names) in enumerate(spots.items(),1):
            while cursor+1<len(clips) and clips[cursor+1]['at']<=at:cursor+=1
            c=clips[cursor]
            title=' / '.join(names)
            start=tc_ndf(at,fps);end=tc_ndf(at+1,fps)
            w.writerow([i,csv_safe(title),start,at,c['file'],tc_ndf(at-c['at'],fps),fps])
            # Reserve the pipe character and prevent a caption from injecting an EDL field.
            text=title.replace('|','｜')[:128]
            rows.extend([f'{i:03}  AX       V     C        {start} {end} {start} {end}',
                         f' |C:ResolveColorYellow |M:{text} |D:1',''])
    with (out/RESOLVE_MARKS).open('x',encoding='utf-8',newline='') as f:
        f.write('\r\n'.join(rows)+'\r\n')

def save_list(out,data):
    write_marks(out,data)
    (out/PROJECT).write_text(json.dumps(data,ensure_ascii=False,indent=1,allow_nan=False),encoding='utf8')
    fps=data['fps']
    with (out/'剪点.csv').open('x',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['顺序','素材文件','标题','串联入点','串联出点（不含）','时长（秒）','时间线起点帧','帧数','每秒帧数','原素材入点','原素材出点','音频'])
        for i,c in enumerate(data['clips'],1):
            pos=lambda t:timecode(t,'exact')
            span=c.get('source')
            w.writerow([i,c['file'],csv_safe(c['title']),pos(c['at']/fps),pos((c['at']+c['frames'])/fps),
                        round(c['frames']/fps,6),c['at'],c['frames'],fps,
                        pos(span[0]) if span else '',pos(span[1]) if span else '','有' if c['audio'] else '无'])
    if data.get('notes'):
        with (out/'原素材对照.csv').open('x',encoding='utf-8-sig',newline='') as f:
            w=csv.writer(f);w.writerow(['文件','轨道','片段','串联入点','串联出点（不含）','素材入点','素材出点','速度 %'])
            for name,row,start,stop,head,tail,rate_ in data['notes']:
                w.writerow([name,*[csv_safe(x) for x in row],
                            *[timecode(t,'exact') for t in (start/fps,stop/fps,head,tail)],round(rate_*100,4)])

def readme(out,data):
    count=len(data['clips']);fps=data['fps']
    cc=data.get('subCount',0)
    summary='视频为 H.264 / MP4，恒定帧率，8 位 YUV 4:2:0。' if data['picture'] else '本次选择只有声音，Media 内为双声道 WAV。'
    if data['picture'] and any(c['audio'] for c in data['clips']):summary+='声音为 AAC 双声道，48 kHz。'
    if data['burn']:summary+='\n普通字幕已经压在画面上。无需再叠加 SRT。'
    if data['origin']=='review':summary+='\n只包含勾选范围，保留原构图及所选原声。'
    if data['origin']=='precision':summary+='\n片段按保留的顺序排列。'+('已保留合成画面与混音。' if data['edited'] else '只保留原素材和剪口。')
    if data['origin']=='board' and data['picture']:summary+='\n画面包含时间线启用的效果及叠加图层，带声的 MP4 使用总混音。'
    lines=[f"点灯  |  {label(data['name'])}",
      f"{count} 段    {fps} fps    {timecode(data['frames']/fps,'exact')}",summary,'',
      '先把整个文件夹放在可长期使用的位置。跨电脑时一起复制全部文件，解压后再导入。',
      '在点灯的结果页切换软件可查看对应步骤。Windows 文件选择框支持多选时，可在点灯点「复制路径」，粘贴到「文件名」栏后打开。','']
    apps={
      'pr':['Premiere Pro','在项目中按 Ctrl+I 选择 Timeline.xml，再双击导入的序列。也可以只导入 Media 里的素材。'],
      'resolve':['DaVinci Resolve','在项目中用「文件 → 导入 → 时间线」选 Resolve.fcpxml，允许自动导入源素材。项目帧率使用上方数值。选择此文件可保留立体声。'],
      'jy':['剪映专业版','新建本地草稿，导入 Media 里的素材。按文件名升序排好，素材栏全选，点第一段缩略图的「＋」。检查主轨的前后编号。'],
      'bcut':['必剪','在电脑版新建剪辑，导入 Media 里的素材。按编号加入时间线，关闭自动片尾和转场有助于保持总字幕对齐。']
    }
    first=data['target']
    for k in sorted(apps,key=lambda k:k!=first):lines.extend([*apps[k],''])
    if data['markers']:
        lines+=['高光标记','PR 的序列中已包含标记。高光标记.csv 也列出了每盏灯在整条时间线及对应分段里的帧位置。',
            '达芬奇若没显示标记，在媒体池右键刚导入的时间线，选「时间线 → 导入 → 来自 EDL 的时间线标记」，选择 Resolve_Markers.edl。',
            '标记文件按点灯时间线从 00:00:00:00 计时。请先匹配帧率，使用时间线标记导入功能，不要将 EDL 当作新时间线。','']
    if cc:
        lines+=['字幕',f'Timeline.srt 共 {cc} 条。'+('画面已有字幕，SRT 只用于校对。需要重新改字时可在点灯选「可编辑 SRT」重新导出。' if data['burn'] else '时间以整条视频开头为零点，请保留第一句前面的空白。'),
            'PR　将 Timeline.srt 导入项目后拖到点灯生成的序列，在「新字幕轨道」选择「源时间码」。选择「时间轴起点」会把首句移到最前面。',
            '剪映　把播放头放到零点，点「文本 → 导入本地字幕」，选择 Timeline.srt，再点字幕的「＋」。',
            '达芬奇　单独导入 Timeline.srt，按时间码放置。请核对首句的时间与片头留白。',
            'Subtitles 文件夹中的同名 SRT 各自从单段零点开始。单剪一段时只用那一份。',
            '两种 SRT 只需选一种。字幕保留文字和时间。若软件不支持外挂字幕，可在点灯中选择「压进画面」重新导出。','']
    if data.get('stems'):
        lines+=['独立音轨','想单独调整声音，PR 改用 Timeline_Tracks.xml，达芬奇改用 Resolve_Tracks.fcpxml。每次只需导入一个时间线文件。',
                '其他软件可把 Audio 内所有 WAV 对齐到第一段的起点，关闭 MP4 自带声音。',
                '每条 WAV 对应一条轨道的处理结果，不含总线效果。切勿与原总混音同时播放。','']
    lines+=['换电脑与离线素材','如果时间线导入时提示媒体离线，请重新链接到 Media 或 Audio。也可打开点灯首页的「重新定位接剪包」，',
            '选择本目录的 DD_Cuts.json 生成带 Local 的 XML 和 FCPXML。请使用新文件，不用重新编码。',
            '两类时间线都引用导出目录的绝对路径。分享前可选择不含个人信息的目录。DD_Cuts.json 用相对文件名定位。',
            '剪点.csv 使用左闭右开的时间范围。时间线记录分段剪点，不包含点灯的可调滤镜或私有草稿。']
    (out/'导入说明.txt').write_text('\n'.join(lines)+'\n',encoding='utf-8-sig')

def rebuild(job,path):
    """Read only this format, never arbitrary XML. Rebuild files next to the user's chosen manifest."""
    p=require_file(path,{'.json'})
    if p.name!=PROJECT or p.stat().st_size>32*1024**2 or p.is_symlink():raise ValueError('请选择接剪包内的 DD_Cuts.json。')
    root=p.resolve().parent
    try:
        d=json.loads(p.read_text('utf-8-sig'))
        fps=d['fps'];w=d['width'];h=d['height'];frames=d['frames']
        if d['format']!=FORMAT or fps not in (30,60) or type(fps)!=int:raise ValueError()
        if not all(type(x)==int and 1<=x<=16384 for x in (w,h)) or type(frames)!=int or frames>fps*14400:raise ValueError()
        if not all(isinstance(d[k],list) for k in ('clips','stems','markers')):raise ValueError()
        if not 1<=len(d['clips'])<=LIMIT or len(d['stems'])>64 or len(d['markers'])>LIMIT:raise ValueError()
        if type(d['picture'])!=bool or not isinstance(d['name'],str) or not 0<frames:raise ValueError()
        if d['stems'] and not d['picture']:raise ValueError()
        if d.get('target','any') not in APPS or type(d.get('burn',False))!=bool:raise ValueError()
        if not all(type(d.get(k,0))==int and 0<=d.get(k,0)<2**31 for k in ('subCount','subFiles')):raise ValueError()
        cursor=0;found=set()
        for i,c in enumerate(d['clips']+d['stems']):
            stem=i>=len(d['clips'])
            folder='Audio' if stem else 'Media';name=c['file']
            ext='.wav' if stem or not d['picture'] else '.mp4'
            if not isinstance(c['title'],str) or not re.fullmatch(r'[^/\\\x00-\x1f:<>|"?*]{1,140}',name) or not name.endswith(ext) or name.casefold() in found:raise ValueError()
            found.add(name.casefold())
            if not stem:
                if type(c['at'])!=int or c['at']!=cursor or type(c['frames'])!=int or c['frames']<=0 or type(c['audio'])!=bool:raise ValueError()
                cursor+=c['frames']
            f=root/folder/name
            if not f.is_file() or f.resolve()!=f or f.stat().st_size!=c['bytes']:raise FileNotFoundError('文件缺失、改名或已发生变化。请检查 '+folder+' / '+name)
            job.report((i+.1)/(len(d['clips'])+len(d['stems'])),'核对接剪包',name)
            check_part(job,f,frames if stem else c['frames'],fps,w,h,True if stem else c['audio'])
            if 'sha256' in c and c['sha256']!=digest(job,f):
                raise FileNotFoundError('素材内容与导出时不同，请从原包恢复 '+folder+' / '+name)
        if cursor!=frames or not all(type(m['at'])==int and 0<=m['at']<frames and isinstance(m['title'],str) for m in d['markers']):raise ValueError()
    except (ValueError,TypeError,KeyError,AttributeError,OverflowError,RecursionError) as e:
        raise ValueError('接剪清单或素材格式不正确，请从原包复制完整文件。') from e
    names=make_timelines(root,root,d,'_Local_'+uuid.uuid4().hex[:6],job=job)
    r=result(root,d,names)
    r['missingSrt']=bool(r['subs'] and not (root/'Timeline.srt').is_file())
    return r

def result(folder,d,names=None):
    if not names:names=([TIMELINE,STEM_TIMELINE,RESOLVE,STEM_RESOLVE] if d['stems'] else [TIMELINE,RESOLVE])
    return dict(folder=str(folder),count=len(d['clips']),frames=d['frames'],fps=d['fps'],
        first=d['clips'][0]['file'],files=[c['file'] for c in d['clips']],
        timelines=[x for x in names if x.endswith('.xml')],resolve=[x for x in names if x.endswith('.fcpxml')],
        marks=len({m['at'] for m in d['markers']}) if (folder/RESOLVE_MARKS).is_file() else 0,
        subs=d.get('subCount',0),subsFiles=d.get('subFiles',0),audio=len(d['stems']),picture=d['picture'],
        width=d['width'],height=d['height'],target=d.get('target','any'),burn=d.get('burn',False))
