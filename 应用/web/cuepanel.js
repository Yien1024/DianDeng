'use strict';
const VupKit=(()=>{
  // The two points describe ONE layout. Never infer an identity or move them along the timeline.
  const placements=new Map();
  const stock=[...ClipPack,...LocalCues.map((s,i)=>({...s,id:'cue'+i,title:s.name,sound:true,
    group:i<6?'基础音效':'梗音效',desc:i<6?'Kenney · CC0':'Freesound · CC0'}))];
  const groups=[...new Set(stock.map(x=>x.group))];
  const options=LocalCues.map(s=>'<option>'+safe(s.name)+'</option>').join('');
  const wave=m=>'<span class="vkWave" aria-hidden="true">'+m.heights.map(h=>'<i style="height:'+h+'px"></i>').join('')+'</span>';
  const heard=s=>'sfx/'+encodeURIComponent(s)+'.wav';
  const duration=m=>(m.frames/30).toFixed(2)+' 秒';
  function place(data,pose,transition,at,far){
    const b=Multi.board;
    const plan=VupCore.plan(data,b.fps,at,b.duration,transition,VupCore.cuts(b),far?Infinity:1);
    const ok=Multi.change(()=>{
      const items=VupCore.add(b,plan,pose);
      Multi.choose([items[0].id],items[0].id,false);Multi.pos=plan.view;
      Multi.controls.direct=data[0].kind!=='audio'&&!transition;
    });
    if(!ok)return;
    Multi.rail.reveal(Multi.pos,true);Multi.rail.ensureTrack(Multi.trackId);Multi.right('inspector',true);
    const text=data.map(x=>x.name).join(' + ')+(plan.cut!=null?'　已对准剪点 '+mbFmt(plan.cut,b.fps):'');
    Multi.status(text);toast(text+'　Ctrl+Z 撤销')
  }
  function open(group='立绘'){
    if(activeJob)return;
    const multi=!!window.Multi?.active,b=multi?Multi.board:null;
    const review=!multi&&reviewActive&&!!project,precision=!multi&&!review&&!$('studio').hidden&&!!clip;
    const scene=review?(reviewRows.find(row=>row.a<=reelAt&&reelAt<row.b)||reelSelected):null;
    const chapters=review?compactRows.slice():[];
    const canEdit=!!(b||scene||precision);
    if(precision)pauseMedia();
    const doc=project,original=clip;
    const at=multi?Multi.pos:review?reelAt:precision?playheadTime(where,false):0;
    const source=multi?$('mCanvas'):review?reel:precision?(!$('composite').hidden?$('composite'):video):null;
    const ratio=multi?Multi.aspect:review?16/9:precision?(project.meta.width/project.meta.height||16/9):16/9;
    const code=multi?'board:'+b.doc.id:project?'project:'+currentKey():'';
    const snd=new Audio();snd.volume=.57;snd.preload='none';
    let card=null,pose=null,eyes=placements.get(code),picking=null,drag=null,visible=[],closed=false,ready=false;
    const stop=()=>{snd.pause();snd.removeAttribute('src');snd.load()};
    modal(titleBar('VUP 切片素材','fx')+
      '<nav id="vkGroups">'+groups.map(k=>'<button data-vk-group="'+k+'">'+k+' <small>'+stock.filter(s=>s.group===k).length+'</small></button>').join('')+'</nav>'+
      '<div class="vkBody"><section id="vkList"></section><section class="vkDetail">'+
      '<div id="vkHeader"><b id="vkName"></b><span id="vkMeta"></span><div class="grow"></div><button id="vkReplay" class="flat">重播</button></div>'+
      '<div id="vkScreen"><div id="vkStage"><canvas id="vkStill"></canvas><video muted loop playsinline id="vkMovie"></video><div id="vkDots"></div><div id="vkSound"></div></div></div>'+
      '<div id="vkHint"></div>'+
      '<div class="vkBar" id="vkTools"><button class="secondary" id="vkEyes" title="在画面上依次点两只眼睛，手工确定位置和倾斜角。不会跟踪移动。">点两眼定位</button>'+
      '<label for="vkSize">大小</label><input type="range" id="vkSize" min="3" max="150" step=".5"><output id="vkPercent"></output>'+
      '<label for="vkAngle">角度</label><input id="vkAngle" type="number" min="-180" max="180" step="1"><button class="flat" id="vkReset">重置</button></div>'+
      '<div class="vkBar" id="vkMatch"><label><input id="vkPair" type="checkbox">搭配音效</label><select id="vkCue" aria-label="选配梗音效">'+options+'</select>'+
      '<button id="vkListen" class="secondary">'+ic('volume')+'试听</button><div class="grow"></div><small>音效单独成轨</small></div>'+
      '</section></div>'+
      '<footer class="vkBar"><span id="vkTip"></span><div class="grow"></div><button id="vkAdd" class="secondary">'+ic('plus')+'加入素材库</button>'+
      '<button id="vkUse" class="primary"></button></footer>','vupDialog',()=>{closed=true;resize?.disconnect();stop()});
    const stage=$('vkStage'),canvas=$('vkStill'),movie=$('vkMovie'),hint=$('vkHint'),grid=$('vkList'),screen=$('vkScreen');
    movie.muted=true;
    const fit=()=>{
      const width=Math.min(screen.clientWidth,screen.clientHeight*ratio);
      stage.style.width=width+'px';stage.style.height=width/ratio+'px'
    };
    const resize=new ResizeObserver(fit);resize.observe(screen);
    function capture(){
      if(!source||source.tagName==='VIDEO'&&source.readyState<2)return false;
      const w=source.videoWidth||source.width,h=source.videoHeight||source.height;
      if(!w||!h)return false;
      canvas.width=Math.round(900*Math.min(1,ratio));canvas.height=Math.round(canvas.width/ratio);
      const ctx=canvas.getContext('2d'),z=Math.min(canvas.width/w,canvas.height/h);
      try{ctx.fillStyle='#131315';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(source,(canvas.width-z*w)/2,(canvas.height-z*h)/2,z*w,z*h);return true}catch{return false}
    }
    canvas.hidden=!(ready=capture());
    const soundIcon=()=>{if(!closed)$('vkListen').innerHTML=(snd.paused?ic('volume')+'试听':ic('pause')+'暂停')};
    snd.onended=snd.onpause=snd.onplay=soundIcon;
    async function listen(name){
      const url=heard(name);
      if(!snd.paused&&snd.getAttribute('src')===url){snd.pause();return}
      snd.src=url;
      try{await snd.play()}catch(e){if(!closed&&e.name!=='AbortError')toast('这段音效暂时无法播放',true)}
    }
    function position(){
      const box=VupCore.box(card,pose,ratio);
      Object.assign(movie.style,{width:box.width+'%',height:box.height+'%',left:box.left+'%',top:box.top+'%',
        transform:'translate(-50%,-50%) rotate('+box.rotate+'deg)'});
      $('vkSize').value=pose.scale;$('vkAngle').value=round(pose.rotate);$('vkPercent').textContent=Math.round(pose.scale)+'%'
    }
    function describe(){
      const trans=card.group==='转场',full=VupCore.full(card),seq=review&&trans&&chapters.length>1;
      $('vkName').textContent=card.title;
      $('vkMeta').textContent=duration(card)+(card.sound?'　WAV · 48 kHz':'　透明动效');
      $('vkUse').hidden=!canEdit;
      $('vkUse').textContent=review?(seq?'已选章节新建多轨':'本章新建多轨'):'放到播放头';
      let tip=canEdit?'位置和音量可在时间线继续调整':'可先收藏到素材库，打开回放后再添加';
      if(review&&canEdit)tip=seq?'另建 '+chapters.length+' 章的时间线，在最近的章间剪点转场':'另建一条时间线，保留原初剪';
      else if(trans&&canEdit)tip='自动对齐前后 1 秒内的剪点，否则放到播放头';
      $('vkTip').textContent=tip;
      $('vkMatch').hidden=!!card.sound;$('vkTools').hidden=!!card.sound||full;
      $('vkEyes').hidden=!ready||card.group!=='立绘';
      $('vkEyes').textContent=picking?'取消定位':eyes?'重新点两眼':'点两眼定位';
      $('vkEyes').classList.toggle('taking',!!picking);
      stage.className=picking?'taking':card.sound?'audio':full?'fixed':'move';
      movie.hidden=!!card.sound||!!picking;
      $('vkDots').innerHTML=(picking||[]).map(z=>'<i style="left:'+100*z.x+'%;top:'+100*z.y+'%"></i>').join('');
      hint.textContent=picking?(picking.length?'再点另一只眼睛。两点只用于静态定位。':'请点画面中的一只眼睛，再点另一只。'):
        card.sound?card.desc+'　·　点击波形试听或暂停':card.desc+(full?'':card.group==='立绘'?' 可拖动微调，位置固定。':' 可在画面中拖动。');
      fit()
    }
    function choose(m){
      snd.pause();picking=drag=null;card=m;
      for(const bt of grid.querySelectorAll('button'))bt.setAttribute('aria-pressed',String(bt.dataset.vkId===card.id));
      $('vkSound').hidden=!m.sound;movie.pause();
      if(m.sound){
        $('vkSound').innerHTML='<button aria-label="试听 '+safe(m.title)+'">'+ic('volume')+wave(m)+'<b>'+safe(m.title)+'</b></button>';
        $('vkSound').firstElementChild.onclick=()=>listen(m.name);
        $('vkReplay').textContent='试听'
      }else{
        $('vkCue').value=m.sfx;$('vkReplay').textContent='重播';
        pose=VupCore.initial(m,eyes,ratio);position();
        movie.poster='reactions/'+m.id+'.webp';movie.src='reactions/'+m.id+'.webm';
        movie.play().catch(()=>{})
      }
      describe()
    }
    function show(k){
      for(const bt of list('[data-vk-group]'))bt.setAttribute('aria-pressed',String(k===bt.dataset.vkGroup));
      visible=stock.filter(m=>m.group===k);
      grid.className=visible[0].sound?'sounds':'';
      grid.innerHTML=visible.map(m=>'<button class="vkTile" data-vk-id="'+m.id+'" title="'+safe(m.desc)+'">'+
        (m.sound?ic('play')+'<b>'+safe(m.title)+'</b>'+wave(m)+'<small>'+duration(m)+'</small>':
        '<img alt="" src="reactions/'+m.id+'.webp"><b>'+safe(m.title)+'</b>')+'</button>').join('');
      grid.scrollTop=0;choose(visible[0])
    }
    grid.onclick=e=>{
      const bt=e.target.closest('[data-vk-id]');if(!bt)return;
      const m=visible.find(x=>x.id===bt.dataset.vkId);
      if(m!==card||!m.sound)choose(m);if(m.sound)listen(m.name)
    };
    for(const bt of list('[data-vk-group]'))bt.onclick=()=>show(bt.dataset.vkGroup);
    $('vkReplay').onclick=()=>{if(card.sound)return listen(card.name);movie.currentTime=0;movie.play().catch(()=>{})};
    $('vkSize').oninput=e=>{pose.scale=+e.target.value;position()};
    $('vkAngle').onchange=e=>{pose.rotate=clamp(+e.target.value,-180,180);position()};
    $('vkEyes').onclick=()=>{picking=picking?null:[];describe()};
    $('vkReset').onclick=()=>{
      picking=null;
      if(card.group==='立绘'){eyes=null;placements.delete(code)}
      pose=VupCore.initial(card,null,ratio);position();describe()
    };
    const point=e=>{
      const r=stage.getBoundingClientRect();
      return {x:clamp((e.clientX-r.x)/r.width,0,1),y:clamp((e.clientY-r.y)/r.height,0,1)}
    };
    stage.onpointerdown=e=>{
      if(e.button!==0||card.sound||VupCore.full(card))return;
      const q=point(e);
      if(picking){
        if(!picking.length){picking.push(q);describe();return}
        let dx=Math.abs(q.x-picking[0].x)*ratio;
        if(dx<.019||Math.abs(q.y-picking[0].y)>dx){hint.textContent='两点太近或倾斜过大，请重新点另一只眼睛。';return}
        eyes=[picking[0],q];if(code)placements.set(code,eyes);
        pose=VupCore.initial(card,eyes,ratio);picking=null;position();describe();movie.currentTime=.15;return
      }
      drag={...q,initial:{...pose},id:e.pointerId};stage.setPointerCapture(e.pointerId)
    };
    stage.onpointermove=e=>{
      if(!drag||drag.id!==e.pointerId)return;
      let q=point(e);
      pose.x=round(clamp(drag.initial.x+(q.x-drag.x)*100,-50,50));pose.y=round(clamp(drag.initial.y+(q.y-drag.y)*100,-50,50));position()
    };
    stage.onpointerup=stage.onlostpointercapture=stage.onpointercancel=()=>{drag=null};
    stage.onwheel=e=>{if(card.sound||VupCore.full(card)||picking)return;e.preventDefault();pose.scale=clamp(pose.scale-Math.sign(e.deltaY)*2,3,150);position()};
    $('vkListen').onclick=()=>listen($('vkCue').value);
    $('vkCue').onchange=()=>{snd.pause();$('vkPair').checked=true};
    async function insert(use){
      if(closed||activeJob)return;
      const cue=card.sound?card.name:$('vkPair').checked?$('vkCue').value:'';
      const data={key:card.sound?'':card.id,cue},trans=card.group==='转场';
      const seq=review&&trans&&chapters.length>1;
      const expected=Number(!!data.key)+Number(!!cue);
      const xform=pose?{...pose}:{};
      hideModal();
      try{
        const info=await perform('assetPack',data,'添加切片素材',card.title,'正在本机准备预览');
        Library.assign(info);
        if(info.errors?.length||info.added?.length!==expected)throw Error(info.errors?.[0]?.message||'添加素材失败');
        const rows=info.added.map(k=>Library.get(k));
        if(!use||!canEdit){toast('已加入素材库 · '+rows.map(m=>m.name).join(' + '));return}
        if(multi&&Multi.active&&Multi.board===b)place(rows,xform,trans,at,false);
        else if(!multi&&project===doc&&!Multi.active){
          if(precision&&original===clip&&!reviewActive)Library.insertPack(rows,xform,trans,at);
          else if(review&&reviewActive){
            const items=seq?chapters:[scene];
            let pos=0,best=Infinity,t=0;
            for(const row of items){
              const use=clamp(at,row.a,row.b);
              if(Math.abs(at-use)<best){pos=t+Math.round((use-row.a)*30);best=Math.abs(at-use)}
              t+=Math.round((row.b-row.a)*30)
            }
            if(!seq&&best>0)pos=clamp(Math.round(((scene.t??scene.a)-scene.a)*30),0,t-1);
            await Multi.createBoard(currentKey(),'切片 · '+(seq?items.length+' 章':scene.title||card.title),30,'16:9',items.map(c=>Multi.raw(c)));
            place(rows,xform,trans,pos,seq);
          }
        }
      }catch(e){showError(e)}
    }
    $('vkAdd').onclick=()=>insert(false);$('vkUse').onclick=()=>insert(true);
    show(groups.includes(group)?group:groups[0])
  }
  $('vupOpen').onclick=()=>open();
  $('showCues').onclick=()=>open('梗音效');
  return {open}
})();
