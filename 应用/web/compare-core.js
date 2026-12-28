'use strict';
// Build from the exact retained rows on the full source, never a subsection of it.
const WholeFilm=(()=>{
  function compare(duration,options,marks=[]){
    const max=Number(duration);
    if(!Number.isFinite(max)||max<=0)return [];
    return [30,20].map(minutes=>{
      const set=options['rough'+minutes],one=options['span'+minutes];
      const ok=row=>row&&Number.isFinite(row.a)&&Number.isFinite(row.b)&&row.a>=0&&row.b>row.a&&row.b<max+.06;
      const raw=set?.rows?.filter(ok)||[],rows=raw.filter(x=>x.kept!==false);
      const ms=Math.round(rows.reduce((total,x)=>total+x.b-x.a,0)*1000);
      const segment=ok(one)?one:null;
      const lights=segment?marks.filter(m=>Number.isFinite(m.t)&&m.t>=one.a&&m.t<one.b):[];
      return {minutes,rows,total:raw.length,ms,over:ms>minutes*60000,seconds:ms/1000,segment,lights};
    });
  }
  const duration=s=>{
    const sec=Math.max(0,Math.round(s));
    return [Math.floor(sec/60),sec%60].map(q=>String(q).padStart(2,'0')).join(':')
  };
  return {compare,duration};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=WholeFilm;
