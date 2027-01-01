'use strict';
// A screening reel is a view of the full source. Its short playback windows are
// never the editor's in/out points. Work in milliseconds and validate total time.
const ScanCore=(()=>{
  const ms=x=>Math.round(x*1000),clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
  const byTime=(a,b)=>a.t-b.t||b.value-a.value;
  function transcript(project,rev={}){
    const {edits={},timing={}}=rev.transcript||{};
    return (project.lines||[]).map(([a,b,s],i)=>{
      [a,b]=timing[i]||[a,b];return {a:ms(a),b:ms(b),s:String(edits[i]??s??'').trim(),i}
    }).filter(x=>x.b>x.a&&x.s).sort((x,y)=>x.a-y.a||x.i-y.i)
  }
  // Prefer an actual pause, then a subtitle boundary. Never borrow seconds
  // from another story to pad a quiet recording up to the nominal budget.
  function edge(lines,quiet,want,lo,hi,first){
    if(hi<=lo)return hi;
    const v=clamp(want,lo,hi),around=lines.filter(c=>c.b>lo-400&&c.a<hi+400);
    let best=v,cost=Infinity;
    function offer(x,bonus){
      if(x<lo||x>hi)return;
      const penalty=around.some(c=>c.a+55<x&&x<c.b-55)?6500:0;
      const z=Math.abs(x-v)+penalty-bonus;
      if(z<cost){cost=z;best=x}
    }
    offer(v,0);offer(lo,0);offer(hi,0);
    for(const c of around){offer(c.a-(first?140:20),350);offer(c.b+(first?20:170),350)}
    for(let [a,b] of quiet){
      if(b-a>220&&a+100<hi&&b-100>lo)offer(clamp(v,a+100,b-100),720)
    }
    return best
  }
  // Many lights in a few seconds are one reaction. Give every occupied time
  // band a chance before spending the remaining slots on the highest scores.
  function shortlist(all,limit,duration){
    if(all.length<=limit)return new Set(all);
    const keep=new Set(),ranked=all.slice().sort((a,b)=>b.value-a.value||a.t-b.t);
    const bins=Math.max(1,Math.ceil(limit*.7)),seen=new Set();
    for(const x of ranked){
      const i=Math.min(bins-1,Math.floor(bins*x.t/duration));
      if(!seen.has(i)){keep.add(x);seen.add(i)}
    }
    for(const x of ranked){
      if(keep.size>=limit)break;
      if(![...keep].some(y=>Math.abs(x.t-y.t)<18))keep.add(x)
    }
    for(const x of ranked){if(keep.size>=limit)break;keep.add(x)}
    return keep
  }
  function build(source,digest,rev={},budget=1200){
    const duration=ms(digest.duration),cap=Math.min(duration,ms(clamp(budget,20,1200)));
    const lines=transcript(source,rev),byIndex=new Map(lines.map(x=>[x.i,x]));
    const quiet=(source.quiet||[]).map(x=>x.map(ms));
    const clusters=[];
    const best=new Set((digest.best||[]).map(x=>x.id));
    for(const x of digest.all.slice().sort(byTime)){
      if(!Number.isFinite(x.t)||x.t<0||ms(x.t)>duration||duration<500)continue;
      const last=clusters.at(-1);
      if(last&&x.t-last.lights[0].t<=8){
        last.lights.push(x);
        if(x.value>last.head.value)last.head=x
      }else clusters.push({head:x,lights:[x]})
    }
    const grouped=clusters.map(({head,lights})=>({...head,lights,members:lights.map(m=>m.id),
      recommended:lights.some(m=>best.has(m.id)),value:(head.value||0)+Number(lights.some(m=>best.has(m.id)))*2}));
    const chosen=shortlist(grouped,Math.max(1,Math.min(60,Math.floor(cap/18000))),duration/1000);
    const slot=Math.min(44000,Math.floor((cap-100)/Math.max(1,chosen.size)));
    const rows=grouped.map((x,i)=>{
      const first=ms(x.lights[0].t),last=ms(x.lights.at(-1).t);
      const prev=grouped[i-1],next=grouped[i+1];
      const left=prev?Math.floor((ms(prev.lights.at(-1).t)+first)/2):0;
      const right=next?Math.floor((last+ms(next.lights[0].t))/2):duration;
      const cites=x.lights.flatMap(v=>v.index||[]).map(i=>byIndex.get(i)).filter(Boolean);
      const pivot=ms(x.t),allot=chosen.has(x)?Math.max(500,slot):30000;
      const span=Math.min(right-left,allot),extra=Math.max(0,span-(last-first));
      const quoteA=Math.min(first,...cites.map(c=>c.a)),quoteB=Math.max(last,...cites.map(c=>c.b));
      const center=Math.round((quoteA+quoteB)/2);
      const lead=clamp(Math.round(.53*span+pivot-center),pivot-first+Math.floor(extra*.31),pivot-first+Math.floor(extra*.68));
      const ideal=clamp(pivot-lead,left,right-span);
      const floor=Math.min(ideal+Math.floor(span*.12),first-Math.min(1600,Math.floor(extra*.25)));
      const a=edge(lines,quiet,ideal,ideal,Math.max(ideal,floor),true);
      const end=Math.min(right,a+span);
      const b=edge(lines,quiet,end,Math.min(end,Math.max(last+1000,end-Math.floor(span*.14))),end,false);
      const start=a/1000,stop=b/1000;
      return {...x,a:start,b:stop,planned:chosen.has(x),captions:lines.filter(c=>c.b>a&&c.a<b)}
    });
    const plan=rows.filter(x=>x.planned);
    return {rows,plan,seconds:plan.reduce((s,x)=>s+ms(x.b-x.a),0)/1000,
      count:plan.reduce((s,x)=>s+x.members.length,0),lines}
  }
  function label(row,project,clips=[],names={}){
    const orig=project.markers.find(m=>m.id===row.id);
    const edited=clips.find(c=>c.id===row.id)?.title?.trim();
    const complete=edited&&edited.length>row.title?.length&&edited.startsWith(row.title)&&!/(.{1,5})\1\1/u.test(edited);
    const text=names[row.id]?.trim()||(edited&&(edited!==orig?.title||complete)?edited:row.title)||row.why||'看点';
    return text.replace(/[\r\n]+/gu,' ').slice(0,60)
  }
  function raw(row,markers){
    // A manual find has no detector marker. Keep its original time and the
    // link to corrected subtitles, without serializing the search result list.
    if(row.found)return {id:row.id,a:row.a,b:row.b,t:row.t,origin:row.a,members:row.members.slice(),
      title:row.title,kind:'补看',found:true};
    const m=markers.find(x=>x.id===row.id)||row;
    const origin=m.origin!=null?m.origin+row.a-m.a:row.a;
    return {...m,origin:Math.max(0,origin),a:row.a,b:row.b,members:row.members.slice(),title:row.title,t:row.t}
  }
  function contexts(rows,project,chapters=[],review={}){
    const lines=transcript(project,review),quiet=(project.quiet||[]).map(x=>x.map(ms));
    const max=ms(project.meta.duration),result=[];
    for(const row of rows.slice().sort(byTime)){
      const chapter=chapters.find(c=>c.a<=row.a&&c.b>=row.b&&c.b-c.a<=360);
      const m=project.markers.find(x=>x.id===row.id)||row;
      // The fallback returns the lead-in and response even when the lamp
      // was not picked by either the 20- or the 30-minute rough cut.
      const lo=Math.max(0,ms(Math.min(row.a-17,m.a-8))),hi=Math.min(max,ms(Math.max(row.b+18,m.b+10)));
      const a=chapter?chapter.a:edge(lines,quiet,lo,Math.max(0,lo-5500),Math.min(ms(row.a),lo+4000),true)/1000;
      const b=chapter?chapter.b:edge(lines,quiet,hi,Math.max(ms(row.b),hi-3000),Math.min(max,hi+6000),false)/1000;
      const start=Math.max(0,Math.max(row.b-357,Math.min(a,row.a))),stop=Math.min(start+359.95,Math.max(b,row.b));
      const prev=result.at(-1);
      if(prev&&prev.b>=start-.15&&Math.max(stop,prev.b)-Math.min(start,prev.a)<=359.999){
        prev.b=Math.max(stop,prev.b);prev.a=Math.min(start,prev.a);
        prev.members.push(...row.members);prev.tail=row.b;continue
      }
      let begin=start;
      if(prev&&prev.b>begin){
        const split=Math.min(prev.b,Math.max(begin,(prev.tail+row.a)*.5));
        prev.b=split;begin=split
      }
      result.push({a:begin,b:stop,t:row.t,tail:row.b,id:row.id,found:row.found,members:row.members.slice(),title:chapter?.title||row.title})
    }
    return result.map(r=>raw({...r,members:[...new Set([...r.members,...project.markers.filter(m=>m.t>=r.a&&m.t<r.b).map(m=>m.id)])]},project.markers))
  }
  // Return a preview only. Matching is against the originating analysis and local
  // marker times; no external file names, titles or editor settings are accepted.
  function feedback(text,ref,rows,flags={}){
    if(typeof text!=='string'||text.length>20000)throw Error('选段文字太长，请只粘贴一次审片结果。');
    const headers=text.trim().split(/\r?\n/).map(t=>t.trim()).filter(t=>t.startsWith('DD-SCAN-'));
    const fields=headers.length===1&&headers[0].split('/');
    if(!fields||fields.length!==3||fields[0]!=='DD-SCAN-1'||!/^[a-f0-9]{24}$/.test(fields[1]))
      throw Error('请粘贴审片页「传回选段」里的完整文字。');
    if(fields[1]!==ref)throw Error('对应的是另一份回放分析。请打开导出这份速看的项目。');
    const tokens=fields[2].split(','),result=[],seen=new Set();
    if(tokens.length>150)throw Error('每次最多接收 150 个判断。');
    const lookup=new Map(rows.map(row=>[ms(row.t),row]));
    if(lookup.size!==rows.length)throw Error('项目中有重复的看点时间，请手动核对。');
    for(const item of tokens){
      if(!/^[KS](0|[1-9]\d{0,8})$/.test(item))throw Error('选段格式不完整，请重新复制。');
      const row=lookup.get(Number(item.slice(1)));
      if(!row||seen.has(row.id))throw Error('看点有重复或已变化，请核对审片页版本。');
      seen.add(row.id);
      const flag=item[0]==='K'?'keep':'skip',prev=flags[row.id]||'';
      result.push({row,flag,prev,conflict:(prev==='keep'||prev==='skip')&&prev!==flag})
    }
    return result
  }
  return {build,contexts,raw,transcript,label,feedback}
})();
if(typeof module!=='undefined')module.exports=ScanCore;
