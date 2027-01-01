"""Local, non-destructive review ranges. Coordinates always refer to the source file."""
import bisect
import collections
import math
import numpy as np
import re
import roughcut
from spots import grams,text_norm,PRIVACY,TRANSITION,INTERJECTION,REACTION,PROMO

PROFILES=(('rough30',1800,50),('rough20',1200,42),('fine10',600,27))
def clamp(x,l,h):return max(l,min(h,x))
def seconds(x):return round(max(0.,float(x)),3)

def footprint(intervals):
    total=0.
    last=-1.
    for left,right in sorted(intervals):
        total+=max(0.,right-max(left,last))
        last=max(last,right)
    return seconds(total)

def adaptive_weights(project,items):
    # Compare each event against the same replay. Salience is dimensionless.
    # The transcript and emotion tags come from the local recognizer when enabled.
    docs=[]
    features=[]
    starts=[r[0] for r in project['lines']]
    for x in items:
        a,b,t=x['a'],x['b'],x['t']
        _s=bisect.bisect_left(starts,a)
        _e=bisect.bisect_right(starts,b)
        rows=project['lines'][_s:_e]
        snippets=[q[2] for q in rows]
        phrase=''.join(snippets)
        text=text_norm(phrase)
        docs.append(collections.Counter(g for q in snippets for g in grams(INTERJECTION.sub('',q))))
        lead=any(q[0]<t-1.4 for q in rows)
        response=any(q[0]>t+.65 and len(q[2])>2 for q in rows)
        evidence=set(x.get('signals',[]))
        narrative=int(bool(evidence&{'前后反差','铺垫后转折','检测到笑声','弹幕密集','对局关键词'}))
        reactions=int(bool(REACTION.search(''.join(q[2] for q in rows if q[0]>=t))))
        p=float(x.get('pts',0))
        density=min(1.,len(text)/max(1,b-a)/3.)
        variety=len(set(text))/max(1,len(text))
        features.append([p,narrative,lead and response,reactions,min(4,len(evidence)),density,variety,int(x.get('chat',0)>1)])
    if not items:return [],{}
    values=np.asarray(features,dtype=np.float64)
    center=np.median(values[:,0])
    spread=max(.92,float(np.percentile(values[:,0],80)-np.percentile(values[:,0],20))*.63)
    scores=np.clip((values[:,0]-center)/spread,-2.8,3.)+values[:,1:]@np.array([.5,.38,.44,.12,.32,.22,.65])
    # A per-replay, one-dimensional two-means model. No trained state survives this call.
    low,high=float(scores.min()),float(scores.max())
    for _ in range(24):
        groups=scores>=(low+high)/2
        if not np.any(groups) or np.all(groups):break
        nlow,nhigh=float(scores[~groups].mean()),float(scores[groups].mean())
        if abs(nlow-low)+abs(nhigh-high)<.00001:break
        low,high=nlow,nhigh
    split=(low+high)*.5
    frequencies=collections.Counter(g for doc in docs for g in doc)
    n=len(items)
    vectors=[]
    for doc in docs:
        values={g:(1+math.log(count))*(math.log((n+1)/(frequencies[g]+1))+.45) for g,count in doc.items()}
        norm=math.sqrt(sum(y*y for y in values.values())) or 1.
        vectors.append({g:v/norm for g,v in values.items()})
    chosen=[]
    for i in np.argsort(-scores,kind='stable'):
        if scores[i]<split-1e-6 and chosen:break
        x=items[i]
        repeat=False
        for k in chosen:
            y=items[k]
            sim=sum(vectors[k].get(g,0.)*val for g,val in vectors[i].items())
            if min(x['b'],y['b'])>max(x['a'],y['a']) or sim>.56 or (sim>.25 and abs(x['t']-y['t'])<160):
                repeat=True;break
        if not repeat:chosen.append(i)
    return [items[i] for i in chosen],{x['id']:float(scores[i]) for i,x in enumerate(items)}

def evidence_windows(project,items):
    # Midpoints in the gaps make all proposed source ranges disjoint. Very long
    # pauses and lines containing private details bound the context search.
    duration=project['meta']['duration']
    quiet=[(a,b) for a,b in project.get('quiet',[]) if b-a>=7.]
    cuts=sorted(quiet+[(a,b) for a,b,s,*_ in project['lines'] if PRIVACY.search(s) or PROMO.search(s)])
    marks=sorted(items,key=lambda q:q['t'])
    walls=[]
    for p,q in zip(marks,marks[1:]):
        middle=.5*(p['b']+q['a']) if p['b']<=q['a'] else .5*(p['t']+q['t'])
        dist=min(.35,.18*(q['t']-p['t']))
        walls.append(clamp(middle,p['t']+dist,q['t']-dist))
    out={}
    for k,x in enumerate(marks):
        t=x['t']
        lo=max(0.,t-171.,walls[k-1] if k else 0.)
        hi=min(duration,t+157.,walls[k] if k<len(walls) else duration)
        # An upper bound is not a request to pad a weak moment with unrelated footage.
        narrative=bool(set(x.get('signals',[]))&{'前后反差','铺垫后转折','检测到笑声','弹幕密集','对局关键词'})
        context=clamp((x['b']-x['a'])*.72+(5 if narrative else 2),6,25)
        lo=max(lo,x['a']-context)
        hi=min(hi,x['b']-.01+context*.74)
        for a,b in cuts:
            if b<t and b>lo:lo=max(lo,b)
            if a>t and a<hi:hi=min(hi,a)
            if a>=hi:break
        if hi-lo>=.5:out[x['id']]=(lo,hi)
    return out

def anchor_sets(project):
    starts=[];ends=[]
    lines=project['lines']
    for i,(a,b,text,*_) in enumerate(lines):
        prev=lines[i-1][1] if i else 0.
        tail=lines[i+1][0] if i+1<len(lines) else project['meta']['duration']
        pause=clamp(a-prev,0,1.4)
        stop=clamp(tail-b,0,1.4)
        starts.append((max(0.,a-min(.31,pause*.62)),.77*pause-.33*bool(TRANSITION.fullmatch(text))))
        ends.append((b+min(.42,stop*.62),.77*stop+.22*bool(re.search('[！!？?。]$',text))))
    for a,b in project.get('quiet',[]):
        starts.append((b,.6));ends.append((a,.6))
    return sorted(starts),sorted(ends)

def snap_positions(x,low,high,index):
    if high<low:return []
    left=bisect.bisect_left(index,(max(low,x-3.5),-1e6))
    right=bisect.bisect_right(index,(min(high,x+3.5),1e6))
    if left<right:return index[left:right]
    return [(clamp(x,low,high),0.)]

def fit(x,span,window,anchors):
    lo,hi=window
    t=clamp(x['t'],lo,hi)
    span=min(hi-lo,max(.49,span))
    start=max(lo,min(t,x['a']))
    end=min(hi,max(t,x['b']))
    if span>=end-start:
        target=start-(span-(end-start))*.57
    else:
        mix=clamp((t-start)/max(.2,end-start),.4,.79)
        target=t-span*mix
    left=clamp(target,lo,hi-span);right=left+span
    protected_left=clamp(t-min(span*.36,3.9),left,t)
    protected_right=clamp(t+min(span*.23,2.3),t,right)
    if span>=end-start+1:
        protected_left=min(start,protected_left);protected_right=max(end,protected_right)
    first=snap_positions(left,lo,protected_left,anchors[0])
    last=snap_positions(right,protected_right,hi,anchors[1])
    # Favour coherent speech over a fake exact total that clips words.
    pairs=[(.42*(abs(a-left)+abs(b-right))+.92*abs((b-a)-span)-p-q,a,b) for a,p in first for b,q in last if a<=t<=b and b-a>=.48]
    if pairs:
        _,left,right=min(pairs)
    return seconds(left),seconds(right)

def budgeted(items,weights,limit,target,typical,anchors):
    ranked=sorted([x for x in items if x['id'] in limit],key=lambda x:(-weights.get(x['id'],0.),x['rank']))
    def room(x):
        lo,hi=limit[x['id']]
        return max(0.,hi-lo)
    if not ranked:return []
    count=min(len(ranked),max(1,round(target/typical)))
    while typical>30 and count<len(ranked) and sum(room(x) for x in ranked[:count])<target*1.01:count+=1
    selected=ranked[:count]
    adaptive=.6 if typical<=30 else .21
    units=[(1+.063*clamp(weights.get(x['id'],0.),-2.,3.))*(1-adaptive+adaptive*clamp((x['b']-x['a'])/21.,.38,1.95)) for x in selected]
    max_sum=sum(room(x) for x in selected)
    target=min(max_sum,target)
    lower=0.;upper=600.
    for _ in range(32):
        factor=.5*(lower+upper)
        if sum(min(room(x),factor*w) for x,w in zip(selected,units))<target:lower=factor
        else:upper=factor
    planned=[min(room(x),upper*w) for x,w in zip(selected,units)]
    result=[]
    # Correct small subtitle-boundary rounding errors across later clips.
    # Avoid correcting by shrinking a single last story down to a few frames.
    extra=0.
    for i,(x,span) in enumerate(zip(selected,planned)):
        key=x['id']
        wanted=span+clamp(extra/max(1,len(selected)-i),-min(4.,span*.15),min(4.,span*.15))
        a,b=fit(x,wanted,limit[key],anchors)
        extra+=span-(b-a)
        if b-a>=.45:result.append(dict(id=key,a=a,b=b))
    return result

def adjust_pauses(rows,budget,bounds,lines,items):
    """Spend the last fractions of a second in existing non-speaking margins only."""
    diff=round((budget-sum(r['b']-r['a'] for r in rows))*1000)
    if not diff or not rows or not lines or diff>3000:return
    times=[q[0] for q in lines]
    peaks={p['id']:p['t'] for p in items}
    margins=[]
    for r in rows:
        lo,hi=bounds[r['id']]
        for side in ('a','b'):
            t=r[side]
            index=bisect.bisect_right(times,t)
            start=max(lo,lines[index-1][1]+.025 if index else lo)
            end=min(hi,lines[index][0]-.025 if index<len(lines) else hi)
            if side=='a':end=min(end,peaks[r['id']]-.18,r['b']-.5)
            else:start=max(start,peaks[r['id']]+.18,r['a']+.5)
            if not start<t<end:continue
            direction=1 if (diff>0)==(side=='b') else -1
            space=math.floor(1000*(end-t if direction>0 else t-start))
            if space>0:margins.append((min(200,space),r,side,direction))
    margins.sort(key=lambda v:v[0])
    for i,(slack,row,side,direction) in enumerate(margins):
        if not diff:break
        delta=min(slack,math.ceil(abs(diff)/(len(margins)-i)))
        row[side]=seconds(row[side]+direction*delta/1000)
        diff-=delta if diff>0 else -delta

def within_cap(rows,budget,peaks):
    # Prefer existing boundaries if only a fraction of a second is overspent.
    # Keep correct after quantisation to a 30 fps delivery timeline too.
    def excess():
        return max(sum(round((r['b']-r['a'])*1000) for r in rows)-budget*1000,
                   math.ceil((sum(round((r['b']-r['a'])*30) for r in rows)-budget*30)*1000/30))
    cost=excess()
    while cost>0 and rows:
        if cost>1000 and (rows[-1]['b']-rows[-1]['a'])*1000<cost+900:
            rows.pop();cost=excess();continue
        candidates=sorted(rows,key=lambda x:-(x['b']-x['a']))
        for r in candidates:
            if cost<=0:break
            size=min(.145,cost/1000)
            if r['b']-r['a']<size+.58:continue
            if r['b']-peaks[r['id']]>size+.26:r['b']=seconds(r['b']-size)
            else:r['a']=seconds(r['a']+size)
            cost=excess()
        if cost>0 and all(x['b']-x['a']<.74 for x in rows):rows.pop();cost=excess()


def refine_profile(project,selected):
    """The same marked chapters should narrow the same way with or without the long replay.

    Use the original evidence score and the story window carried by each chapter.
    Exclude all other moments from the statistics, including the gaps in a raw replay.
    """
    items=project['markers']
    orig={x['id']:x for x in items}
    # A rough chapter may hold several story beats. Only use lamps still
    # inside the user's approved interval. Never re-add an excluded chapter.
    expanded=[]
    for row in selected:
        if not row.get('members'):
            expanded.append(row)
            continue
        a,b=float(row['a']),float(row['b'])
        parts=sorted((orig[key] for key in dict.fromkeys([row['id'],*row['members']])
                      if key in orig and a<=orig[key]['t']<b),key=lambda x:x['t'])
        limits=[a]+[.5*(m['t']+n['t']) for m,n in zip(parts,parts[1:])]+[b]
        for j,m in enumerate(parts):
            expanded.append(dict(id=m['id'],a=limits[j],b=limits[j+1]))
    selected=expanded
    candidates={};cores={};weights={}
    repeat=[q[0] for q in project['lines'] if re.search(r'(.)\1{5,}',text_norm(q[2]))]
    for row in selected:
        key=row['id']
        if key not in orig and row.get('manual') and isinstance(key,str) and re.fullmatch('[hm][a-z0-9]{1,20}',key):
            a,b,t=map(float,(row['a'],row['b'],row['t']))
            if 0<=a<=t<=b<=project['meta']['duration']+.001 and .49<=b-a<=360:
                orig[key]=dict(id=key,a=a,b=b,t=t,kind='手动',pts=24.)
        if key not in orig:continue
        x=orig[key]
        a=max(0.,float(row['a']));b=min(project['meta']['duration'],float(row['b']))
        if not a<=x['t']<=b or b-a<.5:continue
        # With only a handful of chosen moments, still trim each back to its story.
        original=x.get('core',[x['a'],x['b']])
        lo=max(a,original[0]-.34)
        hi=min(b,original[1]+.37)
        if hi-lo<.49:continue
        candidates[key]=(lo,hi)
        cores[key]=dict(x,a=max(a,original[0]),b=min(b,original[1]),rank=x['t'])
        # One loud syllable is a poorer clue in a talking stream than a question or a turn.
        score=clamp(float(x.get('pts',0.)),0.,30.)
        if x['kind'] in ('反转','互动','笑场'):score+=1.6
        # A chapter rename must never change which pieces survive the next pass.
        if x['kind']=='高能' and any(lo<=r<hi for r in repeat):score-=2.
        weights[key]=(score-8.)*.48
    # Preserve the existing, speech-aligned in/out points if all stories fit.
    core_list=list(cores.values())
    if sum(b-a for a,b in candidates.values())<=600:
        ordered=sorted(core_list,key=lambda x:(-weights[x['id']],x['t']))[:22]
        rows=[dict(id=x['id'],a=seconds(candidates[x['id']][0]),b=seconds(candidates[x['id']][1])) for x in ordered]
    else:
        rows=budgeted(core_list,weights,candidates,600,27,anchor_sets(project))
        adjust_pauses(rows,600,candidates,project['lines'],core_list)
    within_cap(rows,600,{key:x['t'] for key,x in cores.items()})
    return dict(target=600,seconds=footprint((r['a'],r['b']) for r in rows),items=rows)

def build_profiles(project):
    items=project['markers']
    chosen,weights=adaptive_weights(project,items)
    result={}
    def record(key,target,rows):
        seen=set()
        valid=[]
        for x in rows:
            if x['id'] in seen:continue
            seen.add(x['id'])
            valid.append({k:x[k] for k in ('id','a','b','members') if k in x})
        result[key]=dict(target=target,seconds=footprint((x['a'],x['b']) for x in valid),items=valid)
    record('auto',None,chosen)
    if project.get('options',{}).get('mode')=='chapters':
        record('received',None,[m for m in items if not m.get('subOf')])
        result['fine10']=refine_profile(project,result['received']['items'])
        return result
    anchors=anchor_sets(project)
    bounds=evidence_windows(project,items)
    for key,budget,typical in PROFILES[:2]:
        rows=budgeted(items,weights,bounds,budget,typical,anchors)
        adjust_pauses(rows,budget,bounds,project['lines'],items)
        within_cap(rows,budget,{x['id']:x['t'] for x in items})
        record(key.replace('rough','tight'),budget,rows)
        bounds={r['id']:(r['a'],r['b']) for r in rows}
    ranked=roughcut.propose(project,weights)
    # Keep the automatic shortlist's event decisions, and give the editor
    # the same reversible context option even with no duration target.
    result['tightAuto']=result['auto']
    wanted={q['id'] for q in chosen}
    auto=[r for r in ranked if wanted.intersection(r['members'])]
    if auto:record('auto',None,auto)
    short=roughcut.shortlist(ranked,1200)
    record('rough20',1200,short)
    record('rough30',1800,roughcut.shortlist(ranked,1800,short))
    result['fine10']=refine_profile(project,result['rough20']['items'])
    return result
