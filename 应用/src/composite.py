"""Build FFmpeg inputs/filters for an edited-time layered cut, before burning captions."""
from pathlib import Path
import math
import grading as gr
import pool
from grading import n

TRACKS=('back','v2','v3','fx','a3')
LOCAL_MOTION={'impact','shake','bloom'}
EFFECTS={'mono','warm','cool','negative','cinema','flash','black','blur','mirror','pixel','fringe','edgefade','lift'}|LOCAL_MOTION


def dimensions(width,height,iw,ih,visual):
    scale=n(visual.get('scale'),100,3,350)*.01
    fit=visual.get('fit','contain')
    x,y=width/iw,height/ih
    if fit=='fill':x=y=max(x,y)
    elif fit!='stretch':x=y=min(x,y)
    w=iw*x*scale
    h=ih*y*scale
    limit=min(1,width*4/w,height*4/h,math.sqrt(24_000_000/(w*h)))
    return max(2,round(w*limit)),max(2,round(h*limit))


def layout(v):
    v=v or {}
    return dict(x=n(v.get('x'),0,-150,150),y=n(v.get('y'),0,-150,150),scale=n(v.get('scale'),100,3,350),
                opacity=n(v.get('opacity'),100,0,100),rotate=n(v.get('rotate'),0,-180,180),fit=v.get('fit','contain'))


def uses_composition(clip):
    return bool(any(l.get('enabled',True) for l in clip.get('layers',[])) or gr.active(clip.get('grade'))
                or gr.key_values(clip.get('key'))['enabled'] or layout(clip.get('visual'))!=layout(None))


def fades(layer,length):
    return (n(layer.get('fadeIn'),0,0,length/2),n(layer.get('fadeOut'),0,0,length/2))


class Composition:
    def __init__(self,base,temp,clip,length,first_input,width,height):
        self.db=pool.catalog(base)
        self.temp=Path(temp)
        self.clip=clip
        self.length=length
        self.w,self.h=width,height
        self.inputs=[]
        self.entries=[]
        self.audio=[]
        self.planes=[]
        self.effects=[]
        self.counter=0
        layers=clip.get('layers') or []
        if len(layers)>60:raise ValueError('每条切片最多可放置 60 项素材。')
        for layer in layers:
            if not layer.get('enabled',True):continue
            track=layer.get('track')
            if track not in TRACKS:raise ValueError('找不到素材轨道。')
            start=n(layer.get('start'),0,0,length)
            dur=min(length-start,n(layer.get('length'),length,.02,360))
            if dur<.015:continue
            if track=='fx':
                if layer.get('effect') not in EFFECTS:raise ValueError('该特效尚不支持。')
                self.effects.append((layer,start,dur))
                continue
            m=pool.resolve(self.db,layer.get('asset'),('audio','video') if track=='a3' else ('image','video'))
            offset=0
            if m['duration']:
                offset=n(layer.get('offset'),0,0,86400)
                if offset>=m['duration']-.015:raise ValueError('素材入点超出时长，请检查「'+m['name']+'」。')
                dur=min(dur,m['duration']-offset)
            sound=m['audio'] and layer.get('sound',track=='a3') and n(layer.get('volume'),100,0,200)>0
            if track=='a3' and not m['audio']:raise ValueError('该素材没有音轨。')
            if track=='a3' and not sound:continue
            idx=first_input+len(self.entries)
            self.entries.append(m)
            opts=pool.inargs(m,offset)
            self.inputs+=['-threads',2,*opts[:-2],'-t',f'{dur+.12:.5f}',*opts[-2:]]
            if sound:self.audio.append((layer,idx,m,start,dur))
            if track!='a3':self.planes.append((layer,idx,m,start,dur))

    def tag(self):
        self.counter+=1
        return f'ext{self.counter}'

    def apply(self,src,op):
        dest=self.tag()
        self.chain.append(f'[{src}]{op}[{dest}]')
        return dest

    def lut(self,v):
        filename=self.tag()+'.cube'
        gr.write_cube(self.temp/filename,v)
        return f'lut3d=file={filename}:interp=trilinear'

    def keyed(self,src,props,has_alpha):
        k=gr.key_values(props.get('key'))
        g=gr.grade_values(props.get('grade'))
        adjusted=gr.active(g,k)
        if not k['enabled'] and not adjusted:return src
        mask=None
        if k['enabled']:
            primary,matte=self.tag(),self.tag()
            self.chain.append(f'[{src}]format=rgba,split[{primary}][{matte}]')
            src=primary
            op=f"colorkey=0x{k['color'][1:]}:{k['similarity']*.01:.6f}:{k['softness']*.01:.6f},alphaextract"
            mask=self.apply(matte,op)
        if has_alpha and (k['enabled'] or adjusted):
            primary,matte=self.tag(),self.tag()
            self.chain.append(f'[{src}]format=rgba,split[{primary}][{matte}]')
            src=primary
            alpha=self.apply(matte,'alphaextract')
            mask=self.apply(alpha+']['+mask,'blend=all_mode=multiply') if mask else alpha
        if adjusted:
            lut=pool.external_lut(self.db,g['lut'])
            src=self.apply(src,'format=gbrp,'+self.lut(gr.transform(g,k,lut)))
        if mask:src=self.apply(src+']['+mask,'alphamerge,format=rgba')
        return src

    def over(self,bottom,src,layer,t,d,main=False):
        v=layout(layer)
        x=self.w*(.5+v['x']*.01)
        y=self.h*(.5+v['y']*.01)
        filters=['format=rgba']
        if v['rotate']:
            a=math.radians(v['rotate'])
            filters.append(f'rotate={a:.7f}:ow=rotw({a:.7f}):oh=roth({a:.7f}):fillcolor=black@0')
        if v['opacity']!=100:filters.append(f"colorchannelmixer=aa={v['opacity']*.01:.5f}")
        if not main:
            fadein,fadeout=fades(layer,d)
            if fadein:filters.append(f'fade=t=in:st=0:d={fadein:.5f}:alpha=1')
            if fadeout:filters.append(f'fade=t=out:st={d-fadeout:.5f}:d={fadeout:.5f}:alpha=1')
        filters+=['settb=AVTB',f'setpts=PTS-STARTPTS+{t:.6f}/TB']
        src=self.apply(src,','.join(filters))
        op=f"overlay=x='{x:.4f}-w/2':y='{y:.4f}-h/2':format=rgb:alpha=straight:eof_action=pass:repeatlast=0:enable='gte(t,{t:.6f})*lt(t,{t+d:.6f})'"
        return self.apply(bottom+']['+src,op)


    def plane(self,base,entry,fps):
        layer,idx,m,t,d=entry
        w,h=dimensions(self.w,self.h,m['width'],m['height'],layer)
        op='setpts=PTS-STARTPTS'
        if m['kind']=='image':
            op+=f',scale={w}:{h}:flags=bicubic,setsar=1,tpad=stop_mode=clone:stop_duration={d+.1:.5f},fps={fps}'
        else:
            op+=f',fps={fps},scale={w}:{h}:flags=bicubic,setsar=1,tpad=stop_mode=clone:stop=2'
        src=self.apply(str(idx)+':'+str(m['vi']),op+',format=rgba')
        src=self.keyed(src,layer,m.get('alpha'))
        return self.over(base,src,layer,t,d)

    def effect(self,base,layer,t,d,fps):
        kind=layer['effect']
        amount=n(layer.get('amount'),100,0,100)/100
        if not amount:return base
        enable=f":enable='gte(t,{t:.6f})*lt(t,{t+d:.6f})'"
        if kind in ('impact','shake'):
            # Frame-local motion. A single output per input also preserves existing timecode.
            # all expressions are fixed here, never sourced from imported presets.
            first=round(t*fps);count=max(1,round(d*fps))
            u=f'clip((in-({first}))/{count},0,1)'
            active=f'between(in,{first},{first+count-1})'
            if kind=='impact':
                p=f'min(({u})/0.17,(1-({u}))/0.37)'
                z=f'1+{amount*.42:.8f}*(1-cos(PI*min(1,{p})))/2'
                focus=n(layer.get('focus'),50,0,100)*.01
                x=f'clip(iw*{focus:.7f}-iw/zoom/2,0,iw-iw/zoom)'
                y='(ih-ih/zoom)*0.45'
            else:
                z=f'1+{amount*.096:.8f}*(1-({u}))^2'
                x=f'(iw-iw/zoom)*(.5+.46*sin(PI*7*({u})))'
                y=f'(ih-ih/zoom)*(.5+.44*cos(PI*11*({u})))'
            op=(f"format=gbrp,zoompan=z='if({active},{z},1)':x='{x}':y='{y}':d=1:"
                f"s={self.w}x{self.h}:fps={fps},setsar=1")
        elif kind=='bloom':
            clean,ghost=self.tag(),self.tag()
            self.chain.append(f'[{base}]format=gbrp,split[{clean}][{ghost}]')
            soft=self.apply(ghost,f'gblur=sigma={max(.1,self.h*.012):.5f}:steps=2'+enable)
            return self.apply(clean+']['+soft,f'blend=all_mode=screen:all_opacity={amount*.48:.6f}'+enable)
        elif kind=='fringe':
            shift=max(1,round(self.w*.009*amount))
            op=f'format=gbrp,rgbashift=rh={shift}:bh={-shift}:edge=smear'+enable
        elif kind=='edgefade':
            op=f'format=gbrp,vignette=angle={.78*amount:.7f}:dither=0'+enable
        elif kind=='lift':
            op='format=gbrp,'+self.lut(gr.grid()*(1+amount*.74))+enable
        elif kind=='cinema':
            h=max(1,round(self.h*.125*amount))
            op=f'drawbox=0:0:iw:{h}:black:t=fill'+enable+f',drawbox=0:ih-{h}:iw:{h}:black:t=fill'+enable
        elif kind=='mirror':op='hflip=enable='+enable.split('=',1)[1]
        elif kind=='blur':op=f'format=gbrp,gblur=sigma={max(.1,amount*self.h*.018):.4f}:steps=2'+enable
        elif kind=='pixel':
            block=max(3,round(self.h*.05*amount))
            op=f'format=gbrp,pixelize=w={block}:h={block}'+enable
        elif kind in ('flash','black'):
            color='white' if kind=='flash' else 'black'
            src=self.tag()
            self.chain.append(f'color=c={color}:s={self.w}x{self.h}:d={d+.1:.5f}:r={fps},format=rgba[{src}]')
            return self.over(base,src,dict(opacity=amount*100,fadeIn=0 if kind=='flash' else d*.4,fadeOut=d*.5),t,d)
        else:
            if kind=='negative':
                v=gr.grid()*(1-amount)+(1-gr.grid())*amount
            else:
                g={'mono':{'saturation':-100},'warm':{'temperature':78,'contrast':14,'tint':10},
                   'cool':{'temperature':-80,'contrast':8,'tint':-8}}[kind]
                v=gr.transform(g,amount=amount)
            op='format=gbrp,'+self.lut(v)+enable
        return self.apply(base,op)

    def compose(self,chain,master,fps):
        self.chain=chain
        v=layout(self.clip.get('visual'))
        back=[x for x in self.planes if x[0]['track']=='back']
        key=gr.key_values(self.clip.get('key'))
        if back or key['enabled'] or v!=layout(None):
            base=self.tag()
            chain.append(f"color=c=black:s={self.w}x{self.h}:d={self.length+.025:.6f}:r={fps},format=rgb24[{base}]")
            for entry in back:base=self.plane(base,entry,fps)
            w,h=dimensions(self.w,self.h,self.w,self.h,v)
            if (w,h)!=(self.w,self.h):master=self.apply(master,f'scale={w}:{h}:flags=bicubic,setsar=1')
            master=self.keyed(master,self.clip,False)
            master=self.over(base,master,v,0,self.length,True)
        else:master=self.keyed(master,self.clip,False)
        for tr in ('v2','v3'):
            for entry in self.planes:
                if entry[0]['track']==tr:master=self.plane(master,entry,fps)
        for layer,t,d in self.effects:master=self.effect(master,layer,t,d,fps)
        return master

    def mix(self,chain,already):
        if not self.audio:return 'mix'
        self.chain=chain
        if not already:chain.append(f'anullsrc=channel_layout=stereo:sample_rate=48000:d={self.length:.6f},aformat=sample_fmts=fltp[mix]')
        refs='[mix]'
        for layer,idx,m,t,d in self.audio:
            gain=n(layer.get('volume'),100,0,200)*.01
            a,b=fades(layer,d)
            op=f"aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=end_sample={round(d*48000)},asetpts=N/SR/TB,volume={gain:.4f}"
            if a:op+=f',afade=t=in:d={a:.6f}'
            if b:op+=f',afade=t=out:st={d-b:.6f}:d={b:.6f}'
            op+=f',adelay={round(t*48000)}S:all=1'
            refs+='['+self.apply(str(idx)+':'+str(m['ai']),op)+']'
        return self.apply(refs[1:-1],f'amix=inputs={1+len(self.audio)}:duration=first:normalize=0')
