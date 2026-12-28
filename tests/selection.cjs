'use strict';
const assert=require('node:assert/strict');
const film=require('../应用/web/compare-core.js');
const digest=require('../应用/web/digest-core.js');
const s={span20:{a:100,b:1300},span30:{a:50,b:1850},
 rough30:{rows:[{a:0,b:900},{a:1300,b:1980},{a:2300,b:2400,kept:false}]},
 rough20:{rows:[{a:50,b:600},{a:1541,b:2190.966}]}
};
let report=film.compare(7200,s,[{t:0},{t:75},{t:100},{t:1299.99},{t:1300},{t:1850},{t:7000}]);
assert.deepEqual(report.map(x=>[x.minutes,x.rows.length,x.total,x.lights.length,x.ms,x.over]),[[30,2,3,4,1580000,false],[20,2,2,2,1199966,false]]);
assert.equal(film.duration(report[1].seconds),'20:00');
assert.equal(film.duration(1664.544),'27:45');
assert.equal(film.compare(0,{}).length,0);
assert.equal(film.compare(110,{span30:{a:0,b:110}})[0].segment.b,110);
assert.equal(film.compare(110,{rough20:{rows:[{a:0,b:1},{a:-1,b:45},{a:20,b:18},{a:60,b:300}]}})[1].rows.length,1);
assert.equal(film.compare(2000,{rough20:{rows:[{a:0,b:1201}]}})[1].over,true);
let source={meta:{duration:900},markers:[
 {a:12,b:30,t:21,id:'a',kind:'互动',signals:['有问有答'],pts:8},
 {a:13,b:34,t:22,id:'b',kind:'互动',signals:['有问有答'],pts:7},
 {a:300,b:319,t:310,id:'c',kind:'画面变化',signals:['画面突变','弹幕密集'],pts:9},
 {a:499,b:537,t:510,id:'d',kind:'反转',signals:['前后反差'],pts:8}
],lines:[[19,21,'我来问一个问题'],[21,24,'请解释月食是怎么回事'],[508,510,'我还没有开始写'],[510,513,'就有人交上来了']]};
const before=JSON.stringify(source),d=digest.build(source);
assert.equal(d.all.length,4);
assert.equal(d.best.length,3);
assert.deepEqual(d.best.map(v=>v.why),['观众互动','画面突变','前后反差']);
assert.equal(d.best[1].reply,'');
assert.equal(d.best[1].hasText,false);
assert.equal(d.best[0].when,19);
assert.ok(digest.build(source,{transcript:{edits:{0:'再问一个问题'}}}).best[0].corrected);
assert.ok(digest.build({...source,lines:[]}).best.every(v=>!v.hasText));
assert.equal(digest.build({meta:{duration:300},markers:[]}).best.length,0);
assert.equal(JSON.stringify(source),before);
console.log('Selection, duration, source time, duplicate removal, silent events, transcript edits and empty projects passed.');
