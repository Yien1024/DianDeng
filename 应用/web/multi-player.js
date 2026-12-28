'use strict';
const mbDb=db=>db<=-60?0:Math.pow(10,db/20);
const mbLevel=x=>x<.001?-60:20*Math.log10(x);
function mbEnvelope(c,f){return CutBoard.envelope(c,f)}
function mbWindow(c){
  const left=clamp(c.left||0,0,90)/100,top=clamp(c.top||0,0,90)/100;
  let w=1-left-clamp((c.right||0)/100,0,.95-left),h=1-top-clamp((c.bottom||0)/100,0,.95-top);
  return [c.flipX?left+w:left,c.flipY?top+h:top,c.flipX?-w:w,c.flipY?-h:h]
}
function mbBox(c,f,m,aspect){
  const win=mbWindow(c),ratio=m.width*Math.abs(win[2])/Math.max(1,m.height*Math.abs(win[3]));
  let w=1,h=1;
  if(c.fit!=='stretch'){
    if((ratio>=aspect)!==(c.fit==='fill'))h=aspect/ratio;else w=ratio/aspect
  }
  const z=Math.min(CutBoard.value(c,'scale',f,100)*.01,4/w,4/h,3);
  return {w:w*z,h:h*z,x:.5+CutBoard.value(c,'x',f)*.01,y:.5+CutBoard.value(c,'y',f)*.01,r:(c.rotate||0)*Math.PI/180,alpha:CutBoard.value(c,'opacity',f,100)*.01*mbEnvelope(c,f),aspect}
}
class BoardSound{
  constructor(){this.context=null;this.strips=new Map();this.peaks={};this.mute=false;this.failed=false}
  async wake(){
    if(this.failed)return;
    try{
      if(!this.context){
        const ctx=this.context=new AudioContext({latencyHint:'interactive'});
        this.sink=ctx.createGain();this.sink.connect(ctx.destination);
        this.sink.gain.value=this.mute?0:1;
        this.bus=this.strip('$main',this.sink)
      }
      if(this.context.state==='suspended')await this.context.resume()
    }catch{this.failed=true;toast('音频设备未就绪，使用基础试听。可通过成片预览核对混音。',true)}
  }
  adjust(p,v,fast=.008){
    if(!Number.isFinite(v))return;
    if(p._mb===v)return;
    p._mb=v;
    p.setTargetAtTime(v,this.context.currentTime,fast)
  }
  balance(src){
    let x=this.context,split=x.createChannelSplitter(2),join=x.createChannelMerger(2);
    let matrix=[1,0,0,1].map((v,i)=>{
      let tap=x.createGain();tap.gain.value=v;
      split.connect(tap,i%2);tap.connect(join,0,i<2?0:1);return tap
    });
    src.channelCountMode='explicit';src.channelCount=2;src.connect(split);

    return {matrix,out:join}
  }
  pan(pair,v,channels){
    const key=v+':'+channels;if(pair.applied===key)return;
    const fresh=pair.applied==null;pair.applied=key;
    CutBoard.balance(v,channels).forEach((g,i)=>{
      let p=pair.matrix[i].gain;
      if(fresh){p.value=g;p._mb=g}else this.adjust(p,g)
    })
  }
  strip(id,next){
    let x=this.context,entry=x.createGain(),g=x.createGain(),duck=x.createGain();
    const filter=(type,hz,q)=>{let o=x.createBiquadFilter();o.type=type;o.frequency.value=hz;o.Q.value=q;return o};
    let hp=filter('highpass',20,.707),lo=filter('lowshelf',180,.707),mid=filter('peaking',1200,1),hi=filter('highshelf',6200,.707);
    let compressor=x.createDynamicsCompressor(),limit=x.createDynamicsCompressor();
    compressor.attack.value=.010;compressor.release.value=.18;compressor.knee.value=9;
    limit.threshold.value=-.3;limit.ratio.value=20;limit.attack.value=.001;limit.release.value=.065;limit.knee.value=0;
    let tail=x.createGain(),bal=this.balance(tail),meter=x.createAnalyser();
    meter.fftSize=2048;meter.smoothingTimeConstant=.45;
    lo.connect(mid);mid.connect(hi);bal.out.connect(g);g.connect(duck);meter.connect(next);
    const nodes={entry,hp,lo,mid,hi,compressor,tail,bal,g,duck,meter,limit,buf:new Float32Array(meter.fftSize),route:'',peak:0};
    this.strips.set(id,nodes);return nodes
  }
  config(s,t,master=false,enabled=true){
    const hp=t.hp||0,limit=master&&t.limit!==false,signature=[!!hp,!!t.compress,!!limit].join();
    if(signature!==s.route){
      for(let node of [s.entry,s.hp,s.hi,s.compressor,s.duck,s.limit])node.disconnect();
      if(hp){s.entry.connect(s.hp);s.hp.connect(s.lo)}else s.entry.connect(s.lo);
      if(t.compress){s.hi.connect(s.compressor);s.compressor.connect(s.tail)}else s.hi.connect(s.tail);
      if(limit){s.duck.connect(s.limit);s.limit.connect(s.meter)}else s.duck.connect(s.meter);
      s.route=signature
    }
    this.adjust(s.hp.frequency,hp||20);for(let k of ['lo','mid','hi'])this.adjust(s[k].gain,t[k]||0);
    this.adjust(s.compressor.threshold,t.threshold??-18);
    this.adjust(s.compressor.ratio,t.ratio||3);
    this.pan(s.bal,t.pan||0,t.channels);this.adjust(s.g.gain,enabled?mbDb(t.db||0):0)
  }
  sync(board){
    if(!this.context||this.failed)return;
    this.config(this.bus,board.doc.master,true);
    this.adjust(this.sink.gain,this.mute?0:1);
    for(let t of board.lanes('audio')){
      let row=this.strips.get(t.id)||this.strip(t.id,this.bus.entry);
      this.config(row,t,false,board.audible(t))
    }
    for(let [id,s] of this.strips)if(id!=='$main'&&!board.track(id)){s.meter.disconnect();this.strips.delete(id)}
  }
  connect(node,c,k,volume){
    const el=node.el,s=this.strips.get(c.track);
    if(!s||this.failed||node.native){
      el.volume=clamp(volume,0,1);el.muted=this.mute||!volume;return
    }
    try{
      if(!node.source){
        node.source=this.context.createMediaElementSource(el);
        node.g=this.context.createGain();node.g.gain.value=volume;
        node.source.connect(node.g);node.bal=this.balance(node.g)
      }
      if(node.pipe!==s){
        node.bal.out.disconnect();node.bal.out.connect(s.entry);node.pipe=s
      }
      this.pan(node.bal,c.pan||0,c.channels);this.adjust(node.g.gain,volume,.003);
      el.volume=1;el.muted=false
    }catch{node.native=true;el.muted=this.mute||!volume;el.volume=clamp(volume,0,1)}
  }
  poll(board){
    let peak=0;
    for(let [id,s] of this.strips){
      s.meter.getFloatTimeDomainData(s.buf);
      let level=0,square=0;
      for(let i=0;i<s.buf.length;i++){let x=s.buf[i];level=Math.max(level,Math.abs(x));square+=x*x}
      s.peak=Math.max(s.peak*.87,level);this.peaks[id]=mbLevel(s.peak);
      if(id===(board.doc.trigger||'a1'))peak=Math.sqrt(square/s.buf.length)
    }
    const value=peak>.04?Math.pow(.04/peak,.8):1;
    for(let t of board.lanes('audio')){
      let s=this.strips.get(t.id);if(!s)continue;
      let v=t.duck&&t.id!==(board.doc.trigger||'a1')?value:1;
      this.adjust(s.duck.gain,v,v<1?.016:.21)
    }
  }
  clear(){
    this.peaks={};
    if(this.context){this.context.close().catch(()=>{});this.context=null;this.strips.clear();this.bus=null}
  }
}
class BoardPlayer{
  constructor(app){
    this.app=app;this.sound=new BoardSound();this.playing=false;this.loop=false;this.nodes=new Map();this.grades=new Map();
    this.pending=new Map();this.notices=new Set();this.canvas=$('mCanvas');this.renderer=null;this.token=0;this.shown=0;this.ready=false;
    this.last=0;this.animation=0;this.buffering=false;this.textSig='';this.shuttle=1;
    this.canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.fallback()});
    this.handler=()=>{this.animation=0;this.paint()}
  }
  get board(){return this.app.board}
  get f(){return this.app.pos}
  warn(k,msg){if(this.notices.has(k))return;this.notices.add(k);toast(msg,true,4400)}
  fallback(){
    if(this.renderer?.cpu)return;
    let other=this.canvas.cloneNode(false);
    this.canvas.replaceWith(other);this.canvas=other;
    this.renderer=createSoftware(other);this.request()
  }
  request(){if(!this.animation&&this.app.active)this.animation=requestAnimationFrame(this.handler)}
  pause(repaint=true){
    this.playing=false;this.last=0;this.fraction=0;this.shuttle=1;
    for(let n of this.nodes.values())n.el?.pause?.();
    if($('mPlay'))$('mPlay').innerHTML=ic('play');
    if(repaint)this.request()
  }
  async play(speed=1){
    if(!this.board.duration)return;
    const doc=this.board.doc,dir=Math.sign(speed);
    let a=this.loop?doc.in??0:0,b=this.loop?doc.out??this.board.duration:this.board.duration;
    b=clamp(b,a+1,this.board.duration);
    if(dir>0&&(this.f>=b-1||this.f<a))this.app.pos=a;
    if(dir<0&&(this.f<=a||this.f>=b))this.app.pos=Math.max(0,b-1);
    this.shuttle=speed;this.playing=true;this.last=0;this.fraction=0;$('mPlay').innerHTML=ic('pause');
    await this.sound.wake();if(!this.app.active||!this.playing)return;
    this.sound.sync(this.board);this.request()
  }
  toggle(){if(this.playing)this.pause();else this.play()}
  seek(f,stop=true){
    if(stop)this.pause(false);
    this.app.pos=clamp(Math.round(f),0,this.board.duration);
    this.app.clock();this.request()
  }
  remove(key){
    let n=this.nodes.get(key);if(!n)return;
    this.nodes.delete(key);
    if(n.el){
      n.el.pause?.();n.el.removeAttribute('src');n.el.load?.();n.el.remove();
      n.source?.disconnect();n.bal?.out.disconnect()
    }
    this.renderer?.discard(key)
  }
  reset(all=false){
    this.pause(false);this.token++;
    for(let key of [...this.nodes.keys()])this.remove(key);
    for(let e of this.grades.values()){clearTimeout(e.timer);if(e.p)cancel(e.p.reqId)}
    for(let e of this.pending.values())cancel(e.reqId);
    this.pending.clear();this.grades.clear();this.notices.clear();this.renderer?.clearTables();
    this.textSig='';this.ready=false;this.buffering=false;
    $('mText').replaceChildren();$('mLoader').hidden=true;
    if(all)this.sound.clear();
    cancelAnimationFrame(this.animation);this.animation=0
  }
  resource(c,m,point,compatible=false){
    if(m.kind==='image'||m.proxy&&m.seconds>=m.duration-.005){
      return Promise.resolve({url:Library.urls(m.proxy),base:0,seconds:m.seconds||0})
    }
    const data={asset:c.asset,owner:this.board.doc.owner,at:point,compatible};
    let id=[c.asset,Math.floor(point/36),compatible].join(':');
    if(!this.pending.has(id)){
      let p=request('boardWindow',data);
      this.pending.set(id,p);
      p.finally(()=>{if(this.pending.get(id)===p)this.pending.delete(id)}).catch(()=>{})
    }
    return this.pending.get(id).then(v=>({...v,url:v.cache?media(v.file):Library.urls(v.file)}))
  }
  prepare(id,node,c,m,at,compat=false){
    let tick=++node.req;
    node.loading=true;node.failed=false;
    this.resource(c,m,at,compat).then(p=>{
      if(this.nodes.get(id)!==node||tick!==node.req)return;
      let el=node.el;
      if(!el){
        el=document.createElement(m.kind==='image'?'img':node.audio?'audio':'video');
        el.crossOrigin='anonymous';el.preload='auto';el.playsInline=true;el.muted=true;
        el.onloadeddata=el.onseeked=el.onload=el.onloadedmetadata=()=>this.request();
        $('mMedia').append(el);node.el=el
      }
      el.onerror=()=>{
        if(!el.hasAttribute('src')||this.nodes.get(id)!==node)return;
        if(p.original&&!compat){this.prepare(id,node,c,m,at,true);return}
        node.failed=true;this.warn(id,'无法打开预览，请检查「'+m.name+'」');this.request()
      };
      node.loading=false;node.base=p.base;node.end=p.base+p.seconds;
      if(el.src!==p.url){el.pause?.();el.src=p.url;el.load?.()}
      this.request()
    }).catch(e=>{
      if(this.nodes.get(id)!==node||tick!==node.req)return;
      node.failed=true;node.loading=false;if(!e.cancel)this.warn(id,e.message);this.request()
    })
  }
  grade(c){
    if(!c.key?.enabled&&!Object.keys(c.grade||{}).length)return null;
    let sig=JSON.stringify([c.grade,c.key]);
    let g=this.grades.get(c.id);
    if(!g||g.sig!==sig){
      clearTimeout(g?.timer);if(g?.p)cancel(g.p.reqId);
      g={sig,version:g?.version||0,data:g?.data};this.grades.set(c.id,g);
      g.timer=setTimeout(()=>{
        let p=g.p=request('grade',{grade:c.grade||{},key:c.key||{}});
        p.then(res=>{
          if(this.grades.get(c.id)!==g)return;
          g.version++;g.data=Uint8Array.from(atob(res.rgb),v=>v.charCodeAt(0));g.p=null;this.request()
        }).catch(e=>{if(!e.cancel){g.failed=true;this.warn(c.id+'grade',e.message);this.request()}})
      },20)
    }
    if(!g.data&&!g.failed)this.buffering=true;
    return g.data?{...g,id:c.id}:null
  }
  sync(c,f,t,keep){
    let local=f-c.start,active=local>=0&&local<c.len;
    if(!active&&(local>=0||local< -this.board.fps*1.15))return;
    const m=this.app.source(c.asset);
    if(!m||m.offline){
      if(active){this.warn(c.asset,'素材离线，请重新链接「'+c.name+'」');this.missing=true}
      return
    }
    let at=(c.off||0)+(c.freeze?0:Math.max(0,local)*(c.rate||1)/this.board.fps);
    if(c.loop&&m.duration)at%=m.duration;
    if(m.duration)at=Math.min(at,Math.max(0,m.duration-.012));
    const id=c.id, audio=t.kind==='audio';
    keep.add(id);
    let node=this.nodes.get(id);
    if(node&&(node.asset!==c.asset||node.stamp!==m.hash||node.audio!==audio)){this.remove(id);node=null}
    if(!node){
      node={base:0,end:0,asset:c.asset,audio,stamp:m.hash,req:0};
      this.nodes.set(id,node);this.prepare(id,node,c,m,at)
    }
    if(node.failed)return;
    if(!node.loading&&m.duration&&(at<node.base-.006||at>=node.end-.005&&node.end<m.duration-.025))this.prepare(id,node,c,m,at);
    if(node.loading){if(active)this.buffering=true;node.el?.pause?.();return}
    if(active&&this.playing&&!c.freeze&&m.duration>node.end+.025&&node.end-at<5*(c.rate||1)&&node.warmed!==node.end&&
      (c.loop||c.off+c.len*(c.rate||1)/this.board.fps>=node.end)){
      node.warmed=node.end;this.resource(c,m,node.end+.01).catch(()=>{})
    }
    const el=node.el;
    if(m.kind==='image'){
      if(!el.complete||!el.naturalWidth){if(active)this.buffering=true;return}
    }else{
      const need=Math.max(0,Math.min((el.duration||node.end-node.base)-.02,at-node.base));
      const play=active&&this.playing&&this.shuttle>0&&!this.hold&&!c.freeze;
      const drift=Math.abs(el.currentTime-need);
      if((!play||!active)&&!el.paused)el.pause();
      const tolerance=play&&!el.paused ? .085 : this.shuttle<0 ? .025 : .009;
      if(el.readyState>=1&&!el.seeking&&drift>tolerance){
        try{el.currentTime=need}catch{}
      }
      if(el.readyState<2||el.seeking){
        if(active&&(!play||el.paused||drift>.15))this.buffering=true;
        return
      }
      if(audio){
        let g=mbDb(CutBoard.value(c,'db',local))*mbEnvelope(c,local);
        this.sound.connect(node,c,local,this.board.audible(t)?g:0)
      }else el.muted=true;
      if(play){
        let rate=clamp((c.rate||1)*this.shuttle,.25,8);
        if(el.playbackRate!==rate)el.playbackRate=rate;
        if(el.paused&&!node.running){
          node.running=true;
          el.play().catch(e=>{if(e.name!=='AbortError')this.warn('play'+id,'请点击播放键启用声音和画面')}).finally(()=>node.running=false)
        }
      }
    }
    if(active&&!audio){
      const win=mbWindow(c);
      const v={el,id,packed:!!m.alpha&&m.kind==='video',geo:mbBox(c,local,m,this.app.aspect),key:c.key,grade:this.grade(c),window:win};
      if(this.app.pick===id)return {...v,key:null,grade:null,geo:{...v.geo,alpha:1}};
      return v
    }
  }
  title(c,f){
    const txt=document.createElement('div');txt.textContent=c.text||'';
    const w=$('mScreen').clientWidth,h=$('mScreen').clientHeight,s=Math.min(w,h)*(c.size||7.5)*.01*.90;
    txt.dataset.title=c.id;txt.className='mbCaption';
    Object.assign(txt.style,{left:50+(c.x||0)+'%',top:50+(c.y??39)+'%',fontSize:s+'px',fontWeight:c.bold===false?'400':'700',
       color:c.color||'#fff',opacity:mbEnvelope(c,f-c.start),background:c.box?(c.edge||'#14141b')+'cc':'transparent',
       webkitTextStroke:c.box?'0px':s*(c.stroke??6)*.02+'px '+(c.edge||'#14141b'),
       padding:c.box?'.13em .22em':'0',textShadow:c.box?'none':'0 '+s*(c.shadow??2)*.01+'px 1px #0009'});
    return txt
  }
  advance(stamp){
    if(!this.playing)return;
    const d=this.board.doc;
    let a=this.loop&&d.in!=null?d.in:0,b=this.loop&&d.out!=null?Math.min(d.out,this.board.duration):this.board.duration;
    if(b<=a){a=0;b=this.board.duration}
    if(this.last&&!this.hold){
      this.fraction+=Math.min(.15,(stamp-this.last)*.001)*this.board.fps*this.shuttle;
      let step=Math.trunc(this.fraction);this.fraction-=step;
      if(step){
        let f=this.app.pos+step;
        if(f>=b||f<a){
          if(this.loop)f=this.shuttle<0?b-1:a;
          else {f=this.shuttle<0?0:Math.max(0,b-1);this.pause(false)}
        }
        this.app.pos=f
      }
    }
    this.last=stamp;this.app.clock()
  }
  paint(){
    if(!this.app.active)return;
    let now=performance.now();
    this.hold=this.buffering;this.buffering=false;this.missing=false;
    this.advance(now);
    const f=Math.min(this.f,Math.max(0,this.board.duration-1)),fps=this.board.fps,keep=new Set();
    const bg=this.board.doc.background||'#000000';
    let scene={list:[],fx:[],duration:this.board.duration/fps,background:[1,3,5].map(i=>parseInt(bg.slice(i,i+2),16)/255),color:bg};
    let text=[];
    if(this.sound.context)this.sound.sync(this.board);
    const sets=new Map();
    for(let c of this.board.items){
      if(c.enabled===false||c.start>f+fps*1.15||c.start+c.len<=f)continue;
      if(!sets.has(c.track))sets.set(c.track,[]);sets.get(c.track).push(c)
    }
    for(let t of [...this.board.tracks].reverse()){
      if(t.kind!=='audio'&&t.mute)continue;
      for(let c of (sets.get(t.id)||[]).sort((a,b)=>a.start-b.start)){
        if(t.kind==='title'||t.kind==='fx'){
          if(f<c.start)continue;
          if(t.kind==='title')text.push(c);
          else scene.fx.push({...c,start:c.start/fps,length:c.len/fps});
          continue
        }
        let layer=this.sync(c,f,t,keep);if(layer)scene.list.push(layer)
      }
    }
    scene.fx=scene.fx.filter(l=>{
      if(l.effect!=='punch'||!l.primaryOnly)return true;
      const s=1/(1+(l.amount??24)/100);
      for(let layer of scene.list)if(this.board.at(layer.id)?.asset==='@main'){
        let [x,y,w,h]=layer.window;
        layer.window=[x+w*clamp((l.focus??50)/100-s*.5,0,1-s),y+h*(1-s)*.45,w*s,h*s]
      }
      return false
    });
    for(let [key,v] of this.nodes)if(!keep.has(key))this.remove(key);
    if(this.buffering&&this.playing)for(let v of this.nodes.values())v.el?.pause?.();
    if(this.buffering&&!this.waiting)this.waiting=now;
    if(!this.buffering)this.waiting=0;
    $('mLoader').hidden=!this.buffering||now-this.waiting<290;
    if(this.buffering&&now-this.waiting>45000&&this.playing){this.pause(false);this.warn('timeout','预览仍在准备，请检查素材或移到下一段')}
    this.ready=!this.buffering;this.scene=scene;
    if(this.app.pick){
      scene.list=scene.list.filter(v=>v.id===this.app.pick);text=[];scene.fx=[]
    }
    const scr=$('mScreen'),w=Math.max(240,Math.round(scr.clientWidth*devicePixelRatio));
    if(!this.renderer){
      try{this.renderer=MixMonitor.createRenderer(this.canvas)}catch{this.fallback()}
    }
    let width=Math.min(1440,w,Math.round(1080*this.app.aspect)),height=Math.max(2,Math.round(width/this.app.aspect));
    if(!this.buffering||scene.list.length||!this.shown){
      try{this.renderer.draw(width,height,scene,f/fps);this.shown=scene.list.length}
      catch(e){if(!this.renderer.cpu){this.fallback();return}this.warn('visual','图层预览暂时不可用，请用成片预览核对')}
      let next=JSON.stringify([scr.clientWidth,scr.clientHeight,text]);
      if(next!==this.textSig){
        this.textSig=next;$('mText').replaceChildren(...text.map(c=>this.title(c,f)))
      }else for(let child of $('mText').children){
        const c=this.board.at(child.dataset.title);if(c)child.style.opacity=mbEnvelope(c,f-c.start)
      }
    }
    $('mOffline').hidden=!this.missing;
    if(this.sound.context)this.sound.poll(this.board);
    this.app.monitor(scene,f);
    if(this.playing||this.buffering)this.request()
  }
  sample(e){
    let q=this.scene?.list.find(x=>x.id===this.app.pick);if(!q||!this.ready)return null;
    let rect=$('mScreen').getBoundingClientRect(),g=q.geo;
    let x=((e.clientX-rect.left)/rect.width-g.x)*g.aspect,y=(e.clientY-rect.top)/rect.height-g.y;
    let u=(Math.cos(g.r)*x+Math.sin(g.r)*y)/(g.w*g.aspect)+.5,v=(-Math.sin(g.r)*x+Math.cos(g.r)*y)/g.h+.5;
    if(u<0||u>=1||v<0||v>=1)return null;
    let tmp=document.createElement('canvas');tmp.width=tmp.height=1;
    const ctx=tmp.getContext('2d'),w=(q.el.videoWidth||q.el.naturalWidth)/(q.packed?2:1),h=q.el.videoHeight||q.el.naturalHeight,win=q.window;
    ctx.drawImage(q.el,Math.floor(w*(win[0]+win[2]*u)),Math.floor(h*(win[1]+win[3]*v)),1,1,0,0,1,1);
    return '#'+[...ctx.getImageData(0,0,1,1).data].slice(0,3).map(v=>v.toString(16).padStart(2,'0')).join('')
  }
}
