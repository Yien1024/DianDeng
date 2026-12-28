"""Sentence and subtitle timing from an ASR token stream. All times are absolute seconds."""
import re
import unicodedata
from functools import lru_cache
from pathlib import Path
import math

STOP = '。！？!?…；;'
COMMA = '，,、：:'
TRIM = ' \t\r\n。，、,；;：:．'
PUNCT = STOP + COMMA + ' .~～—“”‘’'
HAN = re.compile(r'[\u3400-\u9fff]')
JOINS = ('的','了','吧','啊','呢','着','们','呀','吗','过','地','得','下去','起来','一下','的话','然后呢','就行了','还好')
BREAKS = ('然后','所以','因为','但是','结果','可是','所以说','其实','你看','我说','就是','你说','我们','他们','你们','突然','后来','反正','等下','这时候','那个','如果','还有','居然','没想到','怎么','为什么','直接','到底','甚至','一下子','应该','当时','我觉得','本来','只能','我就')


def clean(s):
    return re.sub(r'\s+', ' ', str(s).replace('\u2581',' ').replace('\u200b','')).strip(TRIM)


def unit(s):
    return sum(1.0 if unicodedata.east_asian_width(c) in ('F','W') else .54 for c in s)


def tokens_for(row):
    a,b = float(row['a']),float(row['b'])
    tokens,ts = row.get('tokens') or [],row.get('ts') or []
    if not tokens or len(ts)!=len(tokens):
        tokens=re.findall(r"[a-zA-Z0-9']+|\s+|.",row.get('text',''))
        ts=[a+(b-a)*i/max(1,len(tokens)) for i in range(len(tokens))]
    out=[]
    for w,t in zip(tokens,ts):
        if not w or re.match(r'<\|.*\|>', w):
            continue
        t=max(a,min(b,float(t)))
        if out:
            t=max(t,out[-1][1])
        if w.strip(PUNCT)=='' and out:
            out[-1][0]+=w
        elif w.strip(PUNCT):
            if out and w[0].isascii() and w[0].isalnum() and out[-1][0][-1].isascii() and out[-1][0][-1].isalnum() and not w.startswith(' '):
                out[-1][0]+=w
            else:
                out.append([w,t])
    return out


def sentences(rows):
    parts=[]
    for ri,row in enumerate(rows):
        tokens=tokens_for(row)
        if not tokens or row.get('event') in ('bgm','music','noise','applause') and unit(row['text'])<3:
            continue
        start=0
        length=0
        for j,(word,t) in enumerate(tokens):
            length+=unit(word)
            at_end=j==len(tokens)-1
            nxt=row['b'] if at_end else tokens[j+1][1]
            dur=t-tokens[start][1]
            if at_end or (t>=tokens[start][1] and (nxt-t>1.1 or word.rstrip()[-1:] in STOP or (word.rstrip()[-1:] in COMMA and (dur>2.5 or length>=17)))):
                segment=tokens[start:j+1]
                label=''.join(s[0] for s in segment).strip(' \t，,。；;、')
                if clean(label):
                    a=max(row['a'],segment[0][1]-.048)
                    b=min(nxt-.016 if not at_end else row['b'], t+min(.65,.38+.04*unit(word)))
                    b=max(a+.075,b)
                    parts.append(dict(a=round(a,3),b=round(b,3),text=label,row=ri,
                                      mood=row.get('mood',''),event=row.get('event',''),words=segment))
                length=0
                start=j+1
    for i in range(1,len(parts)):
        if parts[i-1]['b']>parts[i]['a']:
            parts[i-1]['b']=max(parts[i-1]['a']+.025,parts[i]['a'])
    return parts


@lru_cache(maxsize=1)
def dictionary():
    path=Path(__file__).resolve().parents[1]/'resources'/'terms.txt'
    if not path.exists():
        return {}
    items={}
    with path.open(encoding='utf8') as f:
        for line in f:
            w,score=line.split()
            items[w]=math.log(float(score)+1)+.5*(len(w)-2)
    for w in ['直播间','理发师','高铁站','保时捷','圣诞节','直播回放','深色','黄毛','打车','弹幕','水友','主播','舰长','粉丝团','粉丝牌','咱们','不会吧','没想到','下播','开播','女朋友','直播','玩游戏','直播切片']:
        items[w]=12.
    return items


def word_splits(tokens):
    n=len(tokens)
    d=dictionary()
    cost=[(0.,0)]*(n+1)
    inside=set()
    for j in range(1,n+1):
        cost[j]=(cost[j-1][0],j-1)
        for i in range(max(0,j-6),j-1):
            key=''.join(x[0] for x in tokens[i:j])
            c=cost[i][0]+d.get(key,0)
            if c>cost[j][0]:
                cost[j]=(c,i)
    end=n
    while end:
        start=cost[end][1]
        inside.update(range(start+1,end))
        end=start
    return inside


def linebreaks(tokens, max_chars=15):
    """Balance subtitle lengths and bias splits toward phrase and pause boundaries."""
    n=len(tokens)
    best=[(0,[])] + [(1e10,[]) for _ in range(n)]
    avoid=word_splits(tokens)
    for j in range(1,n+1):
        endw,last=tokens[j-1]
        nextword=''.join(x[0] for x in tokens[j:j+4]).strip()
        for i in range(j-1,-1,-1):
            text=clean(''.join(x[0] for x in tokens[i:j]))
            duration=last-tokens[i][1]
            w=unit(text)
            if (w>max_chars+1 or duration>4.6) and i<j-1:
                break
            penalty=3.4+((w-10)/5.0)**2
            if w<=2 and n>3:
                penalty+=5
            elif w<4 and n>5:
                penalty+=1.5
            if w>max_chars:
                penalty+=3
            if duration<.43 and n>3:
                penalty+=2.3
            if j<n:
                gap=tokens[j][1]-last
                if endw[-1:] in COMMA+STOP:
                    penalty-=3.3
                elif nextword.startswith(BREAKS):
                    penalty-=1.7
                elif nextword.startswith(JOINS):
                    penalty+=3.1
                elif text[-1:] in '一的把第在和不这那':
                    penalty+=1.9
                if j in avoid:
                    penalty+=5.0
                if gap>.38:
                    penalty-=min(2.,(gap-.26)*4.)
            if penalty+best[i][0] < best[j][0]:
                best[j]=(penalty+best[i][0],best[i][1]+[(i,j)])
    return best[n][1]


def captions(parts):
    lines=[]
    for p in parts:
        items=p['words']
        for i,j in linebreaks(items):
            text=clean(''.join(t[0] for t in items[i:j]))
            text=re.sub(r'\s*，\s*',' ',text)
            text=re.sub(r'(?<=[\u4e00-\u9fff])\s+(?=[A-Za-z0-9])',' ',text)
            if not text:
                continue
            a=max(p['a'],items[i][1]-.052)
            b=items[j][1]-.05 if j<len(items) else p['b']+.11
            if b<=a: b=a+.24
            lines.append([a,b,text])
    merged=[]
    for k,(a,b,s) in enumerate(lines):
        if merged and (unit(s)<2.8 or unit(merged[-1][2])<2.6) and unit(s+merged[-1][2])<14 and a-merged[-1][1]<.25 and b-merged[-1][0]<4.0:
            merged[-1][1]=b
            merged[-1][2]+=('' if merged[-1][2].endswith(('？','！')) else ' ')+s
        else:
            merged.append([a,b,s])
    result=[]
    for i,(a,b,s) in enumerate(merged):
        if i+1<len(merged):
            next_a=merged[i+1][0]
            b=min(next_a-.012,max(a+.63,b))
            if 0<next_a-b<.21:
                b=next_a-.012
        if b-a>=.07:
            result.append([round(a,3),round(b,3),s])
    return result


def public_parts(parts):
    return [{k:item[k] for k in ('a','b','text','mood','event','row')} for item in parts]
