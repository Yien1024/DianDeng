"""Deterministic audio, motion, text-track and chat cues. Does not import a model."""
import re
import math
import bisect
from pathlib import Path
import numpy as np
from media import require_file, input_args
from words import unit, clean

TIMING=re.compile(r'(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{1,4})')
TAG=re.compile(r'<[^>]{1,320}>|\{\\[^}]*\}')
FORMATS={'.srt','.vtt','.ass','.ssa','.lrc'}


def stamp(s):
    m=TIMING.search(s)
    if not m: return -1.
    h,mm,ss,frac=m.groups()
    return (int(h or 0)*60+int(mm))*60+int(ss)+float('.'+frac)


def read_text_track(path,duration,offset=0):
    file=require_file(path,FORMATS)
    if file.stat().st_size>35_000_000: raise ValueError('字幕文件太大，请按场次拆开。')
    data=file.read_bytes()
    if data.startswith((b'\xff\xfe',b'\xfe\xff')): text=data.decode('utf16')
    else:
        try: text=data.decode('utf-8-sig')
        except UnicodeDecodeError: text=data.decode('gb18030',errors='replace')
    return parse_text(text,file.suffix.lower(),duration,offset)


def embedded_subtitles(job,meta,index):
    valid={int(t['stream']) for t in meta.get('subtracks',[])}
    if int(index) not in valid: raise ValueError('所选内嵌字幕不可用。')
    data,_=job.run([*input_args(meta),'-map',f'0:{index}','-c:s','srt','-f','srt','pipe:1'],timeout=max(150,meta['duration']*.25))
    return parse_text(data.decode('utf-8-sig',errors='replace'),'.srt',meta['duration'])


def parse_text(text,suffix,duration,offset=0):
    found=[]
    def put(a,b,t):
        if a<0 or b<=a: return
        a=max(0.,a+offset)
        b=min(duration,b+offset)
        s=TAG.sub('',t.replace(r'\N',' ').replace(r'\n',' ').replace(r'\h',' ')).strip()
        s=re.sub(r'\s+',' ',s)[:144]
        if b-a>.05 and s: found.append([round(a,3),round(b,3),s])
    if suffix in ('.ass','.ssa'):
        for line in text.splitlines():
            if line.lower().lstrip().startswith('dialogue:'):
                fields=line.split(',',9)
                if len(fields)==10: put(stamp(fields[1]),stamp(fields[2]),fields[9])
    elif suffix=='.lrc':
        rows=[]
        for l in text.splitlines():
            for t in re.findall(r'\[(\d+:\d\d[.]\d+)\]',l):
                rows.append((stamp(t),re.sub(r'\[[^]]+\]','',l)))
        rows.sort()
        for i,(a,s) in enumerate(rows): put(a,min(a+5,rows[i+1][0] if i+1<len(rows) else duration),s)
    else:
        lines=text.replace('\r\n','\n').replace('\r','\n').split('\n')
        for i,x in enumerate(lines):
            if '-->' not in x: continue
            a,b=x.split('-->',1)
            txt=[]
            for y in lines[i+1:min(len(lines),i+12)]:
                if not y.strip() or '-->' in y: break
                txt.append(y)
            put(stamp(a),stamp(b),' '.join(txt))
    result=[]
    for start,end,t in sorted(found):
        if result and start-result[-1][0]<.06:
            if t!=result[-1][2]: result[-1][2]=(result[-1][2]+' '+t)[:144]
            result[-1][1]=max(result[-1][1],end)
            continue
        if result:
            result[-1][1]=min(result[-1][1],start)
        result.append([start,end,t])
    if not result: raise ValueError('没有读到对应时间内的字幕。请确认是这场回放的字幕文件。')
    return result


def from_lines(lines):
    return [dict(a=a,b=b,text=s,row=i,mood='',event='',words=[]) for i,(a,b,s) in enumerate(lines)]


def pct(values,q,default=0.):
    return float(np.percentile(values,q)) if len(values) else default


def audio_patterns(pcm,sig,progress=lambda p:None,stop=lambda:None):
    """Track pitch from normalized autocorrelation and short repeated vowel-like bursts."""
    n=len(sig['db'])
    out={k:np.zeros(n,dtype=np.float32) for k in ('rise','burst','reply','pitch','voiced')}
    if pcm is None or len(pcm)<1500:
        progress(1.);return out
    nfr=min((len(pcm)-800)//800,n*20)
    pitch=np.zeros(n*20,np.float32)
    strength=np.zeros(n*20,np.float32)
    db=np.full(n*20,-91,np.float32)
    w=np.hanning(400).astype(np.float32)
    # 50 ms windows at 8 kHz after removing low-frequency rumble.
    for i in range(0,nfr,1800):
        stop()
        j=min(i+1800,nfr)
        x=pcm[i*800:j*800].astype(np.float32).reshape((-1,400,2)).mean(2)/32768
        x-=x.mean(axis=1,keepdims=True)
        db[i:j]=10*np.log10((x*x).mean(1)+1e-9)
        x*=w
        spectrum=np.fft.rfft(x,n=1024,axis=1)
        power=(spectrum.real*spectrum.real+spectrum.imag*spectrum.imag)
        power[:,:9]=0
        power[:,145:]*=.23
        r=np.fft.irfft(power,n=1024,axis=1)[:,:112]
        r=r/np.maximum(r[:,0:1],1e-8)
        peaks=r[:,15:103]
        candidates=(peaks>=r[:,14:102]) & (peaks>r[:,16:104])
        idx=np.argmax(np.where(candidates,peaks,-.9),axis=1)
        best=peaks[np.arange(j-i),idx]
        earliest=(candidates & (peaks>=np.maximum(.39,best[:,None]*.887))).argmax(1)
        chosen=np.where(earliest>0,earliest,idx)+15
        pitch[i:j]=8000/np.maximum(chosen,15)
        strength[i:j]=best
        progress(j/max(1,nfr)*.65)
    voice=(strength>.41)&(db>max(-52,sig['median']-17))
    pitch[~voice]=0
    valid=pitch[voice]
    normal=pct(valid,50,180)
    pv=pitch.reshape((-1,20))
    dv=db.reshape((-1,20))
    voiced=(pv>0).mean(1)
    high=np.sort(pv,axis=1)[:,-4]
    out['pitch']=high
    out['voiced']=voiced
    local=np.full(n,normal)
    for i in range(0,n,7):
        win=pv[max(0,i-32):i+39]
        sample=win[win>0]
        local[i:i+7]=pct(sample,56,normal)
    out['rise']=np.clip((12*np.log2(np.maximum(1,high)/np.maximum(1,local))-3.6)/6.2,0,1.28)*np.minimum(1,voiced*2.1)
    # Repeated short, voiced, strong-weak bursts. This is a rhythm cue, not a laughter classifier.
    for i in range(n):
        if i%256==0: stop();progress(.65+.34*i/max(1,n))
        s=max(0,i*20-5); e=min(n*20,i*20+32)
        z=db[s:e];v=voice[s:e]
        if len(z)<15 or sum(v)<7 or float(z.max())<sig['median']-5: continue
        amp=np.minimum(np.power(10,(z-z.max())/22.),1)
        amp=np.convolve(amp,[.15,.70,.15],mode='same')
        top=np.where((amp[1:-1]>=amp[:-2])&(amp[1:-1]>amp[2:])&(amp[1:-1]>.42))[0]+1
        good=[]
        for t in top:
            if not good or t-good[-1]>=3: good.append(t)
            elif amp[t]>amp[good[-1]]: good[-1]=t
        if len(good)>=3:
            gap=np.diff(good)
            dist=np.abs(gap-np.median(gap))
            even=float(np.mean((gap>=3)&(gap<=7)&(dist<=1.4)))
            depth=np.mean([(amp[a]+amp[b])*.5-amp[a:b].min() for a,b in zip(good,good[1:])])
            out['burst'][i]=even*np.clip((depth-.105)*3.1,0,1.15)*min(1,(len(good)-1)/3)
        before=db[max(0,i*20-16):i*20]
        after=db[i*20:i*20+16]
        if len(before)>=10:
            lift=float(after.max())-float(np.median(before))
            out['reply'][i]=np.clip((lift-12)/18,0,1)*np.clip((float(after.max())-sig['median']+3)/8,0,1)
    progress(1.)
    return out


def quiet_spans(sig,rows=()):
    z=sig['quiet']
    speech=sorted((r['a'],r['b']) for r in rows)
    threshold=min(-34,max(-62,sig['median']-15.5))
    silent=z<threshold
    for a,b in speech:
        silent[max(0,int(a*10)-1):max(0,int(b*10)+2)]=False
    starts=np.flatnonzero(np.diff(np.r_[0,silent,0].astype('i1')))
    return [[round(i/10+.33,3),round(j/10-.33,3)] for i,j in starts.reshape((-1,2)) if j-i>=17 and i>0 and j<len(z)]


def signal_lights(sig,fx,scene,side,chats,duration,limit,existing=(),transcript=()):
    boost,counts,laughs=chats
    n=len(scene)
    w=sig['voice'];u=fx['rise'];r=fx['burst'];change=fx['reply']
    def near(vector,k=1):
        if len(vector)<=2*k:return vector
        x=np.pad(vector,k,mode='edge')
        return np.maximum.reduce([x[i:i+len(vector)]*.86 if i!=k else vector for i in range(2*k+1)])
    score=(1.35*near(w)+2.30*u+2.25*r+1.56*change+1.5*near(scene)+.31*side+3.9*boost+
           1.0*(near(u,2)>.45)*(near(w)>.46)+1.*(near(r,2)>.38)*(near(u,2)>.45))
    score+=np.minimum(1.6,np.log1p(laughs)*.95)
    # A sequence of actions can be the whole event on a silent capture. Repeated
    # keyframes do not count as new actions, and a lone flash earns no bonus.
    if n>=5:
        moves=np.convolve((scene>.38).astype(float),np.ones(5),'same')
        score+=.84*np.minimum(1.,np.maximum(0.,moves-1)*.5)*np.minimum(1.,scene*1.6)
    threshold=1.43 if not transcript else 3.8
    if len(score)<=2: threshold=.8
    from spots import period_count,credible_event,spread_ranked
    ids=np.argsort(-score)
    bins=period_count(duration)
    occupied={min(bins-1,int(x['t']*bins/duration)) for x in existing}
    candidates=[]
    stamps=[p['a'] for p in transcript]
    silent=sig['quiet']<min(-34,sig['median']-13)
    has_quiet=bool(np.any(silent) and not np.all(silent))
    for k in ids:
        k=int(k)
        if score[k]<threshold:break
        group=min(bins-1,int(k*bins/duration))
        if len(candidates)>=limit:
            if bins==1 or len(occupied)==bins or score[k]<2.1:break
            if group in occupied:continue
        if duration>70 and (k<5 or k>duration-4):continue
        if any(abs(x['t']-k)<max(8,min(53,duration*.09)) for x in list(existing)+candidates): continue
        tags=[]
        if boost[k]>.68: tags+=['弹幕密集']
        if u[k]>.54: tags+=['音调升高']
        if r[k]>.45: tags+=['连续短促发声']
        if change[k]>.53: tags+=['停顿后出声']
        if n>=5 and moves[k]>=2 and scene[k]>.38:tags+=['连续动作']
        elif scene[k]>.91: tags+=['画面突变']
        if w[k]>.48: tags+=['声音增强']
        if not tags and scene[k]>.66: tags=['画面变化']
        if not tags: continue
        t0=max(0,k-12)
        t1=min(duration,k+7.8)
        if has_quiet:
            starts=np.flatnonzero(silent[max(0,(k-17)*10):max(0,(k-6)*10)])/10+max(0,k-17)
            ends=np.flatnonzero(silent[(k+4)*10:(k+13)*10])/10+k+4
            if len(starts)>0: t0=float(starts[np.argmin(abs(starts-(k-10.8)))])
            if len(ends)>0: t1=min(duration,float(ends[np.argmin(abs(ends-(k+7.2)))]))
        reason=' · '.join(tags[:3])
        title=tags[0]+('，'+tags[1] if len(tags)>1 else '')
        kind='互动' if '弹幕密集' in tags else '画面' if '画面' in tags[0] or tags[0]=='连续动作' else '高能'
        at=-1
        if transcript:
            at=max(0,bisect.bisect_right(stamps,k)-1)
            near_text=[p for p in transcript[max(0,at-1):at+3] if p['a']<k+5 and p['b']>=k-4]
            if near_text:
                from spots import quote,PRIVACY
                raw='，'.join(p['text'] for p in near_text)
                if PRIVACY.search(raw):continue
                best=max(near_text,key=lambda p:min(17,len(p['text']))-.4*abs(k-p['a']))
                if len(quote(best['text']))>=5:
                    title=quote(best['text'],19)
                    reason=quote(best['text'],38)
        if t1-t0<.36:continue
        item=dict(id='g'+str(k*1000),t=float(k),a=round(float(t0),3),b=round(float(t1),3),kind=kind,signals=tags[:4],
            title=title,setup='',reason=reason,via='信号',chat=int(counts[k:k+9].sum()),at=at,pts=round(float(score[k]),2))
        if len(candidates)>=limit and not credible_event(item):continue
        candidates.append(item)
        occupied.add(group)
    candidates=spread_ranked(candidates,limit,duration,existing)
    for j,x in enumerate(candidates): x['rank']=j+1
    return candidates
