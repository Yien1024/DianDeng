'use strict';
function askExport(){
  if(reviewActive){exportReview();return}
  if(!clip||!available)return;
  pauseMedia();
  let title=clip.title;
  let stars=state.clips.filter(c=>c.starred);
  modal(titleBar('导出切片','export')+
    '<div class="details">'+(clip.image?'<img src="'+media(clip.image)+'">':'')+'<div><b>'+safe(title)+'</b>'+clock(durationOf(clip),false,true)+'　·　保留原片比例</div></div>'+
    '<div class="opRow"><label>导出内容</label><select id="exportMode"><option value="videos">MP4 成片 · 字幕压在画面上</option><option value="timeline">达芬奇继续剪 · XML 工程包</option><option value="markers">全部高光时间码 · CSV</option><option value="srt">所选片段字幕 · SRT</option><option value="fullsub">整场回放字幕 · SRT</option></select></div>'+
    '<div class="opRow" id="exportSize"><label>导出范围</label><select id="scope"><option value="one">当前片段</option>'+(stars.length?'<option value="star">全部收藏（'+stars.length+' 段）</option>':'')+'</select></div>'+
    '<div id="videoOptions"><div class="opRow"><label>画面清晰度</label><select id="pixels"><option value="1080">1080p 高清</option><option value="720">720p 省空间</option></select></div>'+
    '<div class="opRow"><label><input type="checkbox" id="srt" checked>同时保存可修改的 SRT 字幕</label></div></div>'+
    '<div class="footerNote" id="exportNote"></div>'+
    '<button class="exJump" id="exchangePrecision">'+ic('multi')+'<span>跨软件接剪<b>PR、达芬奇、剪映、必剪</b></span>'+ic('right')+'</button>'+
    '<div class="actions"><button class="flat" id="quickLook">'+ic('play')+'成片预览</button><div class="grow"></div><button class="secondary" data-close>取消</button><button class="primary" id="beginExport">选择位置并导出</button></div>');
  const update=()=>{
    let mode=$('exportMode').value;
    $('videoOptions').hidden=mode!=='videos';$('quickLook').hidden=mode!=='videos'||$('scope').value!=='one';
    $('exportSize').hidden=['markers','fullsub','timeline'].includes(mode);
    let note={
      videos:'使用每段的字幕和声音设置，直接输出横屏原比例视频。低于目标分辨率的原片不会放大。请先核对转写和音乐使用权限。',
      timeline:(clip.layers?.length||clip.grade||clip.key||clip.visual)?'导出 XML、独立视频与声音图层、SRT 和合成对照。绿幕与调色写入对应素材，整画面特效单独成段。透明 MOV 文件可能较大。':'导出当前片段的 XML 时间线、带前后余量的视频、独立音轨和 SRT。剪点可改，字幕可单独导入。推近、裁边和字幕样式留给达芬奇调整。',
      markers:'表格包含每一盏灯的原片时间、剪辑范围和判断依据，方便多人分工。',
      srt:'跟随所选片段的删减和修改，时间从片段开头算起。',
      fullsub:'保存整场原始转写或导入的字幕，使用回放时间。片段内的改动保留在对应片段。'
    }[mode];
    if(mode==='videos'&&$('scope').value==='one'&&!clip.settings.captions)note='当前已关闭画内字幕，视频不会叠加新的文字。可以单独导出 SRT。';
    $('exportNote').textContent=note;
    $('beginExport').disabled=(mode==='fullsub'&&!project.lines.length)||(mode==='srt'&&!cutPlan.rows.length&&!stars.length);
  };
  $('exportMode').onchange=update;$('scope').onchange=update;update();
  $('exchangePrecision').onclick=()=>Exchange.open({scope:$('scope').value,height:$('pixels').value});
  $('quickLook').onclick=async()=>{
    try{
      let r=await perform('preview',{key:currentKey(),clip,settings:pref()},'正在合成预览',clip.title,'使用导出时的剪点、字幕和混音，降低清晰度以便快速预览。');
      modal(titleBar('成片预览','play')+'<video controls autoplay playsinline src="'+media(r.file)+'"></video><div class="actions"><span class="subtle">'+clock(r.timing.duration,false,true)+'　·　预览清晰度</span><div class="grow"></div><button class="secondary" data-close>继续调整</button><button class="primary" id="toExport">导出</button></div>','playerBox');
      $('toExport').onclick=()=>{hideModal();askExport()}
    }catch(e){showError(e)}
  };
  $('beginExport').onclick=async()=>{
    let mode=$('exportMode').value;
    let clips=mode==='markers'?state.clips:mode==='timeline'?[clip]:$('scope').value==='star'?stars:[clip];
    let settings={...pref(),srt:$('srt').checked,pixels:Number($('pixels').value)};
    let folder=await request('folder');if(!folder)return;
    try{
      await saveNow();
      let out=await perform('export',{key:currentKey(),clips,settings,folder,mode},
        mode==='timeline'?'正在打包可编辑时间线':'正在导出',mode==='markers'||mode==='fullsub'?project.meta.name:clips.length===1?clip.title:clips.length+' 条切片',
        '每次导出都会新建文件夹，不会覆盖原片或以前的作品。');
      modal('<h2 class="success">'+ic('check')+'已导出</h2><p>'+safe(out.folder)+'</p>'+
        (mode==='timeline'?'<div class="infoCard"><b>在达芬奇里接着剪</b>在剪辑页导入文件夹内的 XML 时间线，再把同名 SRT 放到时间线起点。整个文件夹一起保留。</div>':'')+
        '<div class="actions"><button class="secondary" data-close>完成</button><button class="primary" id="reveal">'+ic('folder')+'打开文件夹</button></div>');
      $('reveal').onclick=()=>request('reveal',{path:out.folder}).catch(showError)
    }catch(e){showError(e)}
  };
}
$('export').onclick=askExport;
$('undo').onclick=()=>goHistory();$('redo').onclick=()=>goHistory(true);
$('play').onclick=togglePlay;
$('player').onclick=e=>{if(!$('loader').hidden||!$('playError').hidden)return;togglePlay()};
$('prev').onclick=()=>stepClip(-1);$('next').onclick=()=>stepClip(1);
$('jump').onclick=()=>go(nextValid(clamp(clip.t-2.1,clip.a,clip.b)),true);
$('mute').onclick=()=>{muted=!muted;raw.muted=muted;applyVideoLook();syncBed(true);MixMonitor.tick();$('mute').innerHTML=ic(muted?'muted':'volume')};
$('zoom').onclick=()=>{document.body.classList.toggle('zoomed');sourceLayout();requestAnimationFrame(drawAll)};
$('clipTitle').onchange=rename;$('clipTitle').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)e.target.blur()};
$('rename').onclick=()=>{$('clipTitle').focus();$('clipTitle').select()};
$('star').onclick=()=>addStar(clip);
$('find').onclick=()=>reviewSearch($('searchBox').hidden);
$('stopFind').onclick=()=>reviewSearch(false);
$('query').oninput=searchText;
$('sort').onclick=sortClips;
$('addSub').onclick=addText;
list('#listModes button').forEach(el=>el.onclick=()=>{filter=el.dataset.mode;reviewSearch(false);showList()});
list('[data-view]').forEach(el=>el.onclick=()=>setSourceMode(el.dataset.view==='source'));
list('[data-pane]').forEach(el=>el.onclick=()=>switchPane(el.dataset.pane));
$('lights').onclick=e=>{
  let tile=e.target.closest('[data-id]');if(!tile)return;
  let id=tile.dataset.id;
  if(e.target.closest('.starSmall')){addStar(clipById(id));return}
  activate(id,{play:!video.paused});
};
$('lights').onkeydown=e=>{if(e.key==='Enter')e.target.closest('[data-id]')?.click()};
$('captions').addEventListener('wheel',()=>{lastTouch=Date.now()});
$('captions').addEventListener('click',e=>{
  let row=e.target.closest('.line');if(!row)return;
  let item=cutPlan.rows.find(q=>q.i===row.dataset.ix);if(!item)return;
  if(e.target.closest('.emphasis')){
    if(!pref().captions||pref().style==='card'){clip.settings.captions=true;clip.settings.style='pop'}
    markSmallEdit(item,'highlight');return
  }
  if(e.target.closest('.trimLine')){
    if(!item.manual&&editLocked){toast('请先解锁视频轨道');return}
    pauseMedia();
    if(item.manual){beforeChange();let num=-Number(item.i)-1;clip.extra.splice(num,1);
      clip.highlight=clip.highlight.filter(i=>i!==item.i).map(i=>Number(i)<Number(item.i)?String(Number(i)+1):i);refreshEdits()
    }else if(item.excluded&&!item.removed){
      if(item.replaced){toast('该处有手写字幕，移除后可恢复原字幕');return}
      beforeChange();clip.cuts=clip.cuts.filter(x=>x[1]<=item.a||x[0]>=item.b);refreshEdits()
    }else{markSmallEdit(item,'removed');toast(item.removed?'已恢复这句话':'对应的字幕、声音和画面一起剪掉了')}
    return
  }
  if(!e.target.closest('.lineText')){if(item.excluded&&!sourceMode)setSourceMode(true);go(item.a+.02,false)}
});
$('captions').addEventListener('focusin',e=>{
  if(e.target.matches('.lineText')){pauseMedia();lastTouch=Date.now();let row=e.target.closest('.line');let q=cutPlan.rows.find(x=>x.i===row.dataset.ix);if(q)go(q.a+.025)}
});
function applyCaptionInput(e){
  if(!e.target.matches('.lineText')||e.isComposing)return;
  const key=e.target.closest('.line')?.dataset.ix;
  if(key!=null)editText(key,e.target.innerText);
}
$('captions').addEventListener('input',applyCaptionInput);
$('captions').addEventListener('compositionend',applyCaptionInput);
$('captions').addEventListener('focusout',e=>{
  if(!e.target.matches('.lineText'))return;
  let key=e.target.closest('.line')?.dataset.ix;if(key==null)return;
  let text=e.target.innerText.replace(/\s+/g,' ').trim().slice(0,144);
  e.target.textContent=text;editText(key,text);lastUndo=''
});
$('captions').addEventListener('keydown',e=>{
  if(e.target.matches('.lineText')&&e.key==='Enter'&&!e.isComposing){e.preventDefault();e.target.blur()}
});
list('[data-style]').forEach(b=>b.onclick=()=>changeSetting('style',b.dataset.style));
list('[data-set]').forEach(el=>{
  let key=el.dataset.set;
  let type=el.type==='range'?'input':'change';
  el.addEventListener(type,async()=>{
    let val=el.type==='checkbox'?el.checked:el.type==='range'?Number(el.value):el.value;
    if(key==='music'&&val==='local'){
      pauseMedia();el.value=pref().music;
      let path=await request('choose',{kind:'music'});if(!path)return;
      try{
        const result=await perform('music',{path},'准备配乐',path.split(/[\\/]/).pop(),'已导入的音乐只保存在本机。请使用有权使用的音频。');
        state.custom=result;clip.musicInfo=result;changeSetting('music',result.file)
      }catch(e){showError(e)}return
    }
    changeSetting(key,val,type==='input'?key:'');
  })
});
$('allSetup').onclick=()=>{
  beforeChange();let v=copy(pref());
  for(let c of state.clips){c.settings=copy(v);if(clip.musicInfo)c.musicInfo=copy(clip.musicInfo)}
  refreshEdits();toast('已应用到 '+state.clips.length+' 个片段，剪点不变')
};
window.addEventListener('keydown',e=>{
  if(window.Multi?.active)return;
  if(e.isComposing||e.altKey||!$('working').hidden)return;
  if(Library.keys(e))return;
  if(reviewActive&&$('dialog').hidden&&$('menuPopup').hidden){
    if(e.ctrlKey&&e.key.toLowerCase()==='o'){e.preventDefault();chooseFile();return}
    reviewKeys(e);return
  }
  if(e.key==='Escape'){
    if(!$('menuPopup').hidden){hideMenus();return}
    if(!$('dialog').hidden){hideModal();return}
    if(document.activeElement?.isContentEditable||document.activeElement?.tagName==='INPUT'){document.activeElement.blur();return}
    if(document.body.classList.contains('zoomed')){$('zoom').click();return}
    if(!$('searchBox').hidden){reviewSearch(false);return}
    if(slice){slice=null;drawTrim()}chooseTool('pointer');return
  }
  if(!$('dialog').hidden||e.target?.isContentEditable||['INPUT','TEXTAREA','SELECT'].includes(e.target?.tagName))return;
  const k=e.key.toLowerCase();
  if(e.ctrlKey&&k==='o'){e.preventDefault();chooseFile();return}
  if(!clip||$('studio').hidden)return;
  if(e.ctrlKey&&k==='b'){e.preventDefault();splitAt(where);return}
  if(e.ctrlKey){if(k==='z'||k==='y'){e.preventDefault();goHistory(e.shiftKey||k==='y')}else if(k==='f'){e.preventDefault();reviewSearch()}else if(k==='s'){e.preventDefault();saveNow().then(()=>toast('编辑已保存')).catch(showError)}return}
  if(e.shiftKey&&k==='z'){zoomAt(0);e.preventDefault();return}
  const actions={a:()=>chooseTool('pointer'),b:()=>chooseTool('blade'),r:()=>chooseTool('range'),n:()=>toggleSnap(),k:pauseMedia,'-':()=>zoomStep(-1),'=':()=>zoomStep(1),'+':()=>zoomStep(1),' ':togglePlay,arrowleft:()=>frame(-1),arrowright:()=>frame(1),arrowup:()=>stepClip(-1),arrowdown:()=>stepClip(1),
    f:()=>addStar(clip),i:()=>trimTo('a'),o:()=>trimTo('b'),l:()=>manual(where),m:()=>$('mute').click(),j:()=>$('jump').click(),delete:removeSelection};
  if(actions[k]){e.preventDefault();if(!e.repeat||k.startsWith('arrow'))actions[k]()}
});
window.addEventListener('unhandledrejection',e=>{if(e.reason?.cancel)return;toast(e.reason?.message||'操作未完成',true,4100)});
async function boot(){
  icons();initDrop();
  if(!bridge){fatal('请双击点灯.exe 打开桌面应用。');return}
  const timeout=setTimeout(()=>{if(!hostReady)fatal('本机引擎启动较慢，请检查运行文件是否完整。')},22000);
  try{
    bootInfo=await request('hello');
    clearTimeout(timeout);hostReady=true;
    if(fromFile){await showHome();await inspectFile(fromFile)}
    else if(bootInfo.last&&bootInfo.recent.some(r=>r.exists&&r.id===bootInfo.last)){
      let result=await request('open',{key:bootInfo.last});
      openProject(result)
    }else await showHome()
    if(!fromFile&&bootInfo.board&&window.Multi)await Multi.restore(bootInfo.board)
  }catch(e){clearTimeout(timeout);fatal(e.message)}
}
window.addEventListener('DOMContentLoaded',boot,{once:true});
