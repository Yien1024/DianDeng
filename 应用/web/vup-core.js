'use strict';
// Geometry and placement only. Eye coordinates are relative to the actual video, never the dialog.
const VupCore=(()=>{
  const anchors={cheeks:[320,0,.28],darklines:[270,-.45,-.62],sprout:[200,0,-1.55],
    ears:[186,0,-1.31],halo:[186,0,-1.28],tears:[274,0,.63],dizzy:[270,0,0],heart:[232,-1.1,-.7]};
  const limit=(x,a,b)=>Math.max(a,Math.min(b,x)),rnd=x=>Math.round(x*1000)/1000;
  const full=m=>m?.group==='转场'||m?.id==='focus';
  function initial(m,eyes,ratio=16/9){
    let p={x:m.x,y:m.y,scale:m.scale,rotate:0,fit:full(m)?'fill':'contain',opacity:100};
    if(!anchors[m.id]||!Array.isArray(eyes)||eyes.length!==2||eyes.some(q=>![q?.x,q?.y].every(v=>Number.isFinite(v)&&v>=0&&v<=1)))return p;
    let [a,b]=eyes.slice().sort((l,r)=>l.x-r.x),dx=(b.x-a.x)*ratio,dy=b.y-a.y;
    if(dx<.019||Math.abs(dy)>dx)return p;
    const [spacing,u,v]=anchors[m.id];
    const x=(a.x+b.x)*.5+(dx*u-dy*v)/ratio,y=(a.y+b.y)*.5+(dy*u+dx*v);
    // "contain" scales against the limiting axis. Match both the editor and final render.
    return {...p,x:rnd(limit((x-.5)*100,-50,50)),y:rnd(limit((y-.5)*100,-50,50)),
      rotate:rnd(Math.atan2(dy,dx)*180/Math.PI),
      scale:rnd(limit(Math.hypot(dx,dy)*Math.max(m.w/ratio,m.h)*100/spacing,3,150))};
  }
  function box(m,p,ratio){
    const w=m.w/m.h;
    const s=p.scale/100*(p.fit==='fill'?Math.max(1,ratio/w):Math.min(1,ratio/w));
    return {width:100*s*w/ratio,height:100*s,left:p.x+50,top:p.y+50,rotate:p.rotate}
  }
  function nearest(at,cuts,max){
    let best=null;
    for(const t of cuts)if(Math.abs(t-at)<=max&&(best==null||Math.abs(t-at)<Math.abs(best-at)))best=t;
    return best
  }
  function cuts(b){
    const lane=b.track('v1')||b.lanes('video').at(-1);
    if(!lane||lane.mute)return [];
    const items=b.sorted(lane.id).filter(x=>x.enabled!==false);
    return items.slice(1).filter((x,i)=>x.start===b.end(items[i])).map(x=>x.start)
  }
  // Use the same plan in the one-clip editor and the integer-frame timeline.
  function plan(assets,fps,at,total,transition,cuts=[],maxSnap=1){
    if(!assets.length||!Number.isFinite(fps)||fps<=0)throw Error('素材不可用。');
    const len=assets.map(m=>Math.max(1,Math.round(m.duration*fps)));
    const bound=total>0?total:Math.max(0,at)+Math.max(...len);
    at=limit(Math.round(at),0,bound);
    const cut=transition?nearest(at,cuts,maxSnap*fps):null;
    const mid=transition?Math.round(len[0]/2):0,hit=cut??at;
    let start=hit-mid,off=0;
    // A transition at a boundary still hits its opaque frame on that boundary.
    if(start<0){off=-start;start=0}
    if(start>=bound-Math.max(1,Math.round(.055*fps))&&cut==null)start=Math.max(0,bound-len[0]);
    const rows=assets.map((m,i)=>{
      const sound=m.kind==='audio'&&transition;
      const s=sound?Math.min(bound-1,Math.max(0,hit)):start,skip=sound?0:off;
      return {m,start:s,len:Math.min(bound-s,len[i]-skip),off:skip/fps}
    });
    if(rows.some(q=>q.len<=0))throw Error('可用时长太短，请把播放头向前移动一点。');
    return {rows,cut,view:limit(transition?hit:start+Math.round(Math.min(.28*fps,len[0]/3)),start,start+rows[0].len-1)}
  }
  function add(b,plan,p){
    const out=[];
    for(const q of plan.rows){
      const {m,start,len,off}=q,sound=m.kind==='audio',kind=sound?'audio':'video';
      const rows=b.lanes(kind),base=rows.findIndex(t=>t.id==='v1');
      const available=rows.filter((t,i)=>!t.lock&&!t.mute&&
        (sound?t.id==='a3'||t.vupLane:(base<0?i<rows.length-1:i<base)&&(t.id==='v2'||t.vupLane)));
      let lane=available.find(t=>!b.sorted(t.id).some(x=>x.start<start+len&&b.end(x)>start));
      if(!lane){lane=b.addTrack(kind,sound?'梗音效':'切片动效');lane.vupLane=true}
      const c=CutBoard.item(lane.id,start,len,m.id,m.name,{...(sound?{db:-4}:p),off});
      b.items.push(c);out.push(c)
    }
    return out
  }
  return {initial,box,full,nearest,cuts,plan,add}
})();
if(typeof module!=='undefined')module.exports=VupCore;
