'use strict';
// The monitor uses the editor clock, including sentence cuts. It never modifies the source files.
const MixMonitor=(()=>{
  let canvas=$('composite');
  const moveArea=$('visualMove'),box=$('moveBox');
  const elements=new Map(),tables=new Map(),errors=new Set();
  let soundContext=null;
  let renderer=null,failed=false,frame=0,moveOn=false,picking=false,gesture=null,forceRaw=false,loaded=false;
  const drawable=el=>el?.tagName==='IMG'?el.naturalWidth>0:el?.readyState>=2;
  const at=(l,t)=>l.enabled!==false&&l.start<=t+.0001&&t<l.start+l.length-.00001;
  const time=()=>clamp(playheadTime(where,false),0,Math.max(0,cutPlan.duration-.001));
  const activeLook=o=>o&&(!!o.key?.enabled||Object.keys(o.grade||{}).length);
  const hasFrame=o=>o&&(o.x||o.y||o.rotate||o.scale!=null&&o.scale!==100||o.opacity!=null&&o.opacity!==100);
  const canDraw=()=>clip&&cutPlan&&!reviewActive&&!$('studio').hidden&&!sourceMode;
  const err=(id,msg)=>{if(errors.has(id))return;errors.add(id);toast(msg,true,5000)};
  const enqueue=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;paint()})};
  function effectAlpha(l,t){
    const len=Math.min(l.length,cutPlan.duration-l.start),fin=Math.min(len/2,l.fadeIn||0),fout=Math.min(len/2,l.fadeOut||0);
    return Math.min(1,fin?(t-l.start)/fin:1,fout?(l.start+len-t)/fout:1)
  }
  function geometry(l){
    let v=l||clip.visual||{},m=l?Library.get(l.asset):project.meta;
    if(!m?.width)return null;
    const aspect=project.meta.width/project.meta.height,ratio=m.width/m.height;
    let w=1,h=1;
    if(v.fit!=='stretch'){
      if((ratio>=aspect)!==(v.fit==='fill'))h=aspect/ratio;else w=ratio/aspect
    }
    w*=(v.scale??100)*.01;h*=(v.scale??100)*.01;
    let limit=Math.min(1,4/w,4/h,Math.sqrt(24000000/(w*h*Math.min(1080,project.meta.height)**2*aspect)));
    return {w:w*limit,h:h*limit,x:.5+(v.x||0)*.01,y:.5+(v.y||0)*.01,r:(v.rotate||0)*Math.PI/180,alpha:(v.opacity??100)*.01,aspect}
  }
  function crop(){
    const main=pref().crop?.928:1,now=playheadTime(where,false);
    const punch=pref().punch&&cutPlan.duration>1.2&&now>=cutPlan.marker-.11&&now<=cutPlan.marker+3.13;
    const cut=punch?.803:1;
    return [(1-main)/2+main*clamp(pref().focus/100-cut/2,0,1-cut),main*(1-cut)*.45,main*cut,main*cut]
  }
  function forget(id){
    const v=elements.get(id);if(!v)return;
    elements.delete(id);
    if(v.pending)cancel(v.pending);
    v.soundSource?.disconnect();v.amplifier?.disconnect();
    if(v.el){
      v.el.pause?.();v.el.removeAttribute('src');v.el.load?.();v.el.remove()
    }
    renderer?.discard(id)
  }
  function prune(){
    for(let [id,v] of elements){
      const l=clip?.layers?.find(x=>x.id===id),m=l?Library.get(l.asset):null;
      if(!m||m.offline||m.hash!==v.hash||l.enabled===false)forget(id)
    }
  }
  function catalog(){
    loaded=true;prune();forgetGrades();enqueue()
  }
  function forgetGrades(){
    for(let q of tables.values()){if(q.timer)clearTimeout(q.timer);if(q.req)cancel(q.req)}
    tables.clear();renderer?.clearTables()
  }
  function reset(){
    pause();for(let id of [...elements.keys()])forget(id);
    canvas.hidden=true;cancelAnimationFrame(frame);frame=0;
    errors.clear();stopMove();forceRaw=false;forgetGrades()
  }
  function pause(){for(let v of elements.values())if(v.el&&!v.el.paused)v.el.pause?.()}
  function mixVolume(v,level){
    const el=v.el;
    // HTMLMediaElement.volume cannot amplify a quiet source. Route only the
    // boosted clips through Web Audio, and leave normal playback untouched.
    if(level>1&&!v.amplifier&&!v.noAmplifier&&window.AudioContext){
      try{
        soundContext??=new AudioContext({latencyHint:'interactive'});
        if(soundContext.state==='running'){
          const amp=soundContext.createGain(),source=soundContext.createMediaElementSource(el);
          source.connect(amp);amp.connect(soundContext.destination);
          v.soundSource=source;v.amplifier=amp;
        }else if(!v.waking){
          v.waking=true;
          soundContext.resume().then(()=>{v.waking=false;enqueue()}).catch(()=>v.noAmplifier=true)
        }
      }catch{v.noAmplifier=true}
    }
    if(v.amplifier){
      v.amplifier.gain.value=clamp(level,0,2);
      el.volume=1
    }else el.volume=clamp(level,0,1)
  }
  function mediaNode(l,m,v,file,start,seconds){
    if(elements.get(l.id)!==v)return;
    let el=v.el;
    if(!el){
      el=document.createElement(m.kind==='image'?'img':l.track==='a3'?'audio':'video');
      el.crossOrigin='anonymous';el.preload='auto';el.playsInline=true;
      el.onloadeddata=el.onseeked=el.onload=()=>enqueue();
      el.onerror=()=>{if(elements.get(l.id)===v&&el.hasAttribute('src'))err(l.id,'素材预览打不开，请重新链接「'+m.name+'」')};
      $('preparedMedia').append(el);v.el=el
    }
    v.base=start;v.end=start+seconds;v.pending='';
    if(v.file!==file){v.file=file;el.src=Library.urls(file);el.load?.()}
    enqueue()
  }
  function sync(l,t){
    const m=Library.get(l.asset);
    if(!m||m.offline){
      if(loaded&&at(l,t))err(l.asset,'素材离线，请从素材库重新链接「'+(m?.name||l.name)+'」');
      return
    }
    let v=elements.get(l.id);
    const local=clamp(t-l.start,0,l.length),dest=(l.offset||0)+local;
    let visible=at(l,t)&&(!m.duration||dest<m.duration);
    let near=visible||l.start>t&&l.start-t<1.25;
    if(!near||l.enabled===false){v?.el?.pause?.();if(v&&Math.abs(l.start-t)>l.length+12)forget(l.id);return}
    if(!v){
      v={hash:m.hash,base:0,end:0,file:'',el:null};elements.set(l.id,v);
      if(m.proxy&&(!m.duration||(l.offset||0)+Math.min(l.length,cutPlan.duration-l.start)<=m.seconds+.025))
        mediaNode(l,m,v,m.proxy,0,m.seconds)
    }
    if(!v.file||m.duration&&(dest<v.base-.01||dest>v.end-.015&&v.end<m.duration-.03)){
      if(!v.pending&&!v.bad){
        const p=request('assetWindow',{id:m.id,start:l.offset||0,length:Math.min(l.length,cutPlan.duration-l.start)});
        v.pending=p.reqId;
        p.then(r=>mediaNode(l,m,v,r.proxy,r.start,r.seconds)).catch(e=>{v.pending='';v.bad=true;if(!e.cancel)err(l.id,e.message)})
      }
      return
    }
    const el=v.el;
    if(m.kind!=='image'){
      const run=visible&&!video.paused&&!video.seeking&&!video.ended;
      const desired=clamp(dest-v.base,0,Math.max(0,(el.duration||v.end-v.base)-.028));
      if(!run&&!el.paused)el.pause();
      if(el.readyState>=1&&!el.seeking&&Math.abs(el.currentTime-desired)>(run&&!el.paused ? .105 : .009)){
        try{el.currentTime=desired}catch{}
      }
      const audio=m.audio&&!!l.sound&&!muted&&!soloTrack;
      el.muted=!audio;
      mixVolume(v,audio?(l.volume??100)*.01*effectAlpha(l,t):0);
      if(run&&el.paused&&el.readyState>=2&&!el.seeking&&!v.playing){
        v.playing=true;
        el.play().catch(e=>{if(e.name!=='AbortError')err(l.id,'请点播放键以同步素材声音')}).finally(()=>v.playing=false)
      }
    }
    if(visible&&l.track!=='a3'&&drawable(el))return {el,packed:m.alpha&&m.kind==='video'}
  }
  function getGrade(id,obj){
    if(!activeLook(obj))return null;
    let key=obj.key?.enabled?obj.key:null,g=obj.grade||{};
    let sig=JSON.stringify([g,key]);
    let q=tables.get(id);
    if(q?.sig===sig)return q.ready?{id,version:q.version,data:q.ready}:null;
    if(q?.timer)clearTimeout(q.timer);
    let next={sig,ready:q?.ready,version:q?.version||0};tables.set(id,next);
    next.timer=setTimeout(()=>{
      next.timer=0;
      const p=request('grade',{grade:g,key});next.req=p.reqId;
      p.then(result=>{
        if(tables.get(id)!==next)return;
        next.req='';let text=atob(result.rgb);
        next.ready=Uint8Array.from(text,c=>c.charCodeAt(0));next.version++;enqueue()
      }).catch(e=>{if(!e.cancel&&tables.get(id)===next)err(id+'grade',e.message)})
    },16);
    return next.ready?{id,version:next.version,data:next.ready}:null
  }
  function tick(force=false){
    if(!canDraw()){canvas.hidden=true;moveArea.hidden=true;pause();return}
    if(!clip.layers?.length&&!activeLook(clip)&&!hasFrame(clip.visual)&&!moveOn&&!ColorDesk.opened){
      canvas.hidden=true;moveArea.hidden=true;pause();return
    }
    if(force)prune();
    enqueue()
  }
  function frameList(t){
    const plates={back:[],main:[],v2:[],v3:[],fx:[]};
    for(let l of clip.layers||[]){
      if(l.track==='fx'){if(at(l,t))plates.fx.push(l);continue}
      const media=sync(l,t);
      if(media&&canDraw()){
        let geo=geometry(l);if(!geo)continue;
        geo.alpha*=effectAlpha(l,t);
        plates[l.track].push({id:l.id,...media,geo,grade:getGrade(l.id,l),key:l.key,window:[0,0,1,1]})
      }
    }
    plates.main.push({id:'main',el:video,geo:geometry(),grade:getGrade('main',clip),key:clip.key,window:crop()});
    const list=[...plates.back,...plates.main,...plates.v2,...plates.v3];
    if(picking){
      const choice=list.find(x=>x.id===(Library.selected||'main'));
      if(choice)return {list:[{...choice,grade:null,key:null,geo:{...choice.geo,alpha:1}}],fx:[]}
    }
    return {list,fx:plates.fx}
  }
  function paint(){
    if(!canDraw()||!drawable(video)){canvas.hidden=true;moveArea.hidden=true;pause();return}
    const now=time();let scene=frameList(now);
    const need=!forceRaw&&(scene.list.length>1||activeLook(clip)||hasFrame(clip.visual)||scene.fx.length||picking);
    if(need){
      if(!renderer&&!failed){
        try{renderer=createRenderer(canvas)}
        catch(e){soft()}
      }
      if(renderer&&!failed){
        let ratio=project.meta.width/project.meta.height;
        let w=clamp(Math.round($('screen').clientWidth*devicePixelRatio),420,1280);
        let h=Math.min(960,Math.round(w/ratio));w=Math.round(h*ratio);
        try{renderer.draw(w,h,scene,now);canvas.hidden=false}
        catch(e){canvas.hidden=true;if(!renderer.cpu)soft();else err('render','素材预览暂时不可用，请在快速导出里合成预览。')}
      }
    }else canvas.hidden=true;
    updateBox(now);
    if(ColorDesk.opened)ColorDesk.scope(canvas.hidden?video:canvas,canvas.hidden?crop():null)
  }

  function createRenderer(target){
    const gl=target.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,preserveDrawingBuffer:true});
    if(!gl)throw Error('WebGL2');
    const vertex=`#version 300 es
      precision highp float;
      out vec2 uv;
      uniform vec4 bounds;
      uniform vec2 angle;
      void main(){
        uv=vec2(float(gl_VertexID&1),float((gl_VertexID>>1)&1));
        vec2 delta=(uv-0.5)*bounds.zw*vec2(angle.y,1.);
        float c=cos(angle.x),s=sin(angle.x);
        vec2 world=(mat2(c,s,-s,c)*delta)/vec2(angle.y,1.)+bounds.xy;
        gl_Position=vec4(2.*world.x-1.,1.-2.*world.y,0.,1.);
      }`;
    const layerFS=`#version 300 es
      precision highp float;
      precision highp sampler3D;
      in vec2 uv;
      out vec4 result;
      uniform sampler2D picture;
      uniform sampler3D table;
      uniform vec4 win;
      uniform vec4 key;
      uniform float softness,opacity;
      uniform bool dual,graded;
      void main(){
        vec2 p=win.xy+uv*win.zw;
        vec4 col;
        if(dual){
          float texel=0.5/float(textureSize(picture,0).x);
          vec2 q=vec2(clamp(p.x*.5,texel,.5-texel),p.y);
          col=vec4(texture(picture,q).rgb,texture(picture,q+vec2(.5,0.)).r);
        }else col=texture(picture,p);
        if(key.a>0.){
          float d=distance(col.rgb,key.rgb)*.57735026919;
          col.a*=softness>0.?clamp((d-key.a)/softness,0.,1.):step(key.a,d);
        }
        if(graded) col.rgb=texture(table,(col.rgb*32.+.5)/33.).rgb;
        result=vec4(col.rgb,col.a*opacity);
      }`;
    const fxFS=`#version 300 es
      precision highp float;
      in vec2 uv;
      out vec4 result;
      uniform sampler2D picture;
      uniform float power,focus,progress;
      uniform int mode;
      vec3 tap(vec2 p){return texture(picture,vec2(p.x,1.-p.y)).rgb;}
      void main(){
        vec2 size=vec2(textureSize(picture,0));
        vec3 c=tap(uv),b=c;
        float amt=power;
        if(mode==1)b=vec3(dot(c,vec3(.2126,.7152,.0722)));
        if(mode==2)b=(c*vec3(1.21545,.977,.80985)-.45)*1.1455+.45;
        if(mode==3)b=(c*vec3(.78188,1.0184,1.19788)-.45)*1.0807+.45;
        if(mode==4)b=1.-c;
        if(mode==5){if(min(uv.y,1.-uv.y)<.125*amt)b=vec3(0.);amt=1.;}
        if(mode==6)b=vec3(1.);
        if(mode==7)b=vec3(0.);
        if(mode==8)b=tap(vec2(1.-uv.x,uv.y));
        if(mode==12){
          float k=1./(1.+power);
          b=tap(vec2(clamp(focus-k*.5,0.,1.-k),.45*(1.-k))+k*uv);
          amt=1.;
        }
        if(mode==13||mode==14){
          float u=clamp(progress,0.,1.);
          float d=mode==13?.42*(1.-cos(3.14159265*min(1.,min(u/.17,(1.-u)/.37))))*.5:.096*(1.-u)*(1.-u);
          float k=1./(1.+power*d);
          vec2 v=mode==13?vec2(clamp(focus-k*.5,0.,1.-k),.45*(1.-k)):(1.-k)*vec2(.5+.46*sin(21.9911486*u),.5+.44*cos(34.5575192*u));
          b=tap(v+k*uv);amt=1.;
        }
        if(mode==15){
          vec2 r=vec2(.012*size.y)/size;
          vec3 glow=vec3(0.);float total=0.;
          for(int i=-2;i<=2;i++)for(int j=-2;j<=2;j++){
            float wt=exp(-.5*float(i*i+j*j));
            glow+=wt*tap(uv+r*vec2(float(i),float(j)));total+=wt;
          }
          b=c+(1.-c)*glow/total*.48;
        }
        if(mode==16){
          vec2 off=vec2(max(1.,floor(.009*size.x*amt+.5))/size.x,0.);
          b=vec3(tap(uv-off).r,c.g,tap(uv+off).b);amt=1.;
        }
        if(mode==17){
          float r=length((uv-.5)*size)/(.5*length(size));
          b=c*pow(cos(r*.78*amt),4.);amt=1.;
        }
        if(mode==18){b=c*(1.+.74*amt);amt=1.;}
        if(mode==9){
          float stepSize=max(2.,floor(size.y*.05*power+.5));
          vec2 d=vec2(stepSize)/size,co=floor(uv/d)*d;
          b=vec3(0.);
          for(int i=0;i<4;i++)for(int j=0;j<4;j++)b+=tap(co+d*(vec2(i,j)+.5)*.25)/16.;
          amt=1.;
        }
        if(mode==10||mode==11){
          vec2 d=(mode==10?vec2(1.,0.):vec2(0.,1.))*(size.y*.018*power/size);
          b=c;float den=1.;
          for(int i=1;i<=8;i++){
            float s=float(i)*.32,w=exp(-s*s*.5);
            b+=w*(tap(uv+d*s)+tap(uv-d*s));den+=2.*w;
          }
          b/=den;amt=1.;
        }
        result=vec4(mix(c,clamp(b,0.,1.),amt),1.);
      }`;
    function program(frag){
      const p=gl.createProgram();
      for(let [s,t] of [[vertex,gl.VERTEX_SHADER],[frag,gl.FRAGMENT_SHADER]]){
        const h=gl.createShader(t);gl.shaderSource(h,s);gl.compileShader(h);
        if(!gl.getShaderParameter(h,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(h));
        gl.attachShader(p,h);gl.deleteShader(h)
      }
      gl.linkProgram(p);
      if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
      let obj={p};
      for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i++){
        let key=gl.getActiveUniform(p,i).name;obj[key]=gl.getUniformLocation(p,key)
      }
      return obj
    }
    const p=program(layerFS),q=program(fxFS),rgb=gl.TEXTURE_2D,lut=gl.TEXTURE_3D;
    const textures=new Map(),grades=new Map(),targets=[];
    const modes=['off','mono','warm','cool','negative','cinema','flash','black','mirror','pixel','blur','verticalBlur','punch','impact','shake','bloom','fringe','edgefade','lift'];
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
    function create(type){
      let t=gl.createTexture();gl.bindTexture(type,t);
      gl.texParameteri(type,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(type,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      for(let edge of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,...(type===lut?[gl.TEXTURE_WRAP_R]:[])])
        gl.texParameteri(type,edge,gl.CLAMP_TO_EDGE);
      return t
    }
    gl.activeTexture(gl.TEXTURE1);const empty=create(lut);
    gl.texImage3D(lut,0,gl.RGB8,1,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0]));
    gl.activeTexture(gl.TEXTURE0);
    function table(g){
      if(!g)return empty;
      let obj=grades.get(g.id);
      if(!obj){obj={tex:create(lut)};grades.set(g.id,obj)}
      gl.bindTexture(lut,obj.tex);
      if(obj.version!==g.version){gl.texImage3D(lut,0,gl.RGB8,33,33,33,0,gl.RGB,gl.UNSIGNED_BYTE,g.data);obj.version=g.version}
      return obj.tex
    }
    function setup(w,h){
      if(target.width===w&&target.height===h&&targets.length)return;
      target.width=w;target.height=h;
      gl.viewport(0,0,w,h);
      for(let pair of targets){gl.deleteFramebuffer(pair.fb);gl.deleteTexture(pair.t)}
      targets.length=0;
      gl.activeTexture(gl.TEXTURE0);
      for(let i=0;i<2;i++){
        const t=create(rgb),fb=gl.createFramebuffer();
        gl.texImage2D(rgb,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
        gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,rgb,t,0);
        targets.push({t,fb})
      }
    }
    function layer(v){
      let {id,geo,el,packed,grade,key,window:win}=v;
      gl.uniform4f(p.bounds,geo.x,geo.y,geo.w,geo.h);
      gl.uniform2f(p.angle,geo.r,geo.aspect);
      gl.uniform4fv(p.win,win);gl.uniform1f(p.opacity,geo.alpha);
      gl.uniform1i(p.dual,packed?1:0);gl.uniform1i(p.graded,grade?1:0);
      const c=parseInt((key?.color||'#00ff00').slice(1),16);
      gl.uniform4f(p.key,(c>>16)/255,((c>>8)&255)/255,(c&255)/255,key?.enabled?(key.similarity??28)*.01:0);
      gl.uniform1f(p.softness,(key?.softness??12)*.01);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(lut,table(grade));
      gl.activeTexture(gl.TEXTURE0);
      let x=textures.get(id);
      if(!x){x={t:create(rgb)};textures.set(id,x)}
      gl.bindTexture(rgb,x.t);
      let stamp=el.currentSrc+'@'+(el.currentTime??0);
      if(x.stamp!==stamp||el.tagName==='VIDEO'&&!el.paused||el===video){
        gl.texImage2D(rgb,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,el);x.stamp=stamp
      }
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4)
    }
    function draw(w,h,scene,t){
      setup(w,h);let passes=[];
      for(let l of scene.fx){
        let power=(l.amount??100)*.01;
        if(!power)continue;
        let j=modes.indexOf(l.effect),len=Math.min(l.length,(scene.duration??cutPlan.duration)-l.start),u=(t-l.start)/len;
        if(j===6||j===7)power*=clamp(Math.min(j===7?u/.4:1,(1-u)*2),0,1);
        if(j===8)power=1;
        passes.push([j,power,(l.focus??50)*.01,u]);if(j===10)passes.push([11,power])
      }
      gl.useProgram(p.p);gl.uniform1i(p.picture,0);gl.uniform1i(p.table,1);
      gl.bindFramebuffer(gl.FRAMEBUFFER,passes.length?targets[0].fb:null);
      const bg=scene.background||[0,0,0];
      gl.clearColor(bg[0],bg[1],bg[2],1);gl.clear(gl.COLOR_BUFFER_BIT);gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      for(let v of scene.list)layer(v);
      gl.disable(gl.BLEND);
      if(!passes.length)return;
      gl.useProgram(q.p);gl.uniform1i(q.picture,0);gl.uniform4f(q.bounds,.5,.5,1,1);gl.uniform2f(q.angle,0,1);
      for(let i=0;i<passes.length;i++){
        gl.bindFramebuffer(gl.FRAMEBUFFER,i===passes.length-1?null:targets[(i+1)%2].fb);
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(rgb,targets[i%2].t);
        gl.uniform1i(q.mode,passes[i][0]);gl.uniform1f(q.power,passes[i][1]);gl.uniform1f(q.focus,passes[i][2]??.5);gl.uniform1f(q.progress,passes[i][3]??0);
        gl.drawArrays(gl.TRIANGLE_STRIP,0,4)
      }
    }
    return {draw,discard(id){let x=textures.get(id);if(x)gl.deleteTexture(x.t);textures.delete(id)},
      clearTables(){for(let x of grades.values())gl.deleteTexture(x.tex);grades.clear()}}
  }

  function stopMove(){
    picking=false;moveOn=false;gesture=null;moveArea.hidden=true;$('pickSpot').hidden=true;
    moveArea.classList.remove('picking');$('enableMove').classList.remove('hotBtn');enqueue()
  }
  function move(enabled=true,pick=false){
    if(!enabled){stopMove();return}
    if(reviewActive||!clip||!Library.canLook(Library.active()))return;
    if(sourceMode)setSourceMode(false);
    if(pane!=='layer')switchPane('layer');
    let l=Library.active();
    if(l&&!at(l,time())){
      if(l.enabled===false){toast('请先启用图层');return}
      go(axisInfo().source(Math.min(cutPlan.duration-.034,l.start+Math.min(.14,l.length*.4))))
    }
    if(pick)pauseMedia();
    moveOn=true;picking=pick;moveArea.classList.toggle('picking',pick);
    $('pickSpot').hidden=true;$('enableMove').classList.add('hotBtn');enqueue();
    if(pick)toast('在要去掉的颜色上单击取样　Esc 取消',false,3200)
  }
  function select(){
    if(!Library.canLook(Library.active())||picking)stopMove();
    enqueue()
  }
  function updateBox(t){
    let l=Library.active(),g=geometry(l);
    if(!g||!moveOn||!canDraw()||l&&!at(l,t)){moveArea.hidden=true;return}
    moveArea.hidden=false;
    Object.assign(box.style,{left:g.x*100+'%',top:g.y*100+'%',width:g.w*100+'%',height:g.h*100+'%',transform:'translate(-50%,-50%) rotate('+g.r+'rad)'})
  }
  const pipette=document.createElement('canvas');pipette.width=pipette.height=1;
  const sampler=pipette.getContext('2d',{willReadFrequently:true});
  function pixel(e){
    const rect=moveArea.getBoundingClientRect(),u=(e.clientX-rect.left)/rect.width,v=(e.clientY-rect.top)/rect.height;
    if(canvas.hidden)return;
    const g=geometry(Library.active());
    if(!g)return;
    const dx=(u-g.x)*g.aspect,dy=v-g.y,co=Math.cos(g.r),si=Math.sin(g.r);
    if(Math.abs(dx*co+dy*si)>g.w*g.aspect*.5||Math.abs(dy*co-dx*si)>g.h*.5)return;
    sampler.drawImage(canvas,clamp(Math.floor(u*canvas.width),0,canvas.width-1),clamp(Math.floor(v*canvas.height),0,canvas.height-1),1,1,0,0,1,1);
    return '#'+[...sampler.getImageData(0,0,1,1).data].slice(0,3).map(x=>x.toString(16).padStart(2,'0')).join('')
  }
  moveArea.onclick=e=>e.stopPropagation();
  moveArea.onpointerdown=e=>{
    if(e.button!==0)return;
    e.preventDefault();e.stopPropagation();
    if(picking){
      const c=pixel(e);
      if(!c){toast('请在选中的素材画面上取色');return}
      beforeChange();let obj=Library.target();obj.key={...obj.key,enabled:true,color:c};
      stopMove();Library.changed(true);toast('已选取 '+c+' · 可继续调容差和柔边');return
    }
    if(!e.target.closest('#moveBox')){stopMove();return}
    pauseMedia();moveArea.setPointerCapture(e.pointerId);
    const l=Library.active(),v=l||clip.visual||{},r=moveArea.getBoundingClientRect(),c=geometry(l);
    const mx=r.x+c.x*r.width,my=r.y+c.y*r.height;
    gesture={x:e.clientX,y:e.clientY,mx,my,width:r.width,height:r.height,dist:Math.max(1,Math.hypot(mx-e.clientX,my-e.clientY)),
      resize:e.target.tagName==='B',startX:v.x||0,startY:v.y||0,startScale:v.scale||100,l,undo:false}
  };
  moveArea.onpointermove=e=>{
    if(picking){
      const c=pixel(e),spot=$('pickSpot');spot.hidden=!c;
      if(c){spot.textContent=c;spot.style.setProperty('--sample',c);
        const r=moveArea.getBoundingClientRect();spot.style.left=clamp(e.clientX-r.left+15,2,r.width-100)+'px';spot.style.top=clamp(e.clientY-r.top-28,0,r.height-30)+'px'}
      return
    }
    let g=gesture;if(!g)return;
    if(!g.undo){beforeChange();g.undo=true}
    let v=g.l||(clip.visual??={});
    if(g.resize)v.scale=clamp(Math.round(10*g.startScale*Math.hypot(e.clientX-g.mx,e.clientY-g.my)/g.dist)/10,3,350);
    else{
      v.x=clamp(Math.round((g.startX+100*(e.clientX-g.x)/g.width)*10)/10,-150,150);
      v.y=clamp(Math.round((g.startY+100*(e.clientY-g.y)/g.height)*10)/10,-150,150);
      if(snapOn){if(Math.abs(v.x)<.7)v.x=0;if(Math.abs(v.y)<.7)v.y=0}
    }
    ColorDesk.updateFields();enqueue()
  };
  moveArea.onpointerup=moveArea.onpointercancel=moveArea.onlostpointercapture=()=>{
    if(gesture?.undo)Library.changed();gesture=null
  };
  moveArea.onpointerleave=()=>$('pickSpot').hidden=true;
  $('enableMove').onclick=()=>move(!moveOn);
  function alphaPreview(el,out){
    const tmp=document.createElement('canvas'),c=tmp.getContext('2d',{willReadFrequently:true}),g=out.getContext('2d');
    function tick(){
      if(!out.isConnected)return;
      let w=el.videoWidth/2,h=el.videoHeight;
      if(w&&h&&drawable(el)){
        if(out.width!==w){tmp.width=w*2;out.width=w;tmp.height=out.height=h}
        c.drawImage(el,0,0);
        const a=c.getImageData(0,0,w,h),b=c.getImageData(w,0,w,h);
        for(let i=0;i<a.data.length;i+=4)a.data[i+3]=b.data[i];
        g.putImageData(a,0,0)
      }
      if(!el.paused)requestAnimationFrame(tick)
    }
    el.onloadeddata=el.onseeked=()=>{if(el.paused)tick()};
    el.onplay=()=>{if(el.readyState>=2)tick();else el.onplaying=()=>{el.onplaying=null;tick()}};
    if(el.readyState>=2)tick()
  }
  new ResizeObserver(()=>{if(clip&&!window.Multi?.active)tick()}).observe($('screen'));
  function soft(){
    if(renderer?.cpu)return;
    const other=canvas.cloneNode(false);
    canvas.replaceWith(other);canvas=other;
    try{
      renderer=createSoftware(canvas);failed=false;
      err('fallback','已切换到兼容预览，精度以导出成片为准');enqueue()
    }catch{failed=true;err('lost','图形设备暂时不可用，可在快速导出里预览成片')}
  }
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();soft()});
  return {tick,pause,reset,prune,catalog,alphaPreview,move,select,stopMove,geometry,createRenderer,
    bypass(value){forceRaw=value;enqueue()},
    get moving(){return moveOn},get pending(){return [...tables.values()].some(v=>v.timer||v.req)},
    get ready(){return !failed&&!!renderer},get compatible(){return !!renderer?.cpu},get loaded(){return [...elements.values()].filter(v=>drawable(v.el)).length}}
})();


// Portable Canvas path for computers without WebGL 2. It uses the same 33³ lookup tables.
function createSoftware(dst){
  const ctx=dst.getContext('2d',{alpha:false,willReadFrequently:true});
  const block=document.createElement('canvas'),matte=document.createElement('canvas');
  const c=block.getContext('2d',{willReadFrequently:true}),m=matte.getContext('2d',{willReadFrequently:true});
  if(!ctx||!c||!m)throw Error('Canvas');
  const axis=new Uint8Array(256),weights=new Float32Array(256);
  for(let i=0;i<256;i++){let x=i*32/255;axis[i]=Math.min(31,Math.floor(x));weights[i]=x-axis[i]}
  function size(el,w,h){if(el.width!==w)el.width=w;if(el.height!==h)el.height=h}
  function map(data,lut,key,mask){
    let n=parseInt((key?.color||'#00ff00').slice(1),16);
    let r0=n>>16,g0=(n>>8)&255,b0=n&255,s=(key?.similarity??28)*.01,t=(key?.softness??12)*.01;
    const use=key?.enabled;
    for(let j=0;j<data.length;j+=4){
      const r=data[j],g=data[j+1],b=data[j+2];
      let a=mask?mask[j]:data[j+3];
      if(use){
        let d=Math.sqrt(((r-r0)**2+(g-g0)**2+(b-b0)**2)/3)/255;
        a*=t?Math.max(0,Math.min(1,(d-s)/t)):d>=s?1:0
      }
      data[j+3]=a;
      if(!lut||!a)continue;
      const ix=(axis[r]+33*axis[g]+1089*axis[b])*3;
      const x=weights[r],y=weights[g],z=weights[b],a0=(1-y)*(1-z),a1=y*(1-z),a2=(1-y)*z,a3=y*z;
      for(let k=0;k<3;k++){
        let i=ix+k;
        data[j+k]=(1-x)*(lut[i]*a0+lut[i+99]*a1+lut[i+3267]*a2+lut[i+3366]*a3)+
          x*(lut[i+3]*a0+lut[i+102]*a1+lut[i+3270]*a2+lut[i+3369]*a3)
      }
    }
  }
  function layer(v,w,h){
    const {geo,el,packed,window:win}=v;
    const tw=geo.w*w,th=geo.h*h;
    const a=el.videoWidth||el.naturalWidth,b=el.videoHeight||el.naturalHeight;
    const iw=Math.max(1,Math.round(Math.min(tw,800))),ih=Math.max(1,Math.round(Math.min(th,600)));
    size(block,iw,ih);c.clearRect(0,0,iw,ih);
    c.drawImage(el,a*win[0]/(packed?2:1),b*win[1],a*win[2]/(packed?2:1),b*win[3],0,0,iw,ih);
    if(packed||v.key?.enabled||v.grade){
      let mask=null;
      if(packed){size(matte,iw,ih);m.drawImage(el,a*.5*(1+win[0]),b*win[1],a*.5*win[2],b*win[3],0,0,iw,ih);mask=m.getImageData(0,0,iw,ih).data}
      const image=c.getImageData(0,0,iw,ih);
      map(image.data,v.grade?.data,v.key,mask);c.putImageData(image,0,0)
    }
    ctx.save();ctx.translate(geo.x*w,geo.y*h);ctx.rotate(geo.r);ctx.scale(win[2]<0?-1:1,win[3]<0?-1:1);
    ctx.globalAlpha=clamp(geo.alpha,0,1);ctx.drawImage(block,-tw/2,-th/2,tw,th);ctx.restore()
  }
  function draw(W,H,scene,now){
    const scale=Math.min(1,576/W,400/H),w=Math.round(W*scale),h=Math.round(H*scale);
    size(dst,w,h);ctx.fillStyle=scene.color||'#000';ctx.fillRect(0,0,w,h);
    for(let v of scene.list)layer(v,w,h);
    for(let l of scene.fx){
      let a=(l.amount??100)*.01;
      if(!a)continue;
      const k=l.effect;
      ctx.save();
      if(k==='cinema'){
        ctx.fillStyle='#000';let d=h*.125*a;ctx.fillRect(0,0,w,d);ctx.fillRect(0,h-d,w,d)
      }else if(k==='flash'||k==='black'){
        let u=(now-l.start)/Math.min(l.length,(scene.duration??cutPlan.duration)-l.start);
        ctx.globalAlpha=a*clamp(Math.min(k==='black'?u/.4:1,(1-u)*2),0,1);
        ctx.fillStyle=k==='flash'?'#fff':'#000';ctx.fillRect(0,0,w,h)
      }else if(k==='impact'||k==='shake'){
        const u=clamp((now-l.start)/l.length,0,1),imp=k==='impact';
        const v=imp?.42*(1-Math.cos(Math.PI*Math.min(1,u/.17,(1-u)/.37)))/2:.096*(1-u)**2;
        const z=1/(1+a*v),x=imp?clamp((l.focus??50)*.01-z*.5,0,1-z):(1-z)*(.5+.46*Math.sin(Math.PI*7*u));
        const y=(1-z)*(imp?.45:.5+.44*Math.cos(Math.PI*11*u));
        size(block,w,h);c.drawImage(dst,0,0);ctx.drawImage(block,w*x,h*y,w*z,h*z,0,0,w,h)
      }else if(k==='bloom'){
        size(block,w,h);c.drawImage(dst,0,0);ctx.filter='blur('+h*.012+'px)';ctx.globalCompositeOperation='screen';
        ctx.globalAlpha=a*.48;ctx.drawImage(block,0,0)
      }else if(k==='fringe'||k==='edgefade'||k==='lift'){
        const image=ctx.getImageData(0,0,w,h),d=image.data,delta=Math.max(1,Math.round(w*.009*a)),original=k==='fringe'?d.slice():null;
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){
          const j=(y*w+x)*4;
          if(k==='fringe'){d[j]=original[(y*w+Math.max(0,x-delta))*4];d[j+2]=original[(y*w+Math.min(w-1,x+delta))*4+2]}
          else{let gain=k==='lift'?1+.74*a:Math.cos(Math.hypot(x-w*.5,y-h*.5)*1.56*a/Math.hypot(w,h))**4;
            for(let i=0;i<3;i++)d[j+i]*=gain}
        }
        ctx.putImageData(image,0,0)
      }else if(k==='punch'){
        let z=1/(1+a),left=clamp((l.focus??50)/100-z*.5,0,1-z);
        size(block,w,h);c.drawImage(dst,0,0);ctx.drawImage(block,w*left,h*(1-z)*.45,w*z,h*z,0,0,w,h)
      }else if(k==='pixel'||k==='blur'||k==='mirror'){
        let step=k==='pixel'?Math.max(2,a*h*.05):1;
        size(block,Math.max(1,Math.round(w/step)),Math.max(1,Math.round(h/step)));c.drawImage(dst,0,0,block.width,block.height);
        if(k==='pixel')ctx.imageSmoothingEnabled=false;
        if(k==='blur')ctx.filter='blur('+Math.max(.1,a*h*.018)+'px)';
        if(k==='mirror'){ctx.translate(w,0);ctx.scale(-1,1)}
        ctx.drawImage(block,0,0,w,h)
      }else{
        let image=ctx.getImageData(0,0,w,h),d=image.data;
        const warm=k==='warm',gain=warm?[1.21545,.977,.80985]:[.78188,1.0184,1.19788];
        for(let j=0;j<d.length;j+=4){
          let lum=d[j]*.2126+d[j+1]*.7152+d[j+2]*.0722;
          for(let b=0;b<3;b++){
            let v=d[j+b],q=k==='mono'?lum:k==='negative'?255-v:clamp((v*gain[b]-114.75)*(warm?1.1455:1.0807)+114.75,0,255);
            d[j+b]=v+(q-v)*a
          }
        }
        ctx.putImageData(image,0,0)
      }
      ctx.restore()
    }
  }
  return {draw,cpu:true,discard(){},clearTables(){}}
}
