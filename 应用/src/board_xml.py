"""Conform a free edit to self-contained XML without changing a Resolve session."""
import xml.etree.ElementTree as E
import shutil
from media import safe_name,SAFE_PROTOCOLS
from interchange import el,rate,tc,samples,add_file
from layers_xml import preset
from board_render import checked,stamp,end
def export(r,out,folder,title):
    files=out/'素材';files.mkdir()
    opts=out/'参数';opts.mkdir()
    seqroot=E.Element('xmeml',version='5')
    seq=el(seqroot,'sequence',id='sequence-1')
    el(seq,'name',title);el(seq,'duration',r.frames);rate(seq);tc(seq)
    section=el(seq,'media')
    video=el(section,'video');audio=el(section,'audio')
    wh=(r.w,r.h)
    samples(el(video,'format'),wh);el(audio,'numOutputChannels',2);samples(el(audio,'format'))
    serial=0;references={}
    def item(lane,p,a,b,vision=True,total=None,offset=0,label=None):
        nonlocal serial
        serial+=1
        target=folder/'素材'/p.name
        total=total or b-a
        c=el(lane,'clipitem',id='seg'+str(serial))
        if not vision:c.set('premiereChannelType','stereo')
        el(c,'name',label or p.name);el(c,'enabled','TRUE');el(c,'duration',total);rate(c)
        for k,v in zip(('start','end','in','out'),(a,b,offset,offset+b-a)):el(c,k,v)
        if vision:
            el(c,'anamorphic','FALSE');el(c,'pixelaspectratio','square')
            if p.suffix=='.mov':el(c,'alphatype','straight')
        first=p not in references
        if first:references[p]=str(serial)
        add_file(c,references[p],target,total,wh if vision else None,first)
        st=el(c,'sourcetrack');el(st,'mediatype','video' if vision else 'audio');el(st,'trackindex',1)
    layers=r.tracks_of('video')[::-1]
    total=sum(len(r.track_items(t['id'])) for t in layers)
    index=0
    for i,t in enumerate(layers):
        rows=[]
        for c in r.track_items(t['id']):
            a,b=max(r.lo,c['start']),min(r.hi,end(c))
            r.job.check()
            if not rows or rows[-1][1]>a:
                lane=el(video,'track');el(lane,'name',t['name'])
                rows.append([lane,b])
            lane=rows[-1][0];rows[-1][1]=b
            index+=1
            tag=f'V{i+1:02}_{index:03}_'+safe_name(c.get('name',t['name']),28)
            # Top and overlapping plates carry straight alpha. The bottom
            # layer has the user-selected timeline background where needed.
            alpha=bool(len(rows)>1 or i>0)
            if alpha and shutil.disk_usage(out).free<30_000_000+(b-a)/r.fps*r.w*r.h*6.5:
                raise ValueError('透明分轨素材占用较大，请换到空间充足的目录。')
            file=files/(tag+('.mov' if alpha else '.mp4'))
            r.picture(file,a,b,only=c,transparent=alpha,progress=r.report(.46+.4*(index-1)/max(total,1),.4/max(total,1),'分轨画面 '+str(index)+' / '+str(total)))
            item(lane,file,a-r.lo,b-r.lo)
            preset(opts,tag,c,r.db)
    patches=[]
    for c in sorted(r.items,key=lambda x:x['start']):
        if (r.kind(c)=='fx' and not (c.get('primaryOnly') and c.get('effect')=='punch')) or r.kind(c)=='title' and c.get('graphic'):
            a,b=max(c['start'],r.lo)-r.lo,min(end(c),r.hi)-r.lo
            if patches and a<patches[-1][1]:patches[-1][1]=max(b,patches[-1][1])
            else:patches.append([a,b])
    if patches:
        layer=el(video,'track');el(layer,'name','特效与图文')
        for i,(a,b) in enumerate(patches):
            file=files/(f'FX_{i+1:03}_区间效果.mp4')
            r.job.run([*SAFE_PROTOCOLS,'-ss',stamp(max(0,(a-.01)/r.fps)),'-i',r.video_file,'-an','-sn',
                       '-map','0:v:0','-c:v','libx264','-threads',5,'-crf',15,'-preset','veryfast','-pix_fmt','yuv420p','-bf',0,'-frames:v',b-a,'-r',r.fps,file],timeout=max(120,(b-a)/2))
            checked(r.job,file,b-a,r.fps)
            item(layer,file,a,b)
            r.job.report(.86+.07*(i+1)/len(patches),'写入效果区间')
    for j,t in enumerate(r.buses,1):
        src=r.stems[t['id']]
        dst=files/(f'A{j:02}_'+safe_name(t['name'],28)+'.wav')
        src.replace(dst)
        lane=el(audio,'track',premiereTrackType='Stereo')
        el(lane,'name',t['name'])
        edges={r.lo,r.hi}
        rows=r.track_items(t['id'])
        for c in rows:edges.update((max(c['start'],r.lo),min(end(c),r.hi)))
        edges=sorted(edges)
        for a,b in zip(edges,edges[1:]):
            active=[c for c in rows if c['start']<b and end(c)>a]
            if not active:continue
            item(lane,dst,a-r.lo,b-r.lo,False,r.frames,a-r.lo,' + '.join(str(c.get('name',t['name'])) for c in active)[:70])
    if r.master:r.master.replace(out/'总混音.wav')
    for mark in r.doc.get('markers',[]):
        if not r.lo<=mark['f']<r.hi:continue
        node=el(seq,'marker')
        el(node,'name',str(mark.get('name') or '标记'));el(node,'in',mark['f']-r.lo);el(node,'out',-1)
    for rate_el in seqroot.iter('timebase'):rate_el.text=str(r.fps)
    E.indent(seqroot,space='  ')
    xml=out/(title+'.xml')
    xml.write_bytes(b'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n'+E.tostring(seqroot,encoding='utf-8'))
    assert int(E.parse(xml).findtext('sequence/duration'))==r.frames
    text=f"""点灯　多轨接剪
保留这个文件夹的全部内容。在达芬奇空项目里选择「文件 → 导入 → 时间线」，打开 XML。
本时间线为 {r.fps} fps，{r.w} × {r.h}，合计 {r.frames} 帧。移动文件后若提示素材离线，请重新链接到「素材」子目录。
上层叠加和同轨重叠的图像使用带透明通道的 MOV，Alpha 属性用直通。画面位置、变速、遮罩与调色已渲染到各自片段内。
「参数」中的 .ddfx 能在点灯重新导入。全画面效果和图文会在最上层覆盖对应区间，重做时先停用这一段。
普通字幕另存为同名 SRT（如有）。将 SRT 导入后拖到时间线零点。可从点灯改字或调整字幕样式后再导出。
每条音轨共用一条按时间线对齐的 WAV，XML 记录了切口。同一音轨上叠放的声音已合成。音量、均衡和压缩已处理。
如需完全保留总线处理结果，请将原分轨静音，再放入同目录的总混音 WAV。不要同时播放两组声音。
剪点.csv 记录各段素材时间。「合成对照.mp4」供检查画面与混音，未压入普通字幕。
"""
    (out/'接着剪.txt').write_text(text,encoding='utf-8-sig')
