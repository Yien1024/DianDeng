'use strict';
const reel=$('reelVideo');
let reelAt=0,reelSource=null,reelLoop=false,reelReq=null,reelToken=0,reelAuto=false,reelTimer=0;
let reelTickHandle=0,reelStaged=null,reelPreparing='',reelPrefetch=null;
let rangeCenter=null,rangeAxis=null,reviewFilm=[],reviewFilmReq=null,reviewFilmKey='',reviewFilmTimer=0,rangeDrag=null;
let pendingMap=false;
let reelCaptions=[];
function prepareReelCC(){
  const q=reelSelected,c=q&&FullSpan.sourceClip(q);reelCaptions=[];
  if(!q||!c)return;
  if(FullSpan.active()){LiveCC.load(q,c);return}
  $('reelCC').hidden=!(project.lines.length||c.extra.length);
  const enabled=!!state.review.captions;
  $('reelCC').classList.toggle('lit',enabled);
  $('reelCC').setAttribute('aria-pressed',String(enabled));
  $('reelSubtitle').hidden=true;
  if(!enabled)return;
  const append=(a,b,text)=>{if(text&&Math.min(q.b,b)-Math.max(q.a,a)>=.069)reelCaptions.push({a,b,text})};
  for(const x of c.extra)append(x.a,x.b,x.text);
  project.lines.forEach(([a,b,text],i)=>{
    if(c.timing[i])[a,b]=c.timing[i];
    if(a>=q.b||b<=q.a||c.extra.some(x=>x.text?.trim()&&Math.min(b,x.b)-Math.max(a,x.a)>.08))return;
    append(a,b,c.edits[i]??text)
  });
  layoutReelCC();displayReelCC()
}
function layoutReelCC(){
  if(!reviewActive||!project)return;
  if(FullSpan.active()){LiveCC.layout();return}
  const w=$('reviewPlayer').clientWidth,h=$('reviewPlayer').clientHeight,aspect=project.meta.width/project.meta.height;
  const viewH=Math.min(h,w/aspect);
  Object.assign($('reelSubtitle').style,{width:viewH*aspect+'px',height:viewH+'px',fontSize:clamp(viewH*.055,12,49)+'px'})
}
function displayReelCC(){
  if(FullSpan.active()){LiveCC.sync();return}
  const q=reelSelected,box=$('reelSubtitle');
  const row=q&&reelAt>=q.a&&reelAt<q.b&&reelCaptions.find(x=>x.a<=reelAt&&x.b>reelAt);
  if(!row){if(!box.hidden)box.hidden=true;return}
  if(box.firstElementChild.textContent!==row.text)box.firstElementChild.textContent=row.text;
  if(box.hidden)box.hidden=false
}
$('reelCC').onclick=()=>{state.review.captions=!state.review.captions;prepareReelCC();saveReview()};
new ResizeObserver(()=>{if(!window.Multi?.active)requestAnimationFrame(layoutReelCC)}).observe($('reviewPlayer'));
function pauseReel(){
  reelAuto=false;
  if(!reel.paused)reel.pause();
  cancelAnimationFrame(reelTickHandle)
}
function haltReel(){
  pauseReel();reelToken++;cancel(reelReq);reelReq=null;clearTimeout(reelTimer);
  cancel(reelPrefetch);reelPrefetch=null;reelStaged=null;reelPreparing='';reelSource=null;
  $('reelWaiting').hidden=true;$('reelError').hidden=true;
  if(reel.hasAttribute('src')){reel.removeAttribute('src');reel.load()}
  reelSelected=null;reviewRows=[];compactRows=[];rangeAxis=null
}
function reviewPos(t){
  if(!sequenceMode)return t;
  let q=compactRows.find(x=>x.id===reelSelected?.id);
  return q?q.offset+clamp(t-q.a,0,markDuration(q)):0
}
function sourceAtReview(t,preferNext=true){
  if(sequenceMode){
    let x=compactRows.find(q=>t<q.limit-(preferNext?.00001:-.00001))||compactRows.at(-1);
    return {q:x,t:x?clamp(x.a+t-x.offset,x.a,x.b):0}
  }
  return {q:reviewRows.find(x=>x.a<=t&&x.b>t),t:clamp(t,0,project.meta.duration)}
}
function reviewSourceView(){
  return (sequenceMode||reelSelected&&reelAt>=reelSelected.a-.04&&reelAt<=reelSelected.b+.04)?reelSelected:null
}
function previewRange(t,row,compatible=false){
  return PreviewWindow.range(project.meta,t,row,compatible)
}
function scheduleNext(){
  if(reviewActive&&reelSelected&&reelSource&&reelAt>=reelSelected.a&&reelAt<reelSelected.b&&reelSource.b<reelSelected.b-.1){
    if(reel.paused||reelPrefetch||reelSource.b-reelAt>10)return;
    let edge=reelSource.b,id=reelSelected.id,key=currentKey();
    if(reelStaged?.id===id&&reelStaged.v.a<edge&&reelStaged.v.b>=edge+.05)return;
    let p=request('read',{key,...previewRange(edge,reelSelected,!reelSource.original),compatible:!reelSource.original});
    reelPrefetch=p.reqId;
    p.then(v=>{if(reviewActive&&currentKey()===key&&reelSelected?.id===id&&reelPrefetch===p.reqId)reelStaged={id,v}}).catch(()=>{}).finally(()=>{if(reelPrefetch===p.reqId)reelPrefetch=null});
    return
  }
  if(!reviewActive||!sequenceMode||reelLoop||reel.paused||!reelSelected||reelSelected.b-reelAt>9.5)return;
  let i=compactRows.findIndex(x=>x.id===reelSelected.id)+1,q=compactRows[i];
  if(!q||q.id===reelPreparing||reelStaged?.id===q.id||reelPrefetch)return;
  let key=currentKey(),stamp=q.id;reelPreparing=stamp;
  let p=request('read',{key,...previewRange(q.a,q)});reelPrefetch=p.reqId;
  p.then(v=>{if(reviewActive&&currentKey()===key&&reelPreparing===stamp)reelStaged={id:stamp,v}}).catch(()=>{}).finally(()=>{
    if(reelPrefetch===p.reqId){reelPrefetch=null;reelPreparing=''}
  })
}
async function fetchReel(t,compatible=false){
  const mine=++reelToken;
  cancel(reelReq);reelReq=null;reelSource=null;
  $('reelError').hidden=true;clearTimeout(reelTimer);
  reelTimer=setTimeout(()=>{if(reviewActive&&mine===reelToken)$('reelWaiting').hidden=false},140);
  let q=reviewSourceView();
  try{
    let v;
    if(!compatible&&reelStaged?.id===q?.id&&reelStaged&&reelStaged.v.a<=t&&reelStaged.v.b>=t+.03){
      v=reelStaged.v;reelStaged=null
    }else{
      let p=request('read',{key:currentKey(),...previewRange(t,q,compatible),compatible});
      reelReq=p.reqId;v=await p
    }
    if(!reviewActive||mine!==reelToken)return;
    reelReq=null;reelSource={...v,token:mine};let next=media(v.file);
    if(reel.src===next&&reel.readyState)reelReady();
    else{reel.src=next;reel.load()}
  }catch(e){
    if(reviewActive&&mine===reelToken&&!e.cancel)reelFailure(e.message)
  }
}
function reelFailure(text){
  pauseReel();reelReq=null;clearTimeout(reelTimer);$('reelWaiting').hidden=true;
  $('reelError').textContent=text;$('reelError').hidden=false
}
function reelReady(){
  if(!reviewActive||!reelSource||reelSource.token!==reelToken)return;
  reelSource.ready=true;
  let t=clamp(reelAt-reelSource.a,0,Math.max(0,(reel.duration||60)-.038));
  if(Math.abs(reel.currentTime-t)>.006)reel.currentTime=t;
  if(reel.readyState>=2){clearTimeout(reelTimer);$('reelWaiting').hidden=true}
  drawReelClock();
  if(reelAuto){
    reelAuto=false;reel.play().catch(e=>{if(e.name!=='AbortError'&&reviewActive)reelFailure('这个片段没有成功播放，请重新选择。')})
  }
}
function seekReel(t,play=false){
  if(!reviewActive||!available)return;
  pauseReel();reelAt=round(clamp(t,0,project.meta.duration));reelAuto=play;drawReelClock();
  if(reelSource?.ready&&reelSource.a<=reelAt+.001&&reelSource.b>=Math.min(reelAt+(play?.125:0),project.meta.duration)-.002){
    reelReady();return
  }
  fetchReel(reelAt)
}
function reelNextChunk(){
  if(!reviewActive||!reelSelected)return;
  if(Math.abs(reelAt-reelSelected.b)<.16){
    if(reelLoop){seekReel(reelSelected.a,true);return}
    if(sequenceMode){
      let k=compactRows.findIndex(x=>x.id===reelSelected.id);
      if(k>=0&&k+1<compactRows.length){selectReview(compactRows[k+1].id,{play:true});return}
    }
    pauseReel();reelAt=reelSelected.b;drawReelClock();return
  }
  if(reelAt>=project.meta.duration-.14){pauseReel();reelAt=project.meta.duration;drawReelClock();return}
  let at=reelAt;pauseReel();reelAuto=true;fetchReel(at)
}
function runReel(){
  if(!reviewActive||!reelSource?.ready||reel.paused)return;
  if(!reel.seeking){
    let prev=reelAt;reelAt=round(Math.min(project.meta.duration,reelSource.a+reel.currentTime));
    if(reelSelected&&prev<reelSelected.b+.005&&reelAt>=reelSelected.b-.022){
      reelAt=reelSelected.b;reelNextChunk();return
    }
    if(reelAt>=reelSource.b-.06){reelNextChunk();return}
    scheduleNext();drawReelClock();
    let p=reviewPos(reelAt);
    if(rangeAxis&&(p>rangeAxis.hi||p<rangeAxis.lo)&&Number($('rangeZoom').value)>0){rangeCenter=p+rangeAxis.span*.23;drawReview()}
  }
  reelTickHandle=requestAnimationFrame(runReel)
}
function toggleReel(){
  if(!reviewActive||!reelSelected)return;
  if(!reel.paused||reelAuto){pauseReel();return}
  if(sequenceMode&&reelAt>=reelSelected.b-.05&&reelSelected.id===compactRows.at(-1)?.id){setSequence(true,true);return}
  seekReel(Math.abs(reelAt-reelSelected.b)<.07?reelSelected.a:reelAt,true)
}
function drawReelClock(){
  if(!reviewActive||!reelSelected)return;
  displayReelCC();
  let q=reelSelected,at=reviewPos(reelAt),local=clamp(reelAt-q.a,0,q.b-q.a),fract=local/(q.b-q.a);
  $('reelTC').textContent=frameCode(reelAt);
  $('reelAbsolute').textContent=frameCode(at);
  $('reelSince').textContent=clock(local,false,true);$('reelLen').textContent=' / '+clock(q.b-q.a,false,true);
  $('reelSeek').value=fract*1000;$('reelSeek').style.setProperty('--pos',fract*100+'%');
  if(!rangeAxis)return;
  let val=rangeAxis.norm(at);
  $('rangePlayLine').hidden=val<-.001||val>1.001;
  $('rangePlayLine').style.left=clamp(val*100,0,100)+'%';
  $('rangeMapLine').style.left=clamp(at/rangeAxis.duration*100,0,100)+'%';
}
reel.addEventListener('loadedmetadata',reelReady);
reel.addEventListener('loadeddata',()=>{clearTimeout(reelTimer);$('reelWaiting').hidden=true});
reel.addEventListener('play',()=>{
  if(!reviewActive){reel.pause();return}
  $('reelPlay').innerHTML=$('reelOverlay').innerHTML=ic('pause');
  cancelAnimationFrame(reelTickHandle);reelTickHandle=requestAnimationFrame(runReel)
});
reel.addEventListener('pause',()=>{
  $('reelPlay').innerHTML=$('reelOverlay').innerHTML=ic('play');cancelAnimationFrame(reelTickHandle)
});
reel.addEventListener('ended',()=>{if(reviewActive&&reelSource){reelAt=Math.min(project.meta.duration,reelSource.b);reelNextChunk()}});
reel.addEventListener('error',()=>{if(reviewActive&&reelSource){if(reelSource.original)fetchReel(reelAt,true);else reelFailure('预览不可用，请检查原片。')}});
$('reelPlay').onclick=$('reviewPlayer').onclick=toggleReel;
$('reelSeek').oninput=e=>seekReel(reelSelected.a+markDuration(reelSelected)*Number(e.target.value)/1000);
$('reelStop').onclick=()=>seekReel(reelSelected.a);
$('reelJump').onclick=()=>seekReel(clamp(reelSelected.t-2.1,reelSelected.a,reelSelected.b),true);
$('reelMute').onclick=()=>{muted=!muted;reel.muted=muted;$('mute').innerHTML=$('reelMute').innerHTML=ic(muted?'muted':'volume')};
$('reelLoop').onclick=()=>{reelLoop=!reelLoop;$('reelLoop').classList.toggle('lit',reelLoop)};
$('reelZoom').onclick=()=>{$('reviewPage').classList.toggle('theater');alignReview()};
$('previousMark').onclick=()=>moveReview(-1);$('nextMark').onclick=()=>moveReview(1);
function stepSource(dir){
  if(!reviewActive||!reelSelected)return;
  const fps=project.meta.fps||30,next=(Math.round(reelAt*fps)+dir)/fps;
  seekReel(sequenceMode?clamp(next,reelSelected.a,reelSelected.b):next)
}
$('sourcePrev').onclick=()=>stepSource(-1);$('sourceNext').onclick=()=>stepSource(1);
function reviewKeys(e){
  if(['INPUT','SELECT','TEXTAREA'].includes(e.target?.tagName)&&e.target?.type!=='range'||e.isComposing)return;
  const k=e.key.toLowerCase();
  if(e.ctrlKey){if(k==='f'&&FullSpan.active()){e.preventDefault();LiveCC.open(true);return}if(k==='s'){e.preventDefault();saveNow().then(()=>toast('已保存标记')).catch(showError)}return}
  if(e.shiftKey&&k==='z'){scaleReel(0);return}
  let action={escape:()=>{if($('reviewPage').classList.contains('theater'))$('reelZoom').click();else pauseReel()},
      ' ':toggleReel,j:()=>$('reelJump').click(),k:pauseReel,arrowleft:()=>stepSource(-1),arrowright:()=>stepSource(1),arrowup:()=>moveReview(-1),arrowdown:()=>moveReview(1),
      l:addReviewLamp,i:()=>trimReview('a'),o:()=>trimReview('b'),c:()=>{if(!$('reelCC').hidden)$('reelCC').click()},m:()=>$('reelMute').click(),f:()=>toggleKeep(reelSelected.id),enter:editCurrentMark,'-':()=>$('rangeLess').click(),'=':()=>$('rangePlus').click(),'+':()=>$('rangePlus').click()}[k];
  if(action){e.preventDefault();if(!e.repeat||k.startsWith('arrow'))action()}
}
function reviewMenu(key){
  const act=id=>()=>$(id).click();
  return {
   file:[['项目管理器',showHome,''],['导入回放或交接视频',chooseFile,'Ctrl+O'],['保存标记',saveNow,'Ctrl+S'],null,['导出交接视频',act('reviewFinish'),'',!compactRows.length],['导出标记',act('reviewCSV'),'',!compactRows.length]],
   mark:[...(FullSpan.active()?[]:[['勾选或排除当前片段',()=>toggleKeep(reelSelected.id),'F']]),['手动点灯',addReviewLamp,'L'],['定位标记',act('reelFind'),''],null,['设入点',act('rangeIn'),'I'],['设出点',act('rangeOut'),'O'],['还原范围',act('rangeReset'),'', $('rangeReset').disabled],null,[FullSpan.active()?'整段多轨':'打开精切页',editCurrentMark,'Enter']],
   view:[['原回放',act('watchOriginal'),''],[FullSpan.active()?'连续播放选段':'串看已选章节',act('watchSequence'),'',!compactRows.length],null,['适配整场',act('rangeFit'),'Shift+Z'],['放大时间线',act('rangePlus'),'+'],['缩小时间线',act('rangeLess'),'-'],['大监看器',act('reelZoom'),'']],
   play:[['播放或暂停',toggleReel,'空格'],['看高光',act('reelJump'),'J'],['暂停',pauseReel,'K'],['上一段',act('previousMark'),'↑'],['下一段',act('nextMark'),'↓'],['监看静音',act('reelMute'),'M']],
   workspace:[['标记索引',act('reviewListBtn'),''],['打灯设置',act('reviewSideBtn'),''],['重置界面布局',()=>{$('reviewPage').classList.remove('hidePool','hideSide','theater');alignReview()},''],['项目信息',projectInfo,'']],
  }[key]
}
function clearReviewFilm(){
  clearTimeout(reviewFilmTimer);cancel(reviewFilmReq);reviewFilmReq=null;reviewFilmKey='';reviewFilm=[]
}
// Avoid random seeks for the hidden filmstrip while the screening video is
// loading from the same, often very large, source. Resume at the user's cursor.
function suspendReelIO(){
  if(!reviewActive)return ()=>{};
  const owner=project;
  const interrupted=!!reelReq;
  if(interrupted){
    reelToken++;cancel(reelReq);reelReq=null;clearTimeout(reelTimer);
    $('reelWaiting').hidden=true
  }
  cancel(reelPrefetch);reelPrefetch=null;reelPreparing='';
  if(!reviewFilm.length)clearReviewFilm();
  return ()=>requestAnimationFrame(()=>{
    if(!reviewActive||project!==owner||!reelSelected||$('scChart'))return;
    drawReview();
    if(interrupted&&!reelSource&&!reelReq&&available)fetchReel(reelAt)
  })
}
function requestReelFilm(axis,count){
  if(!reviewActive||!available||$('scChart'))return;
  const coords=Array.from({length:count},(_,i)=>sourceAtReview(axis.lo+(i+.5)/count*axis.span).t);
  const key=currentKey()+'|'+coords.map(t=>Math.round(t*10)).join(',');
  if(reviewFilmKey===key)return;
  clearReviewFilm();reviewFilmKey=key;
  reviewFilmTimer=setTimeout(()=>{
    if(!reviewActive||key!==reviewFilmKey)return;
    let p=request('posters',{key:currentKey(),clips:coords.map((t,i)=>({id:i+'',t}))});reviewFilmReq=p.reqId;
    p.then(items=>{
      if(!reviewActive||reviewFilmKey!==key)return;
      let loaded=0;
      function redraw(){
        if(!pendingMap){pendingMap=true;requestAnimationFrame(()=>{pendingMap=false;drawReview()})}
      }
      reviewFilm=items.map(it=>{
        let img=new Image();img.onload=()=>{if(reviewFilmKey===key)redraw()};
        if(it.image)img.src=media(it.image);return img
      })
    }).catch(()=>{}).finally(()=>{if(reviewFilmReq===p.reqId)reviewFilmReq=null})
  },380)
}
function drawReview(){
  if(!reviewActive||!reelSelected||$('reviewPage').classList.contains('theater'))return;
  let ctx=paintCanvas($('rangesCanvas')),strip=paintCanvas($('rangeMapCanvas'));if(!ctx||!strip)return;
  const {g,w,h}=ctx,duration=sequenceMode?chapterLength:project.meta.duration;
  if(duration<=0)return;
  let zoom=Number($('rangeZoom').value)/100;
  let span=duration/Math.pow(Math.max(1,duration/Math.min(duration,8)),zoom);
  let middle=clamp(rangeCenter??reviewPos(reelAt),span/2,duration-span/2);
  let lo=middle-span/2,hi=middle+span/2;
  let norm=t=>(t-lo)/span,px=t=>norm(t)*w;
  rangeAxis={duration,span,lo,hi,middle,norm};
  const rows=list('#rangeLabels>div').map(n=>{let r=n.getBoundingClientRect(),parent=$('rangeLabels').getBoundingClientRect();return{y:Math.round(r.y-parent.y),h:Math.round(r.bottom-parent.y)-Math.round(r.y-parent.y)}});
  let [ruler,lamp,picture,audio]=rows;
  const box=(x,y,ww,hh,col)=>{g.fillStyle=col;g.fillRect(x,y,ww,hh)};
  const label=(s,x,y,ww,fg,mono=false)=>{
    if(ww<7||x>w)return;g.save();g.beginPath();g.rect(x,y-9,ww,18);g.clip();
    g.font=mono?'10.5px Consolas,monospace':'11px "Microsoft YaHei UI",sans-serif';g.fillStyle=fg;g.textBaseline='middle';g.fillText(s,x,y);g.restore()
  };
  box(0,0,w,h,'#28282d');
  box(0,0,w,ruler.h,'#222227');
  let step=[.25,.5,1,2,5,10,15,30,60,120,300,600,900,1200,1800,3600,7200,10800,21600].find(x=>x*w/span>=84)||21600;
  for(let n=Math.floor(lo/step)*5;n*step/5<=hi;n++){
    let t=n*step/5,z=Math.round(px(t));
    if(n%5===0){box(z,ruler.h-6,1,6,'#838389');label(span<60?frameCode(t):clock(t,true),z+3,ruler.h/2-1,90,'#b7b7bf',true)}
    else box(z,ruler.h-3,1,3,'#5d5d64')
  }
  box(0,picture.y,w,picture.h-1,'#326a97');box(0,audio.y,w,audio.h,'#41865e');
  let ph=Math.max(11,picture.h-14),thumbN=clamp(Math.ceil(w/(ph*16/9)),4,24),tw=w/thumbN;
  requestReelFilm(rangeAxis,thumbN);
  for(let i=0;i<thumbN;i++){
    let img=reviewFilm[i];
    if(img?.naturalWidth>0){
      const scale=Math.max(tw/img.naturalWidth,ph/img.naturalHeight),sw=tw/scale,sh=ph/scale;
      g.drawImage(img,(img.naturalWidth-sw)/2,(img.naturalHeight-sh)/2,sw,sh,i*tw,picture.y,tw+.4,ph)
    }
  }
  let vh=picture.y+picture.h-7;
  label(project.meta.name,6,vh,w-10,'#f0f7ff');
  if(project.meta.tracks.length){
    let amp=project.wave,y=audio.y+audio.h*.5;
    for(let i=0;i<w;i++){
      let t=lo+(i+.5)/w*span,orig=sequenceMode?sourceAtReview(t).t:t;
      let s=waveSample(orig,orig+Math.min(span/w,12)),ht=Math.max(1,s*(audio.h-4));
      box(i,y-ht*.5,1.1,ht,'#cff0dc')
    }
    box(0,audio.y+Math.round(audio.h*.33),w,1,'#11352899')
  }else label('没有原声音轨',6,audio.y+audio.h*.5,w-10,'#dae7dc');
  const blocks=sequenceMode?compactRows:reviewRows;
  const map=strip.g;map.fillStyle='#34343b';map.fillRect(0,0,strip.w,strip.h);
  if(FullSpan.active()&&!sequenceMode){
    const curve=project.continuity.values;
    for(let i=0;i<w;i+=3){
      let t=lo+span*i/w,n=clamp(Math.floor(t),0,curve.length-1);
      let v=clamp(curve[n]/1000,0,1);
      box(i,lamp.y+lamp.h-2-v*(lamp.h-5),2,Math.max(1,v*(lamp.h-5)),v>.7?'#9f824d':'#575560')
    }
  }
  let last=0;
  for(const q of blocks){
    let a=sequenceMode?q.offset:q.a,b=sequenceMode?q.limit:q.b,t=sequenceMode?a+q.t-q.a:q.t;
    let active=q.id===reelSelected.id,chose=isKept(q.id);
    let x=px(a),z=px(b),width=z-x;
    map.fillStyle=active?'#f3554c':chose?'#e4b452':'#6e6960';map.fillRect(a/duration*strip.w,3,Math.max(1,(b-a)/duration*strip.w),strip.h-6);
    if(z<0||x>w)continue;
    if(!sequenceMode&&x>last)box(last,picture.y,x-last,h-picture.y,'#12131bab');
    if(!chose)box(x,picture.y,Math.max(1,width),h-picture.y,'#12131bd6');
    last=Math.max(0,z);
    let lx=Math.floor(x),lw=Math.max(2,Math.ceil(z)-lx-(width>4?1:0));
    let color=chose?(active?'#ffcf65':'#c8953b'):'#57565a';
    box(lx,lamp.y+2,lw,lamp.h-4,color);
    if(width>=16&&width<72&&sequenceMode)label(pad(q.chapter),lx+(lw-12)*.5,lamp.y+lamp.h/2,15,'#20180c',true);
    else if(width>=40)label(q.continuous?'连续 '+clock(Math.round(q.b-q.a))+'  ·  '+q.title:(sequenceMode?'#'+pad(q.chapter)+'  ':'')+q.title,lx+5,lamp.y+lamp.h/2,lw-8,chose?'#20180c':'#dbdbe2');
    if(active){
      g.strokeStyle='#fe5043';g.lineWidth=1.7;g.strokeRect(lx+.7,lamp.y+1,Math.max(2,lw-.4),h-lamp.y-2);
      if(q.continuous||Rough.multi(currentScope)){
        let delta=sequenceMode?a-q.a:0;
        for(const m of q.continuous?FullSpan.marks(q):Rough.lamps(q)){
          let k=px(m.t+delta);if(k<0||k>w)continue;
          g.fillStyle=m.kind==='手动'?'#86e4cf':'#ffca56';g.beginPath();g.moveTo(k-3.3,0);g.lineTo(k+3.3,0);g.lineTo(k+3.3,6);g.lineTo(k,9);g.lineTo(k-3.3,6);g.fill()
        }
        for(let i=0;i<2;i++){
          let a=(i?z:x);if(a<-1||a>w)continue;
          box(a-1.5,lamp.y+2,3,lamp.h-4,'#ffe3a3');
          if(width>=26&&!sequenceMode){
            box(i?a-7:a+2,lamp.y+5,5,lamp.h-10,'#ad7127');
            box(i?a-5:a+4,lamp.y+8,1,lamp.h-16,'#ffedbf')
          }
        }
      }
      let k=px(t);g.fillStyle='#ffca56';g.beginPath();g.moveTo(k-5,0);g.lineTo(k+5,0);g.lineTo(k+5,7);g.lineTo(k,11);g.lineTo(k-5,7);g.fill()
    }
  }
  if(!sequenceMode&&last<w)box(last,picture.y,w-last,h-picture.y,'#12131bab');
  for(let row of [lamp,picture,audio])box(0,row.y-1,w,1,'#111115');
  $('rangeViewport').style.left=100*lo/duration+'%';$('rangeViewport').style.width=100*span/duration+'%';
  drawReelClock()
}
function scaleReel(v,center){
  if(!reviewActive)return;
  $('rangeZoom').value=clamp(v,0,100);rangeCenter=v>0?(center??reviewPos(reelAt)):null;drawReview()
}
$('rangeZoom').oninput=e=>scaleReel(Number(e.target.value));
$('rangeFit').onclick=()=>scaleReel(0);
$('rangeLess').onclick=()=>scaleReel(Number($('rangeZoom').value)-14);
$('rangePlus').onclick=()=>scaleReel(Number($('rangeZoom').value)+14);
$('reelFind').onclick=()=>{
  const q=reelSelected,n=rangeAxis?.duration||project.meta.duration;
  if(!q)return;
  let portion=clamp(markDuration(q)*2.3,Math.min(8,n),n);
  scaleReel(n<=8?0:Math.log(n/portion)/Math.log(n/8)*100,reviewPos((q.a+q.b)*.5))
};
function hitReview(e){
  let rect=$('rangeStage').getBoundingClientRect(),x=e.clientX-rect.left;
  let time=clamp(rangeAxis.lo+x/rect.width*rangeAxis.span,0,rangeAxis.duration);
  let hit=sourceAtReview(time);
  return {...hit,x,rect,time}
}
$('rangeStage').onpointerdown=e=>{
  if(!rangeAxis||e.button!==0)return;
  const hit=hitReview(e),lane=$('rangeLabels').children[1].getBoundingClientRect();
  const side=Rough.handle(hit,e);
  const sliding=!side&&FullSpan.active()&&!sequenceMode&&hit.q&&e.clientY>=lane.top&&e.clientY<lane.bottom;
  pauseReel();rangeDrag={start:e.clientX,id:e.pointerId,side,sliding:!!sliding,anchor:hit.t,source:reelSelected,prior:reelAt,a:reelSelected?.a,b:reelSelected?.b};$('rangeStage').setPointerCapture(e.pointerId)
};
$('rangeStage').onpointermove=e=>{
  if(!rangeAxis)return;
  let hit=hitReview(e);
  let tip=$('rangeTip');tip.textContent=clock(hit.t,true,true)+(hit.q?'　'+hit.q.title:'');tip.hidden=false;
  tip.style.left=clamp(hit.x,tip.offsetWidth*.5+1,hit.rect.width-tip.offsetWidth*.5-1)+'px';
  const lane=$('rangeLabels').children[1].getBoundingClientRect(),move=FullSpan.active()&&!sequenceMode&&hit.q&&e.clientY>=lane.top&&e.clientY<lane.bottom;
  const edge=rangeDrag?.side||Rough.handle(hit,e);
  $('rangeStage').style.cursor=edge?'ew-resize':rangeDrag?.sliding?'grabbing':move?'grab':'crosshair';
  if(rangeDrag?.side&&rangeDrag.source===reelSelected&&Math.abs(e.clientX-rangeDrag.start)>2){
    const drag=rangeDrag,side=drag.side;
    const raw=drag[side]+hit.time-drag.anchor;
    const t=Rough.constrain({...reelSelected,a:drag.a,b:drag.b},side,e.shiftKey?raw:Math.round(raw*10)/10);
    drag.target=t;reelSelected[side]=t;
    tip.textContent=(side==='a'?'入点  ':'出点  ')+FullSpan.exact(t)+'  ·  '+durText(reelSelected.b-reelSelected.a);
    tip.style.left=clamp(hit.x,tip.offsetWidth*.5+1,hit.rect.width-tip.offsetWidth*.5-1)+'px';
    $('rngTiming').firstChild.textContent=FullSpan.rangeText(reelSelected);
    reelAt=t;drawReview();return
  }
  if(rangeDrag?.sliding&&Math.abs(e.clientX-rangeDrag.start)>3){
    const p=FullSpan.entry(),next=rangeDrag.a+hit.t-rangeDrag.anchor;
    const length=rangeDrag.b-rangeDrag.a;
    const x=round(clamp(e.shiftKey?next:Math.round(next),p.lo,p.hi-length));
    rangeDrag.target=x;
    reelSelected.a=x;reelSelected.b=round(x+length);reelSelected.origin=x;
    tip.textContent=FullSpan.rangeText(reelSelected)+'　·　整段平移';
    tip.style.left=clamp(hit.x,tip.offsetWidth*.5+1,hit.rect.width-tip.offsetWidth*.5-1)+'px';
    $('rngTiming').firstChild.textContent=FullSpan.rangeText(reelSelected);
    reelAt=x;drawReview();return
  }
  if(rangeDrag){reelAt=hit.t;drawReelClock()}
};
$('rangeStage').onpointerup=e=>{
  if(!rangeDrag||!rangeAxis)return;
  let hit=hitReview(e),moved=Math.abs(rangeDrag.start-e.clientX)>3;
  const drag=rangeDrag;rangeDrag=null;$('rangeTip').hidden=true;
  if(drag.source!==reelSelected)return;
  if(drag.side&&drag.target!=null){
    reelSelected.a=drag.a;reelSelected.b=drag.b;
    Rough.change(drag.side,drag.target,true);return
  }
  if(drag.sliding&&drag.target!=null){FullSpan.shift(drag.target);return}
  if(hit.q)selectReview(hit.q.id,{at:FullSpan.active()||moved||Number($('rangeZoom').value)>12?hit.t:hit.q.a});
  else seekReel(hit.t)
};
$('rangeStage').onpointercancel=()=>{
  const drag=rangeDrag;rangeDrag=null;$('rangeTip').hidden=true;
  if(drag&&drag.source===reelSelected&&(drag.side||drag.sliding)){
    reelSelected.a=drag.a;reelSelected.b=drag.b;reelSelected.origin=drag.a;reelAt=drag.prior;updateReview()
  }
};
$('rangeStage').onpointerleave=()=>$('rangeTip').hidden=true;
$('rangeStage').ondblclick=e=>{if(hitReview(e).q)editCurrentMark()};
$('rangeStage').addEventListener('wheel',e=>{
  if(!rangeAxis)return;e.preventDefault();
  if(e.ctrlKey||!Number($('rangeZoom').value))scaleReel(Number($('rangeZoom').value)+Math.sign(-e.deltaY)*12,hitReview(e).time);
  else{rangeCenter=rangeAxis.middle+Math.sign(e.deltaY||e.deltaX)*rangeAxis.span*.21;drawReview()}
},{passive:false});
$('rangeMap').onpointerdown=e=>{
  if(!rangeAxis)return;
  let r=$('rangeMap').getBoundingClientRect(),at=clamp((e.clientX-r.x)/r.width,0,1)*rangeAxis.duration;
  let hit=sourceAtReview(at);
  if(hit.q)selectReview(hit.q.id,{at:hit.t});else seekReel(hit.t);
  if(+$('rangeZoom').value){rangeCenter=at;drawReview()}
};
new ResizeObserver(()=>{if(reviewActive&&!window.Multi?.active)requestAnimationFrame(()=>{if(reviewActive&&!window.Multi?.active)drawReview()})}).observe($('rangeStage'));
