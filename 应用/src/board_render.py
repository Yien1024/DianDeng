"""Local multitrack renderer. Edit windows use frame and sample intervals [in, out)."""
import csv,hashlib,json,math,os,re,shutil,tempfile,time,uuid,wave,base64
from pathlib import Path
import board,pool,grading,cut
from grading import n
from media import SAFE_PROTOCOLS,FFPROBE,save_json,timecode,safe_name,trim_cache
from composite import Composition

def end(c):return c['start']+c['len']
def visible(c,a,b):return c['start']<b and end(c)>a
def ff(x):return f'{float(x):.8f}'.rstrip('0').rstrip('.') or '0'
def stamp(sec):return f'{sec:.8f}'
def qcolor(value,default='#ffffff'):
    return value if isinstance(value,str) and re.fullmatch(r'#[0-9a-fA-F]{6}',value) else default
def ass_color(s,alpha='00'):
    return '&H'+alpha+s[5:7]+s[3:5]+s[1:3]
def expr(c,k,u,default=0):
    lo,hi=board.POINTS[k]
    keys=c.get('anim',{}).get(k) or []
    val=lambda v:ff(n(v,default,lo,hi))
    if not keys:return val(c.get(k))
    # Clipped ramps have constant depth for the expression evaluator.
    parts=[val(keys[0]['v'])]
    for a,b in zip(keys,keys[1:]):
        v=ff(n(b['v'],default,lo,hi)-n(a['v'],default,lo,hi))
        parts.append(f'({v})*clip((({u})-{a["f"]})/{b["f"]-a["f"]},0,1)')
    return '('+'+'.join(parts)+')'
def crop(c,m):
    # Crops are percentages of the source, independent from the chosen project aspect ratio.
    left=n(c.get('left'),0,0,90);right=n(c.get('right'),0,0,95-left)
    top=n(c.get('top'),0,0,90);bottom=n(c.get('bottom'),0,0,95-top)
    w,h=m['width'],m['height']
    x,y=round(w*left*.01),round(h*top*.01)
    cw=max(1,min(w-x,round(w*(100-left-right)*.01)))
    ch=max(1,min(h-y,round(h*(100-top-bottom)*.01)))
    return x,y,cw,ch
def fitted(c,w,h,cw,ch):
    u,v=w/cw,h/ch
    if c.get('fit')!='stretch':u=v=(max if c.get('fit')=='fill' else min)(u,v)
    return cw*u,ch*v
def pan(v,channels='stereo'):
    p=n(v,0,-100,100)*.01
    if abs(p)<.0001 and channels=='stereo':return ''
    a,b,c,d={'mono':(.5,.5,.5,.5),'swap':(0,1,1,0),'left':(1,0,1,0),'right':(0,1,0,1)}.get(channels,(1,0,0,1))
    l,r=min(1,1-p),min(1,1+p)
    return f',pan=stereo|FL={ff(a*l)}*FL+{ff(b*l)}*FR|FR={ff(c*r)}*FL+{ff(d*r)}*FR'
def gain(db):return ff(10**(n(db,0,-60,18)/20)) if n(db,0,-60,18)>-60 else '0'
def busfx(t,master=False):
    out='anull'
    if t.get('hp'):out+=f',highpass=f={ff(n(t["hp"],80,20,400))}:p=2'
    for name,f in [('lo','bass=f=180:t=q:w=0.707'),('mid','equalizer=f=1200:t=q:w=1'),('hi','treble=f=6200:t=q:w=0.707')]:
        g=n(t.get(name),0,-15,15)
        if g:out+=','+f+':g='+ff(g)
    if t.get('compress'):
        out+=f',acompressor=threshold={ff(10**(n(t.get("threshold"),-18,-42,-4)/20))}:ratio={ff(n(t.get("ratio"),3,1,12))}:attack=10:release=180:knee=2.82:link=maximum:detection=rms'
    out+=pan(t.get('pan'),t.get('channels','stereo'))+',volume='+gain(t.get('db'))
    if master and t.get('limit',True):out+=',alimiter=limit=0.96605:attack=4:release=65:level=0:latency=1'
    return out
def tempo(rate):
    stages=[]
    while rate>2:stages.append(2);rate/=2
    while rate<.5:stages.append(.5);rate*=2
    if abs(rate-1)>.00001:stages.append(rate)
    return ''.join(',atempo='+ff(x) for x in stages)
def fades(c):
    a=round(n(c.get('fi'),0,0,c['len']))
    return a,round(n(c.get('fo'),0,0,c['len']-a))
def ramp(c):
    a,b=fades(c)
    def part(key,value):
        if not value:return 0,0
        total=round(n(c.get(key+'N'),value,value,864000))
        offset=round(n(c.get(key+'S'),0,0,total-value))
        return total,offset
    return *part('fi',a),*part('fo',b)
def checked(job,path,frames,fps,video=True):
    if not path.is_file() or path.stat().st_size<40:raise ValueError('没有生成可读取的文件。')
    info,_=job.run(['-v','error',*SAFE_PROTOCOLS,'-show_entries','stream=codec_type,nb_frames,width,height,duration,duration_ts,sample_rate,time_base,avg_frame_rate,channels:format=duration','-of','json',path],tool=FFPROBE,timeout=60)
    data=json.loads(info)
    streams={v['codec_type']:v for v in data['streams']}
    if video:
        v=streams.get('video')
        if not v or int(v.get('nb_frames') or 0)!=frames:raise ValueError('生成视频的帧数不符，未替换现有文件。')
    else:
        a=streams.get('audio')
        if not a or int(a['sample_rate'])!=48000 or int(a['duration_ts'])!=frames*(48000//fps):raise ValueError('音频采样数与剪点有偏差。')
    return streams

class Render:
    def __init__(self,job,store,d,tmp,preview=False):
        self.job,self.store,self.tmp=job,store,Path(tmp)
        doc=self.doc=d['doc']
        total=board.validate(doc)
        self.fps=doc['fps'];self.spf=48000//self.fps
        if not total:raise ValueError('先把素材放到时间线上。')
        self.lo=int(n(d.get('start'),0,0,total-1))
        self.hi=int(n(d.get('end'),total,self.lo+1,total))
        self.frames=self.hi-self.lo
        self.length=self.frames/self.fps
        size=540 if preview else int(n(d.get('height'),1080,240,2160))//2*2
        ratio=board.RATIOS[doc['ratio']]
        self.w,self.h=(round(size*ratio/2)*2,size) if ratio>=1 else (size,round(size/ratio/2)*2)
        self.preview=preview
        self.reverse=False
        self.opts=d
        self.db=pool.catalog(store.base)
        self.bank={}
        self.tracks=doc['tracks']
        solo=bool(d.get('solo')) and any(t.get('solo') for t in self.tracks if t['kind']=='audio')
        self.rows={t['id']:t for t in self.tracks if not t.get('mute') and not (t['kind']=='audio' and solo and not t.get('solo'))}
        self.items=[c for c in doc['items'] if c['track'] in self.rows and c.get('enabled',True) and visible(c,self.lo,self.hi)]
        self.tracks_of=lambda kind:[t for t in self.rows.values() if t['kind']==kind]
        self.has_sound=any(self.kind(c)=='audio' for c in self.items)
        self.has_image=any(self.kind(c) in ('title','video') for c in self.items)
        self.stems={}
        self.master=None
        self.video_file=None
        self.crf=23 if preview else int(n(d.get('crf'),17,13,25))
        self.codec='libx264'
        self.buses=[t for t in self.tracks_of('audio') if any(c['track']==t['id'] for c in self.items)]
    def kind(self,c):return self.rows[c['track']]['kind']
    def track_items(self,id):
        return sorted((c for c in self.items if c['track']==id),key=lambda x:x['start'])
    def src(self,c):
        uid=c['asset']
        if uid not in self.bank:
            self.bank[uid]=board.source(self.job,self.store,self.doc.get('owner'),uid,self.db)
        m=self.bank[uid]
        if self.kind(c)=='audio' and not m.get('audio'):raise ValueError('素材中找不到音轨，请重新链接「'+m['name']+'」。')
        if self.kind(c)=='video' and m['kind']=='audio':raise ValueError('无法把声音放在画面轨上。')
        if not c.get('loop') and m.get('duration') and (c.get('off',0)>=m['duration'] or (not c.get('freeze') and c.get('off',0)+c['len']*c.get('rate',1)/self.fps>m['duration']+.18)):
            raise ValueError('「'+m['name']+'」素材长度不足，请缩短片段或调整入点。')
        return m
    def parts(self,kind,threshold=18):
        a=self.lo
        # Keep the cost of short animated effects proportional to their actual length.
        boundaries=set()
        if kind=='video':
            for c in self.items:
                if self.kind(c)=='fx' and c.get('effect') in ('impact','shake','bloom'):
                    boundaries.update([c['start'],end(c)])
        edges=sorted(x for x in boundaries if self.lo<x<self.hi)
        edge=0
        if kind=='audio':items=[c for c in self.items if self.kind(c)=='audio']
        else:items=[c for c in self.items if self.kind(c)=='video']
        items.sort(key=lambda x:x['start'])
        while a<self.hi:
            b=min(self.hi,a+self.fps*(180 if kind=='audio' else 75))
            while edge<len(edges) and edges[edge]<=a:edge+=1
            if edge<len(edges):b=min(b,edges[edge])
            if self.reverse and kind=='video':
                # FFmpeg reverse buffers decoded frames. Bound each group to ~160 MiB of YUV420.
                b=min(b,a+max(2,min(self.fps*4,110000000//(self.w*self.h))))
            active=[c for c in items if visible(c,a,b)]
            if len(active)>threshold:
                ends=[c['start'] for c in active[threshold:] if c['start']>a]
                if ends:b=min(b,ends[0])
            if b<=a:raise ValueError('无法确定导出范围。')
            yield a,b
            a=b
    def add_input(self,ins,c,a,b):
        m=self.src(c)
        offset=n(c.get('off'),0,0,86400)
        rate=n(c.get('rate'),1,.25,4)
        point=offset+(max(a,c['start'])-c['start'])*rate/self.fps
        duration=(min(b,end(c))-max(a,c['start']))*rate/self.fps
        if c.get('freeze') and self.kind(c)=='video':point,duration=offset,.12
        args=['-threads',2]
        if c.get('loop') and m['duration']:
            args+=['-stream_loop','-1'];point%=m['duration']
        init=pool.inargs(m,point)
        if m['kind']!='image':init=init[:-2]+['-t',stamp(duration+.34)]+init[-2:]
        idx=len(ins);ins.append(args+init)
        return m,idx
    def run(self,ins,chain,outs,stem,seconds,progress=None):
        txt=self.tmp/(stem+'.txt')
        txt.write_text(';\n'.join(chain),encoding='utf8')
        inputs=[a for block in ins for a in block]
        if sum(len(str(x))+3 for x in inputs+outs)>30200:
            raise ValueError('同时叠加的素材路径过长，请先合成部分轨道。')
        self.job.run([*inputs,'-/filter_complex',txt.name,*outs],cwd=self.tmp,seconds=seconds,progress=progress,
                     timeout=max(240,seconds*55))
    def join(self,paths,dst,kind):
        if len(paths)==1:
            paths[0].replace(dst)
            return
        manifest=self.tmp/'join.txt'
        manifest.write_text(''.join("file '"+p.name+"'\n" for p in paths),encoding='ascii')
        self.job.run([*SAFE_PROTOCOLS,'-f','concat','-safe',1,'-i',manifest.name,'-map','0:'+kind+':0','-c','copy',dst],cwd=self.tmp,timeout=max(90,self.length))
    def report(self,start,span,msg):
        return lambda progress:self.job.report(start+progress*span,msg,self.doc['name'])
    def sound(self,stems=False,low=0,span=.24):
        if not self.has_sound:return None
        segments={'mix':[]}
        if stems:segments.update({t['id']:[] for t in self.buses})
        for k,(a,b) in enumerate(self.parts('audio',26)):
            self.job.check()
            ins,chain,outs=[],[],[]
            total=(b-a)*self.spf
            length=(b-a)/self.fps
            refs={}
            for i,t in enumerate(self.buses):
                pieces=[]
                for c in self.track_items(t['id']):
                    if not visible(c,a,b):continue
                    m,j=self.add_input(ins,c,a,b)
                    sh=max(0,c['start']-a)
                    skip=max(0,a-c['start'])
                    dur=(min(b,end(c))-max(a,c['start']))*self.spf
                    rate=n(c.get('rate'),1,.25,4)
                    ops=f'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=N/SR/TB{tempo(rate)},apad,atrim=end_sample={dur},asetpts=N/SR/TB'
                    fi,si,fo,so=ramp(c)
                    if c.get('anim',{}).get('db') or skip and (fi or fo) or c.get('fiN') or c.get('foN'):
                        g=expr(c,'db',f't*{self.fps}+{skip}')
                        vol=f'if(lte({g},-60),0,pow(10,({g})/20))'
                        if fi:vol+=f'*clip((t*{self.fps}+{skip+si})/{fi},0,1)'
                        if fo:vol+=f'*clip(({c["len"]+so-skip}-t*{self.fps})/{fo},0,1)'
                        ops+=f",asetnsamples=n=96:p=0,volume='{vol}':eval=frame"
                    else:
                        ops+=',volume='+gain(c.get('db'))
                        if fi:ops+=f',afade=t=in:ss=0:ns={fi*self.spf}'
                        if fo:ops+=f',afade=t=out:ss={(c["len"]-fo)*self.spf}:ns={fo*self.spf}'
                    ops+=pan(c.get('pan'),c.get('channels','stereo'))
                    if sh:ops+=f',adelay={sh*self.spf}S:all=1'
                    chain.append(f'[{j}:{m["ai"]}]{ops}[part{j}]')
                    pieces.append(f'[part{j}]')
                base=f'pad{i}'
                chain.append(f'anullsrc=r=48000:cl=stereo:d={stamp(length+.03)},aformat=sample_fmts=fltp,atrim=end_sample={total}[{base}]')
                if pieces:
                    chain.append(f'[{base}]' + ''.join(pieces)+f'amix=inputs={1+len(pieces)}:duration=first:normalize=0[sum{i}]')
                    base=f'sum{i}'
                chain.append(f'[{base}]{busfx(t)},apad,atrim=end_sample={total},asetpts=N/SR/TB[bus{i}]')
                refs[t['id']]=f'bus{i}'
            trigger=self.doc.get('trigger') or 'a1'
            duck=[t for t in self.buses if t['id']!=trigger and t.get('duck')]
            if duck and trigger in refs:
                chain.append(f'[{refs[trigger]}]asplit={1+len(duck)}[dry]'+''.join(f'[side{i}]' for i in range(len(duck))))
                refs[trigger]='dry'
                for i,t in enumerate(duck):
                    chain.append(f'[{refs[t["id"]]}][side{i}]sidechaincompress=threshold=.040:ratio=5:attack=15:release=360:link=maximum:detection=rms,apad,atrim=end_sample={total}[duck{i}]')
                    refs[t['id']]=f'duck{i}'
            mixed=[]
            def dest(label,key,j):
                p=self.tmp/f'a{k}_{j}.wav'
                segments[key].append(p)
                outs.extend(['-map','['+label+']','-vn','-sn','-dn','-map_metadata','-1','-ar','48000','-ac','2','-c:a','pcm_s16le',p])
            for i,(uid,r) in enumerate(refs.items()):
                if stems:
                    chain.append(f'[{r}]asplit=2[stem{i}][tap{i}]')
                    dest(f'stem{i}',uid,i)
                    r=f'tap{i}'
                mixed.append('['+r+']')
            flip=',areverse' if self.reverse else ''
            chain.append(''.join(mixed)+f'amix=inputs={len(mixed)}:duration=longest:normalize=0,'+
                         busfx(self.doc.get('master',{}),True)+f',apad,atrim=end_sample={total}{flip},asetpts=N/SR/TB[master]')
            dest('master','mix','master')
            self.run(ins,chain,outs,'audio',length,self.report(low+span*(a-self.lo)/self.frames,span*(b-a)/self.frames,'处理音轨和混音'))
        for j,(uid,paths) in enumerate(segments.items()):
            p=self.tmp/f'bus_{j}.wav'
            if self.reverse:paths.reverse()
            self.join(paths,p,'a')
            checked(self.job,p,self.frames,self.fps,False)
            if uid=='mix':self.master=p
            else:self.stems[uid]=p
        return self.master

    def subtitles(self,a=None,b=None):
        a=self.lo if a is None else a;b=self.hi if b is None else b
        for i,t in enumerate(self.tracks_of('title')[::-1]):
            for c in self.track_items(t['id']):
                if not visible(c,a,b):continue
                txt=str(c.get('text','')).strip()[:800]
                if txt:yield i,c,(max(c['start'],a)-a)/self.fps,(min(b,end(c))-a)/self.fps,txt
    def write_srt(self,p):
        lines=sorted(((a,b,txt) for i,c,a,b,txt in self.subtitles() if not c.get('graphic')),key=lambda x:x[0])
        if lines:p.write_text(cut.srt_text(lines),encoding='utf-8-sig')
        return bool(lines)
    def ass(self,a,b):
        return self.write_subtitle_file(self.tmp,self.w,self.h,self.fps,a,self.subtitles(a,b),self.opts.get('burn',True))
    @staticmethod
    def write_subtitle_file(tmp,w,h,fps,a,entries,burn=True):
        """Both the source viewer and multitrack delivery use this compositor."""
        head=['[Script Info]','ScriptType: v4.00+','WrapStyle: 2','ScaledBorderAndShadow: yes',
              'YCbCr Matrix: TV.709',f'PlayResX: {w}',f'PlayResY: {h}','','[V4+ Styles]',
              'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding']
        body=['','[Events]','Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text']
        for i,(layer,c,t0,t1,txt) in enumerate(entries):
            if not burn and not c.get('graphic'):continue
            font=max(6,round(min(w,h)*n(c.get('size'),7.5,2,32)/100))
            x=int(w*(.5+n(c.get('x'),0,-100,100)/100));y=int(h*(.5+n(c.get('y'),39,-100,100)/100))
            outlined=n(c.get('stroke'),6,0,25)
            box=c.get('box')
            edge=ass_color(qcolor(c.get('edge'),'#14141b'),'40' if box else '00')
            main=ass_color(qcolor(c.get('color')))
            stroke=ff(font*(.18 if box else outlined/100))
            outline=3 if box else 1
            bold=-1 if c.get('bold',True) else 0
            shadow=ff(0 if box else n(c.get('shadow'),2,0,15)*font*.01)
            head.append(f'Style: s{i},Microsoft YaHei,{font},{main},{main},{edge},&H70080000,{bold},0,0,0,100,100,0,0,{outline},{stroke},{shadow},5,0,0,0,1')
            start=round(t0*1000);stop=round(t1*1000)
            pos=r'{\an5\pos('+str(x)+','+str(y)+')}'
            fi,si,fo,so=ramp(c)
            if fi or fo:
                s0=round(1000*(min(0,c['start']-a)-si)/fps)
                s1=round(1000*(end(c)+so-max(a,c['start']))/fps)
                pos+=r'{\fade(255,0,255,'+','.join(map(str,(s0,s0+round(fi/fps*1000),s1-round(fo/fps*1000),s1)))+')}'
            text=r'\N'.join(cut.wrap_sub(line,max(6,math.floor(w*.92/font*1.1))) for line in txt.splitlines()[:6])
            # Quantise to centiseconds toward the preceding frame, not the following one.
            tc=lambda t:timecode(math.floor(t*100+.00001)*.01,'ass')
            body.append(f'Dialogue: {layer},{tc(t0)},{tc(t1)},s{i},,0,0,0,,{pos}{text}')
        if len(body)<=3:return False
        (tmp/'board.ass').write_text('\n'.join(head+body)+'\n',encoding='utf-8-sig')
        return True
    def add_plane(self,comp,ins,bg,c,a,b):
        fps=self.fps
        m,idx=self.add_input(ins,c,a,b)
        x,y,cw,ch=crop(c,m)
        w,h=fitted(c,self.w,self.h,cw,ch)
        skip=max(0,a-c['start']);at=max(0,c['start']-a)
        frames=min(b,end(c))-max(a,c['start'])
        rate=n(c.get('rate'),1,.25,4)
        if m['kind']=='image' or c.get('freeze'):
            op=f'trim=end_frame=1,format=rgba,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration={stamp(frames/fps+.15)},fps={fps}'
        else:
            op=f'setpts=(PTS-STARTPTS)/{ff(rate)},fps={fps},tpad=stop_mode=clone:stop=4,format=rgba'
        op+=f',trim=end_frame={frames},settb=1/{fps},setpts=N,setsar=1'
        if (cw,ch)!=(m['width'],m['height']):op+=f',crop={cw}:{ch}:{x}:{y}:exact=1'
        if c.get('flipX'):op+=',hflip'
        if c.get('flipY'):op+=',vflip'
        animate=bool(c.get('anim',{}).get('scale'))
        limit=min(3,4*self.w/w,4*self.h/h,math.sqrt(24000000/(w*h)))
        scale=min(limit,n(c.get('scale'),100,3,300)/100)
        static=1 if animate else scale
        if animate:static=min(limit,1)
        tw,th=max(2,round(w*static)),max(2,round(h*static))
        op+=f',scale={tw}:{th}:flags=bicubic,format=rgba,setsar=1'
        src=comp.apply(f'{idx}:{m["vi"]}',op)
        if c['asset']=='@main':
            origin=max(a,c['start'])
            for t in self.tracks_of('fx')[::-1]:
                for fx in self.track_items(t['id']):
                    if fx.get('effect')!='punch' or not fx.get('primaryOnly') or not visible(fx,origin,origin+frames):continue
                    k=1/(1+n(fx.get('amount'),24,0,100)*.01)
                    focus=n(fx.get('focus'),50,0,100)*.01
                    cx=max(0,min(1-k,focus-k*.5))
                    cropw=max(1,round(tw*k));croph=max(1,round(th*k))
                    normal,zoom=comp.tag(),comp.tag()
                    comp.chain.append(f'[{src}]format=gbrap,split[{normal}][{zoom}]')
                    part=comp.apply(zoom,f'crop={cropw}:{croph}:{round(tw*cx)}:{round(th*(1-k)*.45)}:exact=1,scale={tw}:{th}:flags=bicubic,setsar=1,format=gbrap')
                    lo=fx['start']-origin
                    src=comp.apply(normal+']['+part,f"blend=all_expr=B:enable='gte(n,{lo})*lt(n,{lo+fx['len']})',format=rgba")
        src=comp.keyed(src,c,m.get('alpha',False))
        av=[]
        angle=math.radians(n(c.get('rotate'),0,-180,180))
        if abs(angle)>.00001:av.append(f'rotate={ff(angle)}:ow=rotw({ff(angle)}):oh=roth({ff(angle)}):fillcolor=black@0')
        fi,si,fo,so=ramp(c)
        if av:src=comp.apply(src,','.join(av))
        if c.get('anim',{}).get('opacity') or skip and (fi or fo) or c.get('fiN') or c.get('foN'):
            p1,p2=comp.tag(),comp.tag()
            comp.chain.append(f'[{src}]format=rgba,split[{p1}][{p2}]')
            opacity=expr(c,'opacity',f'N+{skip}',100)
            k=f'({opacity})/100'
            if fi:k+=f'*clip((N+{skip+si})/{fi},0,1)'
            if fo:k+=f'*clip(({c["len"]+so-skip}-N)/{fo},0,1)'
            matte=comp.apply(p2,f"alphaextract,geq=lum='lum(X,Y)*{k}'")
            src=comp.apply(p1+']['+matte,'alphamerge,format=rgba')
        else:
            value=n(c.get('opacity'),100,0,100)
            if value<100:src=comp.apply(src,'colorchannelmixer=aa='+ff(value/100))
            if fi:src=comp.apply(src,f'fade=t=in:s=0:n={fi}:alpha=1')
            if fo:src=comp.apply(src,f'fade=t=out:s={c["len"]-fo}:n={fo}:alpha=1')
        if animate:
            z=expr(c,'scale',f'n+{skip}',100)
            q=f'min({ff(limit)},({z})/100)/{ff(static)}'
            src=comp.apply(src,f"scale=w='max(2,round(iw*{q}))':h='max(2,round(ih*{q}))':eval=frame:flags=bicubic,setsar=1")
        src=comp.apply(src,f'settb=1/{fps},setpts=N+{at}')
        u=f't*{fps}+({a-c["start"]})'
        px=expr(c,'x',u);py=expr(c,'y',u)
        enabled=f'between(t,{ff((at-.15)/fps)},{ff((at+frames-.15)/fps)})'
        over=(f"overlay=x='round(W*(0.5+({px})/100)-w/2)':y='round(H*(0.5+({py})/100)-h/2)':"
              f"format=rgb:alpha=straight:eof_action=pass:repeatlast=0:enable='{enabled}'")
        return comp.apply(bg+']['+src,over)
    def effect(self,comp,base,c,a):
        f=self.fps;t=(c['start']-a)/f;dur=c['len']/f
        if c['effect']=='punch':
            if c.get('primaryOnly'):return base
            w,h=self.w,self.h
            focus=n(c.get('focus'),50,0,100)*.01
            z=1+n(c.get('amount'),24,0,100)*.01
            k=1/z
            x=max(0,min(1-k,focus-k*.5))
            one,zoom=comp.tag(),comp.tag()
            comp.chain.append(f'[{base}]split[{one}][{zoom}]')
            second=comp.apply(zoom,f'crop={round(w*k)}:{round(h*k)}:{round(w*x)}:{round(h*(1-k)*.45)},scale={w}:{h}:flags=bicubic')
            return comp.apply(one+']['+second,f"overlay=0:0:format=rgb:enable='between(t,{ff(t-.15/f)},{ff(t+dur-.15/f)})'")
        if c['effect'] in ('black','flash','impact','shake'):
            return comp.effect(base,c,t,dur,f)
        # The time base is exact, so place strict boundary comparisons just before the frame.
        return comp.effect(base,c,t-.1/f,dur,f)
    def picture(self,path,a,b,only=None,transparent=False,progress=None):
        frames=b-a;f=self.fps
        ins=[]
        comp=Composition(self.store.base,self.tmp,{},frames/f,0,self.w,self.h)
        comp.db=self.db;comp.chain=[]
        label='blank'
        colour='black@0' if transparent else '0x'+qcolor(self.doc.get('background'),'#000000')[1:]
        comp.chain.append(f'color=c={colour}:s={self.w}x{self.h}:r={f}:d={stamp(frames/f+.12)},format=rgba,trim=end_frame={frames},settb=1/{f},setpts=N[blank]')
        if only is not None:
            label=self.add_plane(comp,ins,label,only,a,b)
        else:
            for t in self.tracks_of('video')[::-1]:
                for c in self.track_items(t['id']):
                    if visible(c,a,b):label=self.add_plane(comp,ins,label,c,a,b)
            for t in self.tracks_of('fx')[::-1]:
                for c in self.track_items(t['id']):
                    if visible(c,a,b):label=self.effect(comp,label,c,a)
        pic=path.suffix=='.png'
        fmt='yuva444p10le' if transparent else 'yuv420p'
        conv=f'scale=out_color_matrix=bt709:out_range=tv:flags=bicubic,format={fmt},setsar=1'
        if only is None and self.ass(a,b):conv+=',ass=filename=board.ass'
        if self.reverse and not pic:conv+=',reverse,setpts=PTS-STARTPTS'
        comp.chain.append(f'[{label}]{conv}[out]')
        args=['-map','[out]','-an','-sn','-dn','-map_chapters','-1','-map_metadata','-1','-frames:v',frames]
        if pic:args+=['-update','1','-pix_fmt','rgb24']
        else:
            if transparent:args+=['-c:v','prores_ks','-profile:v','4','-alpha_bits','16','-pix_fmt',fmt]
            else:args+=['-c:v',self.codec,'-preset','ultrafast' if self.preview else 'veryfast','-crf',self.crf,'-pix_fmt',fmt,'-g',f,'-bf','0','-video_track_timescale',f*1000]
            args+=['-r',f,'-threads','6','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv']
        self.run(ins,comp.chain,args+[path],'picture',frames/f,progress)
        if not pic:checked(self.job,path,frames,f)
    def render_video(self,low=.25,span=.65):
        parts=[]
        for j,(a,b) in enumerate(self.parts('video')):
            self.job.check()
            p=self.tmp/f'p_{j}.mp4'
            self.picture(p,a,b,progress=self.report(low+(a-self.lo)/self.frames*span,(b-a)/self.frames*span,'合成视频和图层'))
            parts.append(p)
        file=self.tmp/'picture.mp4'
        if self.reverse:parts.reverse()
        self.join(parts,file,'v');self.video_file=file
        return file
    def review_item(self,m,q,last,nframes,title,originals):
        """Keep the source story only while that moment still belongs to this edit."""
        from handoff import short,ms
        rate=q.get('rate',1)
        origin=q.get('off',0)+(m['f']-q['start'])*rate/self.fps
        length=ms(nframes/30)
        anchor=ms(n(m.get('anchor'),length/2000,0,length/1000))
        record=[nframes,ms(origin),anchor,0,length,100,'剪辑',short(title,64)]
        if q.get('loop'):return record
        stop=origin+(last-m['f'])*rate/self.fps
        # For a reopened handoff, offsets are relative to the original recording.
        for x in originals:
            if 'origin' in x and x['a']<=origin<x['b']:
                record[1]=max(0,ms(x['origin']+origin-x['a']))
                break
        if last>end(q):return record
        hits=[x for x in originals if origin<=x['t']<stop and
              (not m.get('sourceMark') or x['id']==m['sourceMark'])]
        if len(hits)!=1:return record
        x=hits[0]
        # An inserted marker, a slip or a trim can remove the original reaction.
        # Do not silently move a manual in-chapter cue to another moment.
        if m.get('anchor') is not None and not m.get('sourceMark') and abs((x['t']-origin)/rate-anchor/1000)>.06:
            return record
        if 'origin' in x and (x['a']>origin+.04 or x['b']<stop-.04):return record
        a,b=x.get('core',[x['a'],x['b']])
        def mapped(t):return max(0,min(length,ms((t-origin)/rate)))
        peak=mapped(x['t'])
        record[2:7]=[peak,min(peak,mapped(a)),max(peak,mapped(b)),
                     round(n(x.get('pts'),1,0,30)*100),short(x.get('kind','剪辑'),8)]
        return record
    def chapters(self):
        from handoff import esc,short,ms,VERSION
        marks=sorted({m['f']:m for m in self.doc.get('markers',[]) if self.lo<=m.get('f',-1)<self.hi}.values(),key=lambda m:m['f'])
        if not marks:return None
        text=[';FFMETADATA1','title='+esc(short(self.doc.get('name','点灯'),90))]
        if marks[0]['f']>self.lo:marks.insert(0,dict(f=self.lo,name=self.doc['name']))
        tagged=[]
        primary=[c for c in self.items if c.get('asset')=='@main' and self.kind(c)=='video']
        primary.sort(key=lambda c:c['track']!='v1')
        restore=bool(self.doc.get('owner') and len(marks)<=150 and primary)
        originals=self.store.load(self.doc['owner']).get('markers',[]) if restore else []
        self.chapter_titles=[]
        for i,m in enumerate(marks):
            a=m['f']-self.lo
            b=marks[i+1]['f']-self.lo if i+1<len(marks) else self.frames
            if b<=a:continue
            title=short(m.get('name') or '标记',72) or '标记'
            while len(title.encode('utf8'))>224:title=title[:-1]
            self.chapter_titles.append(title)
            text.extend(('[CHAPTER]','TIMEBASE=1/'+str(self.fps),'START='+str(a),'END='+str(b),'title='+esc(title)))
            if restore:
                q=next((c for c in primary if c['start']<=m['f']<end(c)),None)
                nframes=round(b*30/self.fps)-round(a*30/self.fps)
                # The review format uses a 30 fps time base. Keep only meaningful source mappings.
                if not q or not 10<=nframes<=10802 or q.get('freeze'):
                    restore=False;continue
                tagged.append(self.review_item(m,q,self.lo+b,nframes,title,originals))
        if restore:
            bundle=json.dumps(dict(stage='received',items=tagged),ensure_ascii=False,separators=(',',':')).encode('utf8')
            code=VERSION+base64.urlsafe_b64encode(bundle).decode('ascii')
            if len(code)<95000:
                text.insert(2,'dd_review='+code)
                self.review_count=len(tagged)
        path=self.tmp/'marks.txt'
        path.write_text('\n'.join(text)+'\n',encoding='utf8')
        return path
    def verify_chapters(self,path):
        raw,_=self.job.run(['-v','error',*SAFE_PROTOCOLS,'-show_chapters','-of','json',path],tool=FFPROBE,timeout=60)
        data=json.loads(raw).get('chapters',[])
        if [x.get('tags',{}).get('title','') for x in data]!=self.chapter_titles:
            raise ValueError('章节名称未完整写入，请检查标记后重试。')
    def mux(self,path,chapters=True):
        args=[*SAFE_PROTOCOLS,'-i',self.video_file]
        if self.master:args+=[*SAFE_PROTOCOLS,'-i',self.master]
        marks=self.chapters() if chapters and self.opts.get('chapters',True) else None
        if marks:args+=[*SAFE_PROTOCOLS,'-f','ffmetadata','-i',marks]
        metadata=(2 if self.master else 1) if marks else -1
        subtitle=self.tmp/'text.srt'
        embed=chapters and self.opts.get('srt') and not self.opts.get('burn',True) and self.write_srt(subtitle)
        if embed:args+=[*SAFE_PROTOCOLS,'-f','srt','-i',subtitle]
        args+=['-map','0:v:0','-c:v','copy','-map_metadata',metadata,'-map_chapters',metadata]
        if self.master:args+=['-map','1:a:0','-c:a','aac','-b:a','256k']
        if embed:args+=['-map',f'{1+int(bool(self.master))+int(bool(marks))}:s:0','-c:s','mov_text','-metadata:s:s:0','language=zho','-metadata:s:s:0','handler_name=点灯字幕','-disposition:s:0','0']
        args+=['-movflags','+faststart+use_metadata_tags','-video_track_timescale',str(self.fps*1000),path]
        self.job.run(args,timeout=max(120,self.length*2))
        streams=checked(self.job,path,self.frames,self.fps)
        if self.master and 'audio' not in streams:raise ValueError('未生成混音轨。')
        if embed and 'subtitle' not in streams:raise ValueError('未写入可切换字幕。')
        self.soft_sub=bool(embed)
        if marks:self.verify_chapters(path)
    def cuts_csv(self,p):
        with p.open('w',encoding='utf-8-sig',newline='') as f:
            w=csv.writer(f);w.writerow(['轨道','类型','片段','入点帧','出点帧（不包含）','成片入点','成片出点','素材入点','变速 %','音量 dB','备注'])
            for t in self.rows.values():
                for c in self.track_items(t['id']):
                    a,b=max(c['start'],self.lo),min(end(c),self.hi)
                    at=n(c.get('off'),0,0,86400)+(0 if c.get('freeze') else (a-c['start'])*c.get('rate',1)/self.fps)
                    w.writerow([cut.csv_safe(t['name']),t['kind'],cut.csv_safe(c.get('name','')),a-self.lo,b-self.lo,
                           timecode((a-self.lo)/self.fps,'exact'),timecode((b-self.lo)/self.fps,'exact'),
                           timecode(at,'exact') if c.get('asset') else '',0 if c.get('freeze') else round(c.get('rate',1)*100,3),c.get('db',0) if t['kind']=='audio' else '',cut.csv_safe(c.get('text',''))])
            for m in self.doc.get('markers',[]):
                if self.lo<=m['f']<self.hi:w.writerow(['标记','marker',cut.csv_safe(m['name']),m['f']-self.lo,'',timecode((m['f']-self.lo)/self.fps,'exact')])


def deliver(job,store,cmd,d):
    preview=cmd=='boardPreview'
    compound=cmd=='boardCompound'
    mode='movie' if preview or compound else d.get('mode','movie')
    if mode not in ('movie','xml','frame','sound','stems','sub','csv'):raise ValueError('未知导出类型。')
    if preview:root=store.cache
    elif compound:root=store.base/'合成素材'
    else:
        root=Path(d['folder']).resolve()
        if not root.is_dir() or str(root).startswith('\\\\'):raise ValueError('请选择有效的本机输出目录。')
    root.mkdir(exist_ok=True,parents=True)
    name=safe_name(d['doc'].get('name','我的剪辑'),42)
    if compound:name=safe_name(d.get('name','合成片段'),46)
    if mode=='xml':d={**d,'burn':False}
    with tempfile.TemporaryDirectory(prefix='mb_',dir=root) as work:
        scratch=Path(work)
        out=scratch/'done';out.mkdir()
        r=Render(job,store,d,scratch,preview)
        r.reverse=bool(compound and d.get('reverse'))
        if not r.items:raise ValueError('选定区间没有开启的片段，请检查轨道开关。')
        if compound and not r.has_image and r.has_sound:mode='sound'
        label=time.strftime('%Y%m%d-%H%M%S')
        folder=root/('点灯_'+name+'_'+label)
        i=1
        while folder.exists():
            i+=1;folder=root/('点灯_'+name+'_'+label+'_'+str(i))
        job.report(.01,'检查多轨时间线',name)
        if mode in ('movie','xml','frame','stems','sound'):
            for c in r.items:
                if r.kind(c) in ('video','audio') and not (mode in ('stems','sound') and r.kind(c)=='video' or mode=='frame' and r.kind(c)=='audio'):
                    r.src(c)
        if mode in ('movie','xml','stems','sound'):
            approx=(int(2_500_000*r.w*r.h/2073600) if mode in ('movie','xml') else 0)+400000*(1+len(r.buses) if mode in ('stems','xml') else 1)
            if shutil.disk_usage(root).free<r.length*approx+20_000_000:raise ValueError('当前磁盘空间不足，请换个位置或缩短导出范围。')
            if not r.has_sound and mode in ('stems','sound'):raise ValueError('这个区间没有启用的音频轨。')
            r.sound(mode in ('xml','stems'),.01,.16 if mode=='xml' else .89 if mode in ('stems','sound') else .22)
        if mode=='frame':
            r.picture(out/(name+'.png'),r.lo,r.lo+1)
        elif mode in ('sound','stems'):
            r.master.replace(out/(name+'.wav'))
            if mode=='stems':
                for i,t in enumerate(r.buses,1):
                    r.stems[t['id']].replace(out/(f'A{i:02}_'+safe_name(t['name'],36)+'.wav'))
        elif mode=='sub':
            if not r.write_srt(out/(name+'.srt')):raise ValueError('选中的范围里没有可导出的字幕。')
        elif mode=='csv':r.cuts_csv(out/(name+'_剪点.csv'))
        else:
            if mode=='xml':
                r.render_video(.17,.29)
                r.mux(out/'合成对照.mp4',False)
                from board_xml import export
                export(r,out,folder,name)
                r.write_srt(out/(name+'.srt'))
                r.cuts_csv(out/'剪点.csv')
            else:
                r.render_video()
                r.mux(out/(name+'.mp4'),not (preview or compound))
                if not (preview or compound) and d.get('srt'):r.write_srt(out/(name+'.srt'))
        job.check()
        if preview:
            p=store.cache/('preview_'+uuid.uuid4().hex[:24]+'.mp4')
            (out/(name+'.mp4')).replace(p)
            trim_cache(store.cache,p.name)
            return dict(file=p.name,frames=r.frames,seconds=r.length)
        if compound:
            ext='.wav' if mode=='sound' else '.mp4'
            path=out/(name+ext)
            uid=uuid.uuid4().hex[:12]
            folder=root/uid
            out.rename(folder)
            placed=folder/path.name
            res=pool.import_many(job,store.base,dict(paths=[str(placed)]))
            if res['errors']:raise ValueError(res['errors'][0]['message'])
            return dict(**res,frames=r.frames,seconds=r.length)
        files=[str(folder/f.relative_to(out)) for f in sorted(out.rglob('*')) if f.is_file()]
        if not files:raise ValueError('没有生成可用文件。')
        out.rename(folder)
        job.report(1,'已导出',name)
        return dict(folder=str(folder),files=files,frames=r.frames,seconds=r.length,
                    chapters=len(getattr(r,'chapter_titles',[])),review=getattr(r,'review_count',0),
                    soft=getattr(r,'soft_sub',False))
