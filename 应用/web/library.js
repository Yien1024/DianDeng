'use strict';
// Imported files are app-wide. Layer decisions, grades and timing belong to one cut.
const Library=(()=>{
  const urls=name=>'https://assets.diandeng.local/'+encodeURIComponent(name);
  const fx=[
    ['mono','黑白','去除彩色，保留明暗',2],['warm','暖调','增加暖色与对比',5],['cool','冷调','偏蓝的冷色画面',5],
    ['cinema','电影遮幅','上下加黑边',5],['flash','闪白','短暂亮起再淡出',.27],['black','压暗','压暗画面再恢复',1.6],
    ['blur','柔焦','整幅画面模糊',2],['pixel','马赛克','整幅画面像素化',1.6],['mirror','水平翻转','左右镜像',3],
    ['negative','反相','反转画面颜色',.5],
    ['impact','弹性推近','加速靠近，停留后平滑退回',1.32],['shake','余震','带衰减的短促镜头晃动',.48],
    ['bloom','柔光辉映','柔化高光，叠加到原画面',1.65],['fringe','色差错位','分离红蓝通道',.32],
    ['edgefade','暗角聚焦','压暗画面四周，保留中心亮度',1.8],['lift','提亮','提升整体曝光',1.6]
  ].map(([id,name,desc,duration])=>({id:'fx-'+id,name,kind:'fx',effect:id,duration,desc,suffix:'FX'}));
  const kinds={video:['视频','movie'],image:['图片','image'],audio:['音频','audio'],fx:['内置特效','fx'],preset:['效果预设','layers'],lut:['调色 LUT','grade']};
  const lanes={fx:['FX','特效'],v3:['V3','叠加 2'],v2:['V2','叠加 1'],back:['V0','背景'],a3:['A3','音效']};
  let items=[],folders={},group='all',chosen='',selected='',listing=false,loadId=0;
  let laneHash='',pointer=null,dragId='',clipId='',cache=new Map(),dropHint=null;
  const get=id=>cache.get(id)||fx.find(x=>x.id===id);
  const active=()=>clip?.layers?.find(l=>l.id===selected);
  const target=()=>active()||clip;
  const opened=()=>!$('assetPanel').hidden;
  const managing=()=>!$('libraryManager').hidden;
  const layerName=l=>l?get(l.track==='fx'?'fx-'+l.effect:l.asset)?.name||l.name||'素材离线':'主画面';
  const label=l=>(l?lanes[l.track]?.[0]:'V1')+'　'+layerName(l);
  const canLook=l=>!l||!['fx','a3'].includes(l.track);
  const hiddenScene=()=>!clip||$('studio').hidden||reviewActive;
  function reset(){
    if(managing())manage(false);
    selected='';chosen='';clipId='';laneHash='';pointer=null;
    $('assetPanel').hidden=true;$('leftPanel').classList.remove('binOpen');$('assetSearch').value='';
    $('assetSearchRow').hidden=true;group='all';menuClose();MixMonitor.reset();buttons();
  }
  function activate(same){
    if(!same||clipId!==clip.id||!active())selected='';
    clipId=clip.id;laneHash='';MixMonitor.reset();
    if(pane==='layer')ColorDesk.inspector();
    if(ColorDesk.opened)ColorDesk.build();
  }
  function paneChange(){
    if(pane!=='layer'){selected='';MixMonitor.stopMove()}
    else ColorDesk.inspector();
    if(!hiddenScene())drawTrim()
  }
  function buttons(){
    $('assetToggle').classList.toggle('lit',opened()&&poolOn&&!reviewActive);
    if(opened())$('indexToggle').classList.remove('lit');
    $('poolToggle').classList.toggle('lit',!opened()&&poolOn)
  }
  function enter(){
    if(reviewActive)editCurrentMark();
    if(hiddenScene())return false;
    if(sourceMode)setSourceMode(false);
    return true
  }
  function toggle(on=!opened(),save=true){
    if(on&&!enter())return;
    $('assetPanel').hidden=!on;$('leftPanel').classList.toggle('binOpen',on);
    if(state){state.showLibrary=on;if(save)markChanged()}
    showPool(true);buttons();menuClose();
    if(on){render();if(save)load()}
    laneHash='';requestAnimationFrame(drawAll)
  }
  async function load(){
    const token=++loadId;
    try{const info=await request('assetList');if(loadId===token)assign(info)}
    catch(e){toast(e.message,true,5000)}
  }
  function assign(info){
    loadId++;items=info.items||[];folders=info.bins||{};cache=new Map(items.map(m=>[m.id,m]));
    if(group.startsWith('bin:')&&!folders[group.slice(4)])group='all';
    if(info.added?.length)chosen=info.added[0];
    if(opened())render();
    if(window.Multi?.active){Multi.catalog();return}
    MixMonitor.catalog();if(clip&&pane==='layer')ColorDesk.inspector(true);
    if(!hiddenScene())drawTrim();
  }
  function fileTarget(e){
    if(window.Multi?.active)return true;
    if(managing())return true;
    if(!clip||$('studio').hidden)return /^(image|audio)/.test(e.dataTransfer.items?.[0]?.type||'')||e.dataTransfer.items?.length>1||/\.(cube|ddfx)$/i.test(e.dataTransfer.files?.[0]?.name||'');
    if(opened()&&!reviewActive||e.dataTransfer.items?.length>1)return true;
    let mime=e.dataTransfer.items?.[0]?.type||'';
    const name=e.dataTransfer.files?.[0]?.name||'';
    const box=$('leftPanel').getBoundingClientRect();
    return !!((!reviewActive&&box.width>0&&e.clientX<box.right&&e.clientY>=box.top&&e.clientY<box.bottom)||
      /^(image|audio)/.test(mime)||/\.(cube|ddfx|png|jpg|jpeg|bmp|tiff?|webp|gif|tga|avif|ogg|opus|wma|aiff?|flac|wav|mp3|aac|m4a|ofx|setting|drfx)$/i.test(name))
  }
  async function choose(type='all',link=''){
    if(!window.Multi?.active){
      if(!$('home').hidden&&!managing())manage(true);
      if(!managing()&&(!clip||$('studio').hidden))return;
    }else Multi.pause();
    pauseMedia();menuClose();
    try{
      let paths=await request('chooseAssets',{kind:link?'link':type});
      if(paths?.length)await add(paths,type==='effect',link)
    }catch(e){showError(e)}
  }
  async function add(paths,effect=false,link=''){
    if(!paths?.length)return;
    if(window.Multi?.active&&!link){
      let text=paths.filter(p=>/\.(srt|vtt|ass|ssa|lrc)$/i.test(p));
      if(text.length){
        let media=paths.filter(p=>!text.includes(p));
        if(media.length)await add(media,effect);
        if(text.length===1)await Multi.loadSub(text[0]);
        else toast('请逐个拖入字幕文件，方便设置每一轨的起点',true);
        return
      }
    }
    if(!window.Multi?.active){
      if(!$('home').hidden&&!managing())manage(true);
      if(!managing()){if(!enter())return;toggle(true,false);markChanged()}
    }else {Multi.pause();Multi.bin('assets',true)}
    $('assetSearch').value='';
    let bin=group.startsWith('bin:')?group.slice(4):'';
    try{
      const info=await perform('assetImport',{paths,effect,link,bin},link?'重新链接素材':'准备素材',paths.length+' 个文件','保留原件，在本机建立缩略图和播放预览。');
      group=bin?group:effect?'effect':'all';if(link)group='all';
      assign(info);$('assetLeaf').scrollTop=0;
      if(info.errors?.length){
        modal(titleBar('已加入 '+info.added.length+' 项，'+info.errors.length+' 项未导入','library')+
          '<div class="binErrors">'+info.errors.map(e=>'<div><b>'+safe(e.name)+'</b><small>'+safe(/\.(ofx|setting|drfx)$/i.test(e.name)?'不加载第三方插件。可导入透明视频、绿幕动画、.ddfx 或 .cube 文件。':e.message)+'</small></div>').join('')+'</div><div class="actions"><button class="primary" data-close>完成</button></div>')
      }else toast(link?'已重新链接，时间线位置保留':'已加入 '+info.added.length+' 项素材'+(managing()?'':'，拖到时间线即可使用'));
      if(link)MixMonitor.reset();MixMonitor.tick(true)
    }catch(e){await load();showError(e)}
  }
  function filtered(){
    const q=$('assetSearch').value.trim().toLowerCase();
    let rows=group==='stock'?fx:group==='effect'?items.filter(m=>m.kind==='preset'||m.effect||m.kind==='video'&&m.alpha):
      group==='all'?items:group.startsWith('bin:')?items.filter(m=>m.bin===group.slice(4)):items.filter(m=>m.kind===group);
    return rows.filter(m=>!q||(m.name+' '+m.suffix).toLowerCase().includes(q))
  }
  function render(){
    const tree=[['all','全部素材','library'],['video','视频','movie'],['audio','音频','audio'],['image','图片','image'],
      ['effect','外部特效','layers'],['stock','内置特效','fx'],['lut','调色 LUT','grade']];
    $('assetFolders').innerHTML=tree.concat([null],Object.entries(folders).map(([id,name])=>['bin:'+id,name,'folder'])).map(q=>!q?'<p>素材夹</p>':
      '<button class="'+(group===q[0]?'on':'')+'" data-bin="'+safe(q[0])+'" title="'+safe(q[1])+'">'+ic(q[2])+'<span>'+safe(q[1])+'</span></button>').join('')+
      '<button id="quickFolder">'+ic('plus')+'<span>新建</span></button>';
    $('quickFolder').onclick=()=>$('addBin').click();
    let rows=filtered();
    if(!rows.some(x=>x.id===chosen))chosen=rows[0]?.id||'';
    $('assetCount').textContent=rows.length;
    $('assetLeaf').classList.toggle('details',listing);
    $('gridAsset').classList.toggle('active',!listing);$('listAsset').classList.toggle('active',listing);
    $('assetGrid').innerHTML=rows.length?rows.map(tile).join(''):
      '<div class="emptyBin">'+ic('library')+'<b>'+($('assetSearch').value?'没找到对应素材':'把文件拖到这里')+'</b><p>'+
      (group==='effect'?'透明动画 · 绿幕片段<br>点灯 .ddfx 效果预设':group==='lut'?'支持 2～65 阶<br>3D .cube 调色文件':'视频 · 图片 · 音频<br>绿幕动画 · 特效预设')+
      '</p><button class="secondary" id="blankAdd">'+ic('plus')+' 选择素材</button><button class="textbtn" id="stockLink">浏览内置特效</button></div>';
    if($('blankAdd'))$('blankAdd').onclick=()=>choose(group);
    if($('stockLink'))$('stockLink').onclick=()=>setGroup('stock');
    info()
  }
  function tile(m){
    let title=m.name+(m.offline?' · 请重新链接':'');
    const pic=m.thumb?'<img loading="lazy" draggable="false" src="'+urls(m.thumb)+'">':m.kind==='fx'?'<span class="sampleFx fx-'+m.effect+'"></span>':ic(kinds[m.kind][1]);
    let flag=m.offline?'离线':m.duration?clock(m.duration,false,m.duration<10):m.kind==='lut'?m.order+'³':m.suffix;
    return '<button draggable="'+(!m.offline)+'" class="assetCard '+m.kind+(m.id===chosen?' on':'')+(m.offline?' offline':'')+'" data-asset="'+m.id+'" title="'+safe(title)+'">'+
      '<div class="assetPic">'+pic+'<b>'+ic(kinds[m.kind][1])+'</b><em>'+flag+'</em></div><div class="assetText"><span>'+safe(m.name)+'</span><small>'+kinds[m.kind][0]+' · '+m.suffix+'</small></div></button>'
  }
  function info(){
    const m=get(chosen),no=!m,off=!!m?.offline;
    $('assetOptions').disabled=no;$('putAsset').disabled=no||off;
    $('previewAsset').disabled=no||off||['lut','preset','fx'].includes(m.kind);
    let desc=no?'双击加入，或拖到时间线':off?'原件已移动 · 右键重新链接':
      m.desc||[kinds[m.kind][0],m.width?m.width+' × '+m.height:m.suffix,m.alpha?'透明':m.duration?clock(m.duration,false,true):''].filter(Boolean).join('　');
    $('assetMeta').innerHTML=(m?'<b title="'+safe(m.path||m.name)+'">'+safe(m.name)+'</b>':'')+'<small>'+safe(desc)+'</small>';
    $('putAsset').innerHTML=ic('plus')+(['lut','preset'].includes(m?.kind)?'应用到选中画面':'加入时间线');
    if(managing())sourcePanel(m)
  }
  function highlight(uid){
    chosen=uid;
    for(let el of list('[data-asset]'))el.classList.toggle('on',el.dataset.asset===uid);
    info()
  }
  function setGroup(name){
    group=name;$('assetSearch').value='';$('assetLeaf').scrollTop=0;render()
  }

  async function edit(op,args={}){
    let v=await request('assetEdit',{op,...args});
    if(op==='new')group='bin:'+v.id;
    assign(v);return v
  }
  function promptName(title,value,callback,button='确定'){
    pauseMedia();
    modal(titleBar(title,'edit')+'<input type="text" maxlength="64" id="assetPrompt" value="'+safe(value)+'"><div class="actions"><button class="secondary" data-close>取消</button><button class="primary" id="assetSubmit">'+safe(button)+'</button></div>');
    const field=$('assetPrompt');field.focus();field.select();
    $('assetSubmit').onclick=()=>{
      let text=field.value.trim();if(!text){field.focus();return}
      hideModal();Promise.resolve().then(()=>callback(text)).catch(showError)
    };field.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')$('assetSubmit').click()}
  }
  function menuClose(){$('assetMenu').hidden=true}
  function hideSource(){
    const el=$('binSource');
    if(el){el.pause();el.removeAttribute('src');el.load()}
    $('homeSource').replaceChildren()
  }
  function mediaHtml(m,home){
    let packed=m.kind==='video'&&m.alpha,id=home?'binSource':'assetViewer';
    let art=m.kind==='audio'?'<img src="'+urls(m.thumb)+'">':packed?'<canvas id="'+(home?'binMatte':'mattePreview')+'"></canvas>':'';
    let ctrls='<div class="binTransport row"><button class="iconbtn" data-toggle title="播放或暂停">'+ic('play')+'</button>'+
      '<span data-now>00:00.0</span><input type="range" min="0" value="0" step=".001" max="'+m.seconds+'" aria-label="素材进度">'+
      '<span>'+clock(m.seconds,false,true)+'</span>'+(m.audio?'<button class="iconbtn" data-silent title="静音">'+ic('volume')+'</button>':'')+'</div>';
    return art+'<video id="'+id+'" crossorigin="anonymous" playsinline preload="auto" disablepictureinpicture '+(m.kind==='audio'||packed?'hidden':'')+' src="'+urls(m.proxy)+'"></video>'+ctrls
  }
  function bindMedia(m,home){
    const el=home?$('binSource'):$('assetViewer');
    if(!el)return;
    const parent=el.parentElement,btn=parent.querySelector('[data-toggle]'),slider=parent.querySelector('input'),now=parent.querySelector('[data-now]'),mute=parent.querySelector('[data-silent]');
    const scene=parent.querySelector('canvas,img')||el;
    if(scene.tagName==='CANVAS')MixMonitor.alphaPreview(el,scene);
    const toggle=()=>{
      if(el.paused)el.play().catch(e=>{if(el.isConnected&&e.name!=='AbortError')toast('素材无法播放，请重新链接',true)});
      else el.pause()
    };
    const stamp=()=>{now.textContent=clock(el.currentTime,false,true);slider.value=el.currentTime};
    el.addEventListener('timeupdate',stamp);
    el.addEventListener('loadedmetadata',()=>{if(Number.isFinite(el.duration))slider.max=el.duration});
    el.addEventListener('play',()=>btn.innerHTML=ic('pause'));
    el.addEventListener('pause',()=>btn.innerHTML=ic('play'));
    el.addEventListener('ended',stamp);
    slider.oninput=()=>{el.currentTime=+slider.value;stamp()};
    if(mute)mute.onclick=()=>{el.muted=!el.muted;mute.innerHTML=ic(el.muted?'muted':'volume')};
    btn.onclick=scene.onclick=toggle;
    if(!home)toggle()
  }
  function manage(on){
    if(on&&$('home').hidden)return;
    menuClose();hideSource();
    $('libraryManager').hidden=!on;
    document.querySelector('.projectsBody').hidden=on;
    $('homeAssets').classList.toggle('browsing',on);
    $('homeAssets').querySelector('span').textContent=on?'返回回放':'素材库';
    $('closeAsset').title=on?'回到项目管理器':'返回高光';
    $('assetPanel').hidden=!on;
    (on?$('assetHomeSlot'):$('leftPanel')).append($('assetPanel'));
    if(on){group='all';$('assetSearch').value='';render();load()}
  }
  function sourcePanel(m){
    hideSource();let root=$('homeSource');
    if(!m){
      root.innerHTML='<section class="sourceIntro">'+ic('library')+'<h3>本机素材库</h3><p>先把常用图片、动画、音效和调色预设放进来。<br>打开任何回放，都可以在精切中使用。</p>'+buttonImport()+'</section>';
      $('homeAddFiles').onclick=()=>choose();return
    }
    function buttonImport(){return '<button class="secondary" id="homeAddFiles">'+ic('import')+'导入文件</button>'}
    let pic='',notes=m.desc||'';
    if(m.offline){pic=ic('warn');notes='文件位置已改变，请重新链接。'}
    else if(m.kind==='image')pic='<img src="'+urls(m.proxy)+'">';
    else if(m.kind==='video'||m.kind==='audio'){
      pic=mediaHtml(m,true);
      if(m.duration>m.seconds+.01)notes='素材库中预览前 '+m.seconds+' 秒。放上时间线后可调素材入点。'
    }else if(m.kind==='fx')pic='<div class="sampleFx fx-'+m.effect+'"></div>';
    else{
      pic=ic(kinds[m.kind][1]);
      notes=m.kind==='lut'?'在精切或调色页选中画面，双击调色表套用，强度可以调整。':'导入的预设用于选中画面的调色与抠像。打开回放后可在图层检查器中修改。'
    }
    let tag=[kinds[m.kind][0],m.suffix,m.width?m.width+' × '+m.height:'',m.alpha?'含透明通道':'',m.order?m.order+' 阶 RGB':'',
      m.duration?clock(m.duration,false,true):'',m.size?m.size<1048576?Math.ceil(m.size/1024)+' KB':bytes(m.size):''].filter(Boolean);
    root.innerHTML='<div class="sourceCaption row">'+ic(kinds[m.kind][1])+'<b>'+safe(m.name)+'</b></div><div class="assetPreview">'+pic+'</div><section class="sourceSummary"><b>'+safe(tag.join('　·　'))+'</b>'+
      (notes?'<p>'+safe(notes)+'</p>':'')+(m.path?'<small title="'+safe(m.path)+'">'+safe(m.path)+'</small>':'')+
      (m.offline?'<button class="secondary" id="homeRelink">重新链接</button>':m.kind==='video'&&m.suffix!=='GIF'?'<button class="secondary" id="useSource">作为主回放打开</button>':'')+'</section>';
    if(!m.offline)bindMedia(m,true);
    if($('homeRelink'))$('homeRelink').onclick=()=>choose('link',m.id);
    if($('useSource'))$('useSource').onclick=()=>inspectFile(m.path)
  }
  function menu(x,y,actions){
    let el=$('assetMenu');hideMenus();
    el.innerHTML=actions.map((q,i)=>!q?'<hr>':'<button data-cmd="'+i+'" '+(q[2]?'disabled':'')+'>'+safe(q[0])+'</button>').join('');
    el.hidden=false;
    el.style.left=clamp(x,4,innerWidth-el.offsetWidth-6)+'px';
    el.style.top=clamp(y,4,innerHeight-el.offsetHeight-6)+'px';
    el.onclick=e=>{let btn=e.target.closest('[data-cmd]');if(!btn)return;
      menuClose();Promise.resolve().then(actions[+btn.dataset.cmd][1]).catch(showError)}
  }
  function askRemove(m){
    if(window.Multi?.active&&Multi.board.items.some(c=>c.asset===m.id||c.grade?.lut===m.id)){
      toast('当前多轨时间线正在使用这项素材，请先移除引用。',true);return
    }
    if(state?.clips.some(c=>[c,...(c.layers||[])].some(l=>l.asset===m.id||l.grade?.lut===m.id))){
      toast('该素材正在当前项目使用，请先移除图层或取消对应 LUT。',true,4700);return
    }
    confirmation('从素材库移除','仅移除「'+m.name+'」的素材库记录，磁盘上的原文件会保留。','移除',async()=>{
      await saveNow();await edit('remove',{id:m.id})
    },'clearbin')
  }
  function options(m,x,y){
    if(!m)return;
    let id=m.id,visual=['image','video'].includes(m.kind);
    let actions=[['应用到当前位置',()=>insert(id),m.offline]];
    if(visual)actions.push(['放到背景轨 V0',()=>insert(id,0,'back'),m.offline],['放到上层 V3',()=>insert(id,undefined,'v3'),m.offline],
                         ['作为绿幕素材加入',()=>insert(id,undefined,'v2',true),m.offline]);
    if(m.audio&&m.kind==='video')actions.push(['只使用声音',()=>insert(id,undefined,'a3'),m.offline]);
    if(window.Multi?.active)actions=Multi.assetMenu(m);
    if(managing())actions=[['预览素材',preview,m.offline||['lut','preset','fx'].includes(m.kind)]];
    if(m.audio&&!m.stem)actions.push(['分离人声与背景…',()=>Speech.asset(m),m.offline]);
    if(m.kind!=='fx'){
      actions.push(null,['重新链接…',()=>choose('link',id)],['重命名…',()=>promptName('素材显示名称',m.name,name=>edit('rename',{id,name}))]);
      if(visual)actions.push([m.effect?'取消特效分类':'标为外部特效',()=>edit('effect',{id,effect:!m.effect})]);
      actions.push(['移动到素材夹…',()=>menu(x,y,[['移出素材夹',()=>edit('move',{id,bin:''}),!m.bin],...Object.entries(folders).map(([bin,n])=>[n,()=>edit('move',{id,bin}),m.bin===bin]),
        ['新建并移入…',()=>promptName('新建素材夹','',async name=>{let v=await edit('new',{name});await edit('move',{id,bin:v.id})})]])],null,
        ['从素材库移除…',()=>askRemove(m)])
    }
    menu(x,y,actions)
  }
  function preview(){
    const m=get(chosen);
    if(window.Multi?.active&&m&&['video','audio'].includes(m.kind)){Multi.cue(m);return}
    if(!m||m.offline||['lut','preset','fx'].includes(m.kind))return;
    pauseMedia();
    const img=m.kind==='image';
    const caption=[kinds[m.kind][0],m.width?m.width+' × '+m.height:'',m.suffix,m.duration?clock(m.duration,false,true):''].filter(Boolean).join('　');
    let preview=img?'<img src="'+urls(m.proxy)+'">':mediaHtml(m,false);
    modal(titleBar(m.name,kinds[m.kind][1])+'<div class="assetPreview">'+preview+'</div><div class="actions"><span class="subtle">'+safe(caption)+(m.duration>m.seconds+.05?'　预览前 '+m.seconds+' 秒':'')+'</span><div class="grow"></div><button class="secondary" data-close>关闭</button><button id="previewInsert" class="primary">加入时间线</button></div>','playerBox');
    $('previewInsert').hidden=managing();
    $('previewInsert').onclick=()=>{hideModal();insert(m.id)};
    if(!img)bindMedia(m,false)
  }
  function select(id,seek=true){
    if(!enter())return;
    selected=id||'';slice=null;
    let l=active();
    if(seek&&l){
      let at=playheadTime(where,false);
      if(at<l.start||at>=l.start+l.length-.012){
        pauseMedia();go(axisInfo().source(Math.min(cutPlan.duration-.035,l.start+Math.min(.2,l.length*.25))))
      }
    }
    if(!canLook(l)&&ColorDesk.opened)ColorDesk.close();
    switchPane('layer');
    if(ColorDesk.opened)ColorDesk.build();
    MixMonitor.select();drawTrim()
  }
  function changed(rebuild=false,seek=false){
    markChanged();
    if(rebuild&&pane==='layer')ColorDesk.inspector(true);
    if(rebuild&&ColorDesk.opened)ColorDesk.build();
    if(seek&&active()){
      let t=active().start+Math.min(.1,active().length*.3);
      go(axisInfo().source(Math.min(cutPlan.duration-.034,t)))
    }
    drawTrim();MixMonitor.tick(true)
  }
  const fresh=()=>('s'+Date.now().toString(36)+Math.random().toString(36).slice(2,7));
  function bindTime(l){
    if(!l)return;
    if(!l.follow||!cutPlan?.ranges?.length){delete l.anchor;return}
    let pos=l.start;
    for(let [a,b] of cutPlan.ranges){
      if(pos<b-a-.0005){l.anchor=round(a+pos);return}
      pos-=b-a
    }
    l.anchor=round(clip.b+Math.max(0,pos))
  }
  function followCuts(){
    if(!cutPlan?.ranges?.length)return;
    for(let l of clip.layers||[]){
      if(l.follow&&Number.isFinite(l.anchor))l.start=round(playheadTime(l.anchor,false))
    }
  }
  function insert(id,at,track,green=false){
    if(window.Multi?.active)return Multi.insert(id,at,track,green);
    let m=get(id);
    if(!m||!enter())return;
    if(m.offline){choose('link',id);return}
    pauseMedia();
    if(m.kind==='preset'||m.kind==='lut'){
      if(!canLook(active()))selected='';
      beforeChange();let obj=target();
      if(m.kind==='lut')obj.grade={...obj.grade,lut:m.id,mix:100};
      else {obj.grade=copy(m.grade);obj.key=copy(m.key)}
      select(selected);changed(true);
      toast('已应用到 '+label(active()));return
    }
    if((clip.layers?.length||0)>=60){toast('每条切片可放置 60 项素材');return}
    const total=cutPlan.duration;
    if(total<.1){toast('请先保留一段画面');return}
    if(m.kind==='audio')track='a3';
    else if(m.kind==='fx')track='fx';
    else if(track==='a3'&&!m.audio||!['a3','v2','v3','back'].includes(track))track='v2';
    let start=clamp(at??playheadTime(where,false),0,total);
    if(total-start<.08)start=at==null?0:Math.max(0,total-.5);
    let length=Math.min(total-start,m.duration||(track==='back'?total:5));
    if(track==='v2'&&at==null&&clip.layers?.some(x=>x.track==='v2'&&x.enabled!==false&&x.start<start+length&&x.start+x.length>start))track='v3';
    let l={id:fresh(),name:m.name,track,start:round(start),length:round(length),enabled:true};
    if(m.kind==='fx')Object.assign(l,{effect:m.effect,amount:m.effect==='black'?74:m.effect==='flash'?80:100});
    else{
      l.asset=m.id;l.offset=0;
      if(track!=='a3'){
        let sticker=m.kind==='image'||m.effect||m.alpha;
        Object.assign(l,{x:0,y:0,opacity:100,rotate:0,scale:track==='back'||green||!sticker?100:43,fit:track==='back'?'fill':'contain'});
        if(green)l.key={enabled:true,color:'#00ff00'}
      }
      if(m.audio){l.sound=track==='a3';l.volume=track==='a3'?75:100}
    }
    l.follow=track!=='back';bindTime(l);
    beforeChange();(clip.layers??=[]).push(l);
    select(l.id,false);changed(true);go(axisInfo().source(start+Math.min(.08,length/4)));
    if(canLook(l)&&!green)MixMonitor.move(true);
    toast('已加入 '+lanes[track][0]+' · '+m.name+'　'+l.length.toFixed(1)+' 秒')
  }
  function insertPack(assets,pose,transition,at){
    if(window.Multi?.active||reviewActive||!enter())return;
    const total=cutPlan.duration;
    if(total<.1)throw Error('请先保留一段画面。');
    if((clip.layers?.length||0)+assets.length>60)throw Error('每条切片可放置 60 项素材。');
    const cuts=[];let t=0;
    for(const [a,b] of cutPlan.ranges){if(t>0)cuts.push(Math.round(t*1000));t+=b-a}
    const plan=VupCore.plan(assets,1000,at*1000,Math.round(total*1000),transition,cuts);
    const nodes=plan.rows.map(({m,start,len,off})=>{
      const audio=m.kind==='audio',s=start/1000,length=len/1000;
      const above=(clip.layers||[]).some(l=>l.track==='v2'&&l.enabled!==false&&l.start<s+length&&s<l.start+l.length);
      const row={id:fresh(),asset:m.id,name:m.name,track:audio?'a3':above?'v3':'v2',start:s,
        length,offset:off,enabled:true,follow:true,...(audio?{sound:true,volume:63}:pose)};
      bindTime(row);return row
    });
    pauseMedia();beforeChange();(clip.layers??=[]).push(...nodes);
    select(nodes[0].id,false);changed(true);go(axisInfo().source(plan.view/1000));
    if(nodes[0].track!=='a3')MixMonitor.move(true);
    toast('已添加 '+nodes.map(x=>x.name).join(' · ')+(plan.cut!=null?'　已对齐剪点':'')+'　Ctrl+Z 撤销')
  }
  function remove(l=active()){
    if(!l)return;
    beforeChange();clip.layers=clip.layers.filter(x=>x!==l);selected='';
    MixMonitor.stopMove();MixMonitor.prune();changed(true);toast('图层已移除，Ctrl+Z 撤销')
  }
  function duplicate(l=active()){
    if(!l||clip.layers.length>=60)return;
    beforeChange();let neo={...copy(l),id:fresh()};
    if(l.start+l.length<cutPlan.duration-.15)neo.start=round(l.start+l.length);
    else if(l.track==='v2'){neo.track='v3';neo.x=clamp((neo.x||0)+9,-150,150)}
    else neo.start=round(Math.max(0,l.start-.25));
    neo.length=round(Math.min(neo.length,cutPlan.duration-neo.start));
    bindTime(neo);clip.layers.push(neo);select(neo.id);changed(true)
  }
  function split(l,t){
    if(!l||clip.layers.length>=60)return;
    let diff=t-l.start;
    if(diff<.04||l.length-diff<.04){toast('请把播放头放在素材中间');return}
    beforeChange();let part={...copy(l),id:fresh(),start:round(t),length:round(l.length-diff)};
    if(get(l.asset)?.duration)part.offset=round((l.offset||0)+diff);
    l.length=round(diff);l.fadeOut=part.fadeIn=0;
    bindTime(part);clip.layers.splice(clip.layers.indexOf(l)+1,0,part);select(part.id,false);changed(true)
  }

  function rows(){
    let show=opened()&&poolOn;
    let names=Object.keys(lanes).filter(k=>!sourceMode&&(clip.layers?.some(l=>l.track===k)||show&&['v2','a3'].includes(k)));
    let hash=names.join(',')+'|'+(show?'1':'0');
    if(hash===laneHash)return;
    laneHash=hash;
    const shelf=$('trackShelf');shelf.querySelectorAll('.addedHead').forEach(e=>e.remove());
    const has=names.length>0;
    $('trimArea').classList.toggle('withLayers',has);
    if(!has){shelf.style.removeProperty('grid-template-rows');return}
    for(let key of names){
      let row=document.createElement('div');row.className='trackHead addedHead';row.dataset.row=key;
      row.innerHTML='<button class="trackTitle">'+lanes[key][0]+'</button><span>'+lanes[key][1]+'</span><button class="solo" title="添加素材">'+ic('plus')+'</button>';
      row.querySelector('.trackTitle').onclick=()=>{
        let layers=clip.layers?.filter(l=>l.track===key)||[],now=playheadTime(where,false);
        let l=layers.find(x=>x.start<=now&&x.start+x.length>now)||layers[0];
        if(l)select(l.id);else row.querySelector('.solo').click()
      };
      row.querySelector('.solo').onclick=()=>{
        toggle(true);setGroup(key==='fx'?'stock':key==='a3'?'audio':'all');
        if(key==='back')toast('右键素材，选择「放到背景轨 V0」')
      };
      shelf.insertBefore(row,key==='a3'?null:shelf.querySelector('[data-row="'+(key==='back'?'a':'v')+'"]'))
    }
    const heights={st:.9,v:1.66,a:1.22,m:1.05};
    shelf.style.gridTemplateRows='minmax(18px,8%) '+[...shelf.querySelectorAll('[data-row]')].map(x=>'minmax(0,'+(heights[x.dataset.row]||1)+'fr)').join(' ')
  }
  function draw(){
    const el=$('layerStage');
    if(sourceMode||!axis||!rowData){el.replaceChildren();return}
    const out=[];
    for(let l of (clip.layers||[])){
      let r=rowData[l.track],m=get(l.asset);
      if(!r)continue;
      let visibleLength=Math.min(l.length,cutPlan.duration-l.start);
      let left=100*(l.start-axis.left)/axis.span,width=100*Math.max(0,visibleLength)/axis.span;
      if(left>100||left+width<0)continue;
      let top=r.y+1,height=r.h-2;
      // Split the vertical space of a track only where two items actually overlap.
      let coll=(clip.layers||[]).filter(o=>o.track===l.track&&o.start<l.start+l.length-.004&&o.start+o.length>l.start+.004);
      if(coll.length>1&&r.h>=25){
        const lines=Math.min(coll.length,3),index=Math.max(0,coll.indexOf(l))%lines;
        height=(r.h-1)/lines-1;top+=index*(height+1)
      }
      let title=layerName(l)+'　'+clock(l.start,false,true)+' — '+clock(l.start+visibleLength,false,true)+(visibleLength<l.length-.01?'（超出片尾的部分暂不显示）':'');
      out.push('<div class="piece '+l.track+(selected===l.id?' selected':'')+(l.enabled===false?' disabled':'')+(!m&&!l.effect||m?.offline?' missing':'')+'" data-piece="'+safe(l.id)+'" title="'+safe(title)+'" style="left:'+left+'%;width:'+width+'%;top:'+top+'px;height:'+Math.max(4,height)+'px"><i data-edge="a"></i>'+
        (m?.thumb&&height>15?'<img draggable="false" src="'+urls(m.thumb)+'">':'')+'<span>'+safe(layerName(l))+'</span><i data-edge="b"></i></div>')
    }
    if(dropHint)out.push('<div class="dropHint" style="left:'+dropHint.x+'px;top:'+dropHint.y+'px;height:'+dropHint.h+'px"></div>');
    const result=out.join('');
    if(el._html!==result||!el.children.length&&result){el._html=result;el.innerHTML=result}
    for(let row of list('.addedHead'))row.querySelector('.trackTitle').classList.toggle('chosen',active()?.track===row.dataset.row);
  }
  const offsetAt=(e,frozen=axis)=>clamp(frozen.left+(e.clientX-$('trimStage').getBoundingClientRect().left)/$('trimStage').clientWidth*frozen.span,0,cutPlan.duration);
  function nudge(t,l,side,w=0){
    if(!snapOn)return t;
    let near=axis.span*6/Math.max(20,$('trimStage').clientWidth),result=t;
    const snap=[0,cutPlan.duration,playheadTime(where,false),...cutPlan.ranges.map(r=>axis.emit(r[0])),
      ...clip.layers.filter(x=>x!==l).flatMap(x=>[x.start,x.start+x.length])];
    for(let z of snap)for(let u of side?[z]:[z,z-w]){
      const sig=Math.abs(u-t);if(sig<near){result=u;near=sig}
    }
    return result
  }
  function grab(e){
    const node=e.target.closest('[data-piece]');if(!node||e.button!==0)return;
    e.stopPropagation();e.preventDefault();
    const l=clip.layers.find(x=>x.id===node.dataset.piece);
    const edge=e.target.dataset.edge||'';
    let t=offsetAt(e);
    pauseMedia();
    if(tool==='blade'){split(l,t);return}
    let frozen=axis;
    pointer={l,edge,t,x:e.clientX,y:e.clientY,initial:copy(l),frozen,moved:false};
    $('layerStage').setPointerCapture(e.pointerId);
    select(l.id,false);go(frozen.source(t))
  }
  function slide(e){
    if(!pointer)return;
    e.stopPropagation();
    if(!pointer.moved){
      if(Math.abs(e.clientX-pointer.x)<3&&Math.abs(e.clientY-pointer.y)<4)return;
      beforeChange();pointer.moved=true
    }
    let {l,edge,t,initial:v,frozen}=pointer;
    let delta=offsetAt(e,frozen)-t,len=cutPlan.duration,d=get(l.asset)?.duration||0,end=v.start+v.length;
    if(edge==='a'){
      let limit=d?Math.max(0,v.start-(v.offset||0)):0;
      l.start=round(clamp(nudge(v.start+delta,l,edge),limit,Math.max(limit,end-.05)));
      l.length=round(end-l.start);
      if(d)l.offset=round((v.offset||0)+l.start-v.start)
    }else if(edge==='b'){
      let limit=d?Math.min(len,v.start+d-(v.offset||0)):len;
      l.length=round(Math.max(.05,Math.min(limit,nudge(end+delta,l,edge))-v.start))
    }else{
      l.start=round(clamp(nudge(v.start+delta,l,'',v.length),0,Math.max(0,len-v.length)));
      let lane=hit(e).lane;
      if(['v2','v3','back'].includes(lane)&&canLook(l))l.track=lane
    }
    bindTime(l);
    let pos=edge==='b'?l.start+l.length-.035:l.start+.02;
    go(frozen.source(clamp(pos,0,len-.03)));
    drawTrim();MixMonitor.tick();ColorDesk.updateFields()
  }
  function release(e){
    if(!pointer)return;
    e.stopPropagation();let p=pointer;pointer=null;
    if(p.moved)changed(true)
  }
  function layerMenu(e){
    let el=e.target.closest('[data-piece]');if(!el)return;
    e.preventDefault();e.stopPropagation();select(el.dataset.piece,false);
    let l=active();menu(e.clientX,e.clientY,[
      ['图层检查器',()=>select(l.id)],canLook(l)?['调色',()=>ColorDesk.open()]:null,
      ['在播放头切开',()=>split(l,playheadTime(where,false))],['复制图层',()=>duplicate(l)],
      [l.enabled===false?'启用图层':'停用图层',()=>{beforeChange();l.enabled=l.enabled===false;changed(true)}],
      ['移除图层',()=>remove(l)]
    ])
  }
  function zone(e){
    if(!dragId||!get(dragId))return null;
    let target=e.target.closest('#trimStage,#trackShelf,#player,#inspector,#assetFolders [data-bin]');
    if(!target)return null;
    let rect=$('trimStage').getBoundingClientRect(),lane=hit(e).lane;
    let bin=target.dataset.bin;
    if(bin&&!bin.startsWith('bin:')&&bin!=='all')return null;
    let timeline=target.id==='trimStage'&&!sourceMode;
    return {lane:timeline||target.id==='trackShelf'?lane:null,bin,at:timeline?offsetAt(e):undefined,x:e.clientX-rect.x}
  }
  function endDrag(){
    dragId='';dropHint=null;document.body.classList.remove('assetDragging');
    list('.dropOn').forEach(x=>x.classList.remove('dropOn'));
    if(!hiddenScene())draw()
  }
  function keys(e){
    if(!$('dialog').hidden)return false;
    if(e.ctrlKey&&e.key.toLowerCase()==='i'){e.preventDefault();choose();return true}
    if(managing()&&e.key==='Escape'){if(!$('assetMenu').hidden)menuClose();else manage(false);return true}
    if(!clip||$('studio').hidden)return false;
    if(e.key==='Escape'&&!$('assetMenu').hidden){menuClose();return true}
    if(e.target?.isContentEditable||['INPUT','TEXTAREA','SELECT'].includes(e.target?.tagName))return false;
    const k=e.key.toLowerCase();
    if(reviewActive)return false;
    if(k==='escape'&&MixMonitor.moving){MixMonitor.stopMove();return true}
    if(k==='escape'&&ColorDesk.opened){ColorDesk.close();return true}
    if(e.ctrlKey&&k==='f'&&opened())toggle(false);
    if(pane==='layer'&&active()){
      if(k==='delete'||k==='backspace'){e.preventDefault();remove();return true}
      if(k==='b'&&e.ctrlKey){e.preventDefault();split(active(),playheadTime(where,false));return true}
      if(k==='d'&&e.ctrlKey){e.preventDefault();duplicate();return true}
    }
    return false
  }

  $('assetToggle').onclick=()=>toggle(reviewActive||!opened()||!poolOn);
  $('closeAsset').onclick=()=>window.Multi?.active?Multi.bin('assets'):managing()?manage(false):toggle(false);
  $('addAsset').onclick=()=>choose();
  $('importFx').onclick=()=>choose('effect');
  $('addBin').onclick=()=>promptName('新建素材夹','',name=>edit('new',{name}));
  $('assetFolders').onclick=e=>{let v=e.target.closest('[data-bin]');if(v)setGroup(v.dataset.bin)};
  $('assetFolders').oncontextmenu=e=>{
    let id=e.target.closest('[data-bin]')?.dataset.bin;
    if(!id?.startsWith('bin:'))return;
    e.preventDefault();id=id.slice(4);
    menu(e.clientX,e.clientY,[['重命名素材夹…',()=>promptName('素材夹名称',folders[id],name=>edit('renameBin',{id,name}))],
      ['移除素材夹，保留素材',()=>edit('deleteBin',{id})]])
  };
  $('treeBtn').onclick=()=>$('assetPanel').classList.toggle('collapseTree');
  $('gridAsset').onclick=()=>{listing=false;render()};
  $('listAsset').onclick=()=>{listing=true;render()};
  $('findAsset').onclick=()=>{$('assetSearchRow').hidden=false;$('assetSearch').focus()};
  $('endAssetSearch').onclick=()=>{$('assetSearchRow').hidden=true;$('assetSearch').value='';render()};
  $('assetSearch').oninput=render;
  $('assetGrid').onclick=e=>{const item=e.target.closest('[data-asset]');if(item)highlight(item.dataset.asset)};
  $('assetGrid').ondblclick=e=>{const item=e.target.closest('[data-asset]');if(item)managing()?preview():insert(item.dataset.asset)};
  $('assetGrid').oncontextmenu=e=>{
    e.preventDefault();const item=e.target.closest('[data-asset]');
    if(item){highlight(item.dataset.asset);options(get(chosen),e.clientX,e.clientY)}
    else menu(e.clientX,e.clientY,[['导入素材…',()=>choose()],['新建素材夹…',()=>$('addBin').click()]])
  };
  $('assetOptions').onclick=e=>{let r=e.currentTarget.getBoundingClientRect();options(get(chosen),r.right,r.y)};
  $('previewAsset').onclick=preview;
  $('putAsset').onclick=()=>insert(chosen);
  $('assetGrid').ondragstart=e=>{
    let v=e.target.closest('[data-asset]');if(!v)return;
    highlight(v.dataset.asset);dragId=chosen;
    e.dataTransfer.setData('application/x-diandeng',dragId);e.dataTransfer.effectAllowed='copyMove';
    document.body.classList.add('assetDragging')
  };
  window.addEventListener('dragend',endDrag);
  window.addEventListener('dragover',e=>{
    let z=zone(e);if(!dragId)return;
    dropHint=null;
    for(let node of list('.dropOn'))node.classList.remove('dropOn');
    if(!z){draw();return}
    e.preventDefault();e.dataTransfer.dropEffect=z.bin?'move':'copy';
    if(z.bin)e.target.closest('[data-bin]').classList.add('dropOn');
    else if(z.at!=null){
      let row=rowData[z.lane];dropHint={x:z.x,h:row?.h||$('trimStage').offsetHeight,y:row?.y||0}
    }else e.target.closest('#player,#inspector,#trackShelf')?.classList.add('dropOn');
    draw()
  });
  window.addEventListener('drop',async e=>{
    let z=zone(e),id=dragId;if(!id)return;
    e.preventDefault();endDrag();if(!z)return;
    if(z.bin){if(get(id)?.kind!=='fx')await edit('move',{id,bin:z.bin.slice(4)});return}
    insert(id,z.at,z.lane)
  });
  let ls=$('layerStage');
  ls.onpointerdown=grab;ls.onpointermove=slide;ls.onpointerup=ls.onpointercancel=ls.onlostpointercapture=release;ls.oncontextmenu=layerMenu;
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('#assetMenu'))menuClose()});
  window.addEventListener('blur',menuClose);
  $('homeAssets').onclick=()=>manage(!managing());
  return {get opened(){return opened()},get selected(){return selected},get chosen(){return chosen},get items(){return items},get effects(){return fx},lanes,manage,menu,render,endDrag,
    load,reset,toggle,buttons,activate,assign,choose,add,select,insert,insertPack,active,target,layerName,label,canLook,
    get,urls,keys,rows,draw,fileTarget,menuClose,changed,remove,duplicate,split,promptName,paneChange,setGroup,highlight,followCuts,bindTime}
})();
