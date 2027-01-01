'use strict';
// Local fixtures only. Neither the test nor the search index needs a user profile.
const assert=require('node:assert/strict');
const D=require('../应用/web/digest-core.js');
const S=require('../应用/web/scan-core.js');
const F=require('../应用/web/scan-find.js');
const build=(p,rev={})=>{
  const deck=S.build(p,D.build(p,rev),rev);
  return [deck,F.index(p,deck)]
};
const p={
  meta:{duration:10800},quiet:[],
  markers:[{id:'n1',a:302,b:345,t:320,title:'灯光',pts:6,signals:['画面变化']}],
  lines:[[0,1,'开头'],[318,319,'灯光'],[319,322,'灯光还是太暗了。'],[920,922,'这是上一句'],
    [922,925,'小小的　上，舰！🌱'],[925.5,928,'原来是这样'],[3501,3504,'该上剑了'],[3505,3506,'上剑'],
    [4400,4401,'这两句'],[4406,4407,'不能相连'],[5000,5002,'偏差的文字'],[9555,9558,'我要'],
    [9558.25,9560,'玩游戏。'],[10798.75,10800,'到最后了']],
  wave:[],picture:{energy:[]},
  chatBins:[[151,9,3],[8070,10,8],[8071,12,5],[10799,1,1]]
};
const rev={transcript:{edits:{10:'补全了测试。'},timing:{10:[5050,5052]}}};
const [deck,f]=build(p,rev);
const original=JSON.stringify(deck);
assert.equal(f.search('灯光',deck.rows)[0].row,deck.plan[0]);
assert.equal(f.search('灯光',deck.rows,true).length,0);
const hits=f.search('上舰｜上剑',deck.rows,true);
assert.equal(hits.length,2);
assert.deepEqual(hits[0].parts,['小小的　','上，舰','！🌱']);
assert.equal(hits[0].prev,'这是上一句');
assert.equal(hits[0].next,'原来是这样');
assert.equal(f.search('这两句不能',deck.rows).length,0);
assert.equal(f.search('我要玩',deck.rows)[0].parts[1],'我要 玩');
assert.equal(f.search('偏差',deck.rows).length,0);
assert.equal(f.search('补全',deck.rows)[0].t,5050.18);
assert.equal(f.search('！',deck.rows).length,0);
assert.equal(f.search('103:22',deck.rows)[0].t,6202);
assert.equal(f.search('02：59：59.999',deck.rows)[0].t,10799.999);
assert.equal(F.timecode('01:63:02'),null);
assert.equal(F.timecode('1:30.2'),90.2);
assert.equal(f.search('03:00:00',deck.rows).length,0);
assert.equal(f.search('00:00',deck.rows)[0].row.a,0);
assert.equal(f.search('到最后',deck.rows)[0].row.b,10800);
assert.deepEqual(f.graph.tracks.map(x=>x.id),['chat']);
assert.equal(f.graph.messages,32);
assert.equal(f.graph.bins(852).reduce((n,b)=>n+b.count,0),32);
assert.equal(f.graph.sample(8070,2).words,13);
assert.ok(f.overlooked(deck.rows).some(x=>x.t>=8070&&x.t<=8071));
assert.ok(f.overlooked(deck.rows).every(x=>!x.row.planned));
const find=hits[0].row;
assert.equal(find.b-find.a,27);
const saved=f.recover([922180,922180,-1,null,1.4,'100',320000,10800000]);
assert.deepEqual(saved,[find]);
assert.equal(f.search('上舰',deck.rows.concat(saved))[0].row,saved[0]);
const delivered=S.raw(find,p.markers);
assert.equal(delivered.a,delivered.origin);
assert.ok(!('captions' in delivered));
const withContext=S.contexts([find,f.hit(937)],p,[],rev);
assert.ok(withContext.length===1&&withContext[0].found);
assert.ok(withContext[0].a<find.a&&withContext[0].b>find.b);
const ref='abcdef1234567890abcdef12';
const incoming=S.feedback('DD-SCAN-1/'+ref+'/K922180',ref,deck.rows.concat(saved));
assert.equal(incoming[0].row.id,'find-922180');
assert.throws(()=>S.feedback('DD-SCAN-1/'+ref+'/K922180',ref,deck.rows));
assert.equal(JSON.stringify(deck),original,'search must not change the planned screening');
const [empty,quiet]=build({meta:{duration:3},markers:[],lines:[],wave:[],quiet:[]});
assert.equal(empty.plan.length,0);
assert.equal(quiet.overlooked([]).length,0);
assert.equal(quiet.graph.tracks.length,0);
assert.equal(quiet.hit(.1).b,3);
const wave=new Array(1200).fill(0);wave.fill(98,880,892);
const energy=new Array(120).fill(0);energy[11]=99;
const graph=F.activity({meta:{duration:120},wave,picture:{energy},chatBins:[[0,-1,1],[170,30,0],null]});
assert.deepEqual(graph.tracks.map(x=>x.id),['audio','motion']);
assert.equal(graph.sample(88).volume,98);
assert.equal(graph.sample(11).change,99);
assert.equal(graph.messages,0);
console.log('Full-source lookup, activity tracks, review feedback and preserved context passed');
