'use strict';
const defaults={music:'off',volume:29,voice:100,crop:false,style:'light',position:'low',trim:true,captions:true,size:100,punch:false,focus:50,duck:true,accent:true,srt:true,pixels:1080,smooth:false};
let project=null,state=null,clip=null,sourceMode=false,pane='caption',seq=0,where=0,videoSource=null;
let pendingRead=null,proxyToken=0,autostart=false,available=false,muted=false,focusChange=false;
let slice=null,cutPlan=null,sceneA=0,sceneB=0,undoStack=[],redoStack=[],lastUndo='',lastUndoAt=0;
let saveTimer=null,pendingSave=null,changed=false,revision=Date.now(),order='rank',filter='all',loaderWait=null;
let playingLine=null,hotText='',lastTouch=0,frameTimer=0,opLock=false;
let showOmitted=false;
const video=$('video'),music=$('music');
const pref=()=>clip?.settings||defaults;
const currentKey=()=>project.meta.id;
const clipById=id=>state?.clips.find(x=>x.id===id);
function initialClip(row){
  return Object.assign({edits:{},timing:{},extra:[],cuts:[],splits:[],removed:[],highlight:[],starred:false,settings:{...defaults}},row.origin!=null?{originAnchor:row.a}:{},copy(row))
}
function snapshot(){return {clips:copy(state.clips),last:state.last,where}}
function beforeChange(group=''){
  if(!state||opLock)return;
  let now=Date.now();
  if(!group||group!==lastUndo||now-lastUndoAt>775){
    undoStack.push(snapshot());if(undoStack.length>60)undoStack.shift();
  }
  redoStack=[];lastUndo=group;lastUndoAt=now;buttonsHistory()
}
function buttonsHistory(){$('undo').disabled=!undoStack.length;$('redo').disabled=!redoStack.length}
function markChanged(){
  if(!state)return;
  changed=true;
  $('saveLabel').textContent='保存中';
  clearTimeout(saveTimer);saveTimer=setTimeout(()=>saveNow().catch(showError),340)
}
async function saveNow(){
  clearTimeout(saveTimer);if(!project||!state)return;
  if(!changed){if(pendingSave)await pendingSave;return}
  const obj={key:currentKey(),state:copy(state),rev:++revision};
  changed=false;
  let mine=request('save',obj);pendingSave=mine;
  try{await mine;if(pendingSave===mine&&!changed)$('saveLabel').innerHTML=ic('check')+' 已保存'}
  catch(e){changed=true;$('saveLabel').textContent='未保存';throw e}
  finally{if(pendingSave===mine)pendingSave=null}
}
function goHistory(forward=false){
  let stack=forward?redoStack:undoStack,opposite=forward?undoStack:redoStack;
  if(!stack.length)return;
  pauseMedia();opposite.push(snapshot());let prev=stack.pop();
  state.clips=prev.clips;state.last=prev.last;lastUndo='';buttonsHistory();
  activate(prev.last,{at:prev.where,keepScene:true});markChanged();
}
function openProject(payload,bed='off',display=''){
  pauseMedia();closeReview(false);stopProxy();clearTimeout(saveTimer);changed=false;
  project=payload.project;
  let rows=project.markers.map(initialClip),saved=payload.state||{};
  if(!rows.length){
    rows=[initialClip({id:'blank',title:'手动选择一段',t:Math.min(15,project.meta.duration/2),a:0,b:Math.min(30,project.meta.duration),kind:'手动',via:'手动',rank:1,signals:['手动片段'],reason:'这场没有明确的高光。可在下方整场回放中补灯。'})]
  }
  if(bed!=='off')for(let c of rows)c.settings.music=bed;
  state={clips:rows,last:rows[0].id,custom:null,showLibrary:!!saved.showLibrary};
  if(Array.isArray(saved.clips)&&saved.clips.length){
    const prepared=saved.clips.filter(x=>x&&Number.isFinite(x.a)&&Number.isFinite(x.b)&&x.a>=0&&x.b<=project.meta.duration+.03&&x.b>x.a);
    if(prepared.length){
      state.clips=prepared.map(x=>{let z=initialClip(x);z.settings={...defaults,...z.settings};return z});
      state.last=clipById(saved.last)?saved.last:state.clips[0].id;
      state.custom=saved.custom||null;
    }
  }
  available=payload.exists;clip=null;filter='all';order=['fav','time'].includes(saved.order)?saved.order:'rank';state.order=order;sourceMode=false;
  state.review=copy(saved.review||{});Rough.init(state.review);
  $('splash').hidden=true;$('home').hidden=true;$('homehead').hidden=true;
  $('studio').hidden=false;$('editTools').hidden=false;$('projectname').hidden=false;
  $('filename').textContent=project.meta.name;$('projectname').title=project.meta.name+' · 切换回放';
  $('fullDuration').textContent=clock(project.meta.duration,true);
  $('screen').style.setProperty('--aspect',project.meta.width/project.meta.height);
  $('saveLabel').innerHTML=ic('check')+' 已保存';
  $('query').value='';$('searchBox').hidden=true;$('listModes').hidden=false;
  $('results').hidden=true;$('lights').hidden=false;
  document.body.classList.remove('zoomed','home');hideMenus();ColorDesk.close();Library.reset();resetWorkspace();
  undoStack=[];redoStack=[];buttonsHistory();switchPane('caption');
  let watch=!!(available&&(project.markers.length||project.profiles?.span20)&&(display||state.review.open));
  activate(state.last,{silent:true,noLoad:watch});
  Library.load();
  if(!watch&&state.showLibrary)Library.toggle(true,false);
  if(watch)openReview(display||state.review.profile,false);
  if(!available){toast('原视频已移动，请重新导入原片。',true,6000)}
  else if(project.warnings?.length)toast(project.warnings.join('  '),false,6000);
  else if(!project.markers.length&&!watch)toast('没有找到明显的高光，可以在下方整场时间轴补一盏灯。',false,5000);
}
function sortedClips(){
  return state.clips.slice().filter(x=>filter==='all'||(filter==='hand'?x.via==='手动':x.starred)).sort((x,y)=>order==='time'?x.t-y.t:order==='fav'?(Number(!!y.starred)-Number(!!x.starred)):x.rank-y.rank)
}
const orderText={rank:'推荐顺序',time:'时间顺序',fav:'收藏优先'};
function card(c){
  let tip=clock(c.t,true)+'　'+(c.kind||'高光')+'\n'+c.title+'\n'+(c.signals||[]).join(' · ');
  return '<div class="light '+(clip?.id===c.id?'active':'')+'" tabindex="0" role="button" aria-label="'+safe(c.title)+'" title="'+safe(tip)+'" data-id="'+safe(c.id)+'">'+
   '<div class="thumb">'+ic('movie')+(c.image?'<img loading="lazy" alt="" src="'+media(c.image)+'">':'')+'<time>'+clock(durationOf(c))+'</time></div>'+
   '<div class="ltInfo"><span class="ltTitle" title="'+safe(c.title)+'">'+safe(c.title)+'</span>'+
   '<div class="ltMeta"><span class="badge" data-k="'+safe(c.kind)+'">'+safe(c.kind)+'</span><span class="number">'+clock(c.t,true)+'</span>'+
   '<button class="starSmall '+(c.starred?'on':'')+'" title="'+(c.starred?'取消收藏':'收藏')+'">'+ic('star',c.starred)+'</button></div></div></div>';
}
function showList(scroll=false){
  if(!state)return;
  $('count').textContent=sortedClips().length;$('poolTitle').textContent=filter==='all'?'高光片段':filter==='star'?'收藏':'手动标记';
  $('starCount').textContent=state.clips.filter(c=>c.starred).length||'';
  list('#listModes button').forEach(x=>x.classList.toggle('active',x.dataset.mode===filter));
  let items=sortedClips(),el=$('lights');
  let old=el.scrollTop;
  el.innerHTML=items.map(card).join('')||'<div class="empty">'+ic('star')+'<span>'+(filter==='hand'?'按 L 可以手动标记高光':'还没有收藏<br>点星星可以保留片段')+'</span></div>';
  el.querySelectorAll('img').forEach(img=>img.onerror=()=>img.remove());
  if(scroll){
    let row=el.querySelector('.active');
    if(row)row.scrollIntoView({block:'nearest'})
  }else el.scrollTop=old;
  const modes={listen:'离线听写',signal:'纯声画',sub:'字幕文件',embedded:'内嵌字幕',chapters:'交接视频'};
  $('listFooter').innerHTML='<span>'+ic('wave')+safe(modes[project.options.mode])+(project.chatcount?' + 弹幕':'')+'</span><button id="byOrder" class="textbtn">'+orderText[order]+ic('sort')+'</button>';
  $('byOrder').onclick=sortClips
}
function addStar(c){
  beforeChange();c.starred=!c.starred;showList();updateHead();drawOverview();markChanged()
}
function sortClips(){order=order==='rank'?'time':order==='time'&&state.clips.some(x=>x.starred)?'fav':'rank';state.order=order;markChanged();showList(true);toast('当前排序 · '+orderText[order])}
function stepClip(delta){
  const rows=sortedClips();if(!rows.length)return;
  const i=rows.findIndex(x=>x.id===clip.id);
  activate(rows[(i+delta+rows.length)%rows.length].id)
}
function updateHead(){
  $('clipTitle').value=clip.title;$('inspectName').textContent=clip.title;
  let length=[...clip.title].reduce((a,c)=>a+(c.charCodeAt(0)<128?9:15),20);
  $('clipTitle').style.width=Math.max(80,length)+'px';
  $('star').innerHTML=ic('star',clip.starred);$('star').classList.toggle('active',clip.starred);
  list('#viewModes button').forEach(b=>b.classList.toggle('active',b.dataset.view===(sourceMode?'source':'draft')));
  let clues=(clip.signals||[]).slice(0,3).join(' · ')||'手动片段';
  let reason=clip.setup?clip.setup+' → '+clip.reason:clip.reason||'';
  let saving=cutPlan?.reduced||0;
  $('why').innerHTML='<span class="label">'+ic('lamp')+clock(clip.t,true)+'</span><div class="separator"></div><span>'+safe(clues)+'</span>'+(saving>.12?'<span class="cutshort">精简 '+saving.toFixed(1)+' 秒</span>':'');
  $('why').title=reason||clues;
  $('resetClip').title=clip.via==='手动'?'移除手动标记':'还原程序建议的范围、台词和效果';
  $('resetClip').innerHTML=ic('reset')+(clip.via==='手动'?'移除':'还原');
  $('export').disabled=!available;$('pageExport').disabled=!available;trackState();sourceLayout();
}
function activate(id,opts={}){
  const next=clipById(id);if(!next)return;
  pauseMedia();slice=null;lastTouch=0;
  let same=clip&&clip.id===id;
  clip=next;state.last=id;hotText='';playingLine=null;if(!same){resetView();showOmitted=false;$('captions').scrollTop=0;}
  if(!same||!opts.keepScene){sceneA=Math.max(0,clip.a-2.0);sceneB=Math.min(project.meta.duration,clip.b+2.0)}
  else {sceneA=Math.min(sceneA,clip.a);sceneB=Math.max(sceneB,clip.b)}
  recompute();
  where=clamp(opts.at??(sourceMode?clip.a:nextValid(clip.a)),sceneA,sceneB);
  Library.activate(same);
  updateHead();showList(true);showCaptions();setControls();drawAll();
  if(!opts.silent)markChanged();
  if(opts.noLoad){showTime();return}
  if(available)go(where,!!opts.play);
  else{showVideoError('没有找到原视频，回到首页可重新导入。');showTime()}
}
function intervalsFor(c){
  let gaps=[...(c.cuts||[])];
  if(c.settings?.trim)for(let q of project.quiet)if(q[0]>=c.a+.06&&q[1]<=c.b-.06&&q[1]>q[0]+.15)gaps.push(q);
  for(let id of c.removed||[]){
    let i=Number(id),z=project.lines[i];if(!z)continue;
    let span=c.timing?.[id]||z;
    let s=Math.max(span[0]-.085,c.timing?.[i-1]?.[1]??project.lines[i-1]?.[1]??c.a);
    let e=Math.min(span[1]+.085,c.timing?.[i+1]?.[0]??project.lines[i+1]?.[0]??c.b);gaps.push([s,e])
  }
  let merged=[];
  for(let [start,end] of gaps.sort((x,y)=>x[0]-y[0])){
    let a=Math.max(c.a,start),b=Math.min(c.b,end);
    if(b<=a+.018)continue;
    let last=merged.at(-1);if(last&&a-last[1]<.10)last[1]=Math.max(last[1],b);else merged.push([a,b]);
  }
  let ranges=[],t=c.a;
  for(let [a,b] of merged){if(a-t>.10)ranges.push([round(t),round(a)]);t=b}
  if(c.b-t>.10)ranges.push([round(t),c.b]);
  if(c.splits?.length){
    let points=[...c.splits].sort((x,y)=>x-y);
    ranges=ranges.flatMap(([a,b])=>{let cuts=[];for(let p of points){if(p-a>=.1&&b-p>=.1){cuts.push([a,p]);a=p}}cuts.push([a,b]);return cuts});
  }
  const duration=round(ranges.reduce((total,x)=>total+x[1]-x[0],0));
  return {ranges,gaps:merged,duration,reduced:Math.max(0,c.b-c.a-duration)};
}
function durationOf(c){return intervalsFor(c).duration}
function recompute(){
  if(!clip)return;
  cutPlan=intervalsFor(clip);
  Library.followCuts();
  cutPlan.rows=[];
  let lines=project.lines;
  let first=0,hi=lines.length;
  while(first<hi){let m=(first+hi)>>1;if(lines[m][1]<=clip.a)first=m+1;else hi=m}
  while(first>0&&lines[first-1][1]>clip.a-4.01)first--;
  for(let i=first;i<lines.length&&lines[i][0]<clip.b+5;i++){
    let [a,b,text]=lines[i];let key=String(i);if(clip.timing[key])[a,b]=clip.timing[key];if(b<=clip.a||a>=clip.b)continue;
    cutPlan.rows.push({a:Math.max(clip.a,a),b:Math.min(clip.b,b),i:key,text:clip.edits[key]??text,removed:clip.removed.includes(key),hot:clip.highlight.includes(key)});
  }
  clip.extra.forEach(({a,b,text},idx)=>{if(a<clip.b&&b>clip.a)cutPlan.rows.push({a:Math.max(clip.a,a),b:Math.min(clip.b,b),text,i:String(-1-idx),manual:true,hot:clip.highlight.includes(String(-1-idx))})});
  cutPlan.rows.sort((a,b)=>a.a-b.a);
  for(let q of cutPlan.rows){
    let match=clip.extra.some(x=>x.text?.trim()&&Math.min(q.b,x.b)-Math.max(q.a,x.a)>.08);
    q.replaced=!q.manual&&match;
    q.excluded=q.removed||q.replaced||!cutPlan.ranges.some(x=>Math.min(q.b,x[1])-Math.max(q.a,x[0])>.07);
  }
  cutPlan.marker=playheadTime(clip.t,false)
}
function playheadTime(t,original=sourceMode){
  if(original)return clamp(t-clip.a,0,clip.b-clip.a);
  let secs=0;
  for(let [a,b] of cutPlan.ranges){if(t<a)break;secs+=Math.min(b,t)-a}
  return Math.max(0,secs)
}
function nextValid(t){
  if(sourceMode)return clamp(t,clip.a,clip.b);
  for(let [a,b] of cutPlan.ranges){if(t<a)return a;if(t<b)return t}
  return clip.b
}
function refreshEdits(changeLines=true){
  recompute();updateHead();
  if(changeLines)showCaptions();
  showList();drawAll();applyVideoLook();showTime();syncBed(true);markChanged();
}
function unreadable(){
  return '<div class="empty">'+ic('text')+'<span>这段没有可用字幕<br>可以手动补一句，或导入字幕文件</span></div>';
}
function updateSubCount(){
  const skipped=cutPlan.rows.filter(q=>q.excluded).length,el=$('showRemoved');
  $('subCount').textContent=cutPlan.rows.filter(q=>!q.excluded&&q.text).length+' 句'+(skipped?'':project.options.mode==='listen'?' · 听写可改':' · 可编辑');
  el.hidden=!skipped||sourceMode;el.textContent=showOmitted?'隐藏已剪':'已剪 '+skipped+' 句';el.classList.toggle('showing',showOmitted);
  $('captions').classList.toggle('draft',!sourceMode&&!showOmitted)
}
$('showRemoved').onclick=()=>{showOmitted=!showOmitted;updateSubCount()};
function showCaptions(){
  let el=$('captions');if(!cutPlan)return;
  let old=el.scrollTop;
  el.innerHTML=cutPlan.rows.map(q=>{
    let off=q.excluded,hot=q.hot;
    let revert=q.manual?'移除补充字幕':(off?'恢复这一句':'把这句话连同视频一起剪掉');
    return '<div class="line '+(off?'off ':'')+(hot?'hot':'')+'" data-ix="'+q.i+'">'+
      '<button class="lineTime" title="定位到 '+clock(q.a,true,true)+'">'+(q.excluded?'—':clock(playheadTime(q.a)))+'</button>'+
      '<div class="lineText" aria-label="编辑字幕" role="textbox" contenteditable="plaintext-only" spellcheck="false">'+safe(q.text)+'</div>'+
      '<div class="lineTools"><button class="emphasis '+(hot?'on':'')+'" title="用亮色强调这句话">'+ic('spark',hot)+'</button>'+
      '<button class="trimLine" title="'+revert+'">'+ic(q.manual?'x':(off?'reset':'scissors'))+'</button></div></div>';
  }).join('')||unreadable();
  updateSubCount();
  el.scrollTop=old;playingLine=null;
  updateCaption(true);
}
function updateCaption(force=false){
  if(!cutPlan)return;
  let q=cutPlan.rows.find(x=>x.a<=where+.016&&where+.016<x.b&&!x.excluded);
  if(sourceMode)q=cutPlan.rows.find(x=>x.a<=where&&where<x.b);
  if(!sourceMode&&cutPlan.gaps.some(([l,r])=>where>=l&&where<r))q=null;
  let id=q?.i||'';
  if(force||id!==playingLine){
    $('captions').querySelector('.current')?.classList.remove('current');
    if(q){
      let row=$('captions').querySelector('[data-ix="'+id+'"]');
      if(row){
        row.classList.add('current');
        if((!video.paused||force||!drag)&&Date.now()-lastTouch>1400&&!document.activeElement?.isContentEditable&&!$('captionPane').hidden)
          row.scrollIntoView({block:'nearest',behavior:'auto'});
      }
    }
    playingLine=id;
  }
  let show=q&&!sourceMode&&pref().captions&&q.text&&where<clip.b&&where>=clip.a;
  $('sub').hidden=!show;
  if(!show){hotText='';return}
  let emphasis=q.hot||(pref().accent&&clip.t>=q.a-.075&&clip.t<q.b-.075);
  let key=q.i+'|'+q.text+'|'+pref().style+'|'+emphasis;
  if(key!==hotText||force){
    let b=document.createElement('b');b.textContent=q.text;$('sub').replaceChildren(b);
    $('sub').className=pref().style+((emphasis&&pref().style!=='card')?' hot':'');
    $('sub').style.top=(pref().position==='low'?90.5:pref().position==='top'?18:82.9)+'%';
    let ink=[...q.text].reduce((a,v)=>a+(v.charCodeAt(0)<128?.55:1),0);
    $('sub').style.fontSize='min('+(6.43*pref().size/100)+'cqh,'+(172/Math.max(1,ink))+'cqw)';
    hotText=key;
  }
}
function showTime(){
  if(!clip)return;
  $('clock').textContent=clock(playheadTime(where),false,true);
  $('duration').textContent=clock(sourceMode?clip.b-clip.a:cutPlan.duration,false,true);
  const watch=playheadTime(where);$('viewerCode').textContent=frameCode(watch);$('absolute').textContent=frameCode(sourceMode?where:watch);$('seekViewer').value=1000*clamp(watch/(sourceMode?(clip.b-clip.a):cutPlan.duration||1),0,1);$('seekViewer').style.setProperty('--pos',($('seekViewer').value/10)+'%');
  updateCaption();positionHead();MixMonitor.tick();
}
function switchPane(newPane){
  if(newPane!=='layer'&&ColorDesk.opened)ColorDesk.close();
  pane=newPane;
  $('layerPane').hidden=pane!=='layer';
  $('cutPane').hidden=pane==='caption'||pane==='layer';$('captionPane').hidden=pane!=='caption';list('[data-category]').forEach(el=>el.hidden=el.dataset.category!==pane);$('cutPane').scrollTop=0;showInspector(true);
  if(clip)Library.paneChange();
  list('[data-pane]').forEach(b=>b.classList.toggle('active',b.dataset.pane===pane));
  if(clip){if(pane==='caption')updateCaption(true);else setControls()}
}
function markSmallEdit(target,field){
  if(field==='removed'&&editLocked){toast('先点击 V1 的锁，解锁画面和原声');return}beforeChange();let k=target.i,arr=clip[field];
  if(arr.includes(k))clip[field]=arr.filter(i=>i!==k);else arr.push(k);
  if(field==='removed'&&intervalsFor(clip).duration<.34){
    clip.removed=clip.removed.filter(v=>v!==k);toast('需要保留一小段画面');return
  }
  refreshEdits();
}
function editText(key,text){
  if(!clip)return;
  let q=cutPlan.rows.find(x=>x.i===key);
  text=text.replace(/\s+/g,' ').trim().slice(0,144);
  if(!q||text===q.text)return;
  beforeChange('text-'+key);
  if(q.manual)clip.extra[-1-Number(key)].text=text;
  else clip.edits[key]=text;
  recompute();updateCaption(true);drawTrim();updateSubCount();markChanged()
}
function addText(){
  pauseMedia();
  let s=round(clamp(where,clip.a,Math.max(clip.b-.6,clip.a)));
  modal(titleBar('补一句字幕','text')+'<p>从 '+clock(s,true,true)+' 开始显示，重叠的自动字幕会暂时隐藏。</p><div class="opRow"><input id="extraText" style="max-width:100%" type="text" maxlength="80" placeholder="输入字幕"></div><label class="setting">显示时长<select id="extraLength">'+[1,1.5,2,2.5,3,4,5].map(v=>'<option '+(v===2?'selected':'')+'>'+v+' 秒</option>').join('')+'</select></label><div class="actions"><button class="secondary" data-close>取消</button><button class="primary" id="saveExtra">添加</button></div>');
  $('extraText').focus();
  $('extraText').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)$('saveExtra').click()};
  $('saveExtra').onclick=()=>{
    let text=$('extraText').value.trim();if(!text)return;
    if(clip.extra.length>=100){toast('单条切片最多补 100 句');return}beforeChange();clip.extra.push({a:s,b:Math.min(clip.b,s+parseFloat($('extraLength').value)),text});
    clip.settings.captions=true;sourceMode=false;hideModal();refreshEdits();go(s,false)
  }
}
function rename(){
  if(!clip)return;let str=$('clipTitle').value.trim();
  if(!str){updateHead();return}
  if(str!==clip.title){beforeChange();clip.title=str;showList();updateHead();markChanged()}
}
function setControls(){
  if(!clip)return;
  let settings=pref();
  $('musicSelect').querySelectorAll('option[data-personal]').forEach(o=>o.remove());
  let custom=clip.musicInfo||state.custom;
  if(custom&&custom.file){
    let o=new Option(custom.name,custom.file);o.dataset.personal='true';
    $('musicSelect').add(o,$('musicSelect').options.length-1)
  }
  list('[data-set]').forEach(el=>{
    if(el.type==='checkbox')el.checked=!!settings[el.dataset.set];else el.value=settings[el.dataset.set]
  });
  list('[data-style]').forEach(el=>el.classList.toggle('active',el.dataset.style===settings.style));
  $('look').hidden=!settings.captions;$('soundOpts').hidden=settings.music==='off';$('focusSlider').hidden=!settings.punch;
  for(let id of ['size','volume','voice'])$(id+'Text').textContent=settings[id]+'%';
  setMusic();trackState();
}
function changeSetting(key,val,group=''){
  if(!clip||pref()[key]===val)return;
  beforeChange(group);pref()[key]=val;
  if(sourceMode)sourceMode=false;
  setControls();
  if(key==='trim'){refreshEdits();return}
  updateHead();applyVideoLook();updateCaption(true);syncBed(false);drawTrim();showCaptions();markChanged();MixMonitor.tick(true)
}
function setMusic(){
  let file=pref().music;loadMusicWave(file);
  if(file==='off'){music.pause();return}
  if(file==='bounce'||file==='mystery')file+='.mp3';
  let target=media(file);
  if(music.src!==target){music.src=target;music.load()}
}
function applyVideoLook(){
  if(!clip)return;
  const crop=!sourceMode&&pref().crop;
  const punch=!sourceMode&&pref().punch&&playheadTime(where,false)>=cutPlan.marker-.11&&playheadTime(where,false)<=cutPlan.marker+3.13;
  let cw=crop?.928:1,pw=punch?.803:1;
  let scale=1/(cw*pw),offset=(1-cw)*.5,x2=clamp(pref().focus/100-pw/2,0,1-pw);
  let left=-(offset+cw*x2)*scale*100,top=-cw*(1-pw)*.45*scale*100;
  let val='translate('+left.toFixed(3)+'%,'+top.toFixed(3)+'%) scale('+scale.toFixed(6)+')';
  if(video.style.transform!==val){video.style.transformOrigin='0 0';video.style.transform=val}
  video.volume=muted?0:sourceMode?1:clamp(pref().voice/100,0,1);
  video.muted=muted||(!sourceMode&&soloTrack==='bed');
}
function syncBed(force=false){
  if(!clip||sourceMode||muted||soloTrack==='voice'||pref().music==='off'||video.paused||video.seeking||where<clip.a||where>=clip.b){
    if(!music.paused)music.pause();return
  }
  let t=playheadTime(where,false);
  if(!Number.isFinite(music.duration)||!music.duration)return;
  const goal=t%music.duration;
  if(force||Math.abs(music.currentTime-goal)>.26)music.currentTime=goal;
  let level=pref().volume/100;
  if(pref().duck){let i=Math.floor(where*10);let peak=0;
    for(let j=Math.max(i-3,0);j<i+2&&j<project.wave.length;j++)peak=Math.max(peak,project.wave[j]);
    level*=1-clamp((peak-17)/55,0,1)*.56
  }
  level*=clamp(Math.min(t/.32,(cutPlan.duration-t)/.69),0,1);
  music.volume=clamp(level,0,1);
  if(music.paused)music.play().catch(()=>{});
}
function pauseMedia(){
  $('binSource')?.pause();
  MixMonitor.pause();
  if(typeof reviewActive==='boolean'&&reviewActive)pauseReel();
  if(!raw.paused)raw.pause();
  if(!video.paused)video.pause();
  music.pause();autostart=false;
}
let nextProxy=null;
function clearNextProxy(){
  if(nextProxy)cancel(nextProxy.task.reqId);
  nextProxy=null
}
function queueProxy(){
  if(!videoSource?.ready||video.paused||!clip||nextProxy||videoSource.b>=clip.b-.02||videoSource.b-where>9)return;
  const key=currentKey(),edge=videoSource.b,compatible=!videoSource.original;
  const range=PreviewWindow.range(project.meta,edge,clip,compatible);
  const task=request('read',{key,...range,compatible});
  const entry={key,range,task};nextProxy=entry;
  task.catch(()=>{if(nextProxy===entry)nextProxy=null})
}
function stopProxy(){
  clearNextProxy();
  if(longFilm?.request)cancel(longFilm.request);longFilm=null;
  pauseMedia();clearSource();cancel(pendingRead);pendingRead=null;proxyToken++;
  clearTimeout(loaderWait);$('loader').hidden=true;
  videoSource=null;video.removeAttribute('src');video.load()
}
function showVideoError(message){
  clearTimeout(loaderWait);$('loader').hidden=true;$('playError').hidden=false;
  $('playError').textContent=message;pauseMedia()
}
async function loadProxy(compatible=false){
  if(!project||!available)return;
  let token=++proxyToken;
  cancel(pendingRead);
  clearTimeout(loaderWait);
  $('playError').hidden=true;
  $('waitText').textContent=compatible?'正在生成兼容预览':'准备片段';
  loaderWait=setTimeout(()=>{if(proxyToken===token)$('loader').hidden=false},150);
  videoSource=null;video.pause();music.pause();clearSource();
  const key=currentKey(),range=PreviewWindow.range(project.meta,where,clip,compatible);
  const use=nextProxy?.key===key&&nextProxy.range.a<=where&&nextProxy.range.b>where&&!compatible;
  if(!use)clearNextProxy();
  let p=use?nextProxy.task:request('read',{key,...range,compatible},r=>{if(token===proxyToken)$('waitText').textContent='生成兼容预览 '+Math.round(r.progress*100)+'%'});
  nextProxy=null;
  pendingRead=p.reqId;
  try{
    let value=await p;if(token!==proxyToken)return;
    videoSource={...value,token,ready:false};
    video.src=media(value.file);video.load();requestStrip(value,token);
  }catch(e){if(!e.cancel&&token===proxyToken)showVideoError(e.message)}
  finally{if(token===proxyToken)pendingRead=null}
}
function syncSeek(){
  if(!videoSource||!videoSource.ready)return;
  const seconds=clamp(where-videoSource.a,0,Math.max(0,(video.duration||600)-.042));
  if(Math.abs(video.currentTime-seconds)>.006)video.currentTime=seconds;
  applyVideoLook();showTime();
  if(autostart){autostart=false;video.play().catch(e=>{if(e.name!=='AbortError')showVideoError('播放失败，请重选片段。')})}
}
function go(t,start=false){
  if(!clip)return;
  where=round(clamp(t,0,project.meta.duration));
  autostart=start;
  if(!start&&!video.paused)video.pause();
  showTime();applyVideoLook();syncBed(true);
  if(!available)return;
  const a=Math.min(where,clip.a),b=Math.max(where,clip.b);
  if(b-a>360.01){toast('一个片段最长 6 分钟');return}
  if(videoSource&&videoSource.a<=where+.001&&videoSource.b>=Math.min(where+(start?.125:0),project.meta.duration)-.001){syncSeek();return}
  loadProxy()
}
function updateVideoTime(){
  if(!videoSource?.ready||video.seeking||!clip||!Number.isFinite(video.currentTime))return;
  if(!video.paused&&!(typeof drag!=='undefined'&&drag)){
    where=round(videoSource.a+video.currentTime);
    if(where>=clip.b-.018){
      if(repeatClip){go(nextValid(clip.a),true);return}pauseMedia();where=clip.b;showTime()
    }else if(!sourceMode){
      let target=nextValid(where);
      if(target>where+.018){if(target>=clip.b-.01){if(repeatClip){go(nextValid(clip.a),true);return}pauseMedia();where=clip.b;showTime();return}go(target,true);return}
    }
    if(videoSource&&videoSource.b<clip.b-.02&&where>=videoSource.b-.055){go(where,true);return}
    queueProxy();applyVideoLook();showTime();syncBed(false);
  }
}
function togglePlay(){
  if(!clip||!available)return;
  if(!raw.paused){raw.pause();return}
  if(!video.paused||autostart){pauseMedia();return}
  if(!sourceMode&&cutPlan.duration<.3){toast('片段被全部剪掉了，请先撤销');return}
  const pos=where>=clip.b-.05||where<clip.a||nextValid(where)>=clip.b-.01?clip.a:where;
  go(nextValid(pos),true)
}
function checkFrames(){
  if(video.paused)return;
  updateVideoTime();frameTimer=requestAnimationFrame(checkFrames);
}
function setSourceMode(source){
  pauseMedia();sourceMode=source;resetView(false);updateHead();applyVideoLook();showCaptions();showTime();drawTrim();syncBed(true)
}
video.addEventListener('loadedmetadata',()=>{
  if(!videoSource||videoSource.token!==proxyToken)return;
  videoSource.ready=true;
  syncSeek();sourceLayout()
});
video.addEventListener('loadeddata',()=>{clearTimeout(loaderWait);$('loader').hidden=true;MixMonitor.tick(true)});
video.addEventListener('error',()=>{
  if(!videoSource||!clip||videoSource.token!==proxyToken)return;
  if(videoSource.original){
    loadProxy(true)
  }else showVideoError('无法播放预览。请确认 Windows 支持 H.264 / AAC。')
});
video.addEventListener('play',()=>{
  $('play').innerHTML=ic('pause');$('playOverlay').innerHTML=ic('pause');
  cancelAnimationFrame(frameTimer);frameTimer=requestAnimationFrame(checkFrames);syncBed(true)
});
video.addEventListener('pause',()=>{
  MixMonitor.pause();
  $('play').innerHTML=ic('play');$('playOverlay').innerHTML=ic('play');
  music.pause();cancelAnimationFrame(frameTimer)
});
video.addEventListener('ended',()=>{
  if(!clip||!videoSource?.ready)return;
  if(videoSource.b<clip.b-.02){go(videoSource.b,true);return}
  if(repeatClip){go(nextValid(clip.a),true);return}
  pauseMedia();where=clip.b;showTime()
});
video.addEventListener('seeked',()=>{syncBed(true);showTime()});
video.addEventListener('timeupdate',updateVideoTime);
music.addEventListener('loadedmetadata',()=>syncBed(true));
music.addEventListener('error',()=>{if(pref().music!=='off')toast('找不到配乐，请重新选择',true)});
function manual(t,heading='',playIt=false){
  if(!project)return;
  if(state.clips.length>=800){toast('单个项目最多保留 800 段');return}
  pauseMedia();beforeChange();let mid=clamp(t,0,project.meta.duration);
  let id='m'+Date.now().toString(36);
  let row=initialClip({id,title:heading||'手动标记 '+clock(mid,true),kind:'手动',t:round(mid),
      a:round(Math.max(0,mid-11)),b:round(Math.min(project.meta.duration,mid+9)),rank:0,via:'手动',signals:['手动点灯'],reason:'',setup:''});
  row.settings=copy(pref());row.musicInfo=clip?.musicInfo;
  state.clips.unshift(row);filter='all';reviewSearch(false);
  activate(id,{at:mid,play:playIt});markChanged();toast('已经加灯，拖动两端微调范围');
  let ownKey=currentKey();
  request('posters',{key:ownKey,clips:[{t:mid,id}]}).then(items=>{
    let live=clipById(id);
    if(currentKey()===ownKey&&live&&items[0].image){live.image=items[0].image;showList();markChanged()}
  }).catch(()=>{})
}
function reviewSearch(on=true){
  if(on)showPool(true);$('searchBox').hidden=!on;$('listModes').hidden=on;$('lights').hidden=on;$('results').hidden=!on;
  if(on){$('query').focus();$('query').select();searchText()}else{$('query').value='';showList(true)}
}
function searchText(){
  let text=$('query').value.trim().toLowerCase();
  if(!text){$('results').innerHTML='<div class="empty">'+ic('search')+'输入关键词，查找整场回放。</div>';return}
  let hit=[],el=$('results');
  for(let c of state.clips)if(c.title.toLowerCase().includes(text))hit.push({t:c.t,s:c.title,id:c.id});
  for(let [a,b,s] of project.lines){if(s.toLowerCase().includes(text))hit.push({t:a,s});if(hit.length===180)break}
  el.innerHTML=hit.map((x,i)=>{
    let at=x.s.toLowerCase().indexOf(text);
    return '<button class="searchLine" data-result="'+i+'"><time>'+clock(x.t,true)+(x.id?'　已标记':'　点此加灯')+'</time>'+safe(x.s.slice(0,at))+'<mark>'+safe(x.s.slice(at,at+text.length))+'</mark>'+safe(x.s.slice(at+text.length))+'</button>'
  }).join('')||'<div class="empty">没有找到对应的台词</div>';
  el.querySelectorAll('button').forEach(b=>b.onclick=()=>{
    let x=hit[+b.dataset.result];filter='all';reviewSearch(false);if(x.id)activate(x.id);else manual(x.t,x.s.slice(0,26),false)
  })
}
