'use strict';
function mbPage(){
  const button=(cmd,icon,text='',tip='',cls='',id='')=>'<button '+(id?'id="'+id+'"':'')+' data-do="'+cmd+'" class="mbButton '+cls+'" title="'+safe(tip||text)+'">'+(icon?ic(icon):'')+(text?'<span>'+text+'</span>':'')+'</button>';
  const bar=rows=>rows.map(x=>x?button(...x):'<i class="mbDivider"></i>').join('');
  return '<header id="mMainBar"><button id="mBrand" data-do="exit" title="保存并返回原工作区">'+mark+'<b>点灯</b></button>'+
    [['file','文件'],['edit','编辑'],['media','片段'],['audio','音频'],['line','时间线'],['marks','标记'],['playback','播放'],['view','视图']].map(([k,name])=>button('menu-'+k,'',name)).join('')+button('help','','帮助')+
    '<div class="grow"></div><span id="mOwner"></span><div class="grow"></div><button id="mSaved" data-do="save"></button>'+button('settings','gear','','时间线设置')+'</header>'+
    '<nav id="mTabs">'+bar([['assets','library','素材库'],['shots','lamp','高光'],['stock','fx','效果'],['vup','fx','VUP 素材','透明动效、表情、转场和梗音效','','mbVup'],['plugins','layers','模板与插件','套用剪辑模板或效果插件','','mbPlugins'],['index','list','索引']])+
    '<div class="grow"></div><button id="mName" data-do="projects" title="打开、新建或切换时间线">'+ic('multi')+'<b></b><i></i></button><div class="grow"></div>'+
    bar([['splitSpeech','wave','分离人声','分离原声或切换已分离的两轨','','mbSpeech'],['mixer','mixer','混音器'],['inspector','inspect','检查器'],null,['exchange','send','接剪','跨软件接剪 · PR、达芬奇、剪映、必剪　 Ctrl+Shift+E','', 'mbExchange'],['export','rocket','交付','导出视频、分轨音频或剪辑工程','main']])+'</nav>'+
    '<div id="mUpper"><section id="mLeft"><div id="mPool"></div><div id="mShelf" hidden></div><div class="mSizer" id="mLeftResize"></div></section>'+
    '<section id="mViewer"><div class="mbRow mbHeader">'+button('viewFit','fit','','窗口适配 · 双击画面切换专注预览')+'<span id="mFormat"></span><div class="grow"></div><span id="mMonitorName">时间线监看</span><div class="grow"></div>'+
    bar([['guides','grid','','标题安全框'],['expand','expandView','','专注预览　Ctrl+F'],['monitorMenu','more','','监看选项']])+'</div>'+
    '<div id="mWell"><div id="mScreen"><canvas id="mCanvas"></canvas><div id="mText"></div><div id="mGuides" hidden><div></div></div>'+
    '<div id="mAdjust" hidden><div id="mBox"><i></i><i></i><i></i><i></i></div></div></div><div id="mBlank">'+ic('multi')+'<b>把素材拖到下方时间线</b><span>也可以从高光中挑选片段</span><div class="mbRow">'+button('import','import','导入素材')+button('shots','lamp','浏览高光')+'</div></div>'+
    '<div id="mLoader" hidden>正在准备画面…</div><div id="mOffline" hidden>素材离线</div><div id="mPick" hidden>点击画面底色取样　·　Esc 取消</div><div id="mMedia" hidden></div></div>'+
    '<div id="mTransport"><button id="mTime" data-do="goto" title="跳到时间码"></button>'+
    bar([['transform','expandView','','拖动画面和标题'],['setIn','in','','标记入点　I'],['setOut','in','','标记出点　O']])+'<div class="grow"></div>'+
    bar([['prevEdit','prev','','上个剪辑点　↑'],['back','reverse','','前一帧　←'],['stop','stop','','停止　K'],['play','play','','播放 / 暂停　空格','','mPlay'],['next','step','','后一帧　→'],['nextEdit','next','','下个剪辑点　↓'],['loop','loop','','循环播放入点到出点']])+
    '<div class="grow"></div>'+bar([['preview','film','','按导出效果预览区间'],['mute','volume','','切换监听声音']])+'<span id="mDuration"></span></div></section>'+
    '<aside id="mRight"><div class="mSizer" id="mRightResize"></div><div class="mbHeader mbRow"><b id="mSideLabel">检查器</b><span id="mTargetName"></span><div class="grow"></div>'+
    button('bus','levels','','选中轨道效果或总混音')+button('hideRight','x','','收起面板')+'</div><div id="mProps"></div><div id="mMixer" hidden></div></aside></div>'+
    '<div id="mResize"></div><section id="mLower"><div id="mTools">'+
    bar([['newTrack','plus','轨道','添加视频、音频、字幕或特效轨道'],['laneMenu','sliders','','轨道高度与显示'],null,['undo','undo','','撤销　Ctrl+Z'],['redo','redo','','重做　Ctrl+Shift+Z'],null,
      ['select','pointer','','选择与修剪　A'],['range','range','','选择时间范围　R'],['roll','roll','','卷动修剪　T'],['slip','slip','','滑移片段内容　Y'],['slide','slide','','滑动并修剪相邻片段　Shift+Y'],['blade','blade','','刀片　B'],null,
      ['split','scissors','分割','在播放头分割　Ctrl+B'],['merge','join','合并','接回切口或合成为素材'],['crossfade','cross','','添加交叉叠化　Ctrl+T'],['delete','clearbin','','删除并留空　Delete'],null,
      ['snap','magnet','','吸附　N'],['links','chain','','联动选择　Ctrl+L'],['ripple','ripple','','波纹修剪 · 移动后方未锁定轨道'],['mark','marker','','添加时间线标记　M'],['title','font','文字','添加字幕或标题']])+
    '<div class="grow"></div><span id="mRangeRead"></span>'+button('fit','fit','','适配整个时间线　Shift+Z')+button('minus','minus','','缩小时间线　−')+
    '<input id="mZoom" type="range" min="0" max="100" step=".2" aria-label="时间线缩放">'+button('plus','plus','','放大时间线　+')+button('more','more','','更多时间线操作')+'</div>'+
    '<div id="mSheet"><div id="mSurface"><div id="mRulerRow"><div id="mRulerTitle" title="输入时间码"></div><canvas id="mRuler"></canvas></div><div id="mLanes"></div>'+
    '<div id="mRegion" hidden></div><div id="mGhost" hidden></div><div id="mMarquee" hidden></div><div id="mNeedle"></div></div></div></section>'+
    '<footer id="mPages"><div class="mbRow">'+button('home','home','','项目管理器')+button('projects','database','','管理时间线')+'<span id="mStatus"></span></div>'+
    '<div class="mbRow">'+bar([['goMedia','mediaPage','媒体'],['goReview','cutPage','初剪'],['goCut','editPage','精切'],['desk','multi','多轨'],['color','grade','调色'],['mixPage','mixer','混音'],['export','rocket','交付']])+'</div>'+
    '<div class="mbRow"><div class="grow"></div><span id="mStatusInfo"></span>'+button('help','help','','快捷键与使用帮助　F1')+'</div></footer>'
}
class BoardDesk{
  constructor(){
    this.root=$('multiDesk');this.root.innerHTML=mbPage();
    $('homeAssets').insertAdjacentHTML('afterend','<button class="flat" id="homeBoard" title="新建或继续多轨剪辑">'+ic('multi')+'多轨剪辑</button>');
    $('pageMulti').onclick=$('homeBoard').onclick=()=>this.picker().catch(showError);
    $('reviewMulti').onclick=()=>FullSpan.active()?FullSpan.local():this.picker().catch(showError);
    this.active=false;this.selected=new Set();this.focus=null;this.owner='';this.trackId='v1';
    this.ctx={};this.snap=true;this.tool='select';this.ripple=false;this.pos=0;
    this.binSide='assets';this.rightSide='inspector';this.rangeHead=null;this.rangeTail=null;this.pick='';
    this.targetBus=false;this.stack=[];this.redos=[];this.saving=null;this.seq=0;this.saved=0;
    this.player=new BoardPlayer(this);this.controls=new BoardControls(this);this.rail=new BoardRail(this);
    this.root.addEventListener('click',e=>{let el=e.target.closest('[data-do]');if(el)this.command(el.dataset.do,el)});
    $('mZoom').oninput=e=>this.rail.zoomTo(+e.target.value);
    $('mWell').ondblclick=e=>{if(!e.target.closest('button,#mAdjust'))this.command('expand')};
    $('mWell').ondragover=e=>{if(this.rail.package(e)){e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy'}};
    $('mWell').ondrop=e=>{
      if(!this.rail.package(e))return;
      e.preventDefault();e.stopPropagation();Library.endDrag();
      const id=e.dataTransfer.getData('application/x-diandeng'),hot=e.dataTransfer.getData('application/x-cutrow');
      if(id)this.insert(id);else if(hot)this.addShot(hot,this.pos)
    };
    this.root.oncontextmenu=e=>{if(!e.target.closest('input,textarea'))e.preventDefault()};
    this.bindShelf();
    this.sizer('mResize','--mbLaneHeight',true);
    this.sizer('mLeftResize','--mbLeft');this.sizer('mRightResize','--mbRight');
    this.observer=new ResizeObserver(()=>{
      if(!this.active||this.resizing)return;
      this.resizing=requestAnimationFrame(()=>{
        this.resizing=null;if(!this.active)return;
        this.size();if(!this.rail.drag)this.rail.layout()
      })
    });
    for(let id of ['mWell','mSheet'])this.observer.observe($(id));
    window.addEventListener('keydown',e=>{if(this.active)this.keys(e)},true)
  }
  get d(){return this.board.doc}
  get aspect(){let [w,h]=this.d.ratio.split(':').map(Number);return w/h}
  get primary(){return this.board?.at(this.focus)}
  get items(){return this.board.items.filter(c=>this.selected.has(c.id))}
  get hasOwner(){return !!this.owner&&this.owner===project?.meta?.id&&!!clip}
  sizer(id,key,vert=false){
    let el=$(id),start=null;
    el.onpointerdown=e=>{
      if(e.button)return;
      const left=id==='mLeftResize';
      let size=vert?$('mLower').offsetHeight:$(left?'mLeft':'mRight').offsetWidth;
      start={x:e.clientX,y:e.clientY,size,left};el.setPointerCapture(e.pointerId);el.classList.add('dragging')
    };
    el.onpointermove=e=>{
      if(!start)return;
      const {x,y,size,left}=start;
      const n=vert?clamp(size+y-e.clientY,138,Math.max(160,innerHeight-324)):clamp(size+(left?e.clientX-x:x-e.clientX),220,Math.min(620,innerWidth*.395));
      this.root.style.setProperty(key,n+'px')
    };
    el.onpointerup=el.onlostpointercapture=el.onpointercancel=()=>{start=null;el.classList.remove('dragging')};
    el.ondblclick=()=>this.root.style.removeProperty(key)
  }
  size(){
    if(!this.active)return;
    let a=$('mWell'),w=Math.max(1,Math.min(a.clientWidth-4,(a.clientHeight-4)*this.aspect)),h=w/this.aspect;
    $('mScreen').style.width=w+'px';$('mScreen').style.height=h+'px';
    this.player.request();if($('mEq'))this.controls.curve()
  }
  pause(){if(this.active)this.player.pause()}
  async restore(uid){
    try{await this.open(await request('boardOpen',{id:uid}))}catch(e){toast('未能恢复多轨项目 · '+e.message,true,6000)}
  }
  async open(doc,fresh=false,skipSave=false){
    if(!skipSave)await this.save();
    pauseMedia();if(reviewActive)pauseReel();await saveNow();hideModal();hideMenus();Library.menuClose();
    let ctx={};
    try{ctx=await request('boardContext',{owner:doc.owner})}catch(e){if(fresh)throw e;toast('关联回放不可用，可继续编辑其他素材',true)}
    let b=new CutBoard(doc,uid=>this.source(uid));b.validate();
    if(fresh){let r=await request('boardSave',{doc,rev:0,focus:true});doc.revision=r.revision}
    else await request('boardFocus',{id:doc.id});
    if(!this.active){
      if(!$('libraryManager').hidden)Library.manage(false);
      this.wasOpen=Library.opened;this.returnHome=!$('home').hidden;
      ColorDesk.close();MixMonitor.stopMove();document.body.classList.remove('zoomed')
    }
    clearTimeout(this.timer);this.player.reset(true);
    this.board=b;this.ctx=ctx;this.owner=doc.owner;this.revision=doc.revision||0;
    this.stack=[];this.redos=[];this.lastEdit='';this.seq=0;this.saved=0;this.saving=null;
    this.selected.clear();this.focus=null;this.trackId=(b.track('v1')||b.lanes('video').at(-1)).id;
    this.pos=clamp(doc.cursor||0,0,b.duration);this.pick='';this.targetBus=false;
    this.controls.direct=false;this.controls.colorOpen=false;this.controls.mode='';
    this.rail.resetMedia();this.rail.zoom=0;
    this.rangeHead=this.rangeTail=null;this.tool='select';this.ripple=false;this.clipboard=null;this.sourceRange={};
    this.player.loop=false;this.player.sound.mute=false;
    this.audioBeds={};this.hotFilter='';this.indexFilter='';this.active=true;
    this.root.hidden=false;this.root.classList.remove('mbFull');
    document.body.classList.add('inDesk');$('mPool').append($('assetPanel'));$('assetPanel').hidden=false;
    $('closeAsset').title='收起素材库';$('mSheet').scrollTop=$('mSheet').scrollLeft=0;
    $('mSaved').innerHTML=ic('check')+'已保存';$('mOwner').textContent=ctx.meta?.name||'本地项目';
    this.right('inspector',true);this.bin('assets',true);
    const first=b.items.find(c=>c.track===this.trackId&&c.start<=this.pos&&b.end(c)>this.pos)||b.items.find(c=>c.start<=this.pos&&b.end(c)>this.pos);
    if(first)this.choose([first.id],first.id,true);
    this.render();this.status('');this.size();
    await Library.load();this.beds();this.player.request()
  }
  async exit(where='exit'){
    if(!this.active)return;
    this.pause();await this.save();
    await request('boardFocus',{id:''});this.active=false;
    this.player.reset(true);Library.menuClose();this.rail.resetMedia();
    this.root.hidden=true;document.body.classList.remove('inDesk');
    $('leftPanel').append($('assetPanel'));$('assetPanel').hidden=!this.wasOpen;$('closeAsset').title='返回高光';
    if(where==='home'||where==='goMedia'){await showHome();if(where==='goMedia')Library.manage(true);return}
    if(['goReview','goCut'].includes(where)&&this.owner&&(!this.hasOwner||$('studio').hidden)){
      try{openProject(await request('open',{key:this.owner}))}catch(e){await showHome();throw e}
    }
    if(where==='goReview')openReview();
    if(where==='goCut'&&reviewActive)closeReview();
    if(!$('studio').hidden&&clip){
      Library.buttons();MixMonitor.catalog();drawAll();if(reviewActive)alignReview();else {sourceLayout();MixMonitor.request?.()}
    }
  }
  mark(){
    this.seq++;$('mSaved').textContent='待保存';
    clearTimeout(this.timer);this.timer=setTimeout(()=>this.save().catch(e=>{this.status(e.message,true);toast(e.message,true,5500)}),460)
  }
  async save(){
    clearTimeout(this.timer);
    if(!this.active)return;
    if(this.saving)await this.saving;
    if(this.saved===this.seq)return;
    const cycle=async()=>{
      while(this.saved!==this.seq){
        const n=this.seq;
        $('mSaved').textContent='保存中…';
        let info=await request('boardSave',{doc:{...copy(this.d),cursor:this.pos},rev:this.revision});
        this.revision=info.revision;this.saved=n
      }
      $('mSaved').innerHTML=ic('check')+'已保存'
    };
    this.saving=cycle();
    try{await this.saving}catch(e){$('mSaved').textContent='保存失败';throw e}finally{this.saving=null}
  }
  snapShot(){return {doc:copy(this.d),pos:this.pos,ids:[...this.selected],focus:this.focus,track:this.trackId,bus:this.targetBus,head:this.rangeHead,tail:this.rangeTail}}
  revert(s){
    this.board.doc=s.doc;this.trackId=s.track;this.targetBus=s.bus;this.pos=s.pos;this.focus=s.focus;
    this.selected=new Set(s.ids);this.rangeHead=s.head;this.rangeTail=s.tail;this.pick=''
  }
  undo(forward=false){
    let stack=forward?this.redos:this.stack,other=forward?this.stack:this.redos;if(!stack.length)return;
    this.pause();this.lastEdit='';other.push(this.snapShot());this.revert(stack.pop());this.mark();this.render()
  }
  change(fn,group='',refresh=true){
    if(!this.active)return false;
    let before=this.snapShot();
    try{fn();return this.commit(before,group,refresh)}catch(e){this.revert(before);this.render();this.status(e.message,true);toast(e.message,true,3600);return false}
  }
  commit(before,group='',refresh=true){
    try{this.board.validate()}catch(e){this.revert(before);this.render();toast(e.message,true,4400);return false}
    if(JSON.stringify(before.doc)===JSON.stringify(this.d)){if(refresh)this.render();return true}
    const now=performance.now();
    if(!group||group!==this.lastEdit||now-this.lastEditTime>950){
      this.stack.push(before);
      const limit=clamp(Math.floor(130000/Math.max(1,this.board.items.length)),14,70);
      if(this.stack.length>limit)this.stack.splice(0,this.stack.length-limit)
    }
    this.lastEdit=group;this.lastEditTime=now;this.redos=[];this.mark();
    this.pos=clamp(this.pos,0,this.board.duration);
    if(refresh)this.render();else {this.buttons();this.rail.visible();this.player.request()}
    return true
  }
  choose(ids,focus,linked=this.board.links){
    let items=linked?this.board.expand(ids,true):this.board.items.filter(q=>ids.includes(q.id));
    this.selected=new Set(items.map(q=>q.id));
    this.focus=this.selected.has(focus)?focus:items[0]?.id||null;
    if(this.primary)this.trackId=this.primary.track;
    this.targetBus=false;this.pick='';this.rangeHead=this.rangeTail=null
  }
  select(ids,focus,linked=this.board.links){
    this.choose(ids,focus,linked);this.buttons();
    for(let el of list('#mLanes .mbBand'))el.classList.toggle('aim',el.dataset.lane===this.trackId);
    this.controls.show();this.rail.visible();this.player.request();this.status('')
  }
  range(io=false){
    if(this.rangeHead!=null&&this.rangeTail!=null&&this.rangeTail!==this.rangeHead)return [Math.min(this.rangeHead,this.rangeTail),Math.max(this.rangeHead,this.rangeTail)];
    if(io&&(this.d.in!=null||this.d.out!=null)){
      let a=this.d.in??0,b=Math.min(this.d.out??this.board.duration,this.board.duration);
      return a<b?[a,b]:null
    }
    return null
  }
  seek(f,center=false){this.player.seek(f);this.rail.reveal(this.pos,center);this.controls.sync()}
  clock(){
    if(!this.active)return;
    $('mTime').textContent=mbFmt(this.pos,this.board.fps);this.rail.headline();
    if(this.primary?.anim&&(!this.lastSync||performance.now()-this.lastSync>80)){this.lastSync=performance.now();this.controls.sync()}
  }
  monitor(scene,f){this.controls.tick(scene,f)}
  buttons(){
    if(!this.active)return;
    const b=this.board,d=b.doc;
    const sel=this.range(true);
    $('mRangeRead').textContent=sel?'范围　'+mbFmt(sel[1]-sel[0],b.fps):'';
    const active=[this.binSide,this.rightSide,this.tool,this.rightSide==='mixer'?'mixPage':this.controls.colorOpen&&this.rightSide==='inspector'&&this.primary&&b.kind(this.primary)==='video'?'color':'desk'];
    if(this.snap)active.push('snap');
    if(b.links)active.push('links');
    if(this.ripple)active.push('ripple');
    if(this.controls.direct)active.push('transform');
    if(this.player.loop)active.push('loop');
    if(this.player.sound.mute)active.push('mute');
    if(!$('mGuides').hidden)active.push('guides');
    if(d.in!=null)active.push('setIn');
    if(d.out!=null)active.push('setOut');
    const disabled={undo:!this.stack.length,redo:!this.redos.length,goReview:!this.owner,goCut:!this.owner,export:!b.duration,
      play:!b.duration,preview:!b.duration,delete:!(this.selected.size||this.range()),merge:!this.selected.size,crossfade:!this.selected.size};
    for(let el of this.root.querySelectorAll('[data-do]')){
      const k=el.dataset.do;
      el.classList.toggle('mbOn',active.includes(k));el.disabled=!!disabled[k];
      if(k==='mute')el.innerHTML=ic(this.player.sound.mute?'muted':'volume')
    }
    $('mPick').hidden=!this.pick;$('mSheet').dataset.tool=this.tool;
    $('mSideLabel').textContent=this.rightSide==='mixer'?'混音器':'检查器';
    $('mTargetName').hidden=this.rightSide==='mixer';
    $('mStatusInfo').textContent=(this.selected.size?'选中 '+this.selected.size+'　·　':'')+b.tracks.length+' 轨　'+b.items.length+' 段　·　'+b.fps+' fps';
    if(this.binSide==='index')for(let el of list('#mShelf [data-idx]'))el.classList.toggle('on',this.selected.has(el.dataset.idx))
  }
  status(message,error=false){
    let el=$('mStatus');el.textContent=message||({select:'选择　A　·　刀片　B　·　吸附　N',blade:'点击分割　·　Shift 切全部轨道',range:'拖动选择区间　·　Delete 删除',roll:'拖动切口　·　总时长保持不变',slip:'拖动调整素材入点　·　保持时长',slide:'滑动中间片段　·　调整相邻剪点'})[this.tool];
    el.title=el.textContent;el.classList.toggle('error',error)
  }
  render(){
    if(!this.active)return;
    const b=this.board;
    this.selected=new Set(this.items.map(c=>c.id));
    if(!this.primary)this.focus=this.selected.values().next().value||null;
    if(this.trackId!=='$main'&&!b.track(this.trackId))this.trackId=b.lanes('video').at(-1).id;
    if(!this.primary)this.controls.direct=false;
    if(this.pick&&!b.at(this.pick))this.pick='';
    $('mName').querySelector('b').textContent=this.d.name;$('mDuration').textContent=mbFmt(b.duration,b.fps);
    $('mFormat').textContent=this.d.ratio+'　·　'+b.fps+' fps';
    $('mBlank').hidden=!!b.duration;$('mScreen').style.visibility=b.duration?'visible':'hidden';
    this.rail.layout();this.controls.show();this.controls.mixer();this.drawShelf();this.buttons();this.size();this.clock();this.player.request()
  }
  catalog(){
    if(!this.active)return;
    this.player.reset();this.player.request();this.controls.show();this.rail.visible()
  }
  bin(id,force=false){
    this.binSide=id===this.binSide&&!force?'':id;
    if(innerWidth<900&&this.binSide){this.rightSide='';$('mRight').hidden=true}
    $('mLeft').hidden=!this.binSide;
    $('mPool').hidden=this.binSide!=='assets';$('mShelf').hidden=this.binSide==='assets';
    if(this.binSide==='assets')Library.render();else this.drawShelf();
    this.buttons();this.size()
  }
  right(id,force=false){
    this.rightSide=id===this.rightSide&&!force?'':id;
    if(innerWidth<900&&this.rightSide){this.binSide='';$('mLeft').hidden=true}
    $('mRight').hidden=!this.rightSide;$('mMixer').hidden=this.rightSide!=='mixer';$('mProps').hidden=this.rightSide!=='inspector';
    $('mRight').classList.toggle('mix',this.rightSide==='mixer');
    if(this.rightSide==='inspector')this.controls.show();
    if(this.rightSide==='mixer')this.controls.mixer();this.buttons();this.size()
  }
}
