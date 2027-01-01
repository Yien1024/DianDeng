"""Open FCP 7 XML interchange, plus short self-contained media with edit handles."""
import xml.etree.ElementTree as E
import math
import os
import re
import tempfile
import uuid
import wave
from pathlib import Path
from media import input_args,audioref,probe,music_track,SAFE_PROTOCOLS,safe_name,timecode
from cut import plan,number,geometry,write_srt,duck_graph

FPS=30
def fr(seconds):
    return int(math.floor(seconds*FPS+.500001))

def el(node,key,value=None,**attr):
    child=E.SubElement(node,key,**attr)
    if value is not None:child.text=str(value)
    return child

def rate(node):
    r=el(node,'rate')
    el(r,'timebase',FPS)
    el(r,'ntsc','FALSE')

def tc(node):
    t=el(node,'timecode')
    rate(t)
    el(t,'string','00:00:00:00')
    el(t,'frame',0)
    el(t,'displayformat','NDF')

def samples(node,wh=None):
    s=el(node,'samplecharacteristics')
    if wh:
        rate(s)
        el(s,'width',wh[0]);el(s,'height',wh[1])
        el(s,'anamorphic','FALSE')
        el(s,'pixelaspectratio','square')
        el(s,'fielddominance','none')
    else:
        el(s,'depth',16)
        el(s,'samplerate',48000)

def add_file(node,key,path,span,wh,first):
    f=el(node,'file',id='file-'+key)
    if not first:return
    el(f,'name',path.name)
    el(f,'pathurl',path.resolve().as_uri().replace('file:///','file://localhost/',1))
    rate(f)
    el(f,'duration',span)
    tc(f)
    m=el(f,'media')
    if wh:
        v=el(m,'video')
        samples(v,wh)
        el(v,'duration',span)
    else:
        a=el(m,'audio')
        samples(a)
        el(a,'channelcount',2)

def frame_plan(data,head,n):
    # Round cumulative boundaries, rather than every duration separately.
    cuts=[]
    length=0.
    start=0
    for a,b in data['ranges']:
        length+=b-a
        end=fr(length)
        entry=min(max(0,fr(a-head)),n-(end-start))
        if end<=start or entry<0:raise ValueError('无法对齐这一处剪点，请稍微拉开范围。')
        cuts.append((start,end,entry,entry+end-start))
        start=end
    return cuts

def xml_document(title,paths,wh,cuts,count,marker,extras=()):
    root=E.Element('xmeml',version='5')
    seq=el(root,'sequence',id='sequence-1')
    el(seq,'name',title)
    total=cuts[-1][1]
    el(seq,'duration',total);rate(seq);tc(seq)
    video,voice,bed=paths
    media=el(seq,'media')
    v=el(media,'video')
    samples(el(v,'format'),wh)
    # Backgrounds precede the cut track. Each overlap gets its own lane.
    layers={'back':[],'v2':[],'v3':[],'fx':[],'a3':[]}
    for item in extras:
        bucket=layers[item['lane']]
        level=0
        for i,row in enumerate(bucket):
            if any(a['start']<item['end'] and a['end']>item['start'] for a in row):level=i+1
        if level==len(bucket):bucket.append([])
        bucket[level].append(item)
    lower=[el(v,'track') for _ in layers['back']]
    vtrack=el(v,'track')
    a=el(media,'audio')
    el(a,'numOutputChannels',2)
    samples(el(a,'format'))
    def audio_track():
        return el(a,'track',premiereTrackType='Stereo')
    atrack=audio_track() if voice else None
    mtrack=audio_track() if bed else None
    def segment(track,path,kind,index,frames,piece,link=False):
        vid=kind.startswith('v')
        seg=el(track,'clipitem',id=f'clip-{kind}-{index}')
        if not vid:seg.set('premiereChannelType','stereo')
        el(seg,'name',path.name)
        el(seg,'enabled','TRUE');el(seg,'duration',frames);rate(seg)
        for tag,val in zip(('start','end','in','out'),piece):el(seg,tag,val)
        if vid:
            el(seg,'anamorphic','FALSE');el(seg,'pixelaspectratio','square')
            if path.suffix.lower()=='.mov':el(seg,'alphatype','straight')
        add_file(seg,kind,path,frames,wh if vid else None,index==1)
        st=el(seg,'sourcetrack')
        el(st,'mediatype','video' if vid else 'audio')
        el(st,'trackindex',1)
        if link:
            for k,typ in [('v','video'),('a','audio')]:
                node=el(seg,'link')
                el(node,'linkclipref',f'clip-{k}-{index}')
                el(node,'mediatype',typ)
                el(node,'trackindex',1+len(lower) if typ=='video' else 1)
                el(node,'clipindex',index)
    for i,piece in enumerate(cuts,1):
        segment(vtrack,video,'v',i,count,piece,bool(voice))
        if voice:segment(atrack,voice,'a',i,count,piece,True)
    if bed:segment(mtrack,bed,'m',1,total,(0,total,0,total))
    for lane,rows in layers.items():
        for i,row in enumerate(rows):
            tr=lower[i] if lane=='back' else audio_track() if lane=='a3' else el(v,'track')
            for item in sorted(row,key=lambda z:z['start']):
                kind=('a' if lane=='a3' else 'v')+'-'+item['uid']
                span=item['end']-item['start']
                segment(tr,item['path'],kind,1,span,(item['start'],item['end'],0,span))
            el(tr,'enabled','TRUE');el(tr,'locked','FALSE')
    for tr in (vtrack,atrack,mtrack):
        if tr is None: continue
        el(tr,'enabled','TRUE');el(tr,'locked','FALSE')
    mark=el(seq,'marker')
    el(mark,'name','点灯 · '+title)
    el(mark,'in',min(total-1,max(0,fr(marker))));el(mark,'out',-1)
    E.indent(root,space='  ')
    return '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n'+E.tostring(root,encoding='unicode')+'\n'

def valid_stem(path,frames):
    # The regular media inspector rounds to milliseconds. Check PCM ticks here.
    with wave.open(str(path),'rb') as wav:
        return (wav.getframerate(),wav.getnchannels(),wav.getsampwidth(),wav.getnframes())==(48000,2,2,frames*1600)

def handles(job,meta,data,settings,picture,voice,head,last,wh,total,layered=False):
    seconds=total/FPS
    args=[*input_args(meta,head,last),'-map',f"0:{meta['vindex']}",'-sn','-dn','-an',
        '-map_metadata','-1','-map_chapters','-1','-vf',f'setpts=PTS-STARTPTS,fps=30,scale={wh[0]}:{wh[1]}:flags=bicubic,setsar=1,tpad=stop_mode=clone:stop_duration=0.25',
        '-c:v','libx264','-threads',min(8,max(2,(os.cpu_count() or 8)//2)),
        '-crf','16','-preset','veryfast','-pix_fmt','yuv420p','-r',30,'-g',30,'-t',f'{seconds:.7f}',
        '-movflags','+faststart',picture]
    if voice:
        # Keep this track at source level so even a muted original can be recovered.
        args+=[ '-map',f'0:{audioref(meta)}','-vn','-dn','-sn','-map_metadata',-1,
            '-af','aresample=48000:async=1:first_pts=0,apad','-ar',48000,'-ac',2,'-c:a','pcm_s16le','-t',f'{seconds:.7f}',voice]
    job.run(args,seconds=seconds,progress=lambda x:job.report(.02+(.23 if layered else .84)*x,'准备可调整的画面与原声','保留剪点前后的素材'),timeout=max(240,seconds*15))
    out=probe(job,picture)
    if (out['width'],out['height'])!=wh or abs(fr(out['duration'])-total)>0:
        raise ValueError('视频时长与剪点不符。请确认原片是否完整。')
    if voice and not valid_stem(voice,total):
        raise ValueError('原声音轨长度与画面不符。')

def music_bed(job,music,voice,bed,cuts,settings,layered=False):
    duration=cuts[-1][1]/FPS
    vol=number(settings.get('volume',24),24,0,100)/100
    gain=number(settings.get('voice',100),100,0,190)/100
    d_in=min(.32,duration*.21)
    d_out=min(.68,duration*.30)
    job.report(.26 if layered else .89,'准备可单独调整的配乐')
    args=[*SAFE_PROTOCOLS,'-stream_loop',-1,'-i',music]
    filters=[f'[0:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=N/SR/TB,atrim=end_sample={cuts[-1][1]*1600},volume={vol:.5f},afade=t=in:d={d_in:.5f},afade=t=out:st={duration-d_out:.5f}:d={d_out:.5f}[bed]']
    if voice and settings.get('duck',True):
        args+=[*SAFE_PROTOCOLS,'-i',voice]
        filters+=['[1:a:0]asplit='+str(len(cuts))+''.join(f'[a{i}]' for i in range(len(cuts)))]
        refs=''
        for i,(_,__,s,e) in enumerate(cuts):
            filters+=[f'[a{i}]atrim=start_sample={s*1600}:end_sample={e*1600},asetpts=PTS-STARTPTS[c{i}]']
            refs+=f'[c{i}]'
        filters+=[refs+f'concat=n={len(cuts)}:a=1:v=0,volume={gain:.4f}[control]',
                  *duck_graph(duration,'control','final')]
    else:filters+=['[bed]anull[final]']
    job.run([*args,'-filter_complex',';'.join(filters),'-map','[final]','-map_metadata',-1,
             '-ac',2,'-ar',48000,'-c:a','pcm_s16le','-t',f'{duration:.7f}',bed],timeout=180)
    if not valid_stem(bed,cuts[-1][1]):raise ValueError('生成的配乐与剪辑时长不符。')

def export_timeline(job,project,clip,settings,cache,destination):
    from composite import uses_composition
    layered=uses_composition(clip)
    meta=project['meta']
    settings={**settings,**clip.get('settings',{}),'pixels':1080}
    data=plan(meta,clip,project['lines'],settings,project['quiet'])
    music=music_track(settings,cache)
    wh=geometry(meta,settings,False)
    head=round(max(0,data['a']-5.),3)
    last=round(min(meta['duration'],data['b']+5.),3)
    frames=fr(last-head)
    cuts=frame_plan(data,head,frames)
    title=safe_name(clip.get('title','片段'),42)
    job.report(.01,'准备时间线',title)
    # All partial media live in a unique temporary directory on the output drive.
    with tempfile.TemporaryDirectory(prefix='.timeline_',dir=destination) as stage:
        stage=Path(stage)
        folder=stage/'素材'
        folder.mkdir()
        picture=folder/'回放画面.mp4'
        voice=folder/'回放原声.wav' if meta['tracks'] else None
        bed=folder/'背景音乐.wav' if music else None
        handles(job,meta,data,settings,picture,voice,head,last,wh,frames,layered)
        if bed:music_bed(job,music,voice,bed,cuts,settings,layered)
        selected,extras=picture,[]
        if layered:
            from layers_xml import export_planes
            selected,extras=export_planes(job,project,clip,data,settings,cache,stage,destination,wh,picture,frames,cuts[-1][1])
        job.report(.96,'写入剪点和字幕')
        xml=stage/(title+'.xml')
        srt=stage/(title+'.srt')
        paths=[destination/'素材'/p.name if p else None for p in (selected,voice,bed)]
        xml.write_text(xml_document(title,paths,wh,cuts,frames,data['marker'],extras),encoding='utf8')
        E.parse(xml)
        write_srt(srt,data['lines'])
        tips=['点灯  ·  在达芬奇里接着剪','',
              '1. 保留整个文件夹。打开一个空项目，选择「文件 → 导入 → 时间线」，选同级的 XML。允许自动导入源素材。',
              '2. 时间线从 00:00:00:00 开始。若提示帧率，请选 30 fps。素材离线时，重新链接到这个文件夹内的「素材」。']
        if srt.is_file():tips+=['3. 把同名 SRT 导入媒体池，拖到最上方的字幕轨并对齐片头。SRT 本身不含排版样式。']
        else:tips+=['3. 这一段没有可用字幕，可在达芬奇里新建字幕轨。']
        if layered:
            tips+=['','本包按 30 fps 分轨。合成对照.mp4 用于核对画面和声音，没有额外压入点灯字幕。原片画面自带的文字仍会显示。',
                   '主画面可调整剪点。素材里的回放画面.mp4 是不加效果的备用画面。背景位于主画面下方，叠加素材在上方。',
                   '透明图层是独立的 ProRes 4444 MOV，变换、淡入淡出、抠像、调色已经渲染到对应图层里。可移动、剪短、隐藏和删除。若边缘异常，检查素材属性里的 Alpha 模式，选直通。',
                   '有调色或绿幕设置时，参数文件夹内附点灯专用 .ddfx 预设。可在点灯重新导入并调整。这些参数不会变成达芬奇调色节点。',
                   '上方的「效果」片段包含其所在区间的合成画面。更改下层内容时，先禁用或移除对应效果片段，再重新加效果。',
                   '素材声音在独立的 WAV 轨上，保留点灯选定的音量和淡化。多个声音叠加后，请检查电平。']
        else:tips+=['','画面保留原片的完整构图，未压入新字幕、裁边或局部推近。原视频已经压入的文字仍然可见。']
        if voice:tips+=['此处交接原录音轨。若要交接混合录音中的人声与背景，请先在点灯中分离人声，由多轨导出分轨音频。']
        if bed:tips+=['背景音乐可以单独移动、删除或调节。音量、淡入淡出和已启用的语音避让都写入配乐文件。']
        chapters=(meta.get('handoff') or {}).get('items',[])
        unit='交接视频' if chapters else '原回放'
        tips+=['',f'画面 {wh[0]} × {wh[1]}，30 fps。保留 {len(cuts)} 段，合计 {cuts[-1][1]} 帧。',
               f'连续素材在{unit}的位置为 {timecode(head,"exact")} 至 {timecode(last,"exact")}。剪点前后最多多留 5 秒。','',
               '剪辑保留的范围'+('　·　同时列出对应的原直播时间' if chapters else '')]
        for i,(a,b) in enumerate(data['ranges'],1):
            tips+=[f'{i:02}    {unit}    {timecode(a,"exact")} → {timecode(b,"exact")}']
            for ch in chapters:
                start,end=max(a,ch['a']),min(b,ch['b'])
                if end-start<.0005:continue
                shift=ch['origin']-ch['a']
                tips+=[f'      原直播    {timecode(start+shift,"exact")} → {timecode(end+shift,"exact")}    {ch["title"]}']
        (stage/'接着剪.txt').write_text('\n'.join(tips)+'\n',encoding='utf-8-sig')
        job.check()
        folder.rename(destination/'素材')
        for p in stage.iterdir():p.rename(destination/p.name)
    job.report(1,'时间线已就绪')
    if layered:
        return [str(destination/xml.name)]+[str(p) for p in sorted(destination.rglob('*')) if p.is_file() and p.suffix!='.xml']
    return [str(destination/xml.name)]+([str(destination/srt.name)] if srt.is_file() or (destination/srt.name).is_file() else [])+[str(p) for p in paths if p]+[str(destination/'接着剪.txt')]
