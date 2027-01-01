'use strict';
// Map a playhead to a stable proxy window. Editing an edge by a few frames
// should not require another large remux. The master and render plans never
// use these window boundaries.
const PreviewWindow=(()=>{
  function range(meta,t,row,compatible=false){
    const d=meta.duration,rate=(Number(meta.bytes)||0)/Math.max(1,d);
    const transcode=compatible||meta.video!=='h264'||!['yuv420p','yuvj420p'].includes(meta.format)||meta.width>4096;
    const step=transcode?16:Math.max(14,Math.min(64,Math.floor(55000000/Math.max(1,rate))));
    if(row&&row.b-row.a<=step&&row.b-row.a>=.46&&t>=row.a&&t<=row.b){
      return {a:row.a,b:row.b,windowed:true}
    }
    const at=Math.max(0,Math.min(t,d-.001));
    let a=Math.floor(at/step)*step;
    if(d-a<.5)a=Math.max(0,a-step);
    const b=d-a-step<.5?d:a+step;
    return {a,b,windowed:true}
  }
  return {range}
})();
if(typeof module!=='undefined'&&module.exports)module.exports=PreviewWindow;
