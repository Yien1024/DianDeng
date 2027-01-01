'use strict';
// A single high-DPI canvas keeps a three-hour timeline cheap to resize. Each
// pixel column represents a source interval, with a separate scale per track.
function scanChart(graph,duration,clock,seek){
  const canvas=document.getElementById('scChart'),box=canvas.parentElement;
  const tip=document.getElementById('scHover'),cursor=document.getElementById('scCursor');
  const colors={chat:'#7fcfaf',audio:'#82a9d2',motion:'#c6b2dd',time:'#777983'};
  const lanes=graph.tracks.length?graph.tracks:[{id:'time',name:'定位'}];
  const names={chat:'count',audio:'volume',motion:'change'};
  const legend=document.getElementById('scLegend'),info=document.getElementById('scScale');
  legend.innerHTML=lanes.map(x=>'<span style="color:'+colors[x.id]+'">'+x.name+'</span>').join('');
  info.innerHTML=lanes.map(x=>'<span>'+({audio:'音量强弱',motion:'画面变化',chat:graph.messages+' 条',time:'点图补看'})[x.id]+'</span>').join('');
  const group=box.closest('.scLine');
  group.style.setProperty('--scLanes',lanes.length);
  let bins=[],width=0;
  const draw=()=>{
    if(!canvas.isConnected)return;
    const rect=canvas.getBoundingClientRect(),s=window.devicePixelRatio||1;
    if(!rect.width||!rect.height)return;
    width=rect.width;canvas.width=Math.round(width*s);canvas.height=Math.round(rect.height*s);
    const g=canvas.getContext('2d'),height=canvas.height/lanes.length;
    bins=graph.bins(Math.max(1,Math.floor(width)));
    const maxChat=Math.max(1,...bins.map(x=>x.count));
    lanes.forEach((lane,j)=>{
      const bottom=Math.round((j+1)*height-1.5*s);
      g.fillStyle='#1a1b1f';g.fillRect(0,j*height,canvas.width,height-s);
      g.fillStyle=colors[lane.id];
      for(let i=0;i<bins.length;i++){
        const v=bins[i][names[lane.id]]||0;
        const ratio=lane.id==='chat'?Math.log(1+v)/Math.log(1+maxChat):
          lane.id==='audio'?Math.pow((.82*bins[i].average+.18*v)/100,1.4):v/100;
        if(!ratio)continue;
        const h=Math.max(1,Math.round((height-3*s)*ratio));
        const a=Math.round(i*canvas.width/bins.length),b=Math.round((i+1)*canvas.width/bins.length);
        g.fillRect(a,bottom-h,Math.max(1,b-a),h)
      }
      g.fillStyle='#ffffff16';g.fillRect(0,bottom,canvas.width,1)
    })
  };
  function describe(e){
    const rect=canvas.getBoundingClientRect();
    const ratio=Math.min(.999999,Math.max(0,(e.clientX-rect.left)/rect.width));
    const bin=bins[Math.floor(ratio*bins.length)];if(!bin)return;
    const track=lanes[Math.min(lanes.length-1,Math.max(0,Math.floor((e.clientY-rect.top)/rect.height*lanes.length)))];
    let t=bin.a;
    if(track.series){
      for(let i=bin.a+1;i<bin.b;i++)if(track.series[i]>track.series[t])t=i
    }else t=Math.min(duration-.001,ratio*duration);
    return {ratio,bin,t}
  }
  canvas.onpointermove=e=>{
    const found=describe(e);if(!found)return;
    const {bin,t,ratio}=found;
    const chunks=lanes.filter(x=>x.series).map(x=>x.id==='chat'?bin.count+' 条弹幕':x.name+'峰值 '+bin[names[x.id]]+'/100');
    tip.textContent=clock(t,true)+'　'+chunks.join('　')+'　·　点击补看';
    tip.hidden=false;
    tip.style.left=Math.max(0,Math.min(width-tip.offsetWidth,ratio*width-tip.offsetWidth/2))+'px';
    box.style.setProperty('--scPointer',ratio*100+'%');
    box.classList.add('scHovering')
  };
  function clear(){tip.hidden=true;box.classList.remove('scHovering')}
  canvas.onpointerleave=clear;
  canvas.onclick=e=>{const hit=describe(e);if(hit){clear();seek(hit.t)}};
  const resize=new ResizeObserver(draw);resize.observe(canvas);draw();
  return {
    at(t){cursor.hidden=false;cursor.style.left=Math.min(100,Math.max(0,100*t/duration))+'%'},
    close(){resize.disconnect()}
  }
}
