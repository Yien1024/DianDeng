"""Native vector motion artwork for the local clip bin. All contours are authored here."""
import os, subprocess as sp, sys, math, random, json, re
from pathlib import Path
import skia as sk
import numpy as np
from math import sin,cos,pi,sqrt
base=Path(__file__).resolve().parent
repo=base.parent
out=repo/'应用/web/reactions'
dark='252434';milk='fff9e9';orange='ffb93c';candy='f25b50'
def C(col,opacity=1.):
    return (int(col,16)&0xffffff)|(int(max(0,min(1,opacity))*255+.5)<<24)
def brush(col,w=0,opacity=1.):
    p=sk.Paint(AntiAlias=True)
    if isinstance(col,list):
        x,y,u,v,*colors=col
        p.setShader(sk.GradientShader.MakeLinear([(x,y),(u,v)],[C(c,opacity) for c in colors]))
    else:p.setColor(C(col,opacity))
    if w:
        p.setStyle(sk.Paint.kStroke_Style);p.setStrokeWidth(w)
        p.setStrokeCap(sk.Paint.kRound_Cap);p.setStrokeJoin(sk.Paint.kRound_Join)
    return p
def path(text):
    seq=re.findall(r'[MLQCZ]|-?\d+(?:\.\d+)?',text)
    a=sk.Path()
    i=0
    while i<len(seq):
        k=seq[i];n={'M':2,'L':2,'Q':4,'C':6,'Z':0}[k]
        fun={'M':a.moveTo,'L':a.lineTo,'Q':a.quadTo,'C':a.cubicTo,'Z':a.close}
        fun[k](*(float(x) for x in seq[i+1:i+1+n]));i+=n+1
    return a
def poly(points,closed=True):
    p=sk.Path()
    for i,z in enumerate(points):(p.moveTo if not i else p.lineTo)(*z)
    if closed:p.close()
    return p
def paint(p,col,width=0,alpha=1):
    ctx.drawPath(path(p) if isinstance(p,str) else p,brush(col,width,alpha))
def sticker(p,col,w=13,edge=8):
    if type(p)==str:p=path(p)
    ctx.save();ctx.translate(2,5)
    paint(p,dark,w+edge,0.44);ctx.restore()
    if edge:paint(p,milk,w+edge)
    paint(p,dark,w)
    paint(p,col)
def dot(x,y,r,col,w=0,alpha=1):
    ctx.drawCircle(x,y,r,brush(col,w,alpha))
def circ(x,y,r):
    return sk.Path().addCircle(x,y,r)
def line(x,y,X,Y,col,w,a=1):
    ctx.drawLine(x,y,X,Y,brush(col,w,a))
def cl(z):return min(1,max(0,z))
def ease(z):z=cl(z);return z*z*(3-2*z)
def fast(z):return 1-(1-cl(z))**3
def spring(z):
    if z<=0:return .0001
    return 1-math.exp(-6.4*z)*(cos(11*z)+.47*sin(11*z))
def begin(x=0,y=0,s=1,angle=0,sy=None):
    ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(s,s if sy==None else sy)
def done():ctx.restore()
def portion(p,a,b):
    if isinstance(p,str):p=path(p)
    m=sk.PathMeasure(p,False);q=sk.Path()
    m.getSegment(cl(a)*m.getLength(),cl(b)*m.getLength(),q,True)
    return q
def star(x,y,r,col,angle=0,outline=True):
    if r<.5:return
    begin(x,y,r/65,angle)
    p='M 0 -79 C 8 -26 12 -11 60 0 C 14 8 8 18 0 79 C -9 18 -14 9 -60 0 C -15 -9 -7 -24 0 -79 Z'
    if outline:sticker(p,col,12,8)
    else:paint(p,col)
    done()
def tick(x,y,n,angle,r=22):
    if n<.01:return
    begin(x,y,n,angle)
    for a,b in [(-37,25),(0,42),(41,24)]:
        begin(0,0,1,a)
        p=poly([(-3,-r),(-8,-r-b),(5,-r-b),(3,-r)])
        paint(p,dark,8);paint(p,'fff4bb');done()
    done()
def wobble(t):return sin(9*t)*3
def question(t,d):
    begin(-25,12,spring(t/.41),-13+12*math.exp(-3*t)*sin(22*t)+wobble(t))
    sticker('M -115 -64 C -132 -158 -35 -203 49 -169 C 125 -137 121 -55 66 -9 C 42 11 12 23 12 59 Q 10 73 -39 73 Q -55 70 -53 51 C -49 -15 21 -25 31 -80 C 37 -115 -30 -128 -44 -64 Q -49 -50 -67 -52 L -105 -55 Q -115 -56 -115 -64 Z',[0,-155,30,70,'ffe370','ffac32','ff8532'],18,11)
    sticker(circ(-21,136,33),[0,111,0,164,'ffc348','ff8935'],16,10)
    paint('M -94 -94 C -77 -154 -11 -169 25 -148',milk,11)
    dot(-31,124,7,milk)
    done()
    tick(92,-73,spring((t-.12)/.35),46,35)
    star(121,74,28*spring((t-.21)/.4),milk,14+sin(8*t)*10)
def surprise(t,d):
    for k,(x,y,sc,ang) in enumerate([(-62,0,1,-11),(65,18,.78,14)]):
        u=t-k*.067
        if u<0:continue
        z=spring(u/.29)
        begin(x,y,z*sc,ang+sin(37*t)*max(0,6-15*t),z*sc*(1+.16*math.exp(-4*t)*sin(17*t)))
        sticker('M -53 -141 Q -54 -179 2 -181 Q 58 -179 51 -138 L 26 52 Q 21 76 -19 70 Q -29 69 -31 45 Z',[0,-147,4,69,'fff79a','ffca35','ff8e20'],18,11)
        sticker(circ(0,135,36),[0,109,0,159,'ffda4e','ff8d16'],17,11)
        line(-29,-133,-26,-77,milk,10);dot(-11,122,7,milk)
        done()
    star(-182,-42,33*spring((t-.1)/.28),'fffbcf',-9)
    star(169,-111,24*spring((t-.13)/.28),'fffbcf',12)
def silent(t,d):
    for j in range(3):
        s=t-.164*j
        if s<=0:continue
        f=spring(s/.29)
        h=-30*sin(cl(s/.32)*pi)-sin(7*s)*4
        begin((j-1)*140,15+h,f,0)
        sticker(circ(0,0,38),[0,-29,0,38,'ffffff','dfebff'],16,10)
        dot(-10,-14,8,'ffffff');done()
def angry(t,d):
    begin(2,0,spring(t/.3)*(1+.07*math.sin(19*t)),(-14+12*sin(20*t)*math.exp(-t*2)))
    for k in range(4):
        begin(0,0,1,k*90)
        p='M 10 -151 Q 14 -54 119 -53 L 157 -52 Q 159 -28 147 -18 C 58 -11 -2 -30 -17 -104 L -21 -143 Z'
        # a broken anger vein, each arm is independently curved
        p='M 43 -168 Q 33 -67 158 -58 Q 170 -47 158 -21 Q 6 -17 5 -161 Q 18 -175 43 -168 Z'
        sticker(p,[26,-160,115,-20,'ffac78','ff6653','ed3a42'],15,10)
        paint('M 23 -149 Q 20 -108 52 -76',milk,6);done()
    done()
def drop(t,d):
    for x,y,scale,start,ang in [(-12,-27,1,18/1000,12),(-151,-62,.45,.1,-13),(128,55,.3,.21,22)]:
        u=t-start
        if u<0:continue
        f=spring(u/.34)
        begin(x,y+59*ease(u/.95),scale*f*(1-.08*sin(u*11)),ang,scale*f*(1+.07*sin(u*11)))
        p='M 3 -155 C 40 -71 111 -26 93 65 C 71 170 -74 171 -92 69 C -109 -9 -33 -64 3 -155 Z'
        sticker(p,[3,-124,3,137,'fcffff','a6eef9','61bbfb','5c8ae7'],15,11)
        paint('M -16 -44 Q -68 20 -55 55','ffffff',18)
        dot(-41,81,8,'ffffff');done()
def sparkle(t,d):
    for i,(x,y,r,ang,delay) in enumerate([(0,28,105,11,0),(-126,-75,49,-8,.095),(123,-80,51,19,.2),(116,92,23,4,.35),(-115,74,27,-16,.4)]):
        u=t-delay
        if u<=0:continue
        amp=.83*spring(u/.36)+.2*sin(u*9+1.25)
        z=max(0,amp)
        star(x,y-20*u,r*z,[0,-60,0,58,'fffce1','ffdb41','ffab27'],ang+sin(u*5)*7)
        star(x,y-20*u,r*z*.38,milk,ang+sin(u*5)*7,False)
    for j in range(8):
        u=t-j*.072
        if u>0:
            a=j*.25*pi+.2
            rad=128+72*fast(u/.65)
            x,y=cos(a)*rad,sin(a)*rad
            dot(x,y,max(0.01,7*sin(cl(u/.6)*pi)),milk)
def ring(t,d):
    p='M 181 -99 C 44 -181 -247 -94 -267 14 C -291 158 100 126 228 25 C 323 -51 179 -171 -41 -100 C -135 -69 -214 -37 -240 38'
    q=portion(p,ease((t-d+.31)/.26),fast(t/.73))
    paint(q,'43202c',30,.48);paint(q,milk,24);paint(q,candy,16)
    if .16<t<d-.06:
        tip=portion('M -217 79 Q 8 118 200 15',0,fast((t-.17)/.52))
        paint(tip,'ff6454',5,.78)
def arrow(t,d):
    a=cl(t/.29)
    if a<.03:return
    begin(-16*sin(14*t),5*sin(14*t),1)
    p=path('M -224 69 C -171 -89 -47 -169 148 -50')
    q=portion(p,0,fast(a))
    for sw,col in ((46,milk),(35,dark),(21,'ffcd39')):paint(q,col,sw)
    z=spring((t-.115)/.28)
    if z>.04:
        begin(147,-50,z,9)
        sticker('M -5 -70 Q 70 -26 100 34 Q 6 70 -53 71 Q -21 32 -11 3 Z',[2,-55,0,60,'fff69d','ffbd33'],14,8)
        done()
    done()
def underline(t,d):
    for j,p in enumerate(['M -260 -6 Q -81 -47 244 -21','M -159 41 Q 38 5 213 14']):
        f=fast((t-.15*j)/.32)
        if f<=0:continue
        q=portion(p,0,f)
        paint(q,dark,37-j*11,.73);paint(q,'fff8df',27-j*10)
        paint(q,'ffbc39' if not j else 'ff8b3d',19-j*9)
    star(264,-53,26*spring((t-.2)/.35),'fff083',11)
def view(t,d):
    for j in range(4):
        sx=(1 if j%2 else -1);sy=(1 if j//2 else -1);s=1+.4*(1-spring(t/.45))
        begin(sx*202*s,sy*128*s,sx,0,sy)
        p='M -69 0 L -8 0 Q 0 0 0 -8 L 0 -70'
        paint(p,dark,20,.83);paint(p,milk,12);done()
    dot(0,0,17+4*sin(t*6),dark,7,.6);dot(0,0,16+4*sin(t*6),milk,4)
    dot(-150,-78,12,candy,0,.84+.16*cos(t*4))
    for j in range(3):
        line(101+j*15,80,101+j*15,80-(7+16*abs(sin(7*t+j))),milk,5)
def rewind(t,d):
    # Double chevrons glide into the outlined tape badge and coast in sequence.
    for j in range(2):
        f=t-.09*j
        if f<0:continue
        begin((j-.5)*157+(1-fast(f/.33))*178,0,spring(f/.32),-6)
        p='M 62 -109 L -72 -17 Q -97 1 -71 19 L 62 109 Q 83 123 85 93 L 85 -90 Q 85 -128 62 -109 Z'
        sticker(p,milk if (f%.48)<.24 else 'ffce5c',15,10)
        paint('M -40 0 L 49 -61','ffffff',10);done()
    for j in range(3):
        x=192+8*sin(12*t);y=-36+j*36;w=45-j*8
        z=sin(cl((t-.09-.045*j)/.43)*pi)
        if z>.03:line(x,y,x+z*w,y,milk,10*z)
def focus(t,d):
    rng=random.Random(456)
    for i in range(142):
        a=(i+rng.uniform(-.39,.39))*2*pi/142
        ux,uy=cos(a),sin(a)
        h=sorted((320/max(abs(ux),.00001),180/max(abs(uy),.00001)))[0]
        n=rng.uniform(0,.44);a0=rng.uniform(.3,4.1)
        z=rng.random()
        ph=(t*(2.6+z)+n*7)%1
        r=h*(1-n*1.26*(.65+.4*ph))*max(.13,1+.35*(1-fast(t/.17)))
        col='fffefa' if z>.18 else '22212c'
        base=h*1.07
        p=poly([(ux*r,uy*r),(ux*base-uy*a0,uy*base+ux*a0),(ux*base+uy*a0,uy*base-ux*a0)])
        paint(p,col,0,.27+.65*abs(sin(pi*ph)))

art=[
('question','满头问号','反应','话锋突然转弯，先留半拍再落问号。',39,29,14,-22,'键帽回弹'),
('surprise','突然醒悟','反应','答案揭晓或说漏嘴时，用双叹号强调。',26,28,-15,-20,'标记落点'),
('silent','沉默三连','反应','等回应的空白里，三颗点依次落下。',50,24,-19,-21,'轻按'),
('angry','青筋直跳','反应','被弹幕逗急了，在额角放一枚漫画怒符。',34,24,15,-19,'轻低音'),
('drop','汗流浃背','反应','冷场和尴尬的瞬间，留一点反应空间。',42,25,16,-14,'拨动开关'),
('sparkle','眼前一亮','反应','夸人或突然想到答案，几颗星先后闪亮。',45,33,-15,-20,'标记落点'),
('ring','红笔圈重点','标注','拖到关键弹幕、分数或画面细节上。',51,38,-24,-16,'轻按'),
('arrow','看这里','标注','箭头朝右。加入时间线后还可以旋转。',42,32,-21,-17,'切换视图'),
('underline','荧光笔划线','标注','挪到原画面里的关键字下方。',45,36,0,21,'键帽回弹'),
('view','取景框锁定','标注','把说话的人或画面中的细节框起来。',53,54,0,0,'拨动开关'),
('rewind','倒带提示','回放','放在重复播放的镜头开头，提示回看。',32,26,-31,-25,'切换视图'),
('focus','漫画集中线','回放','用短暂的放射线突出反应，中央保持透明。',22,100,0,0,'轻低音')]
def cheeks(t,d):
    # Soft blush, two planes with individually drawn diagonal hatching.
    for j in (-1,1):
        begin(j*160,0,spring(t/.52)*(.99+.037*sin(t*7)),j*3)
        for r in range(42):
            z=(42-r)/42
            ctx.drawOval(sk.Rect.MakeXYWH(-132*z,-71*z,264*z,142*z),brush('ff547b',0,.038*(1-z**3)))
        for i in range(4):
            x=-51+i*34
            s=fast((t-.08-i*.05)/.16)
            if s>0:
                q=portion('M -11 25 Q 0 10 15 -23',0,s)
                begin(x,1)
                paint(q,'d93f5b',11,.8);paint(q,'ffe3dc',5);done()
        done()
def darklines(t,d):
    begin(0,-8,1,-6)
    for n,x in enumerate([-128,-68,-9,51,111]):
        dt=t-.034*n
        u=fast(dt/.31)
        if u<.01:continue
        b=-146+[239,281,222,255,188][n]*u+13*sin(dt*7)
        p=path(f'M {x-19} -151 L {x+18} -151 L {x+14} {b-14:.3f} Q {x-6} {b+20:.3f} {x-13} {b-10:.3f} Z')
        shader=sk.GradientShader.MakeLinear([(0,-153),(0,b)],[C('5d648c',0),C('575a92',.81),C('272641',.99)],[0,.4,1])
        a=sk.Paint(AntiAlias=True);a.setShader(shader);ctx.drawPath(p,a)
        if dt>.33:
            z=cl((dt-.34)/.7)
            dot(x+1,b+13+z*62,max(.1,10*(1-z)),'333251',0,.95)
    done()
def sprout(t,d):
    begin(0,128,spring(t/.5),sin(t*8)*9*math.exp(-t*.55))
    p=portion('M 0 0 C 15 -61 -20 -110 12 -169',0,fast(t/.35))
    paint(p,milk,39);paint(p,dark,30);paint(p,'96c859',15)
    for j in [-1,1]:
        z=spring((t-(.09 if j==1 else .17))/.41)
        if z<.04:continue
        begin(2,-108 if j<0 else -128,z*j,j*(5+7*sin(t*10)),z)
        p='M 0 0 Q 27 -111 184 -110 Q 194 23 0 0 Z'
        sticker(p,[0,-111,1,0,'d8f574','a8dd58','65b963'],15,11)
        paint('M 0 -1 Q 66 -49 121 -65','41784d',11);paint('M 66 -71 Q 91 -83 116 -85',milk,7)
        done()
    done()
    star(198,-105,24*spring((t-.24)/.32),'fff894',17)
def ears(t,d):
    for j in (-1,1):
        u=t-(j+1)*.02
        shake=sin(24*u)*math.exp(-2.6*u)*13+7*math.exp(-90*(u-.92)**2)
        z=spring(u/.42)
        if z<.01:continue
        begin(j*148,101,z*j,j*(5+shake),z)
        p='M -112 -23 Q -102 -92 54 -218 Q 76 -234 88 -208 C 119 -145 118 -59 90 9 L 58 -12 L 53 9 Q -11 -16 -112 -23 Z'
        sticker(p,[0,-216,0,15,'fffafa','ffe7da','efd8ea'],15,10)
        paint('M -41 -52 Q -9 -111 62 -172 Q 88 -121 64 -53 L 42 -69 L 34 -44 Q 18 -53 -41 -52 Z','f9a6bc')
        paint('M 8 -90 L 50 -139','ffdee8',10)
        done()
def halo(t,d):
    begin(0,-66+16*sin(t*5),spring(t/.5),-8+sin(t*4)*3)
    p=sk.Path().addOval(sk.Rect.MakeXYWH(-179,-43,358,86))
    paint(p,milk,42);paint(p,'c68a33',32);paint(p,'ffdb52',21);paint(p,'fff5b4',6)
    for j in (-1,1):
        begin(175*j,58,j*.7,0,.7)
        sticker('M 0 32 Q 39 -22 132 -44 Q 151 -38 126 -8 Q 120 3 94 14 Q 131 16 115 37 Q 104 62 74 58 Q 82 94 44 84 Z',[0,-42,0,85,'ffffff','dbedff'],11,9)
        done()
    star(-95,41,38*spring((t-.18)/.39),'fff9aa',10)
    star(126,-40,27*spring((t-.25)/.28),'fffee7',5)
    done()
def tears(t,d):
    for sign in [-1,1]:
        height=330*fast(t/.43)
        if height<4:continue
        x=sign*137
        pts=[(x+10*sin(y/41+t*12),-173+y) for y in np.linspace(1,height,28)]
        p=poly(pts,False)
        for w,col in [(63,'fffaf1'),(53,'4488c9'),(42,'74c9ff'),(14,'b9eafa')]:paint(p,col,w)
        dot(x,-161,32,'effcff');dot(x-5,-154,23,'92daff')
        h=(t*3+sign*.25)%1
        dot(x+10,-168+height-14+56*h,16*(1-h)+.2,'d8f8ff')
def dizzy(t,d):
    for j in [-1,1]:
        begin(j*135,13,spring(t/.4),t*j*226)
        angles=np.linspace(0,pi*4.2,104)
        p=poly([((5+a*6.1)*cos(a),(5+a*6.1)*sin(a)) for a in angles],False)
        paint(p,milk,40);paint(p,dark,27);done()
    for i in [-1,1]:
        star(223*i,-89+sin(t*6)*18,27*spring((t-.11)/.4),orange,13*t)
def heart(t,d):
    for j,(x,y,r,ang) in enumerate([(4,44,.96,-8),(169,-37,.5,15),(-152,-76,.37,-17),(128,120,.34,-13),(-185,65,.27,13)]):
        u=t-.087*j
        if u<=0:continue
        begin(x+14*sin(3*u),y-54*u,spring(u/.39)*r*(1+.06*sin(u*12)),ang+5*sin(4*u))
        sticker('M 0 -58 C 86 -172 189 -38 66 68 L 0 126 L -70 61 C -191 -37 -73 -173 0 -58 Z',[0,-110,0,120,'ffbdce','ff83a9','f65376'],14,11)
        paint('M -86 -18 Q -86 -55 -54 -61',milk,13);done()
def emote(t,d,kind):
    # Original kaomoji stickers with separate eye, mouth and secondary animation.
    begin(0,6+8*sin(t*6),spring(t/.38),-5+3*sin(t*5.5))
    if kind=='stone':
        face=['d4edf4','b4cddd','94a4c8']
    elif kind=='panic':
        face=['bcd6fb','fff2d6','ffce94']
    else:face=['fff8e9','ffefc4','ffd088']
    sticker(circ(0,0,144),[0,-130,0,136,*face],16,12)
    paint('M -102 -62 Q -84 -99 -42 -108','ffffff',12,.86)
    for j in (-1,1):
        begin(j*67,-8,j,0,1)
        if kind=='panic':
            dot(0,-2,36,dark);dot(0,-2,27,milk);dot(-3,6,7+3*sin(30*t),dark)
            line(-35,-42,16,-62,dark,11)
        if kind=='stone':
            paint('M -32 -5 L 29 -2',dark,13)
            dot(0,1,13,dark);line(-35,-26,26,-28,dark,9)
        if kind=='lol':
            paint('M 18 -27 L -26 -9 L 20 11',dark,15)
            line(-10,31,15,42,'f6997c',14)
        if kind=='plead':
            dot(0,-8,40,dark);dot(-12,-23,14,milk);dot(14,-12,5,milk)
            paint('M -22 13 Q 2 27 25 10','9ec7ec',12)
            line(-18,53,12,51,'f4a0a0',15)
        done()
    if kind=='panic':
        p=sk.Path().addOval(sk.Rect.MakeXYWH(-20,44,40,33+14*sin(t*17)))
        paint(p,dark);tick(116,-118,spring((t-.15)/.35),32,13)
        for i in range(3):line(-54+i*20,-110,-57+i*20,-83,'64689b',8)
    if kind=='stone':
        line(-29,60,30,60,dark,12)
        for i in range(3):
            if t>i*.17:dot(150+i*38,-90,10,milk)
    if kind=='lol':
        sticker('M -37 32 Q -42 91 0 96 Q 43 92 38 31 Z',[0,34,0,87,'7c3f4c','fc778b'],9,0)
        for j in (-1,1):
            z=(t*2)%1
            begin(j*(122+68*z),-8-20*sin(z*pi),.34*(1-z**3),-j*68)
            sticker('M 0 -63 C 73 9 34 57 0 58 C -64 50 -37 -10 0 -63 Z','7ad4ff',19,11);done()
    if kind=='plead':
        paint('M -20 55 Q -8 43 0 57 Q 6 45 18 54',dark,10)
        star(146,-86,41*spring((t-.1)/.51),'ffdf58',10)
    done()
def panic(t,d):emote(t,d,'panic')
def lol(t,d):emote(t,d,'lol')
def plead(t,d):emote(t,d,'plead')
def stone(t,d):emote(t,d,'stone')
def cover(t,d):
    u=t/d
    return ease(u/.405) if u<.5 else ease((1-u)/.405)
def paw(t,d):
    f=cover(t,d);u=t/d
    if f<.001:return
    begin(0,(1-f)*335*(1 if u<.5 else -1),f,0)
    dot(0,0,433,'d9859d');dot(0,0,410,'fff1eb');dot(0,0,388,'ffd5df')
    for i in range(17):
        a=2*pi*i/17+u*.46
        r=225+27*sin(i*3+u*4)
        star(cos(a)*r,sin(a)*r,12+8*sin(i*.38),'ffffff',10,False)
    begin(0,6,.97+.09*sin(pi*2*u),-15+24*u)
    p='M -34 95 C -170 153 -131 5 -59 -19 Q 0 -95 56 -20 C 145 30 140 139 38 96 Q 0 74 -34 95 Z'
    sticker(p,[0,-53,0,103,'ff96af','ed6c91'],11,10)
    for i,(x,y,r,angle) in enumerate([(-111,-32,25,-25),(-46,-92,30,-14),(39,-92,30,11),(110,-34,25,25)]):
        begin(x,y,1,angle,1.29)
        sticker(circ(0,0,r),'ff86a8',10,9)
        dot(-7,-11,6,'fff5fa')
        done()
    done();done()
def comic(t,d):
    u=t/d
    start=-530+1060*ease(u/.425);end=-530+1060*ease((u-.575)/.425)
    begin(0,0,1,-16)
    for x,y,col in [(end-32,start+32,'342d44'),(end-24,start+24,'fffbe7'),(end-15,start+15,'ef7363'),(end,start,'ffcb50')]:
        ctx.drawRect(sk.Rect.MakeLTRB(x,-400,y,400),brush(col))
    ctx.save();ctx.clipRect(sk.Rect.MakeLTRB(end,-400,start,400))
    for row in range(-16,17):
        for n in range(-22,23):
            x=n*18+row%2*9
            y=row*18
            dot(x,y,1+min(4.3,(abs(x)+abs(y))/99),'c35a36',0,.42)
    for j in range(12):
        x=503-((j*113+u*652)%998);y=j*42-249
        line(x-200,y,x,y,'fff9d9',2+(j%3)*1.3,.85)
    star(0,0,122*cover(t,d),'fffbe1',u*14+8)
    ctx.restore();done()
def curtain(t,d):
    u=t/d
    for n,c in enumerate(['382967','ad97f6','fff7da','78cdd1']):
        sweep=ease((u-.036*n)/.32);release=ease((u-.564-.036*n)/.32)
        lo=453-902*sweep;hi=453-902*release
        begin(0,0,1,8)
        if hi>lo:
            ctx.drawRect(sk.Rect.MakeLTRB(-480,lo,480,hi),brush(c))
            for j in range(-5,6):dot(j*80,lo,41,c)
        done()
    f=cover(t,d)
    for j in (-2,-1,0,1,2):
        star(j*109,42*sin(j*1.4-u*6.3),f*(42 if j else 80),'ffe480' if j else 'fff5b5',-18+36*u,True)
def signal(t,d):
    f=cover(t,d);u=t/d
    colors=['ffe899','77e3e0','98a9f0','f8b4c4','a092dc','f5857d','7bb2ce']
    rnd=random.Random(23+int(t*22))
    for j in range(27):
        z=cl(1.52*f-rnd.random()*.45)
        if z==0:continue
        lo=-327 if u>=.5 else -328+(1-z)*668
        hi=327 if u<.5 else 327-(1-z)*668
        c=colors[(j//3+int(6*u))%7] if j%3==0 else '302e46'
        ctx.drawRect(sk.Rect.MakeLTRB(lo,j*14-185,hi,j*14-170),brush(c))
    if f>.7:
        for j,x in enumerate(colors):
            px=-118+j*34
            ctx.drawRect(sk.Rect.MakeXYWH(px,-39,35,64),brush(x))
            ctx.drawRect(sk.Rect.MakeXYWH(px,25,35,14),brush('dddde8' if j%2 else '262537'))
extra=[
('cheeks','脸颊泛红','立绘','把两团红晕对齐脸颊，适合嘴硬或被夸。',54,16,9,-3,'标记落点'),
('darklines','满脸黑线','立绘','放在额头一侧，停顿时效果更明显。',42,19,5,-12,'冷场虫鸣'),
('sprout','头顶生草','立绘','把根部放在发顶，叶片会向两边展开。',47,23,9,-32,'弹簧问号'),
('ears','猫耳动一下','立绘','把两只耳朵拖到发顶，按脸宽调缩放。',49,26,9,-28,'猫猫插话'),
('halo','灵魂升天','立绘','光环浮在头顶，适合一秒认输。',50,24,10,-30,'一路下滑'),
('tears','泪流成河','立绘','让两条泪痕从眼睛下方开始。',46,18,10,4,'玻璃心碎'),
('dizzy','蚊香眼','立绘','将两颗螺旋对齐眼睛，表现听懵了。',45,18,10,-6,'弹簧问号'),
('heart','贴贴爱心','立绘','给感谢和回应留半拍，爱心从侧边飘起。',47,25,-13,-10,'标记落点'),
('panic','瞳孔地震','表情','意料之外的展开，贴在脸旁边。',38,29,-17,-21,'敲头'),
('stone','当场石化','表情','配合冷场停顿，保留原声里的沉默。',47,26,-18,-20,'乌鸦路过'),
('lol','笑到飙泪','表情','憋不住的一刻，眼泪从两侧飞出。',43,28,-18,-20,'小黄鸭'),
('plead','可怜一下','表情','想求饶的时候，让委屈脸出现在旁边。',46,27,-18,-21,'猫猫插话'),
('paw','猫爪扑屏','转场','猫爪在剪点完全遮住画面，再向上收起。',24,100,0,0,'小黄鸭'),
('comic','漫画翻篇','转场','斜向网点划入，在星标出现时切换画面。',18,100,0,0,'拍桌'),
('curtain','星星拉幕','转场','三层波浪掠过，适合从杂谈切回游戏。',28,100,0,0,'标记落点'),
('signal','信号掉线','转场','彩条在中间暂时接管画面，适合突然切断。',16,100,0,0,'信号中断')]

art=extra[:12]+art+extra[12:]
for j,(key,title,cat,desc,n,z,x,y,sfx) in enumerate(art):
    m={'question':'弹簧问号','surprise':'敲头','silent':'冷场虫鸣','angry':'拍桌','drop':'乌鸦路过','sparkle':'掌声','view':'快门定格','rewind':'信号中断','focus':'玻璃心碎'}
    art[j]=(key,title,cat,desc,n,z,x,y,m.get(key,sfx))

def render(key,t,d,w=640,h=480,thumb=False):
    global ctx
    target=sk.Surface(w,h)
    ctx=target.getCanvas();ctx.clear(sk.ColorTRANSPARENT)
    ctx.translate(w*.5,h*.5);s=w/640;ctx.scale(s,s)
    opacity=ease(t/.055)*ease((d-t)/.128)
    ctx.saveLayerAlpha(None,round(255*opacity))
    if key not in ('ring','focus'):
        shrink=1-.21*ease((t-d+.15)/.15)
        ctx.scale(shrink,shrink)
    globals()[key](t,d)
    ctx.restore()
    return target.makeImageSnapshot()
def produce():
    out.mkdir(parents=True,exist_ok=True)
    gallery=repo/'build/vup'
    gallery.mkdir(parents=True,exist_ok=True)
    data=[]
    for key,title,category,desc,count,scale,x,y,sfx in art:
        wide=key=='focus' or category=='转场'
        w,h=(1280,720) if category=='转场' else (960,540) if wide else (640,480)
        d=count/30
        thumb=render(key,(.15 if key=="focus" else min(.63,d*.5)),d,320,180 if wide else 240)
        (out/(key+'.webp')).write_bytes(bytes(thumb.encodeToData(sk.kWEBP,95)))
        if 'poster' not in sys.argv and (len(sys.argv)==1 or key in sys.argv[1:]):
            with sp.Popen(['ffmpeg','-loglevel','error','-y','-threads','2','-filter_threads','2','-f','rawvideo',
                '-pix_fmt','rgba','-s:v',str(w)+'x'+str(h),'-framerate','30','-i','pipe:0','-an','-c:v','libvpx-vp9',
                '-auto-alt-ref','0','-metadata:s:v:0','alpha_mode=1','-pix_fmt','yuva420p','-row-mt','1',
                '-cpu-used','4','-threads','4','-g','20','-crf','20' if wide else '16','-b:v','0',
                '-deadline','good',str(out/(key+'.webm'))],stdin=sp.PIPE) as p:
                for j in range(count):
                    image=render(key,j/30,d,w,h)
                    arr=image.toarray(colorType=sk.ColorType.kRGBA_8888_ColorType,alphaType=sk.AlphaType.kUnpremul_AlphaType)
                    p.stdin.write(arr.tobytes())
                p.stdin.close();assert p.wait()==0
            print(key,(out/(key+'.webm')).stat().st_size,flush=True)
        data.append(dict(id=key,title=title,group=category,desc=desc,frames=count,scale=scale,x=x,y=y,sfx=sfx,w=w,h=h))
    (out/'catalog.js').write_text("'use strict';\nconst ClipPack="+json.dumps(data,ensure_ascii=False,indent=1)+';\n',encoding='utf8',newline='\n')
    sheet=sk.Surface(1200,1680)
    c=sheet.getCanvas();c.clear(C('242529'))
    for j,(key,*args) in enumerate(art):
        w,h=(420,236) if key=='focus' or args[1]=="转场" else (360,270)
        img=render(key,(.23 if key=='focus' else min(.64,args[3]/60)),args[3]/30,w,h)
        c.save();c.translate((j%4)*300+150,(j//4)*240+120)
        c.drawRect(sk.Rect.MakeXYWH(-144,-114,288,228),brush('3e4148'))
        c.scale(.68,.68);c.drawImage(img,-w/2,-h/2);c.restore()
    (gallery/'art.png').write_bytes(bytes(sheet.makeImageSnapshot().encodeToData()))
def png_sequences(folder):
    """Write clean unpremultiplied PNGs for editors with no WebM alpha support."""
    root=Path(folder)
    for index,(key,title,category,desc,count,*_) in enumerate(art,1):
        folder=root/category/f'{index:02d} {title}'
        folder.mkdir(exist_ok=True,parents=True)
        w,h=(1280,720) if category=='转场' else (960,540) if key=='focus' else (640,480)
        for j in range(count):
            frame=render(key,j/30,count/30,w,h)
            target=folder/f'{key}_{j:04d}.png'
            target.write_bytes(bytes(frame.encodeToData(sk.kPNG,100)))
        print(f'{category}  {title}  {count}',flush=True)

if __name__=='__main__':
    if sys.argv[1:]==['--png']:png_sequences(repo/'build'/'VUP-PNG')
    else:produce()
