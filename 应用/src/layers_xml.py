"""Create independent picture and audio clips for XML interchange.

Transparent overlays carry their own transform, key and colour as straight alpha.
Only scene-wide effects need a rendered interval from the reference composite.
"""
from pathlib import Path
import shutil,math,os,tempfile
import pool
from media import probe,SAFE_PROTOCOLS,safe_name,save_json
from grading import key_values,active,grade_values,encoded,grid,sample
from composite import Composition,dimensions,layout,fades
from cut import encode,number
from interchange import FPS,fr,valid_stem

LANES={'back':'背景','v2':'叠加','v3':'上层','a3':'声音','fx':'效果'}
FX={'mono':'黑白','warm':'暖调','cool':'冷调','negative':'反相','cinema':'电影遮幅',
    'flash':'闪白','black':'压暗','blur':'柔焦','mirror':'水平翻转','pixel':'马赛克'}


def visual_span(start,duration,frames,inclusive=False):
    """Match the MP4 time predicates at the sample instant of each frame.

    The transform and FX filters use [start,end) with six decimal places.
    Punch uses FFmpeg between() with both endpoints included at four places.
    Rounding to the nearest frame drops the last frame of a fractional span.
    """
    digits=4 if inclusive else 6
    scale=10**digits
    a=round(float(f'{start:.{digits}f}')*scale)*FPS
    b=round(float(f'{start+duration:.{digits}f}')*scale)*FPS
    return max(0,(a+scale-1)//scale),min(frames,(b//scale+1) if inclusive else (b+scale-1)//scale)


def preset(folder,name,item,db):
    if not (key_values(item.get('key'))['enabled'] or active(item.get('grade'))):return
    g=grade_values(item.get('grade'))
    lut=pool.external_lut(db,g['lut'])
    g['lut']=''
    data={'format':'diandeng-effect-1','grade':g,'key':key_values(item.get('key'))}
    if lut is not None:data['cube']=encoded(sample(lut,grid()))
    save_json(folder/(name+'.ddfx'),data)


def plate(job,comp,wh,frames,layer,path,src=None,crop=False,update=None):
    w,h=wh
    duration=frames/FPS
    comp.chain=[]
    transparent=path.suffix=='.mov'
    if transparent:
        comp.chain.append(f'color=black@0:s={w}x{h}:r={FPS}:d={duration+.1:.6f},format=rgba[backing]')
    if src:
        inputs=[*SAFE_PROTOCOLS,'-i',src]
        shape=layout(layer.get('visual'))
        ow,oh=dimensions(w,h,w,h,shape)
        ops='setpts=PTS-STARTPTS'
        if crop:ops+=',crop=trunc(iw*0.928/2)*2:trunc(ih*0.928/2)*2:(iw-ow)/2:0'
        ops+=f',scale={ow}:{oh}:flags=bicubic,setsar=1'
        label=comp.keyed(comp.apply('0:v',ops),layer,False)
        if transparent:label=comp.over('backing',label,shape,0,duration,True)
    else:
        inputs=comp.inputs
        label=comp.plane('backing',(layer,0,comp.planes[0][2],0,layer.get('length',duration)),FPS)
    dest='yuva444p10le' if transparent else 'yuv420p'
    comp.chain.append(f'[{label}]scale=out_color_matrix=bt709:out_range=tv:flags=bicubic,format={dest}[final]')
    (comp.temp/'plate.txt').write_text(';\n'.join(comp.chain),encoding='ascii')
    codec=['-c:v','prores_ks','-profile:v',4,'-alpha_bits',16,'-pix_fmt',dest] if transparent else [
        '-c:v','libx264','-preset','veryfast','-crf',16,'-g',FPS,'-pix_fmt',dest,'-movflags','+faststart']
    job.run([*inputs,'-/filter_complex','plate.txt','-map','[final]','-an','-sn','-dn','-map_metadata','-1',
             '-map_chapters','-1',*codec,'-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv',
             '-threads',6,'-r',FPS,'-frames:v',frames,path],
            cwd=comp.temp,seconds=duration,progress=update,timeout=max(240,duration*24))
    check=pool.inspect(job,path)
    if (check['width'],check['height'])!=wh or fr(check['duration'])!=frames or check['alpha']!=transparent:
        raise ValueError('交接图层校验失败，请检查「'+path.name+'」的尺寸、时长和透明通道。')


def sound(job,info,layer,path,frames,delay,seconds):
    gain=number(layer.get('volume'),100,0,200)/100
    a,b=fades(layer,seconds)
    # A WAV clip starts on a timeline frame. Keep the offset inside that
    # frame as PCM silence so the first transient lands on the intended sample.
    filter0=f'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=end_sample={round(seconds*48000)},asetpts=N/SR/TB,volume={gain:.4f}'
    if a:filter0+=f',afade=t=in:d={a:.6f}'
    if b:filter0+=f',afade=t=out:st={seconds-b:.6f}:d={b:.6f}'
    if delay:filter0+=f',adelay={delay}S:all=1'
    filter0+=f',apad,atrim=end_sample={frames*1600}'
    job.run([*pool.inargs(info,layer.get('offset',0)),'-map','0:'+str(info['ai']),'-vn','-sn','-dn','-map_metadata','-1',
             '-af',filter0,'-ar',48000,'-ac',2,'-c:a','pcm_s16le',path],timeout=max(120,seconds*3))
    if not valid_stem(path,frames):raise ValueError('交接音效时长异常，请检查'+info['name'])


def submovie(job,source,path,a,b):
    # Frame numbers are on the 30 fps edit clock. Preserve even a one-frame flash.
    job.run([*SAFE_PROTOCOLS,'-ss',f'{a/FPS:.8f}','-i',source,'-map','0:v:0','-an','-sn','-dn',
             '-map_metadata','-1','-map_chapters','-1','-vf','tpad=stop_mode=clone:stop=2',
             '-c:v','libx264','-preset','veryfast','-crf',15,'-pix_fmt','yuv420p','-g',30,'-threads',5,
             '-r',FPS,'-frames:v',b-a,'-movflags','+faststart',path],timeout=max(90,(b-a)/3))
    if fr(pool.inspect(job,path)['duration'])!=b-a:raise ValueError('交接效果时间与原剪辑未对齐。')


def export_planes(job,project,clip,data,settings,cache,stage,destination,wh,master,count,frames):
    reference=stage/'合成对照.mp4'
    folder=stage/'素材'
    seconds=frames/FPS
    extras=[]
    main=master
    def add(lane,path,a,b):
        uid=f'{lane}-{len(extras)+1:02}'
        extras.append(dict(lane=lane,path=destination/'素材'/path.name,start=a,end=b,uid=uid))
    # Never send absolute source paths or unrelated media to a collaboration folder.
    with tempfile.TemporaryDirectory(prefix='plates_',dir=cache) as scratch:
        comp=Composition(cache.parent,scratch,clip,data['duration'],0,*wh)
        v=layout(clip.get('visual'))
        matte=key_values(clip.get('key'))['enabled'] or v!=layout(None)
        # Fail before a very large intermediate exhausts the destination drive.
        occupied=(count/FPS if matte else 0)+sum(x[-1] for x in comp.planes)
        approx=int((occupied*15_000_000+seconds*1_400_000)*wh[0]*wh[1]/(1920*1080)+25_000_000)
        if shutil.disk_usage(folder).free<approx:
            raise ValueError('分轨包需要额外空间存放透明素材，请换到空间充足的磁盘，或导出单条 MP4。')
        job.report(.27,'正在合成对照视频')
        encode(job,project['meta'],clip,project['lines'],project['quiet'],{**settings,'captions':False,'smooth':False},cache,reference,False,
               update=lambda x:job.report(.27+x*.29,'合成无字幕对照视频','保留可导入的单独字幕'))
        if matte or active(clip.get('grade')) or settings.get('crop'):
            main=folder/('主画面_透明.mov' if matte else '主画面_调色.mp4')
            plate(job,comp,wh,count,clip,main,master,settings.get('crop'),lambda x:job.report(.56+.12*x,'处理主画面'))
            preset(stage/'参数','主画面',clip,comp.db)
        # Each overlay is rendered on transparent black at its own start, without other layers or audio.
        for i,(l,_,m,t,d) in enumerate(comp.planes):
            job.check()
            a,b=visual_span(t,d,frames)
            if a>=b:continue
            label=f"{LANES[l['track']]}_{i+1:02}_"+safe_name(m['name'],26)
            path=folder/(label+'.mov')
            loc={**l,'start':0,'length':d,'sound':False}
            sub=Composition(cache.parent,scratch,{'layers':[loc]},(b-a)/FPS,0,*wh)
            plate(job,sub,wh,b-a,loc,path,update=lambda x:job.report(.68+.16*(i+x)/max(len(comp.planes),1),'生成透明视频图层',m['name']))
            preset(stage/'参数',label,l,comp.db)
            add(l['track'],path,a,b)
        for i,(l,_,m,t,d) in enumerate(comp.audio):
            start=round(t*48000)
            a,delay=divmod(start,1600)
            b=min((start+round(d*48000)+1599)//1600,frames)
            if a>=b:continue
            path=folder/(f"声音_{i+1:02}_"+safe_name(m['name'],26)+'.wav')
            job.report(.84+i*.05/len(comp.audio),'单独保存素材声音',m['name'])
            sound(job,m,l,path,b-a,delay,d)
            add('a3',path,a,b)
        spans=[(*visual_span(t,d,frames),FX[l['effect']]) for l,t,d in comp.effects if l.get('amount',100)]
        if settings.get('punch') and seconds>1.2:
            t=max(0,data['marker']-.11)
            spans.append((*visual_span(t,3.24,frames,True),'画面推近'))
        # Merge only overlapping full-frame FX. The underlying plates stay editable.
        merged=[]
        for a,b,title in sorted(spans):
            if a>=b:continue
            if merged and merged[-1][1]>a:
                merged[-1][1]=max(b,merged[-1][1])
                merged[-1][2]+='·'+title
            else:merged.append([a,b,title])
        for i,(a,b,title) in enumerate(merged):
            job.report(.89+i*.06/len(merged),'准备特效片段',title)
            path=folder/(f'效果_{i+1:02}_'+safe_name(title,32)+'.mp4')
            submovie(job,reference,path,a,b)
            add('fx',path,a,b)
    return main,extras
