"""Find events, fuse transcript evidence, and pick an uncluttered timeline."""
import bisect
import math
import re
import json
import statistics
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree
import numpy as np

LAUGH=re.compile(r'哈[哈啊呵]{1,}|嘿嘿嘿|呵呵呵|笑死|笑疯|笑喷|没绷住|绷不住|憋不住|蚌埠住|笑不活|忍不住笑|别笑|笑到|逗死|好好笑|太好笑|爆笑|笑场')
SURPRISE=re.compile(r'等一下|等会儿|不对劲|什么情况|卧[槽草]|我[靠操艹]|我去|天[呐哪啊]|天哪|太离谱|怎么回事|不是吧|不会吧|吓[死了我]|完蛋|救命|真的假的|什么鬼|怎么可能|我[服傻懵]了|啊啊|哎哟|逆天|离谱|绷不|这谁顶得住|翻车|还真是|好家伙|你认真的|没招了|无语|荒谬|不可能|绝了|震惊|好尴尬|要死了|受不了|[!！]{2}')
TWIST=re.compile(r'结果|没想到|没想过|万万没|反而|居然|原来|竟然|谁知道|到头来|差点|偏偏|最后发现|谁能想到|谁家|过分的是|闹了半天|直接就|打脸|搞了半天|我才知道|万一|早知道|突然发现|甚至|没想到的是|变成了|一回头|但是他|想不到')
CHAT=re.compile(r'弹幕|水友|粉丝说|直播间|舰长说|有人说|有人问|谁说的|谁发的|什么叫|你怎么知道|你们说|你们看|你刚刚说|你在说什么|你什么意思|各位|大伙儿|家人们|你说什么|你是不是|你小子|不是哥们|这位[同学老师]|评论区')
BACKGROUND=re.compile(r'本来|原本|平时|第一次|原来|以前|刚开始|我以为|刚才|你们知道|今天|之前|上次|昨天|那天|我说|他说|跟我说|跟他说|那时候|正常情况|还记得|是这样的|我给你们讲')
GAME=re.compile(r'反杀|极限|单杀|五杀|团灭|一打[二三四五]|偷家|丝血|逆风|[拿赢]下了|秒杀|通关|翻盘|赢了|吃鸡|大招|锁血|空大|满血|暴击|破防|[极逆]限操作|绝杀|清场|三杀|四杀|封神|落地成盒|抽到了|出金了|歪了')
FILLER=re.compile(r'^(?:哎呀|哎|[啊呀嗯呃诶欸哦噢哼哈额唉阿呵嚯哟嘶嗷呐嘛吗吧啦呢喔昂]|然后|那个|就是|好吧|这个|是的|对吧|对呀|其实|但是|不是|对|行|好|是|怎么说|可以|不知道|没事|什么|谢谢|感谢|[,，。？!！? ]|的|人|我|你|他|那|所以)+$')
PROMO=re.compile(r'感谢.{0,15}(?:送|投喂|大航海|打赏|支持)|谢谢.{0,12}(?:送|舰长|支持)|欢迎.{0,12}(?:进入|来到)|关注一下|点个关注|免费的小心心|礼物榜|恭喜.{0,8}获得|粉丝团')
PRIVACY=re.compile(r'(?<!\d)1[3-9]\d{9}(?!\d)|验证码|银行卡号|我[家住]地址|身份证号|我的手机号|密码是|[A-Za-z0-9.]+@[A-Za-z0-9.]+\.[A-Za-z]{2,}')
QUESTION=re.compile(r'为什么|谁能|凭什么|怎么会|怎么能|吗[？?]?$|哪有|哪来的|[？?]')
DIGITS=re.compile(r'\d+(?:\.\d+)?')
WASH=re.compile(r'[^a-z0-9\u3400-\u9fffぁ-ゖァ-ヺ가-힣]',re.I)
INTERJECTION=re.compile(r'我[操艹靠去]|卧[槽草]|他妈的|我[勒嘞]个去|[啊呀嗯呃诶欸哦噢哈唉哎阿]+')
REACTION=re.compile(r'没[有]?绷住|笑了|笑死|笑场|旁边笑|太.{0,6}了|有点.{0,5}了|好[家活]伙|这[也得].{1,7}吧|救命|离谱|夸张|谁家|开玩笑|你别笑')


def text_norm(s):
    return WASH.sub('',str(s).lower())


def grams(s,n=2):
    s=text_norm(s)
    return {s[i:i+n] for i in range(max(0,len(s)-n+1))}


def overlap(a,b):
    a,b=grams(a),grams(b)
    return len(a&b)/max(1,min(len(a),len(b)))


def quote(s,n=20):
    s=re.sub(r'(这个|然后|那个|怎么说|就是|所以|结果|不是|原本|没事|不行|真的)\1+',r'\1',s)
    s=re.sub(r'([我你他她的给是把这那一在原深])\1{1,}',r'\1',s)
    s=re.sub(r'^(?:啊|呃|哎|嗯|诶|所以说|然后呢|那个|然后|，|、|\s)+','',s).strip('，。…：；,;:.!? ')
    if len(s)>n:
        sub=re.split(r'[，。！？?!：；]',s)
        good=[x for x in sub if 5<=len(x)<=n and not FILLER.fullmatch(x)]
        if good:
            return max(good,key=lambda x:len(x)*.22+4*bool(TWIST.search(x))+2*bool(SURPRISE.search(x))+2*bool(LAUGH.search(x)))
        return s[:n-1]+'…'
    return s


def display_title(s):
    # Shorten only the bin label. Captions and original quotations stay verbatim.
    title=re.sub(r'(我[操艹靠去]|卧[槽草]|他妈的)[，, ]*','',s)
    title=re.sub(r'([\u3400-\u9fff]{2,7})\1+',r'\1',title)
    title=re.sub(r'^(了|的|下|着|嘛)(?=(?:我|你|他|她).{0,9}\1)','',title)
    title=re.sub(r'^(?:呃|啊|哎呀|诶|嗯|那个|就是|[，, ]+)+','',title)
    title=quote(title.strip(' ，！。…'),24)
    return title if len(text_norm(title))>=4 else quote(s,20)


def signal_features(pcm,duration):
    n=max(1,int(math.ceil(duration)))
    deci=np.full(n*10,-85.,dtype=np.float32)
    if pcm is not None:
        for offset in range(0,min(len(pcm),n*16000),16000*120):
            data=pcm[offset:offset+16000*120].astype(np.float32)*(1/32768)
            size=min(len(data)//1600,n*10-offset//1600)
            if size<=0:
                continue
            rms=(data[:size*1600].reshape((-1,1600))**2).mean(axis=1)
            deci[offset//1600:offset//1600+size]=10.*np.log10(rms+1e-9)
    level=deci.reshape((-1,10))
    act=level.max(axis=1)
    active=deci[deci>-57]
    p50,p95,p99=np.percentile(active,[50,95,99]) if len(active) else (-42,-32,-28)
    contrast=np.zeros(n,dtype=np.float32)
    for k in range(0,n,8):
        region=act[max(0,k-38):k+46]
        valid=region[region>-54]
        contrast[k:k+8]=np.median(valid) if len(valid) else p50
    surprise=np.clip((act-np.maximum(contrast-1,p50-6)-3.5)/10,0,1)
    peak=np.clip((act-p95)/max(3,p99-p95),0,1)
    voice=.68*surprise+.32*peak
    voice[act<-49]=0
    amp=(np.clip((deci-max(-68,p50-27))/(max(19,p99-max(-68,p50-27))),0,1.)**1.6*100).astype('uint8')
    return {'db':act,'voice':voice,'amp':amp[:int(math.ceil(duration*10))].tolist(),'quiet':deci,
            'median':float(p50),'p95':float(p95)}


def scene_features(frames,n,picture=None):
    """Score sustained changes on the existing 1 Hz thumbnails. Keep no pixels.

    In long recordings identical consecutive samples can be the same keyframe.
    Look across repeated samples before calling a one-frame change a flash.
    """
    scene=np.zeros(n,dtype=np.float32)
    side=np.zeros(n,dtype=np.float32)
    if frames is None or len(frames)<2: return scene,side
    m=min(n,len(frames))
    if m<2:return scene,side
    blank=np.zeros(m,dtype=bool)
    idle=np.zeros(m,dtype=bool)
    blank[0]=np.mean(frames[0]>19)<.012 or np.mean(frames[0]<240)<.012
    for i in range(1,m,260):
        last=min(m,i+260)
        prev=frames[i-1:last-1].astype(np.int16)
        now=frames[i:last].astype(np.int16)
        delta=np.abs(now-prev)
        center=delta[:,6:60,32:96].mean((1,2))
        edge=np.maximum(delta[:,7:61,1:39].mean((1,2)),delta[:,7:61,89:127].mean((1,2)))
        body=delta[:,5:65,10:118]
        area=(body>12).mean((1,2))
        idle[i:last]=(area<.003)&(body.mean((1,2))<.82)
        blank[i:last]=((now>19).mean((1,2))<.012)|((now<240).mean((1,2))<.012)
        # Scrolling labels and narrow HUD changes should not dominate a whole shot.
        scene[i:last]=(.56*delta.mean((1,2))+.44*center)*(.56+.44*np.minimum(area*5,1))
        side[i:last]=np.maximum(0,edge-center*.65)
    # A -> flat frame -> A and A -> bright overlay -> A are common at scene switches.
    suppress=blank|np.r_[False,blank[:-1]]
    changes=np.flatnonzero(~idle)
    for k,j in zip(changes,changes[1:]):
        if not k or j-k>2 or min(scene[k],scene[j])<18 or suppress[k]:continue
        # A repeating action can return to the same pose several times.
        # Suppress only isolated flashes, never the middle of an action run.
        threshold=min(scene[k],scene[j])*.55
        if max(scene[max(0,k-3):k],default=0)>=threshold or max(scene[j+1:j+4],default=0)>=threshold:continue
        back=np.abs(frames[k-1,::3,::3].astype(np.int16)-frames[j,::3,::3]).mean()
        if back<min(6,.14*min(scene[k],scene[j])):
            suppress[k]=suppress[j]=True
    scene[:m][suppress]=0
    side[:m][suppress]=0
    for vector,low in [(scene,5),(side,5)]:
        ref=np.percentile(vector,[70,99])
        vector[:]=np.clip((vector-max(low,ref[0]))/max(9,(ref[1]-ref[0])),0,1.3)
    if picture is not None:
        def runs(bits,minimum):
            ends=np.flatnonzero(np.diff(np.r_[0,bits,0].astype('i1')))
            return [[int(a),int(b)] for a,b in ends.reshape(-1,2) if b-a>=minimum]
        # Hints for the *outside* of a rough range. Never excise an interior pause.
        picture.update(blank=runs(blank,3),still=runs(idle&~blank,14),
                       energy=np.rint(np.clip(.86*scene+.14*side,0,1)*100).astype(int).tolist())
    return scene,side


def read_comments(file,duration):
    """Count chat reactions in time, without persisting names, IDs or text."""
    n=max(1,math.ceil(duration))
    counts=np.zeros(n,np.int32)
    laughs=np.zeros(n,np.int32)
    if file:
        f=Path(file)
        if f.stat().st_size>100*1024*1024:
            raise ValueError('弹幕文件超过 100 MB，请按场次拆开再导入。')
        raw=f.read_bytes()
        try: data=raw.decode('utf-8-sig')
        except UnicodeDecodeError: data=raw.decode('gb18030',errors='replace')
        def add(t,s):
            try: t=math.floor(float(t))
            except (ValueError,OverflowError,TypeError): return
            if 0<=t<n:
                counts[t]+=1
                if re.search(r'哈哈|笑死|绷不住|[草艹]{2,}|[?？]{2,}|[6６]{3,}|www|hhh|离谱|神了|好活|高能|救命|卧槽|前方',str(s),re.I):
                    laughs[t]+=1
        if f.suffix.lower()=='.xml':
            if '<!ENTITY' in data.upper() or '<!DOCTYPE' in data.upper():
                raise ValueError('请使用不含自定义实体的普通弹幕 XML。')
            try:
                for el in ElementTree.fromstring(data).iter():
                    if el.tag=='d': add(el.attrib.get('p','').split(',')[0],el.text or '')
            except ElementTree.ParseError:
                raise ValueError('弹幕 XML 读取失败，请检查文件是否完整。')
        elif f.suffix.lower()=='.ass':
            for ln in data.splitlines():
                if not ln.lstrip().lower().startswith('dialogue:'): continue
                x=ln.split(',',9)
                if len(x)<10: continue
                try:
                    h,m,s=x[1].split(':')
                    add(3600*int(h)+60*int(m)+float(s),re.sub(r'\{[^}]*\}','',x[9]))
                except ValueError: continue
        if counts.sum()==0:
            raise ValueError('没有读到这场回放时间内的弹幕。支持 B 站 XML 和 ASS 弹幕。')
    activity=counts+1.9*laughs
    prefix=np.r_[0,np.cumsum(activity)]
    idx=np.arange(n)
    activity=prefix[np.minimum(n,idx+8)]-prefix[np.minimum(n,idx+1)]
    p95=np.percentile(activity[activity>0],88) if np.any(activity>0) else 2
    base=np.median(activity)
    boost=np.clip((activity-base)/max(2.,p95-base),0,1.5)
    return boost,counts,laughs


def region_max(v,t0,t1):
    a=max(0,int(t0))
    b=min(len(v),max(a+1,int(math.ceil(t1))))
    return float(np.max(v[a:b])) if b>a else 0.


PAIR=re.compile(r'还没.{1,18}(?:就|已经|先)|才刚.{0,15}就|本来.{2,25}(?:却|反而|结果)|以为.{1,25}(?:没想到|结果|居然|竟然|其实|却)|前脚.{1,20}后脚|上一秒.{1,16}下一秒|说好.{2,16}结果|明明.{1,16}(?:却|怎么)|居然.{1,18}(?:自己|真的)|刚说.{1,20}就')
AMOUNT=re.compile(r'\d+(?:块|元|万|千|次|年|倍|张|个|小时|秒|分钟)')
TRANSITION=re.compile(r'^(?:然后|但是|这个|那个|结果|后来|其实|怎么说|反正|所以|还有|我说|他说|我觉得|真的|我去|我靠|就是|没想到|原来)[啊呀呢吗吧了嘛的，。？！? ]*$')
FOLLOW=re.compile(r'结果呢|他跟我说|你知道吗|没想到|猜怎么着|重点来了|你知道最后|最离谱|搞笑的是')
def pair_context(parts,i):
    """Only count matches that end in this utterance, across at most two close caption breaks."""
    p=parts[i]
    text=p['text']
    if PAIR.search(text):return i
    for j in range(i-1,max(-1,i-3),-1):
        prev=parts[j]
        if parts[j+1]['a']-prev['b']>1.15 or p['a']-prev['a']>7.3:break
        if re.search(r'[？?!！]$',prev['text']) or PROMO.search(prev['text']):break
        text=prev['text']+'，'+text
        if any(m.end()>len(text)-len(p['text']) for m in PAIR.finditer(text)):return j
    return -1

def story_window(parts,k,ev):
    left=right=k
    item=ev[k]
    head=parts[k]
    has_story=item['pair'] or item['contrast'] or item['pricing'] or bool(TWIST.search(head['text']))
    horizon=38 if item['pair'] else (26 if has_story else 14)
    best=0.
    keys=Counter(text_norm(head['text'])[i:i+2] for i in range(max(0,len(text_norm(head['text']))-1)))
    repeated={g for g,n in keys.items() if n>=2 and g not in ('这个','那个','然后','就是','我的','你的','他的','他们','我们','你们','还是','结果','什么','怎么','一个','不是','真的','觉得','所以','没有','知道') and len(set(g))>1}
    for i in range(k-1,max(-1,k-23),-1):
        s=parts[i]['text']
        distance=head['a']-parts[i]['a']
        if distance>horizon or parts[i+1]['a']-parts[i]['b']>4.6: break
        if PROMO.search(s) or PRIVACY.search(s): break
        if FILLER.fullmatch(s) or TRANSITION.fullmatch(s) or len(text_norm(s))<4: continue
        cost=1.3*bool(BACKGROUND.search(s))+1.1*bool(QUESTION.search(s))
        cost+=1.15*(parts[i]['row']!=parts[i-1]['row'] if i else True)
        cost+=1.55*min(1.,parts[i]['a']-parts[i-1]['b'] if i else 1.)
        cost+=min(2.4,1.3*len(grams(s)&grams(head['text'])))
        if item['pair'] and repeated&grams(s) and len(text_norm(s))>8 and not FILLER.match(s):
            cost+=3.9
        cost+=.8*bool(re.search(r'那时候|当时|我跟|本来|刚才|刚刚|我以为|平时|原本|我说|正常情况下',s))
        cost-=1.3*bool(re.match('结果|那就|所以|之后|然后呢|那么|但是',s))
        cost-=.14*abs(distance-(15 if has_story else 9))
        if cost>best and distance>3.2:
            best=cost;left=i
    if best<2: left=k
    if item['pair']:left=min(left,item['pair_start'])
    if has_story:
        for j in range(k+1,min(k+4,len(parts))):
            s=parts[j]['text']
            if parts[j]['b']-head['b']>9 or parts[j]['a']-parts[j-1]['b']>2.15 or PROMO.search(s):break
            if (parts[j]['row']==head['row'] or LAUGH.search(s) or SURPRISE.search(s) or REACTION.search(s) or overlap(s,head['text'])>=.13
                or re.search('^.{0,2}(谁家|不是吧|我去|太夸张|有点夸张|为什么|真的|不会吧|哈哈|没想到|我靠)',s)):
                right=j
            else: break
    return left,right

def evaluate(parts,sig,scene,side,chats,patterns=None):
    boost,counts,laughs=chats
    out=[]
    for i,p in enumerate(parts):
        s=p['text']
        a,b=p['a'],p['b']
        middle=(a+b)/2
        left=i
        while left>0 and parts[left-1]['b']>a-14: left-=1
        right=i+1
        while right<len(parts) and parts[right]['a']<b+8: right+=1
        pre='，'.join(q['text'] for q in parts[left:i])
        post='，'.join(q['text'] for q in parts[i+1:right])
        full=pre+'，'+s+'，'+post
        v=region_max(sig['voice'],a-.2,b+.6)
        vis=region_max(scene,a-.16,b+.8)
        edge=region_max(side,a,b+2)
        chat=region_max(boost,a-.5,b)
        react=p['mood'] in ('surprised','angry','disgusted')
        bright=p['mood']=='happy'
        emph=bool(SURPRISE.search(s))
        twist=bool(TWIST.search(s))
        game=bool(GAME.search(s))
        pair_start=pair_context(parts,i)
        pair=pair_start>=0
        pricing=bool(AMOUNT.search(s) and len(AMOUNT.findall(pre+'，'+s))>=3)
        short=bool(TRANSITION.fullmatch(s))
        pitch=region_max(patterns['rise'],a,b+.3) if patterns else 0.
        rhythm=region_max(patterns['burst'],a,b+.3) if patterns else 0.
        laughing=bool(LAUGH.search(s)) or p.get('event')=='laughter'
        direct=bool(CHAT.search(s))
        qa=bool(QUESTION.search(pre[-54:]) and (TWIST.search(s) or emph or re.search('因为|当然|那是|你说|我说|不是|怎么|真的|肯定|明明|不对|不行|绝对',s)))
        contrast=bool((BACKGROUND.search(pre) and twist) or ((emph or laughing) and TWIST.search(pre)))
        repeat=bool(re.search(r'(.{2,6})\1{1,}',s))
        laugh_near=bool(LAUGH.search(pre[-28:]+post[:38]))
        points=1.6*v+.9*vis+.38*edge+chat*3
        points+=2.55*twist+1.95*emph+1.38*direct+1.55*qa+2.6*game+3.8*laughing+2.1*contrast
        points+=1.1*react+.47*bright+.66*repeat+1.23*laugh_near+.28*(len(text_norm(s))>7)
        points+=.72*(emph and repeat)+.8*((twist or game) and QUESTION.search(s) is not None)
        points+=(6.1 if pair_start==i else 3.15 if pair else 0.)+.94*pitch+.52*rhythm+2.2*pricing
        # Reward a setup, reversal and audible response. Down-rank isolated expletives.
        if pair or (contrast and twist):
            if REACTION.search(post[:40]) or LAUGH.search(post[:40]):points+=1.65
            if overlap(s,post[:42])>=.12:points+=.96
            if len(AMOUNT.findall(pre))>=2 and not pricing:points+=1.05
        if not (pair or twist or laughing or game or chat>.7):
            if emph and not direct:points*=.81
            if len(text_norm(INTERJECTION.sub('',s)))<6:points*=.61
        if INTERJECTION.search(s) and not laughing:points-=.85
        if not pair and FOLLOW.search(pre[-52:]) and len(text_norm(s))>5 and not short:
            points+=1.5
        if TRANSITION.fullmatch(s): points*=.21
        if len(s)<6 and not laughing and not game: points*=.70
        if len(s)>1 and s.endswith(('然后','所以','但是','为了','什么','那个','因为','我就','如果','他就','他说','发现','的时候','我说','我去','他说啊')):points*=.42
        if p.get('event') in ('sing','bgm','cough','breath') or (FILLER.match(s) and not laughing):
            points*=.27
        if len(text_norm(full))<14 and not game: points*=.62
        if PROMO.search(s): points*=.27
        if PRIVACY.search(full): points=0.
        signals=[]
        if pair: signals.append('前后反差')
        if pricing: signals.append('连续报数')
        if p.get('event')=='laughter': signals.append('检测到笑声')
        elif laughing: signals.append('笑声或笑点用语')
        if twist and contrast: signals.append('铺垫后转折')
        elif twist: signals.append('转折用语')
        if game: signals.append('对局关键词')
        if qa: signals.append('有问有答')
        if direct: signals.append('互动用语')
        if emph: signals.append('意外反应')
        if react: signals.append('语气变化')
        if repeat: signals.append('连续重复')
        if chat>.69: signals.insert(0,'弹幕密集')
        if pitch>.97: signals.append('音调上扬')
        if rhythm>.98: signals.append('连续短促发声')
        if v>.56: signals.append('声音增强')
        if vis>.85: signals.append('画面变化')
        kind=('笑场' if laughing else '反转' if pair or twist and (contrast or not game) else '高能' if game else
              '互动' if direct or qa or chat>.7 else '高能' if react or emph or v>.8 else '趣事')
        out.append({'quality':round(float(points),3),'signals':signals,'kind':kind,
                    'pair':pair,'pair_start':pair_start,'pricing':pricing,'motion':vis,'volume':v,'pulse':chat,'contrast':contrast})
    return out


def bounds(parts,focus,duration,first=None,last=None):
    """Prefer an audible pause and a complete setup. Avoid clipping the next line."""
    pa,pb=parts[focus]['a'],parts[focus]['b']
    first=focus if first is None else min(focus,first)
    last=focus if last is None else max(focus,last)
    while first<focus and (pa-parts[first]['a']>40 or pb-parts[first]['a']>48): first+=1
    while last>focus and (parts[last]['b']-pb>22 or parts[last]['b']-parts[first]['a']>57): last-=1
    for i in range(focus,first,-1):
        if parts[i]['a']-parts[i-1]['b']>4.5:
            first=i
            break
    for i in range(focus,last):
        if parts[i+1]['a']-parts[i]['b']>4.5:
            last=i
            break
    start=first
    score=-1e4
    for i in range(first,-1,-1):
        p=parts[i]
        before=pa-p['a']
        if i<first and (before>max(20,pa-parts[first]['a']+5) or parts[i+1]['a']-p['b']>3.65): break
        gap=p['a']-parts[i-1]['b'] if i else 2.
        cost=2.55*min(1.25,gap)+1.22*(p['row']!=parts[i-1]['row'] if i else True)
        cost-=abs(before-10.8)*.29
        cost+=1.7*bool(BACKGROUND.search(p['text']))+.55*bool(QUESTION.search(p['text']))
        cost-=1.7*bool(re.match('所以|就是|这个|然后|的|但是|那种|的话|结果',p['text']))
        cost-=2.6*(len(text_norm(p['text']))<4 or bool(FILLER.fullmatch(p['text'])))
        cost-=2.9*bool(PROMO.search(p['text']))
        if before<3: cost-=2.6
        if i==first and first<focus: cost+=4.2
        if cost>score: score,start=cost,i
    end=last
    score=-1e4
    for i in range(last,len(parts)):
        p=parts[i]
        after=p['b']-pb
        if i>last and (after>max(14,parts[last]['b']-pb+3) or p['a']-parts[i-1]['b']>2.65): break
        gap=parts[i+1]['a']-p['b'] if i+1<len(parts) else 2.
        cost=2.75*min(1.4,gap)+1.1*(p['row']!=parts[i+1]['row'] if i+1<len(parts) else True)-abs(after-5.0)*.3
        cost+=1.2*bool(re.search(r'[！!？?嘛呢啊了吧呀哇]$',p['text']))
        cost-=2.0*(len(text_norm(p['text']))<3 or bool(re.search(r'然后|因为|那么|那个|就是|所以|但是|的话|要不|我说|他说|结果|我就|在$|的$',p['text'][-3:])))
        if i==last and focus<last: cost+=4.2
        if after<1 and i+1<len(parts) and gap<.7: cost-=1.65
        if cost>score: score,end=cost,i
    if parts[end]['b']-parts[start]['a']<8:
        if start and parts[start]['a']-parts[start-1]['b']<4: start-=1
        if end+1<len(parts) and parts[end+1]['a']-parts[end]['b']<3: end+=1
    t0=parts[start]['a']
    t1=parts[end]['b']
    a=max(0,t0-.48, min(t0,parts[start-1]['b']+.04) if start else 0)
    b=min(duration,t1+.68, max(t1,parts[end+1]['a']-.055) if end+1<len(parts) else duration)
    return round(a,3),round(b,3),start,end


def period_count(duration):
    # Only spread long recordings. Time by itself never qualifies an event.
    return min(12, math.ceil(duration/1200)) if duration>=2400 else 1


def credible_event(item):
    tags=item.get('signals',())
    points=item.get('pts',0)
    if item.get('via')=='字幕':
        return points>=4.8 and (len(tags)>=2 or points>=6.4)
    return (points>=2.9 and len(tags)>=2) or (points>=3.8 and item.get('chat',0)>=3) or (
        points>=2.1 and '连续动作' in tags)


def spread_ranked(ranked,limit,duration,existing=()):
    """Protect strong stories outside a noisy stretch. Preserve score order and budget."""
    kept=ranked[:limit]
    bins=period_count(duration)
    if bins==1 or len(ranked)<=limit or limit<2:return kept
    def band(h):
        return min(bins-1,max(0,int(h['t']*bins/duration)))
    counts=Counter(band(m) for m in [*existing,*kept])
    if len(counts)==bins:return kept
    # A single late flash or an unrelated filler line should not displace a strong opener.
    minimum=.44*min(x['pts'] for x in kept)
    rescued=[]
    for h in ranked[limit:]:
        key=band(h)
        if counts[key] or h['pts']<minimum or not credible_event(h):continue
        # Extra transcript candidates have been checked against the initial keepers,
        # but not yet against each other.
        if any(abs(h['t']-x['t'])<53 or min(h['b'],x['b'])-max(h['a'],x['a'])>=1 or
               (h.get('_text') and (overlap(h['title'],x['title'])>=.72 or overlap(h['_text'],x.get('_text',''))>=.67))
               for x in rescued):continue
        remove=next((i for i in range(len(kept)-1,0,-1) if counts[band(kept[i])]>1),None)
        if remove is None:break
        old=kept.pop(remove)
        counts[band(old)]-=1
        counts[key]+=1
        rescued.append(h)
        if len(counts)==bins or len(rescued)>=max(1,limit//4):break
    return kept+rescued


def pick_spots(parts,sig,scene,side,chats,duration,maximum=None,patterns=None):
    ev=evaluate(parts,sig,scene,side,chats,patterns)
    all_spots=[]
    boost,counts,laughs=chats
    def add(k):
        first,last=story_window(parts,k,ev)
        p=parts[k]
        rec=ev[k]
        a,b,left,right=bounds(parts,k,duration,first,last)
        if b-a<min(4,duration*.5):
            return
        raw='，'.join(q['text'] for q in parts[left:right+1])
        if PRIVACY.search(raw): return
        pscore=rec['quality']
        main_quote=quote(p['text'],36)
        origin='字幕'
        kind=rec['kind']
        line=p['text']
        if 0<=rec['pair_start']<k:
            joined='，'.join(x['text'] for x in parts[rec['pair_start']:k+1])
            if len(joined)<=26:line=joined
        title=display_title(line)
        markers=list(rec['signals'])
        if not markers: return
        if len(text_norm(title))<4 or FILLER.fullmatch(title):
            options=[q['text'] for q in parts[left:right+1] if len(text_norm(q['text']))>5 and not FILLER.fullmatch(q['text'])]
            if not options: return
            title=quote(max(options,key=lambda s:2*bool(TWIST.search(s))+2*bool(SURPRISE.search(s))+.03*len(s)),20)
        t=p['a']
        if p.get('words'):
            cue=LAUGH.search(p['text']) or TWIST.search(p['text']) or SURPRISE.search(p['text']) or GAME.search(p['text'])
            if rec.get('pair'):
                cue=re.search('就已经|就|结果|反而|却|竟然|居然',p['text']) or cue
            if cue:
                prefix=0
                for w,tm in p['words']:
                    prefix+=len(w)
                    if prefix>cue.start(): t=max(t,tm-.045);break
        if PROMO.search(raw) and not LAUGH.search(raw): pscore-=1.45
        if len(text_norm(raw))<15: pscore-=1.5
        if len(text_norm(raw))>65 and len(set(text_norm(raw)))/len(text_norm(raw))<.29: pscore-=1.9
        if len(text_norm(p['text']))<4 and p['event']!='laughter': pscore-=2.65
        if pscore<3.7: return
        before=parts[left:k]
        setup=''
        if before:
            home=max(enumerate(before),key=lambda x: (1.45*bool(BACKGROUND.search(x[1]['text']))+min(.9,len(x[1]['text'])/15)+1.55*bool(QUESTION.search(x[1]['text']))-.19*x[0]+.22*overlap(x[1]['text'],title)-2.2*bool(FILLER.fullmatch(x[1]['text']))))
            setup=quote(home[1]['text'],28)
        cues=list(dict.fromkeys(markers+[u for item in ev[left:right+1] for u in item['signals'] if u in ['检测到笑声','弹幕密集','铺垫后转折','意外反应','对局关键词']]))
        if not cues: cues=['字幕线索']
        all_spots.append({'a':a,'b':b,'t':round(min(t,b-.05),3),'kind':kind,'title':title,
              'reason':main_quote,'setup':setup if setup!=main_quote else '', 'via':origin,
              'signals':cues[:4],'pts':round(float(pscore),2),'_text':raw,
              'chat':int(counts[int(t):int(t)+9].sum()),'at':k})
    for i,r in enumerate(ev):
        if r['quality']>=3.65: add(i)
    for spot in all_spots:
        if spot['kind']=='反转' and any('铺垫' in c for c in spot['signals']): spot['pts']+=.33
    if maximum is None: maximum=min(48,max(1,math.ceil(duration/220)))
    chosen=[]
    remaining=sorted(all_spots,key=lambda h:-h['pts'])
    while remaining and len(chosen)<maximum:
        def adjusted(h):
            same=sum(1 for other in chosen if other['kind']==h['kind'])
            nearby=sum(1 for other in chosen if abs(other['t']-h['t'])<125)
            return h['pts']-min(1.6,same*.25)-min(1.8,nearby*1.12)
        best=max(remaining,key=adjusted)
        if best['pts']<4.05 and chosen: break
        chosen.append(best)
        remaining=[h for h in remaining if h is not best and abs(h['t']-best['t'])>=max(13,min(50,duration*.07))
                   and min(h['b'],best['b'])-max(h['a'],best['a'])<1.0
                   and overlap(h['title'],best['title'])<.72 and (not h['_text'] or overlap(h['_text'],best['_text'])<.67)]
    if len(chosen)==maximum and remaining:
        chosen=spread_ranked(chosen+remaining,maximum,duration)
    for i,h in enumerate(chosen):
        h.pop('_text',None)
        h['id']='l'+str(int(h['t']*1000))
        h['rank']=i+1
        h['pts']=round(h['pts'],2)
    return chosen
