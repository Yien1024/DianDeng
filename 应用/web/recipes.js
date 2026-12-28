'use strict';
// Declarative recipes create normal timeline items. They do not require a plug-in at playback.
const Recipes=(()=>{
  const fxName={hold:'黑白定格',punch:'画面推近',shake:'余震',impact:'弹性推近',bloom:'柔光辉映',edgefade:'暗角聚焦',lift:'提亮',fringe:'色差错位',
    mono:'黑白',black:'压暗',flash:'闪白',warm:'暖调',cool:'冷调',negative:'反相',mirror:'水平翻转',cinema:'电影遮幅',pixel:'马赛克',blur:'柔焦'};
  const node=(effect,len,amount,at=0)=>({effect,len,amount,at});
  const by=(when,...args)=>({...node(...args),when});
  const scenes={turn:'故事转折',chat:'互动回应',laugh:'笑声反应',game:'游戏操作',calm:'日常闲聊'};
  const adaptive=r=>!!r?.steps?.some(step=>step.when);
  const preset=(id,name,desc,style,steps,gap=60,focus=50,kind='template')=>
    ({id,format:'diandeng.fx/1',name,desc,style,steps,kind,gap,focus,weight:100});
  const classic=[
    preset('adaptive','智能轻剪','转折轻推、笑声定格、问答提亮、对局短震。按看点类型选效果，保留原声。','clear',[
      by('turn','edgefade',1.15,21,-.98),by('turn','impact',1.26,32,-.09),
      by('chat','lift',.56,13,-.12),by('chat','impact',1.16,25,-.1),
      by('laugh','hold',.39,94,.06),by('game','shake',.31,31),by('game','fringe',.14,19),
      by('calm','warm',1.85,14,-.52)
    ],86,64),
    preset('talk','原声精讲','清晰白字黑边，标出关键句。保留原声和画面，不加镜头效果。','clear',[]),
    preset('story','反转铺垫','转折前稍微压暗，回应时推近主角，关键句用暖黄强调。','lemon',[node('edgefade',1.4,28,-1.15),node('impact',1.48,42,-.12)],65,66),
    preset('pause','没绷住','在反应处黑白定格半秒，接着回到原色。原声继续，时间线长度不变。','ink',[node('hold',.52,100),node('impact',1.05,34,.49)],80,67),
    preset('chat','弹幕接梗','左边留给弹幕，右侧反应轻推近，薄荷色点出接梗那句。','mint',[node('impact',1.13,36,-.08),node('lift',.38,12,.08)],52,72),
    preset('game','游戏高能','操作完成时加轻微余震和短暂色差，随后恢复全幅。','blue',[node('shake',.42,36),node('fringe',.18,29),node('impact',.86,22,-.05)],35),
    preset('daily','闲聊日常','局部暖调与柔光，缩短效果停留。适合聊天和生活趣事。','peach',[node('warm',2.45,18,-.65),node('bloom',1.9,21,-.32)],88,62)
  ];
  const singles=[
    ['impact',1.4,48,'先快后慢的平滑推近，可控制水平焦点'],
    ['shake',.52,54,'带衰减的短促晃动，自动放大补边'],
    ['bloom',1.6,52,'高斯柔化后叠加滤色，营造柔光'],
    ['hold',.5,100,'在画面上方添加一段静止黑白特写，声音保持连续'],
    ['fringe',.34,47,'红蓝通道向两侧偏移，适合短促转折'],
    ['edgefade',1.8,45,'轻压四周，突出画面中心'],
    ['lift',1.15,32,'提亮画面，适合暗部镜头'],
    ['mono',1.2,100,'保留亮度，降低饱和度'],
    ['blur',1.25,45,'高斯模糊'],
    ['pixel',1.2,50,'整屏像素化'],
    ['warm',2.5,38,'暖色与对比'],
    ['cool',2.5,35,'蓝调与对比'],
    ['flash',.2,36,'快速亮起后淡出'],
    ['black',1.3,55,'逐渐压暗再恢复'],
    ['mirror',1.35,100,'整幅画面左右镜像'],
    ['negative',.25,100,'反转画面颜色'],
    ['cinema',2,65,'画面上下加黑边'],
    ['punch',1.1,22,'直接切到近景，固定倍率']
  ].map(([id,len,amount,desc])=>preset(id,fxName[id],desc,'keep',[node(id,len,amount)],55,50,'effect'));
  const builtin=classic.concat(singles);
  function portable(r){
    let {name,desc,style,steps,kind,gap,focus,weight,format}=r;
    return {format,name,desc,style,kind,gap,focus,weight,steps:steps.map(s=>({...s}))}
  }
  function anchors(board,r,from,to,pos,mode){
    const peak=clamp(Math.round(pos),from,to-1);
    if(mode==='cursor')return [peak];
    let cues=board.markers.filter(m=>!m.chapterOnly&&(!adaptive(r)||m.treatment!=='quiet')).map((m,index)=>{
      const f=frameOf(board,m);
      const bonus=adaptive(r)?({laugh:4,game:2,chat:2,turn:1,calm:-1}[m.treatment]||0):0;
      return {f,index,score:(m.strength??(m.sourceMark?5:9))+bonus}
    }).filter(x=>x.f>=from&&x.f<to).sort((a,b)=>b.score-a.score||a.f-b.f);
    const out=[],gap=board.fps*(mode==='marks'?Math.max(1.5,...r.steps.map(x=>x.len+x.at+.15)):r.gap);
    const limit=mode==='marks'?80:clamp(Math.ceil((to-from)/board.fps/(adaptive(r)?130:85)),1,adaptive(r)?12:18);
    for(const q of cues){
      if(out.every(f=>Math.abs(q.f-f)>=gap))out.push(q.f);
      if(out.length>=limit)break
    }
    if(out.length===0&&mode!=='marks'&&(!adaptive(r)||!board.markers.length))out.push(peak);
    return out.sort((l,r)=>l-r)
  }
  function frameOf(board,m){
    return m.f+(m.sourceMark&&m.anchor>0&&!m.point?Math.round(m.anchor*board.fps):0)
  }
  function treatment(board,at){
    const mark=board.markers.find(m=>!m.chapterOnly&&Math.abs(frameOf(board,m)-at)<2);
    if(mark?.treatment&&scenes[mark.treatment])return mark.treatment;
    const s=mark?.name||board.items.find(c=>board.kind(c)==='title'&&c.start<=at&&board.end(c)>at)?.text||'';
    if(/哈哈|笑死|笑场|没绷住|憋不住/.test(s))return 'laugh';
    if(/结果|没想到|万万没|居然|竟然|突然|差点|反而|谁家/.test(s))return 'turn';
    if(/队友|对面|翻盘|团灭|极限操作|五杀|残血|偷家/.test(s))return 'game';
    if(/弹幕|水友|评论区|谁说的|[？?]/.test(s))return 'chat';
    return 'calm'
  }
  function apply(b,r,opts={}){
    const fps=b.fps,total=b.duration;
    const [from,to]=opts.range||[0,total],mode=opts.mode||'auto',pos=opts.pos||0;
    if(!total||to<=from||to>total||from<0)throw Error('请先把素材放到时间线上');
    const template=r.kind==='template';
    const points=anchors(b,r,from,to,pos,mode);
    if(!points.length&&r.steps.length&&!(adaptive(r)&&mode==='auto'&&r.style!=='keep'))throw Error('范围内没有可用标记。可以改为只用在播放头。');
    const tag=CutBoard.id(),ids=[],held=[],removed=[],tracks=new Set();
    const defaultStyle=opts.styles||(()=>({}));
    const visible=c=>!b.track(c.track)?.lock&&!b.track(c.track)?.mute&&c.enabled!==false;
    const prev=(c)=>!!c.byTemplate&&visible(c)&&c.start>=from&&b.end(c)<=to;
    if(template&&opts.replace!==false){
      b.doc.items=b.items.filter(x=>{
        if(!prev(x))return true;
        if(b.kind(x)==='title'){
          if(x.baseStyle){for(const k of Object.keys(x.baseStyle))if(x.baseStyle[k]==null)delete x[k];else x[k]=x.baseStyle[k]}
          delete x.byTemplate;delete x.baseStyle;return true
        }
        if(x.generatedLook){tracks.add(x.track);removed.push(x.id);return false}
        return true
      })
    }
    let texts=0,emphasis=0;
    if(r.style!=='keep'&&opts.text!==false){
      for(const c of b.items){
        if(!visible(c)||b.kind(c)!=='title'||c.graphic||c.start>=to||b.end(c)<=from)continue;
        const hot=points.some(t=>t>=c.start-.06*fps&&t<b.end(c)-.06*fps);
        const style=defaultStyle(r.style,hot);
        if(!c.baseStyle)c.baseStyle=Object.fromEntries(Object.keys(style).map(k=>[k,c[k]??null]));
        Object.assign(c,style,{byTemplate:tag});
        texts++;if(hot)emphasis++
      }
    }
    const getLane=(kind,at,z)=>{
      let track=b.lanes(kind).find(t=>!t.lock&&!t.mute&&(t.recipeLane||kind==='fx'&&t.id==='fx1')&&
        !b.items.some(c=>c.track===t.id&&c.start<z&&b.end(c)>at));
      if(!track){track=b.addTrack(kind,kind==='video'?'反应定格':'效果');track.recipeLane=true}
      return track.id
    };
    const master=b.lanes('video').slice().reverse().filter(t=>!t.mute&&!t.recipeLane);
    const holdSource=at=>{
      for(const v of master){
        const item=b.sorted(v.id).find(c=>c.enabled!==false&&c.start<=at&&b.end(c)>at&&!c.still&&!c.freeze);
        if(item)return item
      }
    };
    for(const t of points){
      const match=adaptive(r)?treatment(b,t):'';
      for(const s of r.steps){
        if(s.when&&s.when!==match)continue;
        const x=t+Math.round(s.at*fps);
        const a=Math.max(x,from),z=Math.min(to,x+Math.max(1,Math.round(s.len*fps)));
        if(a>=z)continue;
        const k=s.effect,amount=clamp(Math.round(s.amount*r.weight/100),0,100);
        if(!amount||!fxName[k])continue;
        const shared={generatedLook:true,recipe:r.name,...(match?{treatment:match}:{}),...(template?{byTemplate:tag}:{})};
        let item;
        if(k==='hold'){
          let video=holdSource(a);if(!video)continue;
          const off=video.off+(a-video.start)*(video.rate||1)/fps;
          item=CutBoard.item(getLane('video',a,z),a,z-a,video.asset,'黑白定格',{...shared,off,freeze:true,rate:1,
            grade:{...video.grade,saturation:-amount},scale:(video.scale??100)*1.04,x:video.x||0,y:video.y||0,fi:0,fo:Math.min(2,Math.floor((z-a)/3))});
          held.push(item.id)
        }else{
          item=CutBoard.item(getLane('fx',a,z),a,z-a,'',fxName[k],{...shared,effect:k,amount,focus:s.focus??r.focus})
        }
        b.items.push(item);ids.push(item.id)
      }
    }
    b.doc.tracks=b.tracks.filter(t=>!tracks.has(t.id)||!t.recipeLane||b.items.some(c=>c.track===t.id));
    if(!texts&&!ids.length)throw Error(r.style!=='keep'&&!r.steps.length?'没有可用字幕，请先听写或导入字幕':'请把播放头放在可用画面上');
    if(total!==b.duration)throw Error('套用后片长有变化，已停止');
    b.validate();
    return {ids,points,texts,emphasis,held,removed}
  }
  return {builtin,classic,singles,fxName,portable,apply,anchors,adaptive,treatment,scenes}
})();
