"""Local, inspectable editing preferences. All times are on the uncut source."""
from collections import Counter,deque
import math
import re
import numpy as np
import spots

TASTES=('balanced','story','chat','game')
GRAIN=5
TESTING=re.compile(r'(?:有|听[不到得]*到|能听见|没|调[小大高低]|放大).{0,3}声音[了吗么啊呢？?]*$|声音.{0,5}(?:正常吗|听到吗|有回音|放大点|太[小大]了|卡吗)|调[个下整一]+(?:麦|音量|设备)|测试(?:话筒|麦克风|声音)|网络卡|直播间卡|画面卡|重新推流|等我调|先调一下|黑屏了|掉帧了|画面正常|画面看得见|等[个等我]*[一几两]分钟|去[上趟]厕所|稍等一下|马上回来|等人齐|我先去倒水')
GREET=re.compile(r'开播了|晚上好[啊呀哈！!～~]*$|欢迎.{0,12}(?:老板|大哥|回来|进来)|^(?:谢谢|感谢).{1,12}(?:老板|礼物|投喂|舰长|灯牌|大哥|的花|小心心|辣条)|下播了[啊哈！!。]*$|拜拜拜|下次再见')
SKIP=re.compile(r'(.{1,7})\1{3,}|[嗯诶哦呃哎啊呀]{5,}')
LEAD=re.compile(r'我以为|原本|本来|跟你们讲|有一[个次回]|跟你说|那天|当时|我记得|一开始|事情是这样的|打赌|答对|赌[一什么]|挑战|约定')
ANSWER=re.compile(r'答[对错]|答案|猜[对错]|我选|不可能|这还用|那当然|可以啊|你来|你说|我知道|我觉得|因为|那要|你管|真的假的|怎么可能')
MATCH=re.compile(r'对面|段位|队友|读秒|排位|走位|换弹|决赛圈|伤害|一局|敌人|血量|复活|小地图|连招|防御塔|技能|击杀|开团|打野|推塔|残局|残血|boss|buff|抽卡',re.I)
CUT=re.compile(r'(?:然后|而且|因为|所以|他才|我就|还要|我得|我在|那个|什么|这个|他就|但是|我[想要]|这个时候|你知道|一个|是个|给我|导致|他的|我的|是|的|给|把|跟|就|又|说|在|了个|对着|有|为了|说的)[，。 ]*$')
RUDE=re.compile(r'你妈|他妈|我操|卧槽|我艹|傻逼|妈的|[艹肏]|[0-9]逼')
FRAGMENT=re.compile(r'在为了|导致为了|^多岁|(?:突然发现|突然觉得|现在知道|我跟你们讲|事情是这样的|然后呢|我以为|原来我|我都觉得|点钟\d+|给大家看一下)[呢嘛呀。]*$|(?:.{2,8})那个')
COMPLETE=re.compile(r'吗[？?]|[？?！!]|怎么办|没抢到|没想到|打到|抢到|答对|输了|赢了|最后发现|我才知道|突然发现.{4,}|怎么可能|竟然.{4,}|差点.{3,}了')
CONCRETE=re.compile(r'(?:一|两|\d+)(?:条|件|回|辆|场|张|家|碗|年|块|元|万|岁|个小时)|\d+(?:点|分钟|天|秒|次)|[黑白紫黄灰蓝红橙粉金绿]色')
DAY=re.compile(r'一[一二三四五六七八九十]?[个条件回次辆场张家碗年]|[零一二三四五六七八九十百千万0-9]{1,6}(?:点|秒|块|分|岁|次|元|只|天|年|号)|[A-Za-z]{3,}')
def noise(s):
    return bool(TESTING.search(s) or GREET.search(s) or spots.PRIVACY.search(s) or spots.PROMO.search(s) or SKIP.search(s))

def label(text):
    """Short source-derived label for a bin. Do not rewrite the underlying caption."""
    s=str(text or '').strip()
    if not s or noise(s) or RUDE.search(s):return ''
    # Collapse obvious ASR loops only in bin labels.
    s=spots.display_title(s)
    s=re.sub(r'(.{3,11}?)\1([？。！?!]?)$',r'\1\2',s).strip('，。 …')
    s=re.sub(r'^([我你他她]{1})\1+(?=[是想到去在])',r'\1',s)
    return s if not (CUT.search(s) or FRAGMENT.search(s) or spots.FILLER.fullmatch(s)) and len(spots.text_norm(s))>=4 else ''

def appeal(s):
    """Prefer an intelligible standalone phrase over dangling setup or filler."""
    if not s:return 0.
    return (.65*bool(COMPLETE.search(s))+.59*bool(CONCRETE.search(s))+.34*bool(DAY.search(s))+
            .42*(9<=len(s)<=22)+.48*bool('，' in s and spots.TWIST.search(s))-
            .62*bool(re.search(r'^我都万一|^(?:你们|我现在|就这|我只能说)|([一我你那个他发的])\1',s)))

def build(doc,n,sound,visual,comments,emotion,bad,topic,avg):
    """Locate short arcs. Link to actual cues so the viewer can audit the call."""
    channels=np.zeros((3,n),float)
    nuisance=np.zeros(n); cues=[];seen={};history=deque()
    last_game=-100;last_move=-100
    raw=doc.get('lines',[])
    for ix,(a,b,value,*_) in enumerate(raw):
        if a>=n or b<=0 or b<=a:continue
        s=str(value)[:180].strip()
        norm=spots.text_norm(s)
        if not norm:continue
        k=min(n-1,max(0,int((a+b)*.5)))
        repeat=a-seen.get(norm,-1000)<85
        seen[norm]=b
        if noise(s) or repeat:
            # Suppress runs of welcomes, technical checks, chat spam and copy-paste lines.
            if len(norm)>=3 or SKIP.search(s):
                nuisance[max(0,int(a)-1):min(n,math.ceil(b)+1)]=1
            continue
        if spots.FILLER.fullmatch(s) and not spots.LAUGH.search(s):continue
        if len(norm)<3 and not spots.LAUGH.search(s):continue
        while history and history[0][1]<a-53:history.popleft()
        grams=spots.grams(norm)
        lead=bool(LEAD.search(s))
        intro=lead or bool(spots.BACKGROUND.search(s))
        twist=bool(spots.TWIST.search(s))
        smile=bool(spots.LAUGH.search(s))
        react=bool(smile or spots.SURPRISE.search(s) or spots.REACTION.search(s))
        q=bool(spots.QUESTION.search(s))
        direct=bool(spots.CHAT.search(s))
        game=bool(spots.GAME.search(s))
        if MATCH.search(s):last_game=a
        answer=bool(ANSWER.search(s) or react or twist)
        pre=None;ask=None;pay=None
        # Do not infer actual chat from a question mark. Only call out real chat
        # data when a comment log was provided and is active at this time.
        if twist or react or answer or direct:
            rank=-1
            for idx,when,terms,setup,question,chat,turn,good in reversed(history):
                dt=a-when
                same=min(2,len(grams&terms))
                if setup and 0<=dt<=46 and (twist or react):
                    r=.6*good+.64*same+.3*setup-dt/54
                    if r>rank:rank=r;pre=idx
                if (chat or question) and not q and ask is None and .01<=dt<=14 and (answer or chat):
                    ask=idx
                if turn and pay is None and react and 0<=dt<=11:pay=idx
        useful=bool(label(s))
        density=min(1.,len(set(norm))*.14+.17)
        w0=(.26*intro+.29*lead+.65*twist+.22*react+.35*smile)
        w1=(.19*q+.83*direct+.17*answer+.31*smile)
        w2=.32*(a==last_game)
        kind='';first=ix
        if pre is not None and twist:
            w0+=2.4
            kind='铺垫后转折';first=pre
        if pay is not None:
            w0+=1.5;w1+=.33
            kind='转折后反应';first=pay
        if ask is not None:
            w1+=1.22+1.28*bool(spots.CHAT.search(str(raw[ask][2])))
            if not kind:kind='互动问答' if spots.CHAT.search(str(raw[ask][2])) else '提问后回应';first=ask
        if direct and react:w1+=1.15
        # A metaphorical "单杀" over a static talking head is weak game evidence.
        if game:
            # One quoted gaming expression is not proof of gameplay. Require a
            # gameplay context or multiple moves together with a change on screen.
            corroborated=bool(a-last_game<32 or a-last_move<24 and np.max(visual[max(0,k-2):k+3])>.22)
            last_move=a
            w2+=2.7 if corroborated else 0.
            if corroborated:kind='对局关键词'
        if not kind:
            if direct:kind='互动用语'
            elif smile:kind='笑声用语'
            elif twist:kind='转折用语'
            elif react:kind='意外反应'
        channels[:,k]+=np.array([w0,w1,w2])*max(.65 if smile else 0.,density)
        if kind and not RUDE.search(s) and (useful or first!=ix):
            cues.append([ix,first,kind,round(w0*density,2),round(w1*density,2),round(w2*density,2)])
        history.append((ix,b,grams,1+int(lead) if intro else 0,q,direct,twist,useful))
    # Compress to a small set of aggregated 5-second bins. Use locally bounded
    # changes, not absolute music loudness. Brief false positives are capped.
    channels[0]+=.067*topic+.19*emotion
    channels[1]+=.96*comments+.21*emotion+.19*np.minimum(avg(sound,2),avg(comments,2))
    channels[2]+=.22*visual+.53*np.minimum(avg(visual,2),avg(sound,2))
    channels*=1-.8*np.maximum(nuisance,bad)
    channels=np.clip(channels,0,4)
    def bins(vals):
        padded=np.pad(vals,(0,(-n)%GRAIN))
        return np.rint((1-np.exp(-np.sum(padded.reshape(-1,GRAIN),1)*.75))*100).astype(int).tolist()
    prune=np.clip((avg(nuisance,17)-.19)*1.85,0,.84)
    return dict(cues=cues,profiles={key:bins(channels[i]) for i,key in enumerate(TASTES[1:])},
                chat=bool(np.max(comments)>.001),motion=bool(np.max(visual)>.01)),prune

def adjust(doc,vals,taste):
    if taste not in TASTES:raise ValueError('请选择一种选段偏好。')
    if taste=='balanced':return vals
    info=doc['continuity'].get('editorial',{})
    q=info.get('profiles',{}).get(taste,[])
    if len(q)!=math.ceil(len(vals)/GRAIN) or not any(q):return vals
    e=np.repeat(np.asarray(q,dtype=float)*.01,GRAIN)[:len(vals)]
    # In very sparse sources the preference is a tiebreaker, not permission to
    # choose 20 minutes of dead air containing a single event.
    support=min(1.,float(np.sum(e))/max(4.,min(260.,len(vals)*.015)))
    return (.98-.40*support)*vals+.88*support*e

def intent(doc,m):
    """Choose a restrained visual treatment using evidence near this exact light."""
    signals=m.get('signals') or []
    title=m.get('title','')
    if noise(title):return 'quiet'
    clues=doc.get('continuity',{}).get('editorial',{}).get('cues',[])
    lines=doc.get('lines',[])
    nearby={kind for i,j,kind,*_ in clues if abs(lines[i][0]-m['t'])<=4.5}
    if '检测到笑声' in signals or '笑声用语' in nearby or spots.LAUGH.search(title):return 'laugh'
    if '对局关键词' in nearby:return 'game'
    if '互动问答' in nearby or '互动用语' in signals or '弹幕聚集' in signals:return 'chat'
    if '铺垫后转折' in nearby or '铺垫后转折' in signals or '前后反差' in signals:return 'turn'
    if '提问后回应' in nearby or '有问有答' in signals:return 'chat'
    if '转折用语' in signals or '意外反应' in signals:return 'turn'
    return 'calm'

def evidence(doc,a,b,taste='balanced',markers=None):
    """At most three source-backed reasons with click-through timing."""
    info=doc['continuity'].get('editorial',{})
    raw=doc.get('lines',[]); pool=[]
    if markers is None:markers=[m for m in doc.get('markers',[]) if a<=m['t']<b]
    channels=info.get('profiles',{})
    if taste not in TASTES:raise ValueError('选段偏好无效。')
    def worth(x,y,z):
        return dict(balanced=min(3.25,x+.79*y+.57*z)*.8,story=min(3.7,x+.18*y+.08*z),chat=.12*x+y+.08*z,game=.08*x+.09*y+z)[taste]
    total=Counter()
    for i,j,kind,x,y,z in info.get('cues',[]):
        if not a<=raw[i][0]<b:continue
        if raw[j][0]<a:
            if j!=i:continue
            j=i
        total[kind]+=1
        txt=label(raw[i][2]);previous=label(raw[j][2]) if i!=j else ''
        if not (txt or previous):continue
        at=raw[i][0];t0=raw[j][0]
        value=worth(x,y,z)+.26*bool(previous and txt)+.38*bool(txt)+.32*bool(DAY.search(txt))+.15*min(1.,len(txt)/14)
        if not txt:continue
        value+=appeal(txt)+.34*bool(previous and appeal(previous)>.8)
        if j!=i and (noise(str(raw[j][2])) or RUDE.search(str(raw[j][2]))):continue
        if not previous:first=ix if False else i
        pool.append((value,dict(at=at,start=t0,end=min(b,raw[i][1]+1.6),label=kind,line=i,lead=j if i!=j else None,title=txt or previous)))
    for m in markers:
        t=m['t'];signals=m.get('signals',[])
        source=label(m.get('title'))
        if not source and raw:continue
        why=next((s for s in signals if '重复' not in s),'声画变化')
        value=min(2.5,max(0,float(m.get('pts',0))*.21))+appeal(source)*1.54
        if taste=='chat' and ('互动用语' in signals or '有问有答' in signals):value+=.9
        if taste=='game' and not any('画面' in s for s in signals):value*=.55
        if taste=='story' and ('铺垫后转折' in signals or '前后反差' in signals):value+=.7
        pool.append((value,dict(at=t,start=max(a,t-4),end=min(b,t+3),label=why,title=source or '回放看点')))
    pool.sort(key=lambda p:p[0],reverse=True)
    chosen=[];separation=min(130,max(3,(b-a)*.135))
    for val,q in pool:
        if any(abs(q['at']-r['at'])<separation or spots.overlap(q['title'],r['title'])>.59 for r in chosen):continue
        chosen.append(q)
        if len(chosen)==3:break
    details=[]
    if taste=='story' and not raw:details.append('没有台词，已参考声画')
    if taste=='chat' and not info.get('chat'):details.append('未检测到弹幕活动，以台词和反应为参考' if raw else '没有弹幕或台词，已参考声画')
    if taste=='game':
        if not total['对局关键词']:details.append('没有明确对局线索，主要参考声画节奏')
    if not chosen and not markers:details.append('线索较少，可手动调整范围')
    counts=[(kind,total[kind]) for kind in ('铺垫后转折','转折后反应','提问后回应','互动问答','互动用语','对局关键词') if total[kind]]
    return dict(samples=chosen,counts=counts,notes=details,chat=info.get('chat',False),motion=info.get('motion',False))
