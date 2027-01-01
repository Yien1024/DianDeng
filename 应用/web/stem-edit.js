'use strict';
// Timeline semantics are independent of the UI and tested with saved CutBoard documents.
const StemEdit=(()=>{
  const sameTime=(q,c)=>c.start===q.start&&c.len===q.len&&c.rate===q.rate;
  function group(b,c){
    if(!c)return [];
    let member=c;
    if(b.kind(c)==='video'&&c.link)
      member=b.items.find(x=>x.link===c.link&&x.stemSet&&sameTime(x,c));
    if(!member?.stemSet)return [];
    return b.items.filter(x=>x.stemSet===member.stemSet&&x.link===member.link&&sameTime(x,member))
  }
  function toggle(b,c){
    const clips=group(b,c),raw=clips.find(x=>x.stemPart==='raw');
    if(!raw||clips.length!==3||new Set(clips.map(q=>q.stemPart)).size!==3)
      throw Error('分轨已被单独拆开。请用轨道静音或撤销修改来切换。');
    b.requireOpen(clips);
    const isolate=raw.enabled!==false;
    for(const q of clips){q.enabled=q===raw?!isolate:isolate;delete q.stemOff}
    return isolate?clips.find(q=>q.stemPart==='voice'):raw
  }
  // D must never re-enable the original over a live pair. Preserve manual
  // choices (e.g. dialogue only) through group disable/enable and undo.
  function enableSelection(b,items){
    if(!items.length)throw Error('请选择一个或多个片段。');
    b.requireOpen(items);
    const pressed=new Set(items);
    if(!items.every(q=>q.enabled===false)){
      for(const q of items){q.stemOff=q.enabled===false;q.enabled=false}
      return
    }
    const restore=new Set(items.filter(q=>!q.stemOff));
    if(!restore.size)for(const q of items)restore.add(q);
    const mute=new Set();
    for(const q of restore){
      if(!q.stemSet)continue;
      for(const other of group(b,q)){
        if((other.stemPart==='raw')===(q.stemPart==='raw'))continue;
        if(restore.has(other)){
          // After an imported/legacy "all off" state prefer the two stems.
          mute.add(q.stemPart==='raw'?q:other)
        }else if(other.enabled!==false&&!pressed.has(other))mute.add(other)
      }
    }
    b.requireOpen([...mute]);
    for(const q of items){q.enabled=restore.has(q);delete q.stemOff}
    for(const q of mute){q.enabled=false;delete q.stemOff}
  }
  function candidates(b,items){
    let on=new Set(items);
    for(const c of items){
      if(b.kind(c)==='video'&&c.link)
        for(const x of b.items)if(b.kind(x)==='audio'&&x.link===c.link&&sameTime(x,c))on.add(x)
    }
    return [...on].filter(c=>b.kind(c)==='audio'&&c.enabled!==false&&!c.stemPart&&!c.loop&&
      !c.asset.startsWith('@bed:')).sort((a,b)=>a.start-b.start)
  }
  const row=(b,c)=>({asset:c.asset,name:c.name,off:c.off||0,seconds:c.len*c.rate/b.fps});
  function preflight(b,items,needsLanes=true){
    if(!items.length)throw Error('请选择有原声的音频片段，或与它链接的视频。');
    if(items.length>100)throw Error('一次最多分离 100 个片段，请分批操作。');
    if(items.some(q=>q.loop||q.stemPart||b.at(q.id)!==q||b.kind(q)!=='audio'||q.enabled===false))
      throw Error('选段已发生变化，请重新选择原声。');
    if(!needsLanes)return;
    b.requireOpen(items);
    if(b.items.length+items.length*2>6000||b.tracks.length+new Set(items.map(c=>c.track)).size*2>64)
      throw Error('时间线空间不足，可以先将分轨保存到素材库。')
  }
  function install(b,items,pairs,db){
    preflight(b,items);
    if(items.length!==pairs.length||pairs.some(p=>p.length!==2||!p.every(id=>/^[a-f0-9]{20}$/.test(id))))
      throw Error('分轨结果不完整，请保留原混音。');
    const voices=[],lanes=new Map();
    for(const [i,c] of items.entries()){
      let tracks=lanes.get(c.track);
      if(!tracks){
        const base=b.track(c.track);
        let after=c.track;
        tracks=['人声','背景'].map((name,j)=>{
          const t=b.addTrack('audio',name,after);
          for(const key of [...Object.keys(CutBoard.bus()),'threshold','ratio','mute','solo']){
            if(base[key]!=null)t[key]=base[key]
          }
          if(j)t.db=db<=-60?-60:Math.max(-60,(t.db||0)+db);
          t.stemBus=j?'bed':'voice';t.stemSource=c.track;after=t.id;
          return t
        });
        lanes.set(c.track,tracks)
      }
      const token=CutBoard.id();
      c.link||=CutBoard.id();
      for(let j=0;j<2;j++){
        const q={...CutBoard.clone(c),track:tracks[j].id,id:CutBoard.id(),off:0,asset:pairs[i][j],
          name:(j?'背景':'人声')+' · '+c.name,stemPart:j?'bed':'voice',stemSet:token,enabled:true};
        delete q.sourceLength;
        b.items.push(q);
        if(!j)voices.push(q.id)
      }
      c.stemPart='raw';c.stemSet=token;c.enabled=false
    }
    const trigger=b.doc.trigger||'a1';
    if(lanes.has(trigger)&&b.sorted(trigger).every(c=>c.enabled===false))b.doc.trigger=lanes.get(trigger)[0].id;
    b.validate();return voices
  }
  return {row,candidates,group,toggle,preflight,install,enableSelection}
})();
if(typeof module!=='undefined')module.exports=StemEdit;

