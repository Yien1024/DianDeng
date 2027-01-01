"""Story-sized suggestions. All times refer to the source, never to a proxy.

Each block is one uninterrupted interval. Its lamps are edit hints for the
next pass, not extra cuts. The 30-minute pass adds to the 20-minute shortlist.
"""
import bisect
from collections import Counter
import math
import re

import spots

_INTRO=re.compile(r'^(?:话说|说起|你们知道|你知道|我给|我跟|有一次|当时|以前|刚才|今天|昨天|之前|还有个|有人问|你们看|其实我|先说)')
_LINK=re.compile(r'^(?:然后|结果|但是|可是|因为|所以|反而|就是|那就|而且|而是|竟然|没想到|他说|我说|接着|等一下|不对)')
_FINISH=re.compile(r'[。！!~～]$|(?:就这样|算了|好吧|笑死|了吧|对吧|懂了)$')
_NOISE=re.compile(r'(.)\1{5,}|(.{2,5})\2{2,}|有声音吗|声音大[点小]|听得见吗|卡不卡|麦克风.{0,4}声音')


def _merge(pairs):
    out=[]
    for a,b in sorted(pairs):
        if b<=a:continue
        if out and a<=out[-1][1]:out[-1][1]=max(out[-1][1],b)
        else:out.append([a,b])
    return out


class Edges:
    """Find intact utterances and safe breaths before choosing any ranges."""
    def __init__(self,doc):
        duration=self.duration=float(doc['meta']['duration'])
        self.wave=doc.get('wave',[])
        video=doc.get('picture',{})
        self.motion=video.get('energy',[])
        self.lines=sorted(doc.get('lines',[]),key=lambda x:x[0])
        self.starts=[r[0] for r in self.lines]
        self.common=set()
        if len(self.lines)>80:
            counts=Counter(g for row in self.lines for g in spots.grams(row[2]))
            self.common={g for g,n in counts.items() if n>max(8,.006*len(self.lines))}
        # Consecutive overlapping captions describe simultaneous sound. Only
        # their union's outside edges are eligible for a suggested cut.
        speech=[]
        walls=[]
        for a,b,text,*_ in self.lines:
            if b<=a:continue
            if spots.PRIVACY.search(text) or spots.PROMO.search(text):walls.append((a,b))
            if speech and speech[-1][1]>a:
                if b>speech[-1][1]:speech[-1][1]=b;speech[-1][3]=text
            else:speech.append([a,b,text,text])
        self.speech=speech
        self.times=[x[0] for x in speech]
        # Extended holds only stop context expansion in the absence of speech
        # AND sound. Static talking heads and silent action are both legitimate.
        for a,b in video.get('blank',[])+video.get('still',[]):
            if self.has_speech(a,b):continue
            if max(self.wave[int(a*10):int(b*10)],default=0)<12:walls.append((a,b))
        for a,b in doc.get('quiet',[]):
            if b-a>=12 and not self.has_speech(a,b) and max(self.motion[int(a):math.ceil(b)],default=0)<32:
                walls.append((a,b))
        self.walls=_merge(walls)
        self.ends=[p[1] for p in self.walls]
        # When cues explicitly link a setup and response, avoid cutting between them.
        arcs=[]
        for j,i,*_ in doc.get('continuity',{}).get('editorial',{}).get('cues',[]):
            if 0<=i<j<len(self.lines):
                a,b=self.lines[i][0],self.lines[j][1]
                if 0<b-a<31:arcs.append((a,b))
        self.arcs=_merge(arcs)
        self.arc_starts=[a for a,b in self.arcs]

    def has_speech(self,a,b):
        i=bisect.bisect_left(self.times,b)-1
        return i>=0 and self.speech[i][1]>a

    def topic(self,a,b):
        i=bisect.bisect_left(self.starts,a)
        j=bisect.bisect_left(self.starts,b)
        return {g for row in self.lines[i:j] if row[1]<=b
                for g in spots.grams(row[2]) if g not in self.common and not g.isdigit()}

    def segment(self,t):
        i=bisect.bisect_right(self.ends,t)
        lo=self.ends[i-1] if i else 0.
        hi=self.walls[i][0] if i<len(self.walls) else self.duration
        if lo<=t<hi:return lo,hi

    def level(self,t):
        k=int(t*10)
        return sum(self.wave[max(0,k-1):k+2])/300.

    def edge(self,left,wish,lo,hi):
        """Prefer actual pauses at either side, including before a setup line.
        A waveform-only or silent file can use the very same bounds."""
        if hi<=lo+.002:return lo if left else hi
        wish=max(lo,min(hi,wish))
        options=[]
        def offer(t,bonus):
            if not lo<=t<=hi or self.has_speech(t,t):return
            k=int(t)
            moving=max(self.motion[max(0,k-1):k+2],default=0)/100.
            j=bisect.bisect_right(self.arc_starts,t)-1
            arc=j>=0 and self.arcs[j][0]<t<self.arcs[j][1]
            loss=abs(t-wish)*.13+1.75*self.level(t)+moving*1.45+3.5*arc-bonus
            options.append((loss,abs(t-wish),t))
        start=max(0,bisect.bisect_left(self.times,lo)-1)
        end=min(len(self.times),bisect.bisect_right(self.times,hi)+1)
        for i in range(start,end+1):
            p=self.speech[i-1] if i else [0.,0.,'','']
            q=self.speech[i] if i<len(self.speech) else [self.duration,self.duration,'','']
            a,b=p[1],q[0]
            gap=b-a
            if b<lo or a>hi or gap<0:continue
            # Keep a little of the room sound. A hard midpoint in a long gap
            # can add many seconds of a different conversation.
            t=b-min(.52,gap*.46) if left else a+min(.68,gap*.46)
            weight=min(1.7,gap*1.95)+.8*bool(_FINISH.search(p[3]))
            weight+=1.15*bool(_INTRO.search(q[2]))-.88*bool(_LINK.search(q[2]))
            if spots.QUESTION.search(p[3]) and gap<2.1:weight-=1.8
            if gap>=.28:weight+=1.15
            offer(t,weight)
            if gap>1.8:
                offer(max(a+.38,min(wish,b-.38)),.6)
        # Without a transcript, seek a low-motion, low-energy instant nearby.
        if not options or not self.has_speech(max(lo,wish-8),min(hi,wish+8)):
            for k in range(math.ceil(max(lo,wish-12)*5),math.floor(min(hi,wish+12)*5)+1):
                offer(k/5,.18)
        if lo==0:offer(0.,1.5)
        if hi==self.duration:offer(hi,1.5)
        offer(lo,0);offer(hi,0)
        return min(options)[2] if options else wish


def _quality(m,weights,edges):
    signals=set(m.get('signals',[]))
    score=weights.get(m['id'],0.)
    if '有问有答' in signals:
        score+=.58+.62*bool({'意外反应','检测到笑声'}&signals)
        if m.get('kind')=='互动':score+=.45
        if signals&{'音调上扬','音调升高'} and signals&{'意外反应','检测到笑声'}:score+=.94
    if '前后反差' in signals or '连续动作' in signals:score+=.58
    if '铺垫后转折' in signals:score+=.35
    if '检测到笑声' in signals:score+=.37
    if m.get('via')=='信号' and edges.lines and not signals&{'弹幕密集','画面突变','连续动作'}:score-=.74
    if _NOISE.search(m.get('title','')):score-=1.6
    return float(score)


def _link(group,nxt,edges):
    last=group[-1]
    gap=nxt['a']-last['b']
    if nxt['b']-group[0]['a']>205:return False
    # A nearby response belongs with its setup. Allow a larger gap only
    # where the two lamps share nontrivial words.
    if gap<=33:return True
    u,v=last['t'],nxt['t']
    if v-u<=150:
        # Both ends and the intervening conversation must support a longer bridge.
        mid=(u+v)*.5
        shared=edges.topic(u-28,min(mid,u+32))&edges.topic(max(mid,v-32),v+28)
        if len(shared)>=8 and len(shared&edges.topic(u+15,v-15))>=3:return True
    if gap>88:return False
    common=spots.grams(last.get('title',''))&spots.grams(nxt.get('title',''))
    common-={'我就','我的','然后','那个','这个','就是','真的','那么','什么','结果','你们','我们','你说','怎么','有点'}
    return len(common)>=2 or gap<=53 and (bool(common) or last.get('kind')==nxt.get('kind')=='反转')


def propose(doc,weights):
    """Rank groups independently of the target. Never shave a selected block."""
    edges=Edges(doc)
    by_segment={}
    for m in sorted(doc['markers'],key=lambda x:x['t']):
        limits=edges.segment(m['t'])
        if not limits:continue
        seq=by_segment.setdefault(limits,[])
        if seq and _link(seq[-1],m,edges):seq[-1].append(m)
        else:seq.append([m])
    scored=[]
    for (lo,hi),groups in by_segment.items():
        limits=[lo]
        for prev,nxt in zip(groups,groups[1:]):
            p,q=prev[-1],nxt[0]
            wall=(p['b']+q['a'])*.5
            lower=max(p['t']+.1,min(p['b'],wall-6))
            upper=min(q['t']-.1,max(q['a'],wall+6))
            if upper<lower:wall=(p['t']+q['t'])*.5
            else:wall=edges.edge(False,wall,lower,upper)
            limits.append(wall)
        limits.append(hi)
        for i,g in enumerate(groups):
            score=lambda m:_quality(m,weights,edges)
            main=max(g,key=score)
            qa=any('有问有答' in m.get('signals',[]) for m in g)
            story=any(m.get('kind')=='反转' for m in g)
            first=min(m['a'] for m in g)
            last=max(m['b'] for m in g)
            before=35+8*story+3*qa
            after=30+9*qa+4*story
            # Reserve useful footage on both sides even when a cue is only
            # one second long. A speech gap can move the edge, never the lamp.
            low=max(limits[i],first-before-18,g[-1]['t']-265)
            high=min(limits[i+1],last+after+18,g[0]['t']+265)
            if high-low>316:
                low=max(low,(g[-1]['t']+g[0]['t'])*.5-158)
                high=min(high,low+316)
            a=edges.edge(True,first-before,low,max(low,min(first-9,g[0]['t']-18)))
            b=edges.edge(False,last+after,min(high,max(last+9,g[-1]['t']+17)),high)
            a,b=round(a,3),round(b,3)
            if b-a<.5 or a>g[0]['t'] or b<=g[-1]['t']:continue
            gain=score(main)+min(.84,sum(.19+max(0,score(x))*.13 for x in g if x!=main))
            gain-=max(0,b-a-159)*.004
            row=dict(id=main['id'],a=a,b=b,members=[x['id'] for x in g])
            scored.append((gain,main['t'],row))
    # Two neighbours can choose almost the same breath. A cut that drops a
    # fraction of this pause just creates a jump. Keep one source interval
    # with both sets of lamps whenever it fits the single-clip editor.
    joined=[]
    for gain,t,row in sorted(scored,key=lambda x:x[2]['a']):
        if joined:
            best,peak,prev=joined[-1]
            if (row['a']-prev['b']<=.45 and row['b']-prev['a']<=316
                    and edges.segment(peak)==edges.segment(t)):
                if gain>best:prev['id']=row['id'];peak=t
                prev['members'].extend(row['members'])
                prev['b']=row['b']
                joined[-1]=(max(best,gain),peak,prev)
                continue
        joined.append((gain,t,row))
    return [r for _,_,r in sorted(joined,key=lambda x:(-x[0],x[1]))]


def shortlist(ranked,budget,keep=()):
    chosen={r['id'] for r in keep}
    used=sum(round((r['b']-r['a'])*1000) for r in keep)
    frames=sum(round((r['b']-r['a'])*30) for r in keep)
    for r in ranked:
        if r['id'] in chosen:continue
        cost=round((r['b']-r['a'])*1000)
        count=round((r['b']-r['a'])*30)
        if used+cost<=budget*1000 and frames+count<=budget*30:
            chosen.add(r['id']);used+=cost;frames+=count
    return [r for r in ranked if r['id'] in chosen]
