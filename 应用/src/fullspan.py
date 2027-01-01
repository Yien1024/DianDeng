"""One source interval. The scoring clock always covers the original recording.
No dependency on rough-cut order, kept flags, exports, or the six-minute edit tool.
"""
from collections import Counter
import math
import re
import numpy as np
import spots
import editorial
from media import clamp_time

VERSION=1
LENGTHS={'span20':1200,'span30':1800,'span10':600,'inside10':600}
NOISE=re.compile(r'(.{1,5})\1{3,}|[喵啊嗯哦哈哎呀]{6,}')
BAD_LABEL=re.compile(r'你妈|他妈|我操|卧槽|我艹|傻逼|妈的|[艹肏]')
OPENING=re.compile(r'给你们讲|跟你们说|有个事|我跟你说|有一次|我记得|你们知道|今天|那天|我发现|兄弟们|问题来了')
CONTINUE=re.compile(r'^(?:然后|而且|所以说|就是这个|但是|因为|的|说过|结果|这个时候|他就|我就)')
END=re.compile(r'[。！？?!]$')

def _avg(x,r):
    a=np.r_[0.,np.cumsum(x,dtype=float)]
    i=np.arange(len(x))
    l=np.maximum(0,i-r);h=np.minimum(len(x),i+r+1)
    return (a[h]-a[l])/(h-l)

def _language(lines,n):
    """Dialogue, payoff after a premise, and topic continuity. Cap repeated phrases."""
    text=np.zeros(n);speech=np.zeros(n);noise=np.zeros(n)
    bins=[set() for _ in range((n+29)//30)]
    prior={};context=-999.;question=-999.;last=-999.
    for a,b,s,*_ in lines:
        if b<=0 or a>=n or b<=a: continue
        first=max(0,int(a));end=min(n,math.ceil(b));k=min(n-1,max(0,int((a+b)*.5)))
        s=str(s)[:180].strip()
        flat=spots.text_norm(s)
        if not flat: continue
        repeated=a-prior.get(flat,-999.)<95
        prior[flat]=b
        if spots.PROMO.search(s) or spots.PRIVACY.search(s) or NOISE.search(s) or repeated:
            noise[first:end]=1
            continue
        laugh=bool(spots.LAUGH.search(s))
        if not laugh and (len(flat)<3 or spots.FILLER.fullmatch(flat)):continue
        useful=min(1.,len(set(flat))/6.)
        if not laugh and useful<.5:continue
        # Sparse subtitles should not make an entire long card count as conversation.
        speech[first:min(end,first+11)]=np.maximum(speech[first:min(end,first+11)],useful)
        bins[k//30].update(spots.grams(flat))
        turn=bool(spots.TWIST.search(s));ask=bool(spots.QUESTION.search(s))
        surprise=bool(spots.SURPRISE.search(s) or spots.REACTION.search(s))
        play=bool(spots.GAME.search(s));chat=bool(spots.CHAT.search(s))
        setup=bool(spots.BACKGROUND.search(s) or OPENING.search(s))
        amount=(.33*ask+.48*chat+.33*setup+.97*turn+1.08*play+.87*surprise+1.28*laugh)
        if turn and a-context<38:amount+=.88
        if (surprise or turn or laugh) and a-question<16:amount+=.65
        if not ask and 0<=a-question<6 and a-last<2.5:amount+=.22
        if setup:context=a
        if ask:question=b
        last=b
        text[k]+=min(2.7,amount)*(.48+.52*useful)
    # Local terms that reappear through a story are useful. Common phrases are not.
    freq=Counter(w for part in bins for w in part)
    story=np.zeros(n)
    for j in range(1,len(bins)):
        shared=bins[j]&bins[j-1]
        w=sum(1. for g in shared if 1<freq[g]<=max(3,.075*len(bins)))
        story[j*30-15:j*30+15]=min(1.,w/4.)
    return speech,text,story,noise

def measure(doc,sig=None,fx=None,scene=None,side=None,chat=None,parts=()):
    """Per-second evidence for every possible start. Retain small integers only."""
    n=max(1,math.ceil(doc['meta']['duration']))
    z=np.zeros(n)
    def series(v):
        if v is None:return z
        q=np.asarray(v,dtype=float).reshape(-1)
        return np.nan_to_num(np.pad(q[:n],(0,max(0,n-len(q)))))
    fx=fx or {}
    pulse=series(fx.get('burst'));rise=series(fx.get('rise'));reply=series(fx.get('reply'))
    motion=np.clip(.82*series(scene)+.38*series(side),0,1)
    comments=np.clip(series(chat[0] if chat is not None else None),0,1.4)
    if sig is not None:
        peak=series(sig.get('voice'))
        loud=series(sig['db'])
        active=np.clip((loud-max(-60,float(sig['median'])-17))/15.,0,1)
    else:
        # Existing projects keep the full waveform and captions. No second transcription.
        amp=np.asarray(doc.get('wave',[]),float)[:n*10]
        amp=np.pad(amp,(0,n*10-len(amp))).reshape(n,10)/100.
        loud=amp.max(1)
        active=np.clip(loud*1.65,0,1)
        peak=np.clip((loud-_avg(loud,31)-.035)*2.6,0,1)
    spoken,text,topic,bad=_language(doc.get('lines',[]),n)
    emotion=np.zeros(n)
    for p in parts:
        i=min(n-1,max(0,int(.5*(p['a']+p['b']))))
        emotion[i]=max(emotion[i],1. if p.get('event')=='laughter' else
                       .68 if p.get('mood')=='surprised' else .23 if p.get('mood') in ('happy','angry') else 0.)
    anchors=np.zeros(n)
    for m in doc.get('markers',[]):
        i=min(n-1,max(0,int(m['t'])))
        anchors[i]=max(anchors[i],min(1.4,max(0.,float(m.get('pts',0)))/9))
    # Use bounded local changes, rather than absolute volume or a single spike.
    sound=np.clip(.60*peak+.42*rise+.61*pulse+.34*reply,0,1.35)
    visual=motion*(.45+.55*np.clip(2.6*(motion-_avg(motion,26))+.15,0,1))
    response=.8*sound+.72*visual+1.48*comments+.86*emotion
    response+=.65*np.minimum(_avg(sound,2),_avg(motion+comments,2))
    has_text=bool(doc.get('lines'))
    if has_text:
        useful=.22*spoken+.98*np.minimum(text,2.7)+.20*topic
        useful+=response*(.50+.42*_avg(spoken,5))+.05*active
        useful*=1-.74*bad
    else:
        useful=1.48*response+.065*active
    # Existing lamps can strengthen a stretch but cannot define the search space.
    raw=_avg(useful,5)+4.4*_avg(anchors,13)
    quality=.64*raw+.36*_avg(raw,19)
    # Blend density with diminishing returns so several lively minutes beat one shout.
    score=(1-np.exp(-1.32*quality))*.75+.25*np.minimum(quality,1.5)
    edit,prune=editorial.build(doc,n,sound,visual,comments,emotion,bad,topic,_avg)
    score*=1-prune
    return dict(version=VERSION,source='analysis' if sig is not None else 'wave',editorial=edit,
                values=np.rint(score*1000).astype(int).tolist())

def _boundaries(doc,lo,hi,width):
    """A pause at one end is useful only if the other end also fits at fixed length."""
    gaps=[];begins=[];ends=[];releases=[]
    last=0.
    for a,b,s,*_ in doc.get('lines',[]):
        if a-last>.17:
            gaps.append((last,a))
            if a-last>1.1:releases.append((last,min(1.,(a-last-1.1)/2.8)))
        if a-last>.42 or (a-last>.12 and OPENING.search(str(s))):
            label=str(s)[:40]
            if not (NOISE.search(label) or spots.PROMO.search(label) or spots.FILLER.fullmatch(label)):
                begins.append((a,min(2.8,a-last),label))
        if END.search(str(s)) or b-a>.6:ends.append(b)
        last=max(last,b)
    if last<doc['meta']['duration']:gaps.append((last,doc['meta']['duration']))
    if last and doc['meta']['duration']-last>2.1:releases.append((last,1.))
    if not doc.get('lines'):gaps=doc.get('quiet',[])
    shifts=set()
    for a,b in gaps:
        if b-a<.17:continue
        for t in ((a+b)*.5,max(a+.04,b-.35),min(b-.04,a+.35)):
            for i in (t,t-width):
                if lo<i<hi-width:shifts.add(round(i,3))
    candidates=np.unique(np.r_[np.arange(lo,hi-width,1.),hi-width,list(shifts)])
    candidates=np.clip(candidates,lo,hi-width)
    boundary=np.zeros(len(candidates));lead=np.zeros(len(candidates))
    if gaps:
        g=np.asarray(sorted(gaps),float);right=np.maximum.accumulate(g[:,1])
        for at in (candidates,candidates+width):
            idx=np.searchsorted(g[:,0],at,side='right')-1
            clearance=np.minimum(at-g[idx,0],right[idx]-at)
            boundary+=np.where((idx>=0)&(clearance>0),.56+.44*np.clip(clearance/.32,0,1),0.)
    if begins:
        t=np.array([q[0] for q in begins],float)
        w=np.array([(.7+.82*bool(OPENING.search(s))-.5*bool(CONTINUE.search(s)))*min(1.,pause/1.35) for _,pause,s in begins])
        i=np.minimum(len(t)-1,np.searchsorted(t,candidates-.01))
        lead+=np.clip(1-np.abs(t[i]-candidates-.32)/2.7,0,1)*w[i]
    if releases:
        # Prefer an actual break in conversation over a gap between two short subtitle cues.
        stop,weight=np.asarray(releases,float).T
        j=np.maximum(0,np.searchsorted(stop,candidates+width)-1)
        lead+=1.22*np.clip(1-np.abs(candidates+width-stop[j]-.42)/1.8,0,1)*weight[j]
    if ends:
        follow=np.sort(np.array(ends,float))
        out=candidates+width
        j=np.maximum(0,np.searchsorted(follow,out+.01)-1)
        lead+=.35*np.clip(1-np.abs(out-follow[j]-.25)/1.65,0,1)
    boundary+=(np.abs(candidates-lo)<.001)*.65+(np.abs(candidates+width-hi)<.001)*.65
    return candidates,boundary,lead

def _rank(doc,lo,hi,width,taste='balanced'):
    vals=np.array(doc['continuity']['values'],float)/1000
    vals=editorial.adjust(doc,vals,taste)
    starts,edge,lead=_boundaries(doc,lo,hi,width)
    prefix=np.r_[0.,np.cumsum(vals)]
    def integral(t):
        i=np.clip(np.floor(t).astype(int),0,len(vals))
        return prefix[i]+(t-i)*vals[np.minimum(i,len(vals)-1)]
    at=integral(starts)
    overall=(integral(starts+width)-at)/width
    weak=np.full_like(starts,2.)
    coverage=np.zeros_like(starts)
    n=max(2,min(30,int(width/60)))
    threshold=max(.025,float(np.median(vals))*.62)
    for k in range(1,n+1):
        stop=integral(starts+width*(k/n))
        minute=(stop-at)*n/width
        weak=np.minimum(weak,minute)
        coverage+=np.minimum(1.,minute/threshold)/n
        at=stop
    # Include all candidates before resolving small differences in favour of clean edges.
    raw=.86*overall+.075*weak+.065*coverage*np.maximum(threshold,.1)
    tol=min(.0115,max(.00001,float(np.max(raw))*.024))
    score=raw+tol*(edge*.56+lead*.52)
    return starts,score,raw

def safe_title(m):
    text=str(m.get('title') or '').strip()
    return editorial.label(text)

def describe(doc,a,b,rank=0,taste='balanced'):
    a=round(float(a),3);b=round(float(b),3)
    markers=sorted((m for m in doc.get('markers',[]) if a<=m['t']<b),key=lambda m:m['t'])
    lines=doc.get('lines',[])
    count=sum(1 for x,y,*_ in lines if x<b and y>a)
    top=max(markers,key=lambda m:(bool(safe_title(m)),m.get('pts',0)),default={})
    signals=list(top.get('signals') or [])[:3]
    title=safe_title(top) or ('连续对话' if count else '连续选段')
    heat=doc['continuity']['values'][int(a):math.ceil(b)]
    t=top.get('t',a+(int(np.argmax(heat)) if heat else 0))
    why=editorial.evidence(doc,a,b,taste,markers)
    if why['samples']:
        quote=why['samples'][0]
        if count:
            title=quote['title']
            t=quote['at']
            top=min(markers,key=lambda q:abs(t-q['t']),default={})
        signals=list(dict.fromkeys(s['label'] for s in why['samples']))[:3]
    if not signals:signals=['台词与节奏' if count else '声画变化']
    if not heat or np.ptp(heat)<12 and not markers:signals=['线索较少，可手动调整']
    return dict(a=a,b=b,t=round(min(b-.01,max(a,t)),3),origin=a,rank=rank,kind='连续',
                title=title,signals=signals,count=len(markers),cues=count,image=top.get('image',''),
                reason=' · '.join(signals),pts=top.get('pts',0),via='全场选段',continuous=True,why=why,taste=taste)

def select(doc,profile='span20',a=0,b=None,taste='balanced'):
    """Only the explicitly nested refinement may restrict the source search domain."""
    if profile not in LENGTHS:raise ValueError('请选择连续时长。')
    if taste not in editorial.TASTES:raise ValueError('请选择一种选段偏好。')
    duration=doc['meta']['duration']
    if profile=='inside10':
        lo=clamp_time(a,duration);hi=clamp_time(b,duration)
        if hi<=lo:raise ValueError('先选好初剪范围。')
    else:lo=0.;hi=duration
    width=min(LENGTHS[profile],round(hi-lo,3))
    if width<.25:raise ValueError('回放过短。')
    if 'continuity' not in doc:doc['continuity']=measure(doc)
    if hi-lo<=width+.0001:
        selected=[lo];total=1
    else:
        starts,score,raw=_rank(doc,lo,hi,width,taste)
        total=len(starts)
        selected=[]
        for i in np.argsort(-score,kind='stable'):
            start=round(float(starts[i]),3)
            if all(abs(start-other)>=width*.80 for other in selected):
                selected.append(start)
                if len(selected)>=3:break
    choices=[describe(doc,x,x+width,j+1,taste) for j,x in enumerate(selected)]
    suffix='' if taste=='balanced' else '_'+taste
    for i,c in enumerate(choices):c.update(id=f'{profile}_{i}{suffix}',order=i)
    return dict(target=LENGTHS[profile],seconds=width,lo=lo,hi=hi,compared=total,taste=taste,
                grid=math.ceil(round(hi-lo-width,3))+1,choices=choices,items=choices[:1])

def attach(doc):
    if doc.get('options',{}).get('mode')=='chapters':return
    if doc.get('continuity',{}).get('version')!=VERSION:
        doc['continuity']=measure(doc)
    if 'editorial' not in doc['continuity']:
        doc['continuity']['editorial']=measure(doc)['editorial']
    for m in doc.get('markers',[]):
        if 'spanLabel' not in m:m['spanLabel']=safe_title(m) or str(m.get('kind') or '高光')+'时刻'
        if 'treatment' not in m:m['treatment']=editorial.intent(doc,m)
    p=doc.setdefault('profiles',{})
    for key in ('span20','span30','span10'):
        if key not in p:p[key]=select(doc,key)

def landmarks(doc,a,b,clip=None):
    """Internal navigation points. They never change the video edit list."""
    lamps=[]
    edits=(clip or {}).get('chapterNames',{})
    members=(clip or {}).get('members')
    for m in doc.get('markers',[]):
        if members is not None and m['id'] not in members:continue
        if not a<=m['t']<b:continue
        title=safe_title(m) or str(m.get('kind') or '高光')+'时刻'
        item={k:m[k] for k in ('a','b','t','id','pts','kind','treatment') if k in m}
        item['title']=str(edits.get(m['id']) or title)[:42]
        lamps.append(item)
    for m in (clip or {}).get('pins',[])[:75]:
        t=float(m['t'])
        if a<=t<b:
            lamps.append(dict(id=str(m.get('id',''))[:32],t=t,a=max(a,t-5),b=min(b,t+6),pts=25,kind='手动',
                              title=str(m.get('title') or '手动点灯')[:42]))
    return sorted(lamps,key=lambda x:x['t'])
