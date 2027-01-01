'use strict';
// The source review is deliberately separate from every clip's editable timeline.
let reviewActive=false,reviewRows=[],reelSelected=null,reviewListOrder='time',chosenOnly=false,sequenceMode=false,reviewSerial=0;
let currentScope='span20',scopePrior='',compactRows=[],chapterLength=0,reviewBusy=false;
const stageName={span20:'全场选段 · 连续 20 分钟',span30:'全场选段 · 连续 30 分钟',span10:'全场选段 · 连续 10 分钟',inside10:'段内细切 · 连续 10 分钟',rough20:'多段合辑 · 20 分钟内',rough30:'多段合辑 · 30 分钟内',fine10:'合辑细切 · 10 分钟内',auto:'AI 自选',received:'交接视频'};
function scopeTitle(id){return id==='auto'&&project.options.mode!=='listen'?'自动选择':stageName[id]||'初剪'}
const durText=s=>clock(Math.max(0,Math.round(s)),true);
const markDuration=x=>x.b-x.a;
function profileItems(key,style=Rough.style()){
  const list=Rough.profile(key,style)?.items||[];
  if(key==='fine10'&&state.review.fine)return state.review.fine;
  return list.concat((state.review.added?.[Rough.storage(key,style)]||[]).filter(x=>clipById(x.id)))
}
function isKept(id,profile=currentScope,style=Rough.style()){return FullSpan.is(profile)||!(state.review.excluded?.[Rough.storage(profile,style)]||[]).includes(id)}
function rowsFor(key,style=Rough.style()){
  if(FullSpan.is(key))return [FullSpan.selected(key)].filter(Boolean);
  const org=new Map(project.markers.map(x=>[x.id,x]));
  for(let r of state.review.added?.[Rough.storage(key==='fine10'?state.review.base:key,style)]||[])org.set(r.id,r);
  let rows=profileItems(key,style).map((p,index)=>{
    let base=org.get(p.id),c=clipById(p.id);if(!base||!c)return null;
    const adjust=state.review.adjust?.[Rough.storage(key,style)]?.[p.id];
    let a=p.a,b=p.b;
    if(adjust){
      const free=Rough.multi(key),left=Math.max(free?0:a,adjust.a),right=Math.min(free?project.meta.duration:b,adjust.b);
      if(left<=base.t&&base.t<=right&&right-left>=.499&&right-left<=360.001){a=left;b=right}
    }
    return {...base,...p,a,b,origin:base.origin!=null?base.origin+(a-base.a):a,order:index,title:c.title,image:c.image||base.image}
  }).filter(Boolean);
  return rows.sort((a,b)=>a.a-b.a)
}
function packSequence(){
  let offset=0;compactRows=[];
  for(let q of reviewRows){
    if(!isKept(q.id))continue;
    let length=q.b-q.a;
    compactRows.push({...q,offset,limit:offset+length,chapter:compactRows.length+1});
    offset+=length
  }
  chapterLength=round(offset);
  if(!compactRows.length)sequenceMode=false
}
const overBudget=()=>{const budget=project.profiles[currentScope]?.target;return budget&&chapterLength>budget+.0001};
// A user's explicit additions may exceed the suggested length. The actual
// encoder limit still applies, as does the independent fine-cut budget.
const budgetBlocked=()=>chapterLength>5400||overBudget()&&!Rough.multi(currentScope)&&!FullSpan.active();
function entryRows(){
  let usable=reviewRows.filter(x=>!chosenOnly||isKept(x.id));
  return reviewListOrder==='time'?usable:usable.slice().sort((x,y)=>currentScope==='received'?y.pts-x.pts:x.order-y.order)
}
function saveReview(){
  if(!state||!reviewActive)return;
  Object.assign(state.review,{open:true,profile:currentScope,selected:reelSelected?.id||'',order:reviewListOrder});
  markChanged()
}
function sameEdit(c){
  const orig=project.markers.find(x=>x.id===c.id)||Object.values(state.review.added||{}).flat().find(q=>q.id===c.id);
  if(!orig)return true;
  const span=c.loadedSpan||[orig.a,orig.b];
  const textChanged=['edits','timing'].some(k=>JSON.stringify(c[k]||{})!==JSON.stringify(c.inherited?.[k]||{}));
  return Math.abs(c.a-span[0])>.001||Math.abs(c.b-span[1])>.001||!!(c.layers?.length||c.grade||c.key||c.visual||c.cuts.length||c.splits.length||c.extra.length||c.highlight.length||c.removed.length||textChanged)
}
function openReview(key,save=true){
  if(!clip||!available||!project?.profiles)return;
  if(!project.markers.length&&!project.profiles?.span20){toast('这场回放没有自动标记，可以在精切页手动点灯');return}
  if(reviewActive&&!key){$('reviewPage').classList.remove('hideSide');alignReview();return}
  ColorDesk.close();MixMonitor.stopMove();Library.menuClose();
  pauseMedia();stopProxy();hideMenus();
  reviewActive=true;
  let state0=state.review||{};
  state0.captions??=!!project.lines.length;
  state0.excluded??={};state0.adjust??={};state0.added??={};state.review=state0;
  let incoming=!!project.profiles.received;
  const fallback=incoming?'received':project.profiles.span20?'span20':'rough20';
  if(!incoming&&state0.profile==='inside10'&&state0.spanFrom)project.profiles.inside10??={};
  if(!project.profiles[key])key=project.profiles[state0.profile]?state0.profile:fallback;
  if(!project.profiles[state0.base]||state0.base==='fine10'||FullSpan.is(state0.base))state0.base=incoming?'received':'rough20';
  if(!incoming&&!project.markers.length)key='span20';
  currentScope=key;sequenceMode=false;chosenOnly=false;
  reviewListOrder=state0.order==='rank'?'rank':'time';
  $('smartName').textContent=scopeTitle('auto');
  for(let b of list('[data-profile]'))b.hidden=!project.profiles[b.dataset.profile];
  $('profiles').classList.toggle('received',incoming);
  $('reviewPage').classList.remove('hidePool','hideSide','theater');
  document.body.classList.remove('zoomed');document.body.classList.add('reviewing');$('reviewPage').hidden=false;
  list('#pages .pageStrip button').forEach(b=>b.classList.toggle('current',b.id==='pageMark'));
  $('rangeZoom').value=0;rangeCenter=null;
  $('reelDuration').textContent=durText(project.meta.duration);
  $('reelOriginal').textContent='原片 '+durText(project.meta.duration);
  $('reelMute').innerHTML=ic(muted?'muted':'volume');reel.muted=muted;
  $('reviewOnlyStar').classList.remove('lit');
  alignReview();
  let target=state0.open?state0.selected:clip.id;
  state0.open=true;
  loadProfile(key,target,save)
}
function closeReview(write=true){
  if(!reviewActive)return;
  reviewActive=false;reviewSerial++;reviewBusy=false;
  LiveCC.close();haltReel();clearReviewFilm();
  $('reviewPage').hidden=true;
  document.body.classList.remove('reviewing');
  if(write&&state){state.review.open=false;markChanged()}
}
function alignReview(){
  if(!reviewActive)return;
  let box=$('reviewPage');
  $('reviewListBtn').classList.toggle('lit',!box.classList.contains('hidePool'));
  $('reviewSideBtn').classList.toggle('lit',!box.classList.contains('hideSide'));
  requestAnimationFrame(()=>{drawReview();drawReelClock()});
}
async function loadProfile(key,selected,save=true){
  if(!reviewActive)return;
  const token=++reviewSerial;
  pauseReel();reviewBusy=true;
  let info=state.review,base=info.base;
  try{
    if(FullSpan.is(key)){await FullSpan.load(key,token,save);return}
    if(FullSpan.is()&&reviewRows[0]?.continuous){sequenceMode=false;chosenOnly=false;reelSelected=null}
    if(Rough.multi(key)&&!profileItems(key).length){
      toast('这档没有可用范围，请换一种初剪节奏或在原片补灯');
      if(!reviewRows.length&&project.profiles.span20)loadProfile('span20');
      return
    }
    if(key==='fine10'){
      let candidates=rowsFor(base).filter(q=>isKept(q.id,base)).map(q=>({id:q.id,a:q.a,b:q.b,t:q.t,members:q.members,manual:q.via==='手动'}));
      if(!candidates.length){toast('请在初剪中至少勾选一段');if(!reviewRows.length)loadProfile(base,selected);return}
      let label=Rough.storage(base)+'|'+candidates.map(q=>[q.id,q.a,q.b,...(q.members||[])].join(':')).join(',');
      if(info.fineFrom!==label||!info.fine){
        const result=await request('narrow',{key:currentKey(),items:candidates});
        if(token!==reviewSerial||!reviewActive)return;
        if(!result.items.length){toast('没有可以继续细切的范围');if(!reviewRows.length)loadProfile(base,selected);return}
        info.fine=result.items;info.fineFrom=label;
        const fineKey=Rough.storage('fine10');
        info.excluded[fineKey]=(info.excluded[fineKey]||[]).filter(id=>result.items.some(x=>x.id===id));
      }
    }else info.base=key;
    currentScope=key;info.profile=key;
    let old=reelSelected;reviewRows=rowsFor(key);packSequence();
    if(!reviewRows.length){toast('这档没有可用标记，请选择另一档');return}
    if(chosenOnly&&!compactRows.length)chosenOnly=false;
    $('reviewOnlyStar').classList.toggle('lit',chosenOnly);
    const availableRows=chosenOnly||sequenceMode?compactRows:reviewRows;
    let next=availableRows.find(x=>x.id===selected);
    if(!next&&old&&save)next=availableRows.reduce((a,b)=>Math.abs(a.t-old.t)<Math.abs(b.t-old.t)?a:b);
    if(!next)next=availableRows.slice().sort((a,b)=>a.order-b.order)[0];
    $('rangeZoom').value=0;rangeCenter=null;
    reelSelected=next;
    buildRangeList();updateReview();
    selectReview(next.id,{at:clamp(next.t-.13,next.a,next.b-.05),save,scroll:'center'});
    if(!save)saveReview()
  }catch(e){showError(e)}
  finally{if(token===reviewSerial)reviewBusy=false}
}
function buildRangeList(){
  FullSpan.setModes();LiveCC.mode();
  if(FullSpan.active()){FullSpan.listRanges();return}
  $('rangeIn').disabled=$('rangeOut').disabled=false;
  const items=entryRows();
  $('rangeCount').textContent=items.length;
  $('rangeListTitle').textContent=currentScope==='fine10'?'细切候选':currentScope==='received'?'交接章节':currentScope==='auto'?'自动推荐':'初剪候选';
  $('rangeOrder').innerHTML=(reviewListOrder==='time'?'时间顺序':'推荐顺序')+ic('sort');
  $('rangeList').innerHTML=items.map(x=>{
    let on=isKept(x.id),order=reviewRows.indexOf(x)+1;
    let tip=[x.title,clock(x.a,true)+' → '+clock(x.b,true),(x.signals||[]).join(' · ')].join('\n');
    return '<div tabindex="0" role="button" class="rr '+(on?'kept ':'')+(x.id===reelSelected?.id?'selected':'')+'" data-mark="'+safe(x.id)+'" title="'+safe(tip)+'">'+
       '<button class="rrPick" role="checkbox" aria-checked="'+on+'" title="'+(on?'从这轮移除':'加入这一轮')+'">'+(on?ic('check'):'')+'</button>'+
       '<div class="thumb">'+(x.image?'<img loading="lazy" alt="" src="'+media(x.image)+'">':ic('movie'))+'<time>'+clock(Math.round(markDuration(x)))+'</time></div>'+
       '<div class="rrText"><div class="rrTitle">'+safe(x.title)+'</div><div class="rrTime">'+clock(x.a,true)+' <span>→</span> '+clock(x.b,true)+'</div><div class="rrWhat"><b>'+pad(order)+'</b>'+safe(x.kind)+' · '+safe(x.members?.length>1?Rough.lamps(x).length+' 处看点':x.signals?.[0]||'标记')+'</div></div></div>'
  }).join('')||'<div class="empty">尚未勾选任何片段</div>';
  $('allStarCount').textContent='已选 '+compactRows.length+' / '+reviewRows.length+' 段';
  $('selectBin').textContent=compactRows.length===reviewRows.length?'全不选':'全选';
  $('reviewFinish').disabled=!compactRows.length||!!budgetBlocked();
  $('reviewCSV').disabled=!compactRows.length;
  $('watchSequence').disabled=!compactRows.length;
  $('reviewOnlyStar').disabled=!compactRows.length&&!chosenOnly;
  $('narrowMark').disabled=!compactRows.length;
  $('reviewMulti').disabled=!compactRows.length||!!budgetBlocked();
}
function updateReview(){
  if(!reviewActive)return;
  list('[data-profile]').forEach(b=>b.classList.toggle('selected',b.dataset.profile===currentScope));
  $('rangeSourceCount').textContent='选中 '+compactRows.length+' 段';
  $('rangeTotal').textContent=durText(chapterLength);
  $('rangeTotal').classList.toggle('over',!!overBudget());
  let total=project.meta.duration;
  $('scopeBar').firstChild.style.width=Math.min(100,chapterLength/total*100)+'%';
  $('scopeBar').title='保留了原片的 '+(chapterLength/total*100).toFixed(1)+'%';
  $('scopeDetail').textContent=overBudget()?'超出所选时长，请取消勾选或缩短部分章节后再导出。':currentScope==='auto'?
    (project.options.mode==='listen'?'本机听写和情绪识别，按本场表现筛选，不设时长。':'按本场线索自动筛选，不设时长。'):
    currentScope==='fine10'?'只从「'+scopeTitle(state.review.base)+'」已选片段里收紧范围。':
    currentScope==='received'?'沿用收到的章节、原片时间码和字幕，可以继续细切。':'保留铺垫和回应。取消勾选可排除该段，原片不变。';
  $('narrowMark').textContent=currentScope==='fine10'?'回到上一步':'继续细切';
  $('narrowMark').disabled=currentScope!=='fine10'&&!compactRows.length;
  $('watchOriginal').classList.toggle('active',!sequenceMode);$('watchSequence').classList.toggle('active',sequenceMode);
  $('reelLoop').classList.toggle('lit',reelLoop);
  $('labelCount').textContent=compactRows.length+' 段';
  $('reelDuration').textContent=durText(sequenceMode?chapterLength:total);
  document.querySelector('#rangeLabels .rulerName').textContent=sequenceMode?'串看时间':'原片时间';
  $('reelOverview').firstElementChild.textContent=sequenceMode?'已选章节':'整场回放';
  $('watchOriginal').textContent=project.profiles.received?'交接片':'原回放';
  $('reelTip').textContent=sequenceMode?'按原片时间依次串看已勾选章节':'点色块预览，双击精切';
  $('trimInfo').textContent=scopeTitle(currentScope)+'  ·  '+durText(chapterLength);
  updateReviewSelection();
  drawReview()
}
function updateReviewSelection(){
  let x=reelSelected;if(!reviewActive||!x)return;
  let c=clipById(x.id);
  $('rangeTitle').textContent=x.title;
  $('rngKind').textContent=x.kind;
  if($('rngName').dataset.id!==x.id||document.activeElement!==$('rngName'))$('rngName').value=x.title;
  $('rngName').dataset.id=x.id;
  $('rangeReset').disabled=!state.review.adjust[Rough.storage()]?.[x.id];
  $('rngTiming').innerHTML='<span class="number">'+(project.profiles.received?'原片 ':'')+clock(x.origin,true)+' → '+clock(x.origin+x.b-x.a,true)+'</span><b>'+clock(Math.round(x.b-x.a))+'</b>';
  $('rngTiming').title='原直播中的起止时间';
  $('rngReason').textContent=(x.signals||[]).slice(0,3).join(' · ');
  Rough.detail(x);
  if(FullSpan.active()){FullSpan.detail();return}
  $('rngEdited').hidden=!sameEdit(c);
  $('why').innerHTML='<span class="label">'+clock(x.origin+x.t-x.a,true)+'</span><div class="separator"></div><span>'+safe((x.signals||[]).slice(0,2).join(' · '))+'</span>';
  $('why').title=[x.setup,x.reason].filter(Boolean).join(' → ');
  for(let row of list('.rr'))row.classList.toggle('selected',row.dataset.mark===x.id);
}
function selectReview(id,opts={}){
  let q=reviewRows.find(x=>x.id===id);
  if(!q)return;
  if(sequenceMode&&!isKept(id))sequenceMode=false;
  reelSelected=q;state.review.selected=id;
  if(opts.scroll!==false)$('rangeList').querySelector('[data-mark="'+q.id+'"]')?.scrollIntoView({block:opts.scroll==='center'?'center':'nearest'});
  if(opts.save!==false)saveReview();
  let t=opts.at??q.a;
  if(Number($('rangeZoom').value))rangeCenter=reviewPos(t);
  reelAt=t;
  prepareReelCC();updateReview();seekReel(t,!!opts.play)
}
function moveReview(dir){
  if(FullSpan.active()){FullSpan.step(dir);return}
  let rows=sequenceMode?compactRows:entryRows();if(!rows.length)return;
  let i=rows.findIndex(x=>x.id===reelSelected.id),j=(i+dir+rows.length)%rows.length;
  selectReview(rows[j].id,{play:!reel.paused})
}
function rematchSelection(){
  const before=sequenceMode;
  packSequence();if(!compactRows.length)chosenOnly=false;
  $('reviewOnlyStar').classList.toggle('lit',chosenOnly);
  if(before!==sequenceMode){$('rangeZoom').value=0;rangeCenter=null}
  buildRangeList();updateReview();saveReview();
  if((chosenOnly||sequenceMode)&&!isKept(reelSelected.id)&&compactRows.length)selectReview(compactRows[0].id)
}
function toggleKeep(id){
  if(FullSpan.active()){toast('连续选段只保留当前一段，可点左侧备选更换');return}
  pauseReel();let bag=state.review.excluded;
  let ex=new Set(bag[Rough.storage()]||[]);
  if(ex.has(id))ex.delete(id);else ex.add(id);
  bag[Rough.storage()]=[...ex];rematchSelection()
}
function setSequence(on,play=false){
  if(on&&!compactRows.length)return;
  pauseReel();sequenceMode=on;
  $('rangeZoom').value=0;rangeCenter=null;
  const row=on?(play?compactRows[0]:compactRows.find(x=>x.id===reelSelected?.id)||compactRows[0]):reelSelected;
  selectReview(row.id,{play,at:play?row.a:clamp(reelAt,row.a,row.b-.05)})
}
function trimReview(side,at=reelAt,preview=false){
  if(FullSpan.active()){FullSpan.trim(side);return}
  const q=reelSelected;
  if(!reviewActive||reviewBusy||!q)return;
  pauseReel();
  const raw=profileItems(currentScope).find(x=>x.id===q.id);
  if(!raw)return;
  const adj=state.review.adjust[Rough.storage()]??={};
  if(side==='reset'){delete adj[q.id]}
  else{
    const [lo,hi]=Rough.limits(q);
    if(at<lo-.001||at>hi+.001){toast(Rough.multi(currentScope)?'请避开相邻片段，单段最长 6 分钟':'请在这一章的范围里设置入点和出点');return}
    const a=side==='a'?Math.max(lo,at):q.a,b=side==='b'?Math.min(hi,at):q.b;
    if(a>q.t||b<=q.t){toast('初剪需保留亮灯时刻，可在精切里自由调整');return}
    if(b-a<.5){toast('请至少留半秒');return}
    adj[q.id]={a:round(a),b:round(b)}
  }
  reviewRows=rowsFor(currentScope);
  packSequence();buildRangeList();
  const next=reviewRows.find(x=>x.id===q.id);
  const focus=preview?(side==='a'?next.a:next.b-2):reelAt;
  selectReview(q.id,{at:clamp(focus,next.a,next.b-.04),scroll:false})
}
function renameChapter(){
  if(FullSpan.active()){FullSpan.rename($('rngName').value);return}
  const box=$('rngName'),c=clipById(box.dataset.id);if(!c||!reviewActive)return;
  const name=box.value.trim().replace(/[\r\n]+/g,' ').slice(0,42)||c.title;
  box.value=name;
  if(name===c.title)return;
  c.title=name;
  for(let q of reviewRows)if(q.id===c.id)q.title=name;
  packSequence();buildRangeList();updateReview();saveReview()
}
function editCurrentMark(){
  if(FullSpan.active()){FullSpan.board();return}
  if(!reviewActive||!reelSelected)return;
  let x=reelSelected,c=clipById(x.id);
  if(!c)return;
  const stored=sameEdit(c);
  closeReview(true);filter='all';showPool(true);setGrid(true);switchPane('caption');
  if(!stored){
    c.a=x.a;c.b=x.b;c.loadedSpan=[x.a,x.b];
    c.settings.trim=false;c.settings.accent=false;
    const sub=FullSpan.sourceClip(x);
    c.edits=copy(sub.edits);c.timing=copy(sub.timing);c.extra=copy(sub.extra);
    c.inherited={edits:copy(c.edits),timing:copy(c.timing)};
    if(project.profiles.received){c.origin=x.origin;c.originAnchor=x.a}
  }
  sourceMode=false;resetView();activate(x.id);markChanged();
  if(stored)toast('保留了上一版精切，可继续修改')
}
function addReviewLamp(){
  if(FullSpan.active()){FullSpan.pin();return}
  if(!reviewActive||!reelSelected||reviewBusy)return;
  pauseReel();
  const t=round(reelAt),home=currentScope,all=rowsFor(home),key=currentKey();
  if(home==='fine10'||project.profiles.received||sequenceMode){
    const here=reviewRows.find(r=>r.a<=t&&t<=r.b);
    if(here){selectReview(here.id,{at:t});editCurrentMark();go(t);toast('这一段已经打灯，已在精切中定位到播放头');return}
    toast('请先回到初剪，在原回放上补灯');return
  }
  const inside=all.find(r=>r.a<=t&&t<=r.b);
  if(inside){selectReview(inside.id,{at:t});toast('这里已经有一盏灯，可以直接调整这段');return}
  if(all.length>=150||state.clips.length>=800){toast('这一轮已达到标记上限');return}
  const story=Rough.multi(home)&&Rough.style()==='story';
  let start=Math.max(0,t-(story?40:11)),end=Math.min(project.meta.duration,t+(story?35:9));
  for(let x of all.concat(profileItems(home))){
    if(x.a<t&&t<x.b){toast('这里在原建议范围内，可先还原该段再调整');return}
    if(x.b<=t)start=Math.max(start,x.b);
    if(x.a>=t)end=Math.min(end,x.a)
  }
  if(end-start<.51){toast('这里距离已有章节太近，请选择稍远的位置');return}
  const id='h'+Date.now().toString(36);
  const marker={id,t,a:round(start),b:round(end),title:'手动标记 '+clock(t,true),kind:'手动',via:'手动',
    rank:0,signals:['手动点灯'],pts:24,reason:'',setup:''};
  const c=initialClip(marker);c.settings=copy(pref());c.musicInfo=clip?.musicInfo;
  state.clips.unshift(c);(state.review.added[Rough.storage(home)]??=[]).push(marker);
  chosenOnly=false;$('reviewOnlyStar').classList.remove('lit');
  reviewRows=rowsFor(home);packSequence();buildRangeList();selectReview(id,{at:t});
  toast(overBudget()?'已补灯，手动增加的时长会一起保留':'已加入串看，可设置入点和出点');
  request('posters',{key,clips:[{id,t}]}).then(items=>{
    const live=clipById(id);if(!live||currentKey()!==key||!items[0]?.image)return;
    live.image=items[0].image;markChanged();
    if(reviewActive&&currentScope===home){
      const found=reviewRows.find(m=>m.id===id);if(found)found.image=live.image;
      packSequence();buildRangeList()
    }else if(!reviewActive)showList()
  }).catch(()=>{})
}
function exportReview(mode='handoff'){
  if(!reviewActive||!compactRows.length){toast('先勾选要导出的章节');return}
  if(mode==='handoff'&&budgetBlocked()){toast(chapterLength>5400?'交接总长上限为 90 分钟，请减少勾选':'请先将已选章节缩短到本档时长内');return}
  pauseReel();
  const marker=mode==='markers',single=FullSpan.active();
  const clips=compactRows.map(Rough.outgoing);
  const hasLines=single?reelCaptions.length:project.lines.length||clips.some(x=>x.extra?.length);
  modal(titleBar(marker?'导出标记':single?'导出连续视频':'导出交接视频','send')+
    '<div class="details">'+(clips[0].image?'<img src="'+media(clips[0].image)+'">':'')+'<div><b>'+safe(scopeTitle(currentScope))+'</b>已选 '+clips.length+' 段　·　'+durText(chapterLength)+(overBudget()?'（含手动加长）':'')+'</div></div>'+
    (marker?'<p>记录所选范围的原片时间、入点和出点。段内有多个看点时另附看点表。</p>':
    '<div class="opRow"><label>清晰度</label><select id="joinSize"><option value="1080">1080p 高清</option><option value="720">720p 省空间</option></select></div>'+
    (hasLines?(single?'<div class="opRow"><label>字幕</label><select id="spanText"><option value="soft">接剪 · 可开关字幕</option><option value="burn">B 站 · 字幕压进画面</option><option value="none">不带新字幕</option></select></div><p id="spanTextHint" class="footerNote"></p>':'<label class="setting">内嵌可关闭的字幕<input type="checkbox" id="softText" checked class="toggle"></label>'):'')+
    (single?'<div class="footerNote">原片 '+FullSpan.rangeText(clips[0])+'。从入点连续保留到出点，章节只用于跳转。包含原片范围表，启用字幕时另附可修改的 SRT。</div>':'<div class="footerNote">按原片顺序合成一条 MP4，每段一个可跳转章节。保留原构图和原声，带上已改的字幕和原片位置。精切时的删减、配乐和推近效果不写入交接文件。</div><p>将这条视频拖进点灯可恢复章节。接收方无需原直播文件。</p>'))+
    (marker?'':'<button class="exJump" id="exchangeReview">'+ic('multi')+'<span>'+(single?'导出单段接剪包':'按章节分成独立素材')+'<b>PR、达芬奇、剪映、必剪</b></span>'+ic('right')+'</button>')+
    '<div class="actions"><button class="secondary" data-close>取消</button><button class="primary" id="exportJoined">选择位置并导出</button></div>');
  if(!marker)$('exchangeReview').onclick=()=>Exchange.open({height:$('joinSize')?.value});
  if($('spanText')){
    $('spanText').onchange=()=>{
      $('spanTextHint').textContent={soft:'文字轨可以开关，外观由播放器控制。',burn:'套用监看器里的颜色、位置和字号，字幕将固定在画面中。',none:'保留原片已有的画面文字，不附加字幕文件。'}[$('spanText').value]
    };
    $('spanText').onchange()
  }
  $('exportJoined').onclick=async()=>{
    const settings={pixels:Number($('joinSize')?.value||1080),soft:$('softText')?.checked!==false,profile:currentScope};
    if(single&&!marker)Object.assign(settings,{soft:$('spanText')?.value==='soft',burn:$('spanText')?.value==='burn',captionStyle:LiveCC.config()});
    let folder=await request('folder');if(!folder)return;
    try{
      await saveNow();
      const out=await perform('export',{mode,key:currentKey(),folder,settings,clips},marker?'导出标记':'生成带章节的 MP4',project.meta.name,single?'整段仅编码一次，保留中间全部画面、原声和停顿。':'只导出勾选的片段，按原片时间排列。取消会清理本次未完成的视频。');
      modal('<h2 class="success">'+ic('check')+(marker?'标记已导出':single?'连续视频已完成':'交接视频已完成')+'</h2><p>'+safe(out.files[0])+'</p>'+
        (marker?'':single?'<div class="infoCard"><b>一段连续视频 · '+durText(chapterLength)+'</b>原片 '+FullSpan.rangeText(clips[0])+'。将 MP4 拖入点灯可查看章节。</div>':'<div class="infoCard"><b>'+clips.length+' 个章节 · '+durText(chapterLength)+'</b>只需交接这一条 MP4。用支持章节的播放器可跳转，也能在点灯里继续细切。</div>')+
        '<div class="actions"><button class="secondary" data-close>完成</button>'+(marker?'':'<button class="secondary" id="readJoined">打开章节</button>')+'<button class="primary" id="reveal">打开文件夹</button></div>');
      $('reveal').onclick=()=>request('reveal',{path:out.folder}).catch(showError);
      if(!marker)$('readJoined').onclick=()=>{hideModal();inspectFile(out.files[0])}
    }catch(e){showError(e)}
  }
}
$('reviewListBtn').onclick=()=>{$('reviewPage').classList.toggle('hidePool');alignReview()};
$('reviewSideBtn').onclick=$('closeReelSide').onclick=()=>{$('reviewPage').classList.toggle('hideSide');alignReview()};
$('reviewOnlyStar').onclick=()=>{
  chosenOnly=!chosenOnly;$('reviewOnlyStar').classList.toggle('lit',chosenOnly);buildRangeList();
  if(chosenOnly&&!isKept(reelSelected.id)&&compactRows.length)selectReview(compactRows[0].id)
};
$('selectBin').onclick=()=>{pauseReel();state.review.excluded[Rough.storage()]=compactRows.length===reviewRows.length?reviewRows.map(q=>q.id):[];rematchSelection()};
$('rangeOrder').onclick=()=>{reviewListOrder=reviewListOrder==='time'?'rank':'time';buildRangeList();saveReview();$('rangeList').querySelector('.selected')?.scrollIntoView({block:'nearest'})};
$('rangeList').onclick=e=>{
  let row=e.target.closest('.rr');if(!row)return;
  let id=row.dataset.mark;
  if(e.target.closest('.rrPick')){toggleKeep(id);return}
  selectReview(id,{scroll:false,play:!reel.paused})
};
$('rangeList').ondblclick=e=>{if(e.target.closest('.rr')&&!e.target.closest('.rrPick'))editCurrentMark()};
$('rangeList').onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('.rr')){e.preventDefault();e.stopPropagation();selectReview(e.target.dataset.mark)}};
list('[data-profile]').forEach(b=>b.onclick=()=>{if(!reviewBusy)loadProfile(b.dataset.profile,reelSelected?.id)});
$('narrowMark').onclick=()=>{if(FullSpan.active()){FullSpan.narrow();return}if(!reviewBusy)loadProfile(currentScope==='fine10'?state.review.base:'fine10',reelSelected?.id)};
$('editMark').onclick=editCurrentMark;
$('reviewFinish').onclick=()=>exportReview();
$('reviewCSV').onclick=()=>exportReview('markers');
$('watchSequence').onclick=()=>{reelLoop=false;setSequence(true,true)};
$('watchOriginal').onclick=()=>setSequence(false);
$('rngName').onfocus=()=>pauseReel();
$('rngName').onchange=renameChapter;
$('rngName').onkeydown=e=>{
  e.stopPropagation();if(e.isComposing)return;
  if(e.key==='Escape'){e.target.value=FullSpan.active()?reelSelected.title:clipById(e.target.dataset.id)?.title||'';e.target.blur()}
  else if(e.key==='Enter'){e.preventDefault();e.target.blur()}
};
$('rangeIn').onclick=()=>trimReview('a');
$('rangeOut').onclick=()=>trimReview('b');
$('rangeReset').onclick=()=>trimReview('reset');
$('reelAdd').onclick=addReviewLamp;
