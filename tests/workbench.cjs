'use strict';
// No external files or recording data. Exercise the same scheduling and edit code as WebView2.
const assert=require('node:assert/strict');
globalThis.crypto??=require('node:crypto').webcrypto;
const Model=globalThis.CutBoard=require('../应用/web/multi-model.js');
const D=require('../应用/web/digest-core.js');
const S=require('../应用/web/scan-core.js');
const FX=require('../应用/web/vup-core.js');
const stems=require('../应用/web/stem-edit.js');
const fs=require('node:fs'),path=require('node:path');
const close=(a,b,eps=.005)=>assert.ok(Math.abs(a-b)<=eps,[a,b].join(' vs '));
function simulated(duration,times){
  const markers=times.map((t,i)=>({t,id:'n'+i,a:Math.max(0,t-12),b:Math.min(duration,t+12),
    title:'时刻 '+i,kind:'反应',pts:1+(i*23)%13,signals:i%2?['画面变化','声音升高']:['弹幕增加']}));
  const lines=times.map((t,i)=>[Math.max(0,t-1),Math.min(duration,t+2),'这是第 '+i+' 个话题吗？']);
  return {meta:{duration},markers,lines,quiet:[]}
}
function screen(p,rev={}){
  const before=JSON.stringify(p),d=D.build(p,rev),s=S.build(p,d,rev);
  assert.equal(JSON.stringify(p),before);
  assert.ok(s.seconds<=1200&&s.seconds<=p.meta.duration+.001);
  assert.ok(s.plan.length<=60);
  assert.equal(s.rows.reduce((n,q)=>n+q.members.length,0),p.markers.length);
  let end=0;
  for(const q of s.rows){
    assert.ok(q.a>=end&&q.b>q.a&&q.b<=p.meta.duration+.001,JSON.stringify([end,q.a,q.b]));
    for(const m of q.lights)assert.ok(q.a<=m.t+.001&&q.b+.001>=m.t,JSON.stringify([m.t,q.a,q.b]));
    end=q.b
  }
  const restored=S.contexts(s.plan,p,[],rev);
  end=0;
  for(const r of restored){
    assert.ok(r.a+.001>=end&&r.b>r.a&&r.b<=p.meta.duration+.001&&r.b-r.a<=360);
    end=r.b
  }
  for(const q of s.plan)assert.ok(restored.some(c=>c.a<=q.a+.001&&c.b>=q.b-.001));
  return s
}
{
  const p=simulated(10800,Array.from({length:48},(_,i)=>18+i*228));
  const deck=screen(p);
  assert.equal(deck.count,48);
  assert.ok(deck.seconds>=1100&&deck.plan.at(-1).t>10600);
  const r=screen(p,{transcript:{edits:{2:'是新的回答'},timing:{2:[471,473]}}});
  assert.ok(r.rows[2].captions.some(c=>c.s==='是新的回答'&&c.a===471000));
  assert.equal(S.label(r.rows[2],p,[],{[r.rows[2].id]:'手动命名'}),'手动命名');
  const alt=simulated(10800,Array.from({length:121},(_,i)=>i*89+1));
  const ds=screen(alt);assert.equal(ds.plan.length,60);assert.equal(ds.rows.length,121);
  for(let t=0;t<10800;t+=1800)assert.ok(ds.plan.some(c=>t<=c.t&&c.t<t+1800));
  const q=simulated(3600,[2,9,52,1760,3599]);q.lines=[];
  const v=screen(q);assert.equal(v.rows.length,4);assert.equal(v.count,5);
  const p2=simulated(800,[200,248,600]);
  const c=S.contexts(screen(p2).plan,p2,[{a:121,b:307,title:'一个故事'}]);
  assert.equal(c.length,2);assert.deepEqual([c[0].a,c[0].b],[121,307]);assert.equal(c[0].members.length,2);
  assert.equal(screen(simulated(50,[])).seconds,0);
  let seed=17;
  function roll(){seed=seed*48271%2147483647;return seed/2147483647}
  for(let n=1;n<61;n++){
    const t=200+n*176;
    screen(simulated(t,Array.from({length:2*n},()=>Math.floor(roll()*t))))
  }
}
{
  const web=path.resolve(__dirname,'../应用/web');
  const catalog=(file,name)=>JSON.parse(fs.readFileSync(path.join(web,file),'utf8').split('const '+name+'=')[1].trim().slice(0,-1));
  const a=catalog('reactions/catalog.js','ClipPack'),s=catalog('catalog.js','LocalCues');
  assert.equal(new Set(a.map(m=>m.id)).size,28);assert.equal(s.length,18);
  for(const m of a){
    for(const ext of ['.webm','.webp'])assert.ok(fs.statSync(path.join(web,'reactions',m.id+ext)).size>100);
    assert.ok(s.some(v=>v.name===m.sfx))
  }
  for(const cue of s)assert.equal(fs.readFileSync(path.join(web,'sfx',cue.name+'.wav')).subarray(0,4).toString(),'RIFF');
  const eyes=[{x:.42,y:.48},{x:.56,y:.52}],m=a.find(x=>x.id==='dizzy');
  for(const ratio of [16/9,4/3,1,9/16]){
    const p=FX.initial(m,eyes,ratio),box=FX.box(m,p,ratio);
    assert.deepEqual(FX.initial(m,eyes.slice().reverse(),ratio),p);
    close(box.left,49);close(box.top,50);
    const span=box.width/100*ratio*270/m.w;
    close(span*Math.cos(box.rotate*Math.PI/180),.14*ratio);
    close(span*Math.sin(box.rotate*Math.PI/180),.04)
  }
  const v={id:'a'.repeat(20),duration:.8,kind:'video',name:'转场'};
  const sound={id:'b'.repeat(20),duration:1.3,kind:'audio',name:'音效'};
  const b=new Model(Model.fresh());
  b.items.push(Model.item('v1',0,100,'@main'),Model.item('v1',100,80,'@main'));
  const tr=FX.plan([v,sound],30,93,b.duration,true,FX.cuts(b));
  assert.equal(tr.cut,100);assert.equal(tr.rows[0].start,88);
  const items=FX.add(b,tr,FX.initial(a.at(-1)));
  assert.deepEqual(items.map(q=>q.track),['v2','a3']);assert.equal(items[1].start,100);
  const next=FX.add(b,tr,FX.initial(a.at(-1)));
  assert.ok(next[0].track!=='v2'&&next[0].track!=='v1'&&next[1].track!=='a3'&&next[1].track!=='a1');
  b.validate();
  assert.equal(b.duration,180);
  assert.equal(FX.plan([v],60,0,300,true,[]).rows[0].off,.4);
  assert.equal(FX.plan([v],30,179,180,false).rows[0].start,156);
  assert.equal(FX.plan([v],30,30,180,true,[100]).cut,null)
}
{
  const b=new Model(Model.fresh()),link=Model.id();
  const raw=Model.item('a1',0,300,'@main','原声',{link,off:10,db:-3,fi:6,fo:5});
  const video=Model.item('v1',0,300,'@main','画面',{link,off:10});
  b.items.push(video,raw);
  assert.deepEqual(stems.candidates(b,[video]),[raw]);
  b.track('a1').lock=true;assert.throws(()=>stems.preflight(b,[raw]));b.track('a1').lock=false;
  assert.throws(()=>stems.install(b,[raw],[['bad']],-12));assert.equal(b.items.length,2);
  const ids=stems.install(b,[raw],[['1'.repeat(20),'2'.repeat(20)]],-12);
  const set=stems.group(b,video),vo=b.at(ids[0]),bg=set.find(x=>x.stemPart==='bed');
  assert.equal(set.length,3);assert.equal(raw.enabled,false);assert.equal(vo.db,-3);assert.equal(vo.fi,6);
  assert.equal(vo.off,0);assert.equal(b.track(bg.track).db,-12);assert.equal(b.doc.trigger,vo.track);
  assert.equal(stems.toggle(b,video),raw);
  assert.deepEqual([raw.enabled,vo.enabled,bg.enabled],[true,false,false]);
  stems.enableSelection(b,[vo]);assert.deepEqual([raw.enabled,vo.enabled,bg.enabled],[false,true,false]);
  const all=[video,...set];stems.enableSelection(b,all);assert.ok(all.every(q=>!q.enabled));
  stems.enableSelection(b,all);assert.deepEqual(all.map(q=>q.enabled),[true,false,true,false]);
  b.track(vo.track).lock=true;assert.throws(()=>stems.enableSelection(b,[raw]));
  assert.equal(raw.enabled,false);b.track(vo.track).lock=false;
  stems.enableSelection(b,[raw]);assert.deepEqual([raw.enabled,vo.enabled,bg.enabled],[true,false,false]);
  stems.toggle(b,raw);
  b.split(147,all.map(c=>c.id));assert.equal(stems.group(b,b.sorted('v1')[0]).length,3);
  const right=b.sorted('v1')[1],group=stems.group(b,right);
  assert.equal(group.length,3);stems.toggle(b,right);
  assert.deepEqual(b.sorted('a1').map(x=>x.enabled),[false,true]);
  const duplicate=Model.remap(Model.clone(group));
  assert.notEqual(duplicate[0].stemSet,group[0].stemSet);assert.equal(duplicate[1].stemSet,duplicate[0].stemSet);
  const moved=group.find(q=>q.stemPart==='bed');moved.start++;assert.throws(()=>stems.toggle(b,right));
  b.validate()
}
{
  const deck=screen(simulated(10800,[32.455,607.321,3899.455]));
  const ref='2a'.repeat(12),token='DD-SCAN-1/'+ref+'/K32455,S607321';
  const flags={[deck.rows[1].id]:'keep'};
  const result=S.feedback('点灯 · 速看选段\r\n'+token+'\r\n\r\n章节与选择',ref,deck.rows,flags);
  assert.deepEqual(result.map(s=>[s.flag,s.conflict]),[['keep',false],['skip',true]]);
  assert.deepEqual(flags,{[deck.rows[1].id]:'keep'});
  for(const bad of [token+',S32455',token+',K9',token+'\n'+token,token+'!',token.replace(ref,'3a'.repeat(12)),
      token.replace('K32455','K0032455'),token.replace('S607321','X607321'),'z'.repeat(20001)])
    assert.throws(()=>S.feedback(bad,ref,deck.rows,flags));
}
// A slow or cancelled filmstrip may not stall, overwrite or duplicate the waveform requests.
async function previewQueues(){
  const Queue=require('../应用/web/multi-rail.js');
  const film=new Map(),sound=new Map(),stopped=[];
  const picture=new Queue(film,()=>{},x=>stopped.push(x),2);
  const voice=new Queue(sound,()=>{},x=>stopped.push(x));
  let complete,obsolete=0,repeats=0;
  picture.begin();
  picture.need('long',task=>new Promise(done=>{task.reqId='first';complete=done}));
  picture.need('old',()=>++obsolete);picture.flush();
  voice.begin();
  voice.need(0,()=>++repeats);voice.need(0,()=>++repeats);voice.need(1,()=>++repeats);
  voice.flush();
  await new Promise(done=>setImmediate(done));
  assert.equal(sound.size,2);assert.equal(repeats,2);assert.equal(film.size,0);
  picture.begin();picture.need('recent',()=>8);picture.flush();
  complete(10);
  await new Promise(done=>setImmediate(done));
  assert.equal(obsolete,0);assert.deepEqual([...film],[['recent',8]]);
  assert.deepEqual(stopped,['first']);
  picture.begin();picture.need('next',task=>new Promise(done=>{task.reqId='second';complete=done}));
  picture.flush();picture.reset();complete(11);
  await new Promise(done=>setImmediate(done));
  assert.equal(film.size,0);assert.deepEqual(stopped,['first','second']);
}
previewQueues().then(()=>console.log('OK • full-source screening, context recovery, VUP motion, dialogue editing, preview queues'))
  .catch(err=>{console.error(err);process.exitCode=1});
