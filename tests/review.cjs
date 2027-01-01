'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const PreviewWindow=require('../应用/web/preview-window.js');

// Playback windows have stable keys under small changes to a proposed edge.
for(const rate of [125000,900000,3200000,11000000]){
  for(const video of ['h264','hevc']){
    const meta={width:2560,format:'yuv420p',video,duration:7904.123,bytes:7904*rate};
    const block={a:1720,b:2027};
    const a=PreviewWindow.range(meta,1876.2,block);
    const b=PreviewWindow.range(meta,1876.2,{a:block.a-4,b:block.b+7});
    assert.deepEqual(a,b);
    assert.ok(a.b-a.a<=64.5&&a.windowed);
    if(rate>=3000000)assert.ok(a.b-a.a<=19);
    let edge=0,n=0;
    while(edge<meta.duration-.001){
      const w=PreviewWindow.range(meta,edge,null);
      assert.ok(w.a<=edge&&w.b>=edge&&w.b>w.a);
      const next=Math.min(meta.duration,Math.ceil(w.b+4));
      assert.ok(next>edge&&++n<900);
      edge=next
    }
    for(const t of [0,1,17.25,meta.duration-.005,meta.duration]){
      const r=PreviewWindow.range(meta,t,null);
      assert.ok(r.a>=0&&r.a<=t&&t<=r.b&&r.b<=meta.duration&&r.b-r.a>=.45)
    }
  }
}
const rows=[{id:'p',a:20,b:60,t:45,members:['p','s']},{id:'t',a:76,b:117,t:92}];
const project={meta:{duration:200},markers:[...rows,{id:'s',t:30}],profiles:{
  rough20:{items:rows},tight20:{items:[{id:'p',a:25,b:51}]},tightAuto:{}},
  lines:[[23,25,'first'],[27,29,'other'],[100,110,'elsewhere']]};
const state={review:{added:{},excluded:{},adjust:{},base:'rough20'}};
const clips={p:{id:'p',edits:{0:'first version'},timing:{},inherited:{edits:{0:'first version'}}},
             s:{id:'s',edits:{1:'local'},extra:[{a:28,b:29,text:'extra'}]}};
const ctx={list:()=>[],$:()=>({}),project,state,currentScope:'rough20',
  profileItems:()=>rows,clipById:id=>clips[id],round:t=>Math.round(t*1000)/1000,clamp:(t,a,b)=>Math.min(b,Math.max(a,t))};
const source=fs.readFileSync(path.join(__dirname,'../应用/web/rough.js'),'utf8');
vm.runInNewContext(source+'\nthis.subject=Rough;',ctx);
const r=ctx.subject;
r.init(state.review);
assert.equal(r.style(),'story');
assert.equal(r.storage('rough20'),'story20');
assert.equal(r.storage('auto'),'storyAuto');
assert.equal(r.storage('fine10'),'fine_story20');
assert.equal(r.profile('rough20').items.length,2);
assert.equal(r.profile('rough20','tight').items.length,1);
assert.equal(r.constrain(rows[0],'b',91),76);
state.review.adjust.story20={t:{a:67,b:125}};
assert.equal(r.constrain(rows[0],'b',91),67);
assert.equal(r.constrain(rows[0],'a',-2),0);
assert.equal(r.constrain(rows[0],'a',47),45);
assert.equal(r.lamps(rows[0]).length,2);
assert.equal(r.lamps({...rows[0],a:32}).length,1);
state.review.transcript={edits:{0:'revised',1:'base',2:'outside'},timing:{0:[22,24]}};
const sub=r.subtitles(rows[0],clips.p);
assert.equal(sub.edits[0],'revised');
assert.equal(sub.edits[1],'local');
assert.equal(sub.edits[2],undefined);
assert.equal(sub.extra.length,1);
clips.p.edits[0]='local edit';
assert.equal(r.subtitles(rows[0],clips.p).edits[0],'local edit');
for(const old of [{adjust:{rough20:{p:{a:35,b:56}}}},{added:{auto:[{id:'a'}]}},{excluded:{rough30:['t']}},{fineFrom:'previous',base:'rough20'}]){
  r.init(old);assert.equal(old.roughStyle,'tight')
}
console.log('Preview windows, migration, independent rough edits, handles and chapter subtitles passed.');
