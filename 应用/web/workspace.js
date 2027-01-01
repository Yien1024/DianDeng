'use strict';
let lastRack='',currentMenu='',poolOn=true,inspectorOn=true,binOn=true,layoutSize=null;
let poolFull=true, dualWanted=true, rawFollow=true, rawKey='', rawFrame=0, rawPending=null;
const raw=$('raw');
let rawSource=null,rawRequest=null,rawAuto=false;
function clearSource(){
  raw.pause();cancelAnimationFrame(rawFrame);
  if(raw.hasAttribute('src')){raw.removeAttribute('src');raw.load()}
  cancel(rawRequest);rawRequest=null;rawAuto=false;
  rawKey='';rawPending=null;rawSource=null
}
function rawTime(){
  return clamp((rawSource?.a||0)+raw.currentTime,clip.a,clip.b)
}
function displaySource(){
  if(!rawKey||!clip||!videoSource?.ready)return;
  let t=rawTime(),fraction=clamp((t-clip.a)/(clip.b-clip.a),0,1);
  $('sourceTC').textContent=frameCode(t);
  let bar=$('rawSeek');bar.value=fraction*1000;bar.style.setProperty('--pos',100*fraction+'%');
  $('rawDur').textContent=clock(clip.b-clip.a,false,true);
  if(!raw.paused&&t>=clip.b-.021)raw.pause()
}
function setRawFile(value,t,play){
  rawSource=value;rawPending=t;rawAuto=play;
  const url=media(value.file);
  if(raw.src!==url){raw.src=url;raw.load()}else if(raw.readyState)cueSource(t,false,play)
}
async function cueSource(t,reset=false,play=false){
  if(!clip||!videoSource?.ready||!rawKey)return;
  if(reset){raw.pause();rawAuto=false}
  t=clamp(t,clip.a,Math.max(clip.a,clip.b-.036));
  const inside=s=>s&&t>=s.a-.0001&&t<s.b-(play?.06:0);
  cancel(rawRequest);rawRequest=null;
  if(!inside(rawSource)){
    if(inside(videoSource)){setRawFile(videoSource,t,play);return}
    const stamp=rawKey,key=currentKey();
    const p=request('read',{key,...PreviewWindow.range(project.meta,t,clip,!videoSource.original),compatible:!videoSource.original});
    rawRequest=p.reqId;rawPending=t;rawAuto=play;
    try{
      const v=await p;
      if(stamp!==rawKey||key!==currentKey()||rawRequest!==p.reqId)return;
      rawRequest=null;setRawFile(v,t,rawAuto)
    }catch(e){
      if(rawRequest===p.reqId){rawRequest=null;rawAuto=false;rawPending=null;if(!e.cancel)toast('源片预览加载失败')}
    }
    return
  }
  if(!raw.readyState){rawPending=t;rawAuto=play;return}
  rawPending=null;rawAuto=false;
  if(Math.abs(raw.currentTime-(t-rawSource.a))>.009)raw.currentTime=t-rawSource.a;
  displaySource();
  if(play)raw.play().catch(e=>{if(e.name!=='AbortError'&&rawKey)toast('源片暂时无法播放，请稍后重试')})
}
function sourceLayout(){
  let area=$('studio'),wide=innerWidth-(poolOn?$('leftPanel').offsetWidth:0)>=806;
  let pair=!!(clip&&!area.hidden&&dualWanted&&wide&&available&&!inspectorOn&&!sourceMode&&!document.body.classList.contains('zoomed'));
  area.classList.toggle('dual',pair);$('sourceDesk').hidden=!pair;
  $('twoViews').classList.toggle('lit',pair);$('twoViews').title=pair?'切换到单监看器':'并排查看源片和时间线';
  $('longPool').classList.toggle('lit',poolFull&&poolOn);
  area.classList.toggle('tallPool',poolFull);
  if(!pair||!videoSource?.ready){clearSource();return}
  let stamp=videoSource.file+'|'+clip.id;
  $('sourceName').textContent=project.meta.name;
  $('rawFollow').classList.toggle('lit',rawFollow);
  raw.muted=muted;
  if(rawKey!==stamp){
    rawKey=stamp;raw.pause();
    setRawFile(videoSource,clamp(where,clip.a,clip.b-.04),false)
  }else if(raw.paused&&(rawFollow||raw.currentTime+rawSource.a<clip.a||raw.currentTime+rawSource.a>clip.b))cueSource(where);
  displaySource()
}
function updateSource(){
  if(!rawKey||!rawFollow||!raw.paused||!video.paused||video.seeking)return;
  cueSource(where)
}
function toggleSource(){
  if(!rawKey)return;
  if(!raw.paused){raw.pause();return}
  pauseMedia();
  raw.muted=muted;
  const at=rawPending??rawTime();
  cueSource(at>=clip.b-.065?clip.a:at,false,true)
}
function rawTick(){
  if(raw.paused||!rawKey)return;
  displaySource();rawFrame=requestAnimationFrame(rawTick)
}
raw.addEventListener('loadedmetadata',()=>{if(rawKey&&rawSource&&!rawRequest)cueSource(rawPending??where,false,rawAuto)});
raw.addEventListener('ended',()=>{
  if(rawKey&&rawSource&&clip&&rawSource.b<clip.b-.04)cueSource(rawSource.b,false,true)
});
raw.addEventListener('play',()=>{video.pause();music.pause();$('rawPlay').innerHTML=ic('pause');cancelAnimationFrame(rawFrame);rawTick()});
raw.addEventListener('pause',()=>{cancelAnimationFrame(rawFrame);$('rawPlay').innerHTML=ic('play');displaySource()});
raw.addEventListener('seeked',displaySource);
video.addEventListener('seeked',updateSource);
video.addEventListener('pause',updateSource);
video.addEventListener('play',()=>raw.pause());
$('rawSeek').oninput=e=>{video.pause();cueSource(clip.a+Number(e.target.value)/1000*(clip.b-clip.a),true)};
$('rawPlay').onclick=$('sourceFrame').onclick=toggleSource;
$('rawStart').onclick=$('rawStop').onclick=()=>cueSource(clip.a,true);
$('rawBack').onclick=()=>cueSource(rawTime()-1/(project.meta.fps||30),true);
$('rawForward').onclick=()=>cueSource(rawTime()+1/(project.meta.fps||30),true);
$('rawEnd').onclick=()=>cueSource(clip.b-.042,true);
$('rawFollow').onclick=()=>{rawFollow=!rawFollow;$('rawFollow').classList.toggle('lit',rawFollow);if(rawFollow)cueSource(where,true)};
$('rawMark').onclick=()=>{if(rawKey)manual(rawTime())};
$('longPool').onclick=()=>{poolFull=poolOn?!poolFull:true;showPool(true)};
$('twoViews').onclick=()=>{
  let enabled=!$('studio').classList.contains('dual');dualWanted=enabled;
  if(enabled){if(sourceMode)setSourceMode(false);if(innerWidth-$('leftPanel').offsetWidth<806)showPool(false);showInspector(false)}
  sourceLayout();drawAll()
};
const panelButtons={pool:'poolToggle',inspector:'inspectToggle'};
function toggleArea(name,on){
  $(panelButtons[name]).classList.toggle('lit',on);
  $('studio').classList.toggle('no-'+name,!on);
  sourceLayout();requestAnimationFrame(drawAll)
}
function showPool(on){
  poolOn=on;toggleArea('pool',on);
  $('indexToggle').classList.toggle('lit',on&&!$('lights').classList.contains('gridView'))
  Library.buttons()
}
function showInspector(on){
  inspectorOn=on;toggleArea('inspector',on);
  $('mixerToggle').classList.toggle('lit',on&&pane==='audio');
  list('#pages .pageStrip button').forEach(b=>b.classList.toggle('current',b.id===(reviewActive?'pageMark':ColorDesk.opened?'pageColor':on&&pane==='audio'?'pageAudio':'pageEdit')));
  list('[data-choose]').forEach(b=>b.classList.toggle('chosen',b.dataset.choose===pane));
}
function setGrid(on){
  if(Library.opened)Library.toggle(false);
  $('lights').classList.toggle('gridView',on);$('grid').classList.toggle('lit',on);$('list').classList.toggle('lit',!on);
  showPool(true);showInspector(inspectorOn);
  if(clip)reviewSearch(false);
}
function revealBins(on){
  binOn=on;$('leftPanel').classList.toggle('no-bins',!on);$('binToggle').classList.toggle('lit',on)
}
function resetWorkspace(){
  hideMenus();document.body.classList.remove('zoomed');
  if(!project)return;
  poolFull=true;dualWanted=true;rawFollow=true;
  revealBins(true);showPool(true);setGrid(true);showInspector(true);soloTrack='';repeatClip=false;editLocked=false;
  $('studio').style.removeProperty('--deskHeight');layoutSize=null;
  if(clip){setSourceMode(false);switchPane('caption');resetView();drawAll()}
}
function projectInfo(){
  if(!project)return;
  pauseMedia();let m=project.meta,opts=project.options;
  let info=[
    ['回放文件',m.name],['分辨率',m.width+' × '+m.height],['源帧率',m.fps+' fps'],['时长',clock(m.duration,true)],
    ['分析方式',{listen:'离线语音识别 + 规则',signal:'纯声画分析',sub:'外部字幕 + 规则',embedded:'内嵌字幕 + 规则',chapters:'恢复交接章节'}[opts.mode]],
    ['分析结果',project.markers.length+' 个标记，'+project.lines.length+' 句字幕'],
    ['弹幕',project.chatcount?project.chatcount+' 条':'未使用'],
    ['剪辑时间线','30 fps · 保留原片比例'],['时间线入点',frameCode(clip.a)],['时间线出点',frameCode(clip.b)],['高光时间',frameCode(clip.t)]
  ];
  modal(titleBar('项目信息','gear')+'<div class="infoGrid">'+info.map(([k,v])=>'<div><span>'+safe(k)+'</span><b>'+safe(v)+'</b></div>').join('')+'</div><div class="footerNote">修改保存在本机。要换音轨、识别方式或弹幕，请重新导入同一个视频，已有剪辑会保留在原项目中。</div><div class="actions"><button class="secondary" data-close>关闭</button><button id="infoGo" class="primary">导入回放</button></div>');
  $('infoGo').onclick=()=>{hideModal();chooseFile()}
}
function hideMenus(){
  currentMenu='';$('menuPopup').hidden=true;
  for(let x of list('[data-menu]'))x.classList.remove('pull')
}
function popMenu(btn,hover=false){
  const key=btn.dataset.menu,open=key===currentMenu;
  if(hover&&(!currentMenu||open))return;
  hideMenus();if(open)return;
  const act=id=>()=>$(id).click(),editing=!!clip&&!$('studio').hidden;
  let items={
    file:[['项目管理器',()=>showHome(),''],['导入直播回放',chooseFile,'Ctrl+O'],['保存编辑',async()=>{await saveNow();toast('编辑已保存')},'Ctrl+S',!editing],null,['快速导出',askExport,'',!editing||!available],['跨软件接剪',()=>Exchange.open(),'Ctrl+Shift+E',!editing||!available],['达芬奇继续剪',()=>{if(reviewActive){Exchange.open();return}askExport();$('exportMode').value='timeline';$('exportMode').onchange()},'',!editing||!available]],
    edit:[['撤销',act('undo'),'Ctrl+Z',!undoStack.length],['重做',act('redo'),'Ctrl+Shift+Z',!redoStack.length],null,['选择模式',()=>chooseTool('pointer'),'A'],['范围选择',()=>chooseTool('range'),'R'],['刀片模式',()=>chooseTool('blade'),'B'],['分割片段',()=>splitAt(where),'Ctrl+B'],['剪掉选区',removeSelection,'Del',!slice],null,['搜索台词',()=>reviewSearch(),'Ctrl+F']],
    mark:[['添加高光标记',()=>manual(where),'L'],['从高光开始看',act('jump'),'J'],[clip?.starred?'取消收藏':'收藏当前高光',act('star'),'F'],null,['设置入点',act('startHere'),'I'],['设置出点',act('endHere'),'O'],['添加字幕',act('addSub'),'']],
    view:[['显示源片',()=>setSourceMode(true),''],['显示时间线',()=>setSourceMode(false),''],null,['适配时间线',()=>zoomAt(0),'Shift+Z'],['放大时间线',act('expand'),'+'],['缩小时间线',act('shrink'),'-'],[snapOn?'关闭吸附':'启用吸附',toggleSnap,'N'],['大监看器',act('zoom'),'']],
    play:[['播放或暂停',togglePlay,'空格'],['停止',act('stop'),'K'],['后退一帧',act('backOne'),'←'],['前进一帧',act('aheadOne'),'→'],null,['上一片段',act('prev'),'↑'],['下一片段',act('next'),'↓'],[repeatClip?'关闭循环':'循环播放',act('loopPlay'),''],['监看静音',act('mute'),'M']],
    workspace:[['媒体池',act('poolToggle'),''],['索引',act('indexToggle'),''],['检查器',act('inspectToggle'),''],['混音器',act('mixerToggle'),''],null,['重置界面布局',resetWorkspace,''],['项目信息',projectInfo,'']]
  }[key];
  if(reviewActive)items=reviewMenu(key);
  if(items&&key==='file')items.splice(2,0,['导入素材',()=>Library.choose(),'Ctrl+I']);
  if(items&&editing&&key==='workspace'&&!reviewActive)items.splice(1,0,['素材库',act('assetToggle'),''],['调色',act('pageColor'),'']);
  if(!items||(!editing&&key!=='file'))return;
  currentMenu=key;btn.classList.add('pull');let rect=btn.getBoundingClientRect();
  let popup=$('menuPopup');
  popup.style.left=rect.left+'px';popup.style.top=rect.bottom+'px';
  popup.innerHTML=items.map((q,i)=>q?'<button data-menuitem="'+i+'" '+(q[3]?'disabled':'')+'>'+q[0]+'<span>'+q[2]+'</span></button>':'<hr>').join('');
  for(let node of popup.querySelectorAll('[data-menuitem]'))node.onclick=()=>{let fn=items[+node.dataset.menuitem][1];hideMenus();Promise.resolve().then(fn).catch(showError)};
  popup.hidden=false;
}
for(let b of list('[data-menu]')){b.onclick=()=>popMenu(b);b.onmouseenter=()=>popMenu(b,true)}
document.addEventListener('pointerdown',e=>{if(!e.target.closest('[data-menu],#menuPopup'))hideMenus()});
window.addEventListener('blur',hideMenus);
$('homeHelp').onclick=showHelp;$('homeImport').onclick=chooseFile;
$('poolToggle').onclick=()=>Library.opened?Library.toggle(false):showPool(!poolOn);
$('inspectToggle').onclick=()=>showInspector(!inspectorOn);
$('inspectorClose').onclick=()=>showInspector(false);
$('mixerToggle').onclick=()=>{if(pane==='audio'&&inspectorOn)switchPane('caption');else switchPane('audio')};
$('indexToggle').onclick=()=>setGrid(poolOn&&!$('lights').classList.contains('gridView'));
$('openText').onclick=()=>{if(Library.opened)Library.toggle(false);reviewSearch(true)};
$('binToggle').onclick=()=>revealBins(!binOn);
$('grid').onclick=()=>setGrid(true);$('list').onclick=()=>setGrid(false);
$('prev').ondblclick=$('next').ondblclick=e=>e.preventDefault();
$('backOne').onclick=()=>frame(-1);$('aheadOne').onclick=()=>frame(1);
$('stop').onclick=()=>{pauseMedia();go(nextValid(clip.a))};
$('loopPlay').onclick=()=>{repeatClip=!repeatClip;trackState()};
$('seekViewer').oninput=e=>{let frac=e.target.value/1000;pauseMedia();let pos=sourceMode?clip.a+frac*(clip.b-clip.a):axis.source(frac*cutPlan.duration);go(pos)};
for(let k of ['pointer','range','blade'])$(k+'Tool').onclick=()=>chooseTool(k);
$('magnet').onclick=toggleSnap;
$('timeZoom').oninput=e=>zoomAt(+e.target.value);$('shrink').onclick=()=>zoomStep(-1);$('expand').onclick=()=>zoomStep(1);$('fit').onclick=()=>zoomAt(0);
$('showCaps').onclick=()=>changeSetting('captions',!pref().captions);
$('newCaption').onclick=()=>{switchPane('caption');addText()};
$('lockEdit').onclick=()=>{editLocked=!editLocked;drawTrim()};
$('videoOptionsBtn').onclick=()=>switchPane('cut');
for(let e of list('[data-choose]'))e.onclick=()=>switchPane(e.dataset.choose);
$('muteVoice').onclick=()=>muteLane('voice');$('muteBed').onclick=()=>muteLane('volume');
$('soloVoice').onclick=()=>toggleSolo('voice');$('soloBed').onclick=()=>toggleSolo('bed');
$('pageMark').onclick=$('rangeHome').onclick=()=>openReview();
$('pageMedia').onclick=$('projects').onclick=()=>showHome();
$('pageEdit').onclick=()=>{if(reviewActive){editCurrentMark();return}showPool(true);setGrid(true);switchPane('caption');setSourceMode(false)};
$('pageAudio').onclick=()=>{if(reviewActive)editCurrentMark();if(!reviewActive)switchPane('audio')};
$('pageExport').onclick=askExport;$('settings').onclick=projectInfo;
let resizeStart=null;
$('timelineResize').onpointerdown=e=>{
  resizeStart={y:e.clientY,size:$('editor').getBoundingClientRect().height};$('timelineResize').setPointerCapture(e.pointerId);
};
$('timelineResize').onpointermove=e=>{
  if(!resizeStart)return;
  let size=clamp(resizeStart.size+resizeStart.y-e.clientY,175,Math.min(innerHeight*.61,innerHeight-296));
  $('studio').style.setProperty('--deskHeight',Math.round(size)+'px')
};
$('timelineResize').onpointerup=$('timelineResize').onpointercancel=()=>resizeStart=null;
$('timelineResize').ondblclick=()=>$('studio').style.removeProperty('--deskHeight');
window.addEventListener('resize',()=>{hideMenus();if(clip&&!$('studio').hidden){let s=parseInt($('studio').style.getPropertyValue('--deskHeight'));if(s>innerHeight-296)$('studio').style.removeProperty('--deskHeight');sourceLayout();drawAll()}});
