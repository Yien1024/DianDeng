'use strict';
const mbColors={video:'#356897',audio:'#30785f',title:'#9c7547',fx:'#704984'};
const mbFmt=(f,fps)=>{f=Math.max(0,Math.round(f));return clock(Math.floor(f/fps),true)+':'+pad(f%fps)};
// A slow stream of video seeks must never sit in front of a dialogue waveform.
// One in-flight job per lane. Only keep queued work that is still on screen.
class RailMediaQueue {
  constructor(cache,notify,stop,limit=128){
    this.cache=cache;this.notify=notify;this.stop=stop;this.limit=limit;
    this.wanted=new Set();this.pending=new Map();this.current=null
  }
  begin(){this.wanted.clear()}
  need(key,run){
    this.wanted.add(key);
    if(!this.cache.has(key)&&!this.pending.has(key)&&this.current?.key!==key)
      this.pending.set(key,{key,run});
    return this.cache.get(key)
  }
  flush(){
    for(const key of this.pending.keys())if(!this.wanted.has(key))this.pending.delete(key);
    if(this.current&&!this.wanted.has(this.current.key))this.abort();
    if(this.cache.size>this.limit)for(const key of this.cache.keys()){
      if(this.cache.size<=this.limit)break;
      if(!this.wanted.has(key))this.cache.delete(key)
    }
    this.pump()
  }
  abort(){
    const task=this.current;this.current=null;
    if(task?.reqId)this.stop(task.reqId)
  }
  reset(){this.abort();this.cache.clear();this.pending.clear();this.wanted.clear()}
  async pump(){
    if(this.current)return;
    while(this.pending.size){
      const task=this.pending.values().next().value;
      this.current=task;this.pending.delete(task.key);
      let value=false;
      try{value=await task.run(task)}catch{}
      if(this.current!==task)return;
      this.current=null;
      this.cache.set(task.key,value);this.notify()
    }
  }
}
if(typeof module!=='undefined'&&module.exports)module.exports=RailMediaQueue;
class BoardRail{
  constructor(app){
    this.app=app;this.root=$('mSheet');this.s=$('mSurface');
    this.zoom=0;this.h=1;this.rows=[];this.pcm=new Map();this.tiles=new Map();
    const refresh=()=>this.refreshMedia();
    this.film=new RailMediaQueue(this.tiles,refresh,cancel,64);
    this.sound=new RailMediaQueue(this.pcm,refresh,cancel,128);
    this.icons=new RailMediaQueue(new Map(),refresh,cancel,128);
    this.loaders=[this.sound,this.film,this.icons];
    this.root.onscroll=()=>{
      if(this.paintTask)return;
      this.paintTask=requestAnimationFrame(()=>{this.paintTask=0;this.visible()})
    };
    this.root.addEventListener('wheel',e=>{
      if(e.ctrlKey||e.altKey){e.preventDefault();this.zoomTo(this.zoom-Math.sign(e.deltaY)*6,this.frame(e),e.clientX)}
      else if(e.shiftKey){e.preventDefault();this.root.scrollLeft+=e.deltaY}
    },{passive:false});
    this.root.onpointerdown=e=>this.down(e);
    this.root.onpointermove=e=>this.move(e);
    this.root.onpointerup=e=>this.up(e);
    this.root.onlostpointercapture=e=>{if(this.drag)this.up(e)};
    this.root.onpointercancel=e=>this.abort();
    this.root.ondblclick=e=>this.double(e);
    this.root.oncontextmenu=e=>this.context(e);
    this.root.ondragover=e=>this.over(e);
    this.root.ondragleave=e=>{if(!this.root.contains(e.relatedTarget))$('mGhost').hidden=true};
    this.root.ondrop=e=>this.drop(e)
  }
  get b(){return this.app.board}
  get fps(){return this.b.fps}
  get head(){return this.root.clientWidth<860?135:178}
  get view(){return Math.max(120,this.root.clientWidth-this.head-8)}
  x(f){return f*this.px}
  frame(e){
    return Math.max(0,Math.round((e.clientX-this.root.getBoundingClientRect().left-this.head+this.root.scrollLeft)/this.px))
  }
  trackAt(e){
    let y=e.clientY-this.root.getBoundingClientRect().top;
    if(y<28)return null;
    y+=this.root.scrollTop;
    return this.rows.find(row=>row.top<=y&&row.top+row.h>y)
  }
  fit(){this.zoom=0;this.root.scrollLeft=0;this.layout()}
  zoomTo(v,f=this.app.pos,x){
    const before=x!=null?x-this.root.getBoundingClientRect().left-this.head:clamp(f*this.px-this.root.scrollLeft,0,this.view);
    this.zoom=clamp(v,0,100);this.layout();
    this.root.scrollLeft=f*this.px-before;this.visible()
  }
  layout(){
    if(!this.app.active)return;
    const b=this.b,d=b.duration,span=Math.max(this.fps*3,d||this.fps*25);
    let min=this.view/(span*1.045);
    this.px=min*Math.pow(Math.max(1,Math.min(32,12000000/span)/min),this.zoom*.01);
    this.px=Math.max(.0001,this.px);
    let width=Math.max(this.view,Math.ceil(this.x(span)+Math.min(this.view*.12,this.x(span)*.042)));
    this.width=width;
    this.s.style.width=this.head+width+'px';
    this.s.style.setProperty('--mbHead',this.head+'px');
    let start=29,html='';
    this.rows=[];
    let natural=b.tracks.reduce((a,t)=>a+(t.collapsed?26:({title:34,fx:31,video:61,audio:51})[t.kind]),0);
    const factor=clamp((this.root.clientHeight-36)/natural,.78,1.34)*this.h;
    let fitSpace=this.root.clientHeight-37;
    for(let t of b.tracks){
      let h=t.collapsed?26:Math.max(t.kind==='video'||t.kind==='audio'?37:27,Math.round(({title:34,fx:31,video:61,audio:51})[t.kind]*factor));
      if(this.fitTracks){h=Math.max(21,Math.floor(fitSpace/(b.tracks.length-this.rows.length)));fitSpace-=h}
      let row={id:t.id,t,top:start,h};this.rows.push(row);start+=h;
      const icon=(cmd,label,i,on)=>'<button data-tr="'+cmd+'" title="'+label+'" class="mbTrBtn '+cmd+(on?' lit':'')+'">'+(i.length===1?i:ic(i))+'</button>';
      const ta=t.kind==='audio';
      html+='<div data-lane="'+t.id+'" class="mbBand '+t.kind+(t.lock?' locked':'')+(t.mute?' mutedBus':'')+(this.app.trackId===t.id?' aim':'')+'" style="height:'+h+'px;--track:'+this.color(t)+'">'+
        '<div class="mbTrack"><button data-tr="pick" title="选为目标轨道" class="mbBadge">'+b.num(t)+'</button>'+
        '<span class="mbTName" title="'+safe(t.name)+' · 双击改名，右键管理">'+safe(t.name)+'</span>'+
        icon('lock',t.lock?'解锁轨道':'锁定轨道',t.lock?'lock':'unlock',t.lock)+
        (ta?icon('solo','独奏 · 仅用于监听','S',t.solo):'')+icon('mute',ta?'静音 · 导出也生效':'停用或显示画面',ta?'M':t.mute?'noeye':'eye',t.mute)+
        icon('menu','轨道选项','more')+'</div></div>'
    }
    this.height=start;
    $('mLanes').innerHTML=html;
    $('mZoom').value=this.zoom;
    this.visible();
    this.headline()
  }
  color(t){return /^#[0-9a-f]{6}$/i.test(t.color||'')?t.color:mbColors[t.kind]}
  visible(){
    if(!this.app.active||!this.px)return;
    const off=this.root.scrollLeft;
    this.ruler(off);
    let labels=$('mLanes').children,shown=[],b=this.b;
    const first=(off-160)/this.px,last=(off+this.view+160)/this.px;
    let groups=new Map();
    for(let c of b.items)if(c.start<last&&b.end(c)>first){
      if(!groups.has(c.track))groups.set(c.track,[]);groups.get(c.track).push(c)
    }
    for(let [i,row] of this.rows.entries()){
      let lane=labels[i];if(!lane)continue;
      let bank=lane.querySelector('.mbCells');
      if(!bank){bank=document.createElement('div');bank.className='mbCells';lane.append(bank)}
      const t=b.track(row.id);if(!t)continue;
      let active=(groups.get(t.id)||[]).sort((a,b)=>a.start-b.start);
      let html='',prev;
      for(let c of active){
        const total=this.x(c.len),p=this.x(c.start),skip=Math.max(0,off-p-96);
        const w=Math.max(1,Math.min(total-skip,this.view+260));
        const left=p+skip,id=c.id,on=this.app.selected.has(id),type=t.kind;
        const visual=type==='video',audio=type==='audio';
        const label=type==='title'?c.text:c.name;
        const m=c.asset?this.app.source(c.asset):null,offline=c.asset&&(!m||m.offline);
        const glyph=c.link?ic('chain'):c.group?ic('group'):visual&&m?.kind==='image'?ic('image'):'';
        const color=/^#[0-9a-f]{6}$/i.test(c.colorTag||'')?c.colorTag:this.color(t);
        const speed=(c.rate||1)!==1?' · '+Math.round(c.rate*100)+'%':'';
        let fade=(side,len)=>{
          let start=side==='left'?0:total-this.x(len);
          return '<div data-fade="'+side+'" class="mbFade '+side+'" style="left:'+(start-skip)+'px;width:'+this.x(len)+'px"><b data-fade="'+side+'" title="'+(side==='left'?'拖动调整淡入':'拖动调整淡出')+'"></b></div>'
        };
        let touch=prev&&this.b.end(prev)>c.start?Math.min(prev.start+prev.len-c.start,c.len):0;
        const joined=prev&&this.b.end(prev)===c.start&&prev.asset===c.asset&&c.asset&&!c.still&&Math.abs(prev.off+prev.len*(prev.rate||1)/this.fps-(c.off||0))<.001;
        let namebar='<div class="mbName">'+(offline?ic('warn'):glyph)+'<span>'+safe(label||'字幕')+speed+'</span>'+
          (Object.values(c.anim||{}).some(x=>x.length)?ic('diamond',true):'')+(c.key?.enabled?ic('pipette'):'')+
          (c.grade&&Object.keys(c.grade).length?ic('grade'):'')+'</div>';
        html+='<div data-cell="'+id+'" class="mbCell '+type+(on?' current':'')+(c.enabled===false?' disabled':'')+(offline?' bad':'')+
          (w<44?' tiny':'')+(t.collapsed||row.h<35?' compact':'')+(joined?' through':'')+'" style="left:'+left+'px;width:'+w+'px;--c:'+color+'" title="'+safe((label||'')+' · '+mbFmt(c.start,b.fps)+'  /  '+(c.len/b.fps).toFixed(2)+' 秒')+'">'+
          (audio||visual?'<canvas></canvas>':'')+namebar+
          (touch?'<div class="mbDissolve" style="left:'+(-skip)+'px;width:'+this.x(touch)+'px"></div>':'')+
          (w>12?fade('left',c.fi||0)+fade('right',c.fo||0):'')+
          (skip<1&&w>7?'<div class="mbEdge l" data-edge="left"></div>':'')+
          (w+skip>=total-1&&w>7?'<div class="mbEdge r" data-edge="right"></div>':'')+
          (audio&&w>14&&!t.collapsed&&row.h>=35?'<div class="mbAmp" data-db title="拖动音量线，双击添加关键帧"></div>':'')+'</div>';
        if(audio||visual)shown.push({c,m,type,w,skip,total,on,h:row.h,compact:t.collapsed||row.h<35});
        prev=c
      }
      bank.innerHTML=html
    }
    const nodes=new Map(list('#mLanes [data-cell]').map(x=>[x.dataset.cell,x]));
    for(const q of this.loaders)q.begin();
    for(let v of shown){
      let node=nodes.get(v.c.id);if(node&&v.m&&!v.compact&&v.w>3)this.drawCell(node,v)
    }
    for(const q of this.loaders)q.flush();
    this.headline()
  }
  ruler(off){
    const canvas=$('mRuler'),w=this.view+8,h=29;
    canvas.style.left=this.head+off+'px';canvas.style.width=w+'px';
    const d=devicePixelRatio;canvas.width=Math.ceil(w*d);canvas.height=Math.ceil(h*d);
    const g=canvas.getContext('2d');g.scale(d,d);
    const step=[1,2,5,10,15,30,60,90,150,300,450,600,900,1800,3600,5400,9000,18000,36000,72000,108000,216000,432000].find(x=>x*this.px>96)||432000;
    g.fillStyle='#222328';g.fillRect(0,0,w,h);
    const doc=this.b.doc;
    let sel=this.app.range(true);
    if(sel){
      const x=this.x(sel[0])-off,width=this.x(sel[1]-sel[0]);
      g.fillStyle='#64798d8f';g.fillRect(x,0,width,h);
      g.fillStyle='#e1e9fb';g.fillRect(x,0,1,h);g.fillRect(x+width-1,0,1,h)
    }
    let minor=[10,5,3,2,1].find(k=>step%k===0&&step*this.px/k>=8);
    g.font='10px Consolas';g.textAlign='left';
    for(let n=Math.max(0,Math.floor(off/(step*this.px))*step);n<=(off+w+1)/this.px;n+=step/minor){
      let x=Math.round(this.x(n)-off),main=n%step===0;
      g.fillStyle=main?'#979ba7':'#696b74';g.fillRect(x,main?18:24,1,main?10:4);
      if(main){g.fillStyle='#c6c7cf';g.fillText(mbFmt(n,this.fps),x+3,13)}
    }
    for(let m of doc.markers){
      let x=this.x(m.f)-off;if(x< -10||x>w+10)continue;
      g.fillStyle=m.color||'#ffc454';g.beginPath();g.moveTo(x-5,15);g.lineTo(x+5,15);g.lineTo(x+5,23);g.lineTo(x,28);g.lineTo(x-5,23);g.closePath();g.fill()
    }
    $('mRulerTitle').textContent=mbFmt(this.app.pos,this.fps)
  }
  headline(){
    if(!this.px)return;
    const x=this.x(this.app.pos),pos=x-this.root.scrollLeft;
    let line=$('mNeedle');line.hidden=pos<0||pos>this.view+6;line.style.left=Math.round(this.head+x)+'px';
    line.style.top=this.root.scrollTop+'px';line.style.height=this.root.clientHeight+'px';
    $('mRulerTitle').textContent=mbFmt(this.app.pos,this.fps);
    if(this.app.player.playing&&!this.drag&&(pos<0||pos>this.view-6))this.root.scrollLeft=Math.max(0,x-this.view*.18);
    const select=$('mRegion'),range=this.app.range();
    select.hidden=!range;
    if(range){select.style.left=this.head+this.x(range[0])+'px';select.style.width=this.x(range[1]-range[0])+'px';select.style.height=Math.max(this.height-29,this.root.clientHeight-29)+'px'}
  }
  reveal(f=this.app.pos,center=false){
    let v=this.x(f)-this.root.scrollLeft;
    if(center||v<0||v>this.view)this.root.scrollLeft=this.x(f)-this.view*.4;
    this.visible()
  }
  ensureTrack(id){
    let row=this.rows.find(x=>x.id===id);if(!row)return;
    if(row.top<this.root.scrollTop+29)this.root.scrollTop=row.top-29;
    else if(row.top+row.h>this.root.scrollTop+this.root.clientHeight-6)this.root.scrollTop=row.top+row.h-this.root.clientHeight+8
  }
  resetMedia(){
    clearTimeout(this.queueTimer);this.queueTimer=0;
    for(const q of this.loaders)q.reset()
  }
  refreshMedia(){
    if(this.queueTimer)return;
    this.queueTimer=setTimeout(()=>{
      this.queueTimer=0;
      if(this.app.active&&!this.drag)this.visible()
    },130)
  }
  image(key,url){
    return this.icons.need(key,async()=>{
      const img=new Image();img.src=url;await img.decode();return {img,n:1}
    })
  }
  art(c,m,w,skip,total){
    if(!c.freeze&&(m.kind==='image'||m.alpha||c.still||c.len/this.fps<.5))return m.thumb?this.image(m.thumb,Library.urls(m.thumb)):null;
    const owner=this.b.doc.owner;
    const tiny=total<102||c.freeze,len=c.len*c.rate/this.fps;
    const visible=Math.min(len,len*w/total),bucket=Math.max(10,2**Math.ceil(Math.log2(Math.max(1,visible/4))));
    const off=tiny?(c.freeze?c.off:c.off+len*.5):Math.floor(c.off+Math.floor(len*skip/total/bucket)*bucket);
    const seconds=tiny ? .05:Math.min(Math.ceil(len+c.off-off)+1,Math.ceil(visible+bucket*2)+1);
    // Quantize by screen width, so a narrow chapter doesn't decode 24 frames at full resolution.
    const budget=tiny?1:[3,5,8,12,16,24].find(n=>n*42>=w*seconds/Math.max(.01,visible))||24;
    const key=[m.hash||owner,c.asset,off,seconds,budget].join('/');
    const tile=this.film.need(key,async task=>{
      const req=request('boardFilm',{owner,asset:c.asset,off,seconds,budget});task.reqId=req.reqId;
      const f=await req;
      const img=new Image();img.src=media(f.file);await img.decode();return {...f,img}
    });
    if(tile)return tile;
    if(m.thumb)return this.image(m.thumb,Library.urls(m.thumb));
    if(c.asset==='@main'&&!c.freeze){
      const a=c.off+len*skip/total,b=a+visible,mid=(a+b)/2;
      let item;
      for(const mark of this.app.ctx.posters||[])if(mark.t>=a&&mark.t<=b&&(!item||Math.abs(mid-mark.t)<Math.abs(mid-item.t)))item=mark;
      if(item)return this.image(item.image,media(item.image))
    }
    return null
  }
  samples(c,m,w,skip,total){
    const owner=this.b.doc.owner,len=c.len*c.rate/this.fps,visible=Math.min(len,len*w/total);
    const bucket=Math.max(15,2**Math.ceil(Math.log2(Math.max(1,visible/4))));
    const off=Math.floor(c.loop?0:c.off+Math.floor(len*skip/total/bucket)*bucket);
    const seconds=c.loop?m.duration:Math.min(Math.ceil(len+c.off-off)+1,Math.ceil(visible+bucket*2)+1);
    if(c.asset==='@main'&&this.app.ctx.wave?.length&&this.px*this.fps<24)return {base:0,hz:10,values:this.app.ctx.wave};
    let key=[owner,m.hash,c.asset,off,seconds].join('/');
    const data=this.sound.need(key,task=>{
      const req=request('boardPeaks',{owner,asset:c.asset,off,seconds});task.reqId=req.reqId;return req
    });
    return data||(c.asset==='@main'&&this.app.ctx.wave?.length?{base:0,hz:10,values:this.app.ctx.wave}:null)
  }
  drawCell(node,v){
    let {c,m,type,w,skip,total,on,h}=v;
    if(!m||m.offline)return;
    const canvas=node.querySelector('canvas'),d=devicePixelRatio;
    h=Math.max(8,h-21);
    canvas.style.height=h+'px';canvas.width=Math.ceil(w*d);canvas.height=Math.ceil(h*d);
    const g=canvas.getContext('2d');g.scale(d,d);
    let startAt=f=>{let time=c.off+(c.freeze?0:f*c.rate/this.fps);return c.loop&&m.duration?time%m.duration:time};
    if(type==='video'){
      let art=this.art(c,m,w,skip,total);
      if(art?.img){
        let {img,n}=art;
        let tw=img.naturalWidth/n,th=img.naturalHeight;
        let width=Math.min(115,Math.max(23,h*Math.min(2.6,tw/th)));
        g.globalAlpha=.93;
        for(let i=-(skip%width);i<w;i+=width){
          const frame=(i+skip+width/2)/this.px,at=startAt(frame);
          let which=n>1?clamp(Math.floor((at-art.off)*n/art.seconds),0,n-1):0;
          g.drawImage(img,which*tw,0,tw,th,i,0,width+.3,h)
        }
      }
      return
    }
    const wave=this.samples(c,m,w,skip,total);
    if(wave?.values?.length){
      const level=wave.values;
      g.fillStyle=on?'#c2f4d9':'#96dbbf';g.globalAlpha=.88;
      for(let i=0;i<w;i++){
        let f=(skip+i)/this.px,t=startAt(f);
        let a=Math.max(0,Math.floor((t-wave.base)*wave.hz)),span=Math.min(128,Math.max(1,Math.ceil(wave.hz*c.rate/(this.px*this.fps))));
        let peak=0;for(let j=a;j<Math.min(a+span,level.length);j++)peak=Math.max(peak,level[j]);
        let height=Math.min(h,Math.max(1,(peak/100)**.86*h*1.24*mbDb(CutBoard.value(c,'db',f)*.56)*Math.sqrt(mbEnvelope(c,f))));
        g.fillRect(i,(h-height)*.5,1,height)
      }
    }
    const line=node.querySelector('.mbAmp'),y=db=>clamp((12-db)/48,.04,.965)*h;
    const value=CutBoard.value(c,'db',0);
    if(line)line.style.top=(y(value)+16)+'px';
    g.strokeStyle='#f4f3d4';g.lineWidth=1.1;g.globalAlpha=1;g.beginPath();
    g.moveTo(0,y(CutBoard.value(c,'db',skip/this.px)));
    let dots=[];
    for(let p of c.anim?.db||[]){
      let x=p.f*this.px-skip;if(x<0||x>w)continue;
      g.lineTo(x,y(p.v));dots.push([x,y(p.v),p.f])
    }
    g.lineTo(w,y(CutBoard.value(c,'db',(skip+w)/this.px)));g.stroke();
    for(let [x,v,f] of dots){
      let b=document.createElement('b');b.className='mbKnot';b.style.left=x+'px';b.style.top=v+16+'px';b.dataset.point=f;b.title='拖动音量关键帧 · 双击移除';node.append(b)
    }
  }
  hit(e){return this.b.at(e.target.closest('[data-cell]')?.dataset.cell)}
  package(e){
    const kinds=e.dataTransfer?.types||[];
    return kinds.includes('application/x-diandeng')||kinds.includes('application/x-cutrow')
  }
  over(e){
    if(!this.package(e))return;
    e.preventDefault();e.stopPropagation();
    let t=this.trackAt(e),f=this.frame(e),g=$('mGhost');
    if(!t)return;
    if(this.app.snap&&this.b.duration)f=this.b.snap(f,[],Math.floor(7/this.px),[this.app.pos]);
    g.hidden=false;g.style.top=t.top+'px';g.style.height=t.h+'px';g.style.left=this.head+this.x(f)+'px';
    g.textContent=this.b.num(t.t)+'   '+mbFmt(f,this.fps)
  }
  drop(e){
    if(!this.package(e))return;
    e.preventDefault();e.stopPropagation();$('mGhost').hidden=true;
    let row=this.trackAt(e),at=this.frame(e);
    if(this.app.snap&&this.b.duration)at=this.b.snap(at,[],Math.floor(7/this.px),[this.app.pos]);
    let id=e.dataTransfer.getData('application/x-diandeng'),hot=e.dataTransfer.getData('application/x-cutrow');
    Library.endDrag();
    if(hot){this.app.addShot(hot,at);return}
    if(id)this.app.insert(id,at,row?.id,false,e.shiftKey?'insert':'over')
  }
  context(e){
    e.preventDefault();
    let c=this.hit(e),lane=this.trackAt(e),f=this.frame(e);
    if(c){
      if(!this.app.selected.has(c.id))this.app.select([c.id],c.id,!e.altKey&&this.b.links);
      this.app.menu('clip',e.clientX,e.clientY,c.id);return
    }
    if(e.target.closest('.mbTrack')){this.app.menu('track',e.clientX,e.clientY,e.target.closest('[data-lane]').dataset.lane);return}
    if(e.target.id==='mRuler'){
      let m=this.b.markers.find(q=>Math.abs(q.f-f)*this.px<=7);
      if(m){this.app.marker(m);return}
    }
    this.app.player.seek(f);this.app.menu('blank',e.clientX,e.clientY,lane?.id)
  }
  double(e){
    const t=e.target.closest('.mbTName');
    if(t)this.app.track('rename',t.closest('[data-lane]').dataset.lane);
    if(e.target.id==='mRuler')this.app.marker(this.b.markers.find(q=>Math.abs(q.f-this.frame(e))*this.px<=8));
  }
  cue(e){
    const f=this.frame(e),m=this.b.markers.find(q=>Math.abs(q.f-f)*this.px<=6);
    return e.target.id==='mRuler'&&m?m.f:Math.min(this.b.duration,f)
  }
  down(e){
    if(e.button!==0||this.drag)return;
    const app=this.app,b=this.b;
    let top=e.target.closest('[data-tr]'),lane=e.target.closest('[data-lane]')?.dataset.lane;
    if(top){app.track(top.dataset.tr,lane,e);return}
    if(e.target.closest('.mbTrack')){
      if(!e.target.classList.contains('mbTName'))app.track('pick',lane);
      return
    }
    if(e.target.id==='mRulerTitle'){app.goTime();return}
    let f=this.cue(e),c=this.hit(e),isRuler=e.target.id==='mRuler';
    let mode='seek',side=e.target.dataset.edge;
    if(!isRuler&&app.tool==='range')mode='range';
    else if(!isRuler&&c){
      let hitId=c.id;
      if(app.tool==='blade'){
        app.select([hitId],hitId,b.links&&!e.altKey);app.player.seek(f);app.split(e.shiftKey);return
      }
      const added=b.expand([hitId],b.links&&!e.altKey).map(q=>q.id);
      if(e.ctrlKey||e.shiftKey&&!side){
        let next=new Set(app.selected),on=next.has(hitId);
        for(let id of added)if(on)next.delete(id);else next.add(id);
        app.select([...next],on?[...next].at(-1):hitId,false);return
      }
      if(!app.selected.has(hitId)||e.altKey||side)app.select(added,hitId,false);
      else {app.focus=hitId;app.trackId=c.track;app.targetBus=false;app.controls.show()}
      if(e.target.dataset.fade)mode='fade';
      else if(e.target.hasAttribute('data-point'))mode='point';
      else if(e.target.hasAttribute('data-db'))mode='db';
      else if(side)mode='trim';
      else if(app.tool==='slip'||app.tool==='slide')mode=app.tool;
      else if(app.tool==='roll'){
        mode='trim';side=f-c.start<(c.len/2)?'left':'right'
      }else mode='move';
      const now=performance.now();
      if(this.lastClick&&this.lastClick.id===hitId&&this.lastClick.mode===mode&&now-this.lastClick.at<360&&Math.abs(this.lastClick.x-e.clientX)<5){
        this.lastClick=null;
        if(mode==='point'||mode==='db'){
          let p=mode==='point'?+e.target.dataset.point:clamp(f-c.start,0,c.len-1);
          app.change(()=>{b.requireOpen([c]);CutBoard.point(c,'db',p,CutBoard.value(c,'db',p),mode==='point')});
        }else if(mode==='trim')app.stitch();
        else if(b.kind(c)==='title')app.editText(c);
        else app.track('inspector',c.track);
        return
      }
      this.lastClick={at:now,x:e.clientX,mode,id:hitId};
      try{b.requireOpen(app.items)}catch(err){app.status(err.message,true);return}
    }else if(!isRuler){
      if(e.shiftKey)mode='marquee';
      else {app.select([],null,false);if(lane)app.trackId=lane}
    }
    app.pause();e.preventDefault();
    this.root.setPointerCapture?.(e.pointerId);
    const start=app.snapShot();
    this.drag={pointer:e.pointerId,mode,start,side:side||e.target.dataset.fade,x:e.clientX,y:e.clientY,origin:f,
        frame:this.frame(e),c:c?.id,point:Number(e.target.dataset.point),roll:app.tool==='roll',ripple:e.shiftKey||app.ripple,
        moved:false,initial:app.pos,track:lane};
    if(['seek','range'].includes(mode)){
      if(mode==='range'){app.rangeHead=f;app.rangeTail=f;app.selected.clear();app.focus=null}
      app.player.seek(f);this.ruler(this.root.scrollLeft)
    }
  }
  move(e){
    const g=this.drag,app=this.app,b=this.b;
    if(!g){
      if(e.target.id==='mRuler'){
        let q=b.markers.find(m=>Math.abs(m.f-this.frame(e))*this.px<6);
        $('mRuler').title=q?q.name+' · 双击编辑':'拖动定位 · 双击添加标记'
      }
      return
    }
    if(g.pointer!==e.pointerId)return;
    const f=this.frame(e),dx=e.clientX-g.x,dy=e.clientY-g.y;
    if(!g.moved&&Math.abs(dx)+Math.abs(dy)<3)return;
    g.moved=true;
    if(g.mode==='seek'||g.mode==='range'){
      app.player.seek(f);
      if(g.mode==='range'){app.rangeTail=app.pos;this.ruler(this.root.scrollLeft);this.headline()}
      return
    }
    if(g.mode==='marquee'){
      const rec=this.root.getBoundingClientRect();
      const x=Math.min(g.origin,f),r=Math.max(g.origin,f);
      const lanes=this.rows.filter(t=>t.top+t.h>Math.min(g.y,e.clientY)-rec.top+this.root.scrollTop&&t.top<Math.max(g.y,e.clientY)-rec.top+this.root.scrollTop).map(t=>t.id);
      const ids=b.items.filter(c=>lanes.includes(c.track)&&!b.track(c.track).lock&&c.start<r&&b.end(c)>x).map(c=>c.id);
      const z=$('mMarquee');z.hidden=false;
      Object.assign(z.style,{left:this.head+this.x(x)+'px',width:this.x(r-x)+'px',top:Math.min(g.y,e.clientY)-rec.top+this.root.scrollTop+'px',height:Math.abs(dy)+'px'});
      app.select(ids,ids.at(-1),b.links);return
    }
    b.doc=copy(g.start.doc);
    let c=b.at(g.c);if(!c)return;
    let items=app.items;const locked=b.track(c.track).lock;
    if(locked)return;
    let delta=Math.round(dx/this.px);
    const snap=value=>app.snap&&!e.altKey?b.snap(value,items.map(v=>v.id),Math.floor(7/this.px),[g.initial]):value;
    try{
      if(g.mode==='move'){
        const row=this.trackAt(e);
        const left=snap(c.start+delta),right=snap(b.end(c)+delta);
        let d0=left-c.start,d1=right-b.end(c);
        delta=(d0!==delta&&d1!==delta)?(Math.abs(d0-delta)<Math.abs(d1-delta)?d0:d1):d0===delta?d1:d0;
        b.move(items,delta,row&&row.t.kind===b.kind(c)?b.track(row.id):null,c);
        app.trackId=c.track;
        app.status('移动至 '+mbFmt(c.start,b.fps)+'　'+b.num(b.track(c.track)))
      }else if(g.mode==='trim'){
        let edge=g.side==='left'?c.start:b.end(c);
        let trim=[c,...items.filter(x=>x!==c&&x.link&&x.link===c.link)];
        b.trim(trim,g.side,snap(edge+delta)-edge,g.roll,g.ripple);
        app.pos=Math.max(0,(g.side==='left'?c.start:b.end(c)-1));
        app.status('时长 '+mbFmt(c.len,b.fps)+'　素材入点 '+c.off.toFixed(3)+' 秒')
      }else if(g.mode==='slide'){
        let n=b.slide(c,snap(c.start+delta)-c.start,items.length>1&&b.links);
        app.pos=c.start;app.status('滑动 '+(n>0?'+':'')+n+' 帧　·　相邻剪点跟随')
      }else if(g.mode==='slip'){
        b.slip(items,delta);app.status('滑移到素材 '+c.off.toFixed(3)+' 秒')
      }else if(g.mode==='fade'){
        if(g.side==='left')CutBoard.fade(c,'fi',clamp(c.fi+delta,0,c.len-c.fo));
        else CutBoard.fade(c,'fo',clamp(c.fo-delta,0,c.len-c.fi));
        app.status('淡入 '+(c.fi/b.fps).toFixed(2)+' 秒　淡出 '+(c.fo/b.fps).toFixed(2)+' 秒')
      }else if(g.mode==='db'||g.mode==='point'){
        let point=g.mode==='point',row=this.rows.find(t=>t.id===c.track);
        const v=Math.round(clamp((point?CutBoard.value(c,'db',g.point):c.db||0)-dy*48/Math.max(14,row.h-21),-60,18)*10)/10;
        if(point){
          let list=c.anim.db,i=list.findIndex(p=>p.f===g.point),p=list[i];
          p.v=v;p.f=clamp(g.point+delta,(list[i-1]?.f??-1)+1,(list[i+1]?.f??c.len)-1);
        }else{
          let drift=v-(c.db||0);c.db=v;
          for(let p of c.anim?.db||[])p.v=clamp(round(p.v+drift),-60,18)
        }
        app.status('片段音量 '+v.toFixed(1)+' dB')
      }
      b.validate();
      this.visible();app.controls.sync();app.player.request()
    }catch(err){
      b.doc=copy(g.start.doc);app.status(err.message,true)
    }
  }
  abort(){
    let d=this.drag;if(!d)return;
    this.drag=null;$('mMarquee').hidden=true;
    this.app.revert(d.start);this.app.render()
  }
  up(e){
    let g=this.drag;if(!g||g.pointer!==e.pointerId)return;
    this.drag=null;$('mMarquee').hidden=true;
    if(g.moved&&!['seek','range','marquee'].includes(g.mode))this.app.commit(g.start);
    else if(!g.moved&&g.c&&g.mode==='move'&&!e.ctrlKey){
      this.app.player.seek(g.origin);this.app.controls.sync()
    }else if(g.mode==='range'){
      this.app.controls.show();this.app.buttons();this.visible()
    }
  }
}
