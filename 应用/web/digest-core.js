'use strict';
/*
 * Extractive highlights. No recording-specific terms, persistent edits, or remote calls.
 * Each quoted line is tied to an index in the full source transcript. No sentence is
 * attributed to the presenter based on a thumbnail, comment count or energy alone.
 */
const DigestCore=(()=>{
  const strip=s=>String(s??'').replace(/[\s，,。！!？?…、：“”"~～·]/gu,'').toLowerCase();
  const short=(s,n)=>String(s||'').length>n?s.slice(0,n-1)+'…':s||'';
  const clean=s=>String(s??'').replace(/[\x00-\x1f]+/gu,' ').trim();
  function words(s){
    const t=strip(s),u=new Set();
    for(let j=1;j<t.length;j++)u.add(t.slice(j-1,j+1));
    return u;
  }
  function overlap(a,b){
    let both=0;
    for(const x of a)if(b.has(x))both++;
    return both/Math.max(1,Math.min(a.size,b.size));
  }
  const empty=/^(?:嗯|哦|啊|哎|哈|呃|喵|哇|那个|是的|对|就是|老师|好|对吧|真的假的|诶|有点|然后|这个|来|好的|我|呢|的|吧|嘛|呀|唉)+$/u;
  const repeated=/(.{1,5})\1\1/u;
  const rude=/我[操艹草靠]|他妈|你妈|傻[逼比]|卧槽|妈的|[操艹]你|去死/u;
  const turn=/没想到|还没.{1,10}就|竟然|居然|甚至|差点|万万没|怎么会|万一|明明|本以为|却|原来|突然|结果|不料|偏偏|反而|想不到/u;
  const setup=/说好|当时|原本|平时|本来|原来|之前|以为|今天|起初|一开始|正常|刚才|想要|本想着|打算|我要的是|跟我说/u;
  const audience=/答对|问个|问一个|出个题|给大家出|来个问题|猜一|谁能|挑战|奖励|考考|弹幕说|有人问/u;
  const instruction=/^.{0,6}(请|题目是|第一题|问题是|那么|为什么|怎么|如何|证明|解释|假设|已知)/u;
  const reaction=/真的[是吗]|认真的吗|怎么回事|夸张|离谱|太强|难以置信|居然|服了|没想到|怎么可能|真没|离大谱|我不信|至于吗|为什么|谁家|真的假的|你敢信|见鬼/u;
  const question=/[?？]|吗$|怎么|谁|哪里|为什么|什么|是不是|对不对/u;
  function transcript(p,rev){
    const edits=rev?.transcript?.edits||{},timing=rev?.transcript?.timing||{},res=[];
    (p.lines||[]).forEach((row,i)=>{
      const s=clean(edits[i]??row[2]),pair=timing[i];
      const a=Number(pair?.[0]??row[0]),b=Number(pair?.[1]??row[1]);
      if(!s||!Number.isFinite(a+b)||b<a)return;
      const t=strip(s);
      res.push({a,b,i,s,t,changed:edits[i]!=null||!!pair,
        ok:t.length>=4&&!rude.test(s)&&!empty.test(t)&&!repeated.test(t),
        key:words(t)});
    });
    return res.sort((x,y)=>x.a-y.a||x.i-y.i);
  }
  function near(rows,start,end){
    let lo=0,hi=rows.length;
    while(lo<hi){const j=(lo+hi)>>1;if(rows[j].a<start-8)lo=j+1;else hi=j}
    const r=[];for(let i=lo;i<rows.length&&rows[i].a<=end;i++)if(rows[i].b>=start)r.push(rows[i]);
    return r;
  }
  const stitch=arr=>arr.map((x,i)=> (i&&!/[，。！？，、,.!?：]$/u.test(arr[i-1].s)?'，':'')+x.s).join('');
  function one(m,rows,dur){
    const t=+m.t,a=Math.max(+m.a||0,t-24),b=Math.min(+m.b||dur,t+11);
    const context=near(rows,a,b).filter(x=>x.ok);
    const original=words(m.title||m.reason||'');
    const signals=[...new Set((m.signals||[]).map(clean).filter(Boolean))];
    const weight=Math.min(1,Math.log(1+Math.max(0,+m.pts||0))/3);
    const visual=signals.some(s=>/画面(变化|突变)/u.test(s));
    const supporting=signals.filter(s=>/弹幕|声音|发声|音调|反应/u.test(s)).length;
    const score=1.7*weight+Math.min(3,signals.length)*.24+Math.min(.5,Math.log1p(m.chat||0)/8)
      +(visual&&supporting ? .55 : 0);
    let rowsOfInterest=[],why=signals[0]||clean(m.kind)||'原片标记',bonus=0,mode='';
    const onCue=context.filter(x=>x.b>=t-3.2&&x.a<=t+3.5);
    const next=(x,r,time=9)=>context.find(z=>z.i>x.i&&z.a<=x.b+time&&r.test(z.t)&&overlap(x.key,z.key)<.72);
    const before=(x,r,time=15)=>context.filter(z=>z.i<x.i&&z.b>=x.a-time&&r.test(z.t)&&overlap(x.key,z.key)<.65).at(-1);
    const ask=onCue.find(x=>audience.test(x.t));
    const task=ask&&next(ask,instruction,10);
    const change=onCue.find(x=>/还没/.test(x.t)&&next(x,/就|已经|竟然|居然/,3));
    const unusual=onCue.find(x=>/没想到|居然|甚至|竟然|差点|偏偏|反而/.test(x.t));
    const turnLine=onCue.find(x=>turn.test(x.t));
    if(ask&&task){
      const terms=next(ask,/答对|就给|算你|奖励|赢了|如果|就送/,4);
      rowsOfInterest=[ask,...(terms&&terms.i<task.i?[terms]:[]),task];
      mode='问答';why='观众互动';bonus=3.8
    }else if(change){
      rowsOfInterest=[change,next(change,/就|已经|竟然|居然/,3)];
      mode='反差';why='前后反差';bonus=3.6
    }else if(unusual){
      const prior=before(unusual,setup,10),response=next(unusual,reaction,7);
      rowsOfInterest=[prior,unusual,response].filter(Boolean);
      mode='意外';why=prior?'铺垫后转折':'意外反应';bonus=1.7+Number(!!prior)*.65+Number(!!response)*.85
    }else if(turnLine&&before(turnLine,setup,14)){
      rowsOfInterest=[before(turnLine,setup,14),turnLine];mode='转折';why='前后反差';bonus=1.5
    }else if(onCue.length){
      const relevance=x=>overlap(original,x.key)*2.3-Math.max(0,Math.abs(x.a-t)-1)*.24+Number(question.test(x.s)||reaction.test(x.t))*.38;
      const line=onCue.slice().sort((x,y)=>relevance(y)-relevance(x))[0];
      const lead=before(line,setup,9),after=next(line,reaction,6);
      rowsOfInterest=[lead,line,after].filter(Boolean);mode=m.kind;
      bonus=Number(!!lead)*.42+Number(!!after)*.36+Number(question.test(line.s))*.25;
    }
    let title='',reply='',hasText=rowsOfInterest.length>0;
    if(hasText){
      let main=rowsOfInterest.slice();
      if(main.length===3||mode==='问答'||(main.length===2&&stitch(main).length>22)){
        reply=main.pop().s;
      }
      title=stitch(main);
      if(!reply){
        const last=rowsOfInterest.at(-1);
        const later=next(last,reaction,8);
        if(later&&overlap(later.key,words(title))<.61){reply=later.s;rowsOfInterest.push(later)}
      }
      if(title.length>36)bonus-=.4;
    }else{
      const fallback=clean(m.title);
      title=rude.test(fallback)||repeated.test(strip(fallback))?'':fallback;
      if(!title||(!rows.length&&m.via!=='手动'))title=signals.slice(0,2).join(' · ')||clean(m.kind)||'查看原片';
      if(visual) {
        // A silent reveal can matter even in a stream with a full transcript.
        // Use observable evidence only. Never invent a description of the frame.
        why=signals.find(s=>/画面(变化|突变)/u.test(s));
        title=signals.filter(s=>s!==why).slice(0,2).join(' · ')||'查看画面变化前后';
      }
      mode=clean(m.kind)||'标记';bonus=rows.length?(visual ? -.2 : -1.6):0;
    }
    const when=Math.max(0,Math.min(dur,t,...rowsOfInterest.map(x=>x.a)));
    return {id:m.id,t,a:m.a,b:m.b,when,title,reply,signals,why,mode,hasText,
      visual,corrected:rowsOfInterest.some(x=>x.changed),index:rowsOfInterest.map(x=>x.i),
      picture:m.image||'',value:score+bonus,
      traits:words(title+reply),type:m.kind||'看点'};
  }
  function build(p,review={}){
    const duration=Number(p.meta?.duration||0),rows=transcript(p,review);
    const all=(p.markers||[]).filter(m=>Number.isFinite(m.t)&&m.t>=0&&m.t<=duration)
      .map(m=>one(m,rows,duration)).sort((a,b)=>a.t-b.t||b.value-a.value);
    // Preserve the original timestamps. A repeated topic/time costs more than a
    // small difference in detector score. Never create a synthetic third moment.
    const best=[];
    const hasQuotes=all.some(x=>x.hasText);
    const usable=all.filter(x=>x.hasText||x.visual||!hasQuotes);
    for(let i=0;i<3;i++){
      const pool=usable.filter(x=>!best.some(y=>y.id===x.id||Math.abs(x.t-y.t)<Math.min(18,duration/18)||overlap(x.traits,y.traits)>.74));
      const utility=x=>x.value-best.reduce((pen,y)=>pen+Math.max(0,1-Math.abs(x.t-y.t)/(duration*.22||1))*1.7+overlap(x.traits,y.traits)*2+(x.mode===y.mode?.52:0),0);
      pool.sort((a,b)=>utility(b)-utility(a)||a.t-b.t);
      if(!pool.length)break;
      best.push(pool[0]);
    }
    best.sort((a,b)=>a.t-b.t);
    return {best,all,duration,total:rows.length,corrected:rows.some(x=>x.changed),short};
  }
  return {build,short}
})();
if(typeof module!=='undefined'&&module.exports)module.exports=DigestCore;
