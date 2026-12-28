'use strict';
// Only the local recipe format can create effects. Files picked by the user never run as code.
const PluginDesk=(()=>{
  const label=(name,html)=>'<label class="plugField"><b>'+name+'</b>'+html+'</label>';
  const slider=(id,name,lo,hi,step)=>label(name,'<input type="range" id="'+id+'" min="'+lo+'" max="'+hi+'" step="'+step+'"><output id="'+id+'Out"></output>');
  const select=(id,rows)=>'<select id="'+id+'">'+rows.map(([k,v])=>'<option value="'+safe(k)+'">'+safe(v)+'</option>').join('')+'</select>';
  const stock=Recipes.builtin;
  let saved=[],current=null,kind='template',tick=0,origin=0,token=0,renderer=null,frame=null,under=null,pending=null;
  const place=()=>window.Multi?.active?'board':$('studio').hidden?'home':reviewActive?'review':'clip';
  const scope=()=>place()==='home'?'插件库':place()==='board'?Multi.d.name:place()==='review'?scopeTitle(currentScope):clip.title;
  const canUse=()=>place()==='home'?false:place()==='board'?!!Multi.board.duration:place()==='review'?!!compactRows.length:!!clip&&available;
  function stop(){
    token++;cancelAnimationFrame(tick);
    if(renderer){renderer.discard?.('preview');renderer.clearTables?.();renderer=null}
    if(under)under.remove();
    under=null;frame=null;pending=null
  }
  function makeFrame(){
    const el=place()==='board'?Multi.player.canvas:place()==='review'?reel:place()==='clip'?video:null;
    const cvs=document.createElement('canvas');cvs.width=800;cvs.height=450;
    const c=cvs.getContext('2d');
    if(el&&(el.tagName==='CANVAS'||el.readyState>=2)){
      try{
        const w=el.videoWidth||el.width,h=el.videoHeight||el.height,ratio=Math.min(800/w,450/h);
        c.fillStyle='#000';c.fillRect(0,0,800,450);
        c.drawImage(el,(800-w*ratio)/2,(450-h*ratio)/2,w*ratio,h*ratio);
        c.getImageData(0,0,1,1);$('plugPreviewLabel').textContent='当前画面 · 效果预览';return cvs
      }catch{}
    }
    cvs.width=800;
    const g=c.createLinearGradient(0,0,720,490);g.addColorStop(0,'#2b394d');g.addColorStop(1,'#132024');
    c.fillStyle=g;c.fillRect(0,0,800,450);
    c.fillStyle='#e7b964';c.beginPath();c.arc(550,185,130,0,2*Math.PI);c.fill();
    for(let i=0;i<36;i++){c.fillStyle=i%2?'#283e55':'#2d465d';c.fillRect(i*24,302-45*Math.sin(i*.23),24,160)}
    c.fillStyle='#fff';c.font='bold 90px Microsoft YaHei UI';c.fillText('点灯',96,210);
    c.font='26px Microsoft YaHei UI';c.fillStyle='#f3b95f';c.fillText('直播回放  /  试映',99,266);
    $('plugPreviewLabel').textContent='示范画面 · 效果预览';return cvs
  }
  function snapshot(){
    let src=makeFrame();src.naturalWidth=src.width;src.naturalHeight=src.height;
    frame=src;
    try{renderer=MixMonitor.createRenderer($('plugScreen'))}
    catch{cpu()}
  }
  function cpu(){
    const old=$('plugScreen'),cv=document.createElement('canvas');cv.id='plugScreen';old.replaceWith(cv);renderer=createSoftware(cv)
  }
  function captureCaption(){
    if(place()==='board'){
      const c=Multi.board.items.find(x=>Multi.board.kind(x)==='title'&&!x.graphic&&x.start<=Multi.pos&&x.start+x.len>Multi.pos);
      return c?.text
    }
    if(place()==='review'&&FullSpan.active())return LiveCC.activeAt(reelAt)?.text;
    if(place()==='clip')return cutPlan?.lines?.find(x=>x[0]<=where-clip.a&&x[1]>where-clip.a)?.[2];
  }
  function previewSteps(){
    const role=$('plugScene').value;
    return current.steps.filter(s=>!s.when||s.when===role)
  }
  function play(){
    cancelAnimationFrame(tick);if(!current||!renderer||!frame||!$('plugScreen'))return;
    const sample=captureCaption()||'原来还有这一段';
    const scene={duration:20,color:'#000',list:[{id:'preview',el:frame,window:[0,0,1,1],geo:{x:.5,y:.5,w:1,h:1,alpha:1,r:0,aspect:16/9}}],fx:[]};
    let last=0;
    const paint=now=>{
      if(!frame||!renderer||!current||!$('plugScreen'))return;
      if(now-last<(renderer.cpu?65:32)){tick=requestAnimationFrame(paint);return}
      last=now;
      const steps=previewSteps();
      const start=Math.min(0,...steps.map(s=>s.at)),stop=Math.max(1.25,...steps.map(s=>s.at+s.len));
      const len=stop-start+.65;
      const p=($('plugCompare').classList.contains('lit')?-.4:(((now-origin)/1000)%len+start-.18));
      scene.fx=steps.filter(x=>p>=x.at&&p<x.at+x.len&&!$('plugCompare').classList.contains('lit')).map(x=>({
          effect:x.effect==='hold'?'mono':x.effect,amount:clamp(x.amount*current.weight/100,0,100),focus:x.focus??current.focus,start:x.at,length:x.len
      }));
      try{renderer.draw(640,360,scene,p)}
      catch(e){if(!renderer.cpu){cpu();tick=requestAnimationFrame(paint);return}$('plugPreviewLabel').textContent='预览暂不可用';return}
      const preview=$('plugDemoSub');
      const hide=!!$('plugCompare').classList.contains('lit')||current.style==='keep';
      if(preview.hidden!==hide)preview.hidden=hide;
      if(!hide){
        if(preview.textContent!==sample)preview.textContent=sample;
        const hot=p>=0&&p<.98;
        LiveCC.dress(preview,LiveCC.config(current.style,hot),$('plugFrame').clientHeight)
      }
      $('plugBar').style.width=clamp((p-start+.18)/len*100,0,100)+'%';
      tick=requestAnimationFrame(paint)
    };
    origin=performance.now();tick=requestAnimationFrame(paint)
  }
  function shelf(next=kind,id=''){
    kind=next;
    const all=kind==='user'?saved:stock.filter(x=>x.kind===kind);
    const chosen=all.find(r=>r.id===id)||all[0];
    for(const e of list('[data-plug]')){e.classList.toggle('selected',e.dataset.plug===kind);e.setAttribute('aria-pressed',String(e.dataset.plug===kind))}
    const cards=all.map(r=>'<button data-recipe="'+safe(r.id)+'"><i class="recipeSwatch '+safe('sw-'+(r.style==='keep'?r.steps[0]?.effect:r.style))+'">'+
      ic(r.kind==='template'?'layers':'fx')+'</i><span><b>'+safe(r.name)+'</b><small>'+safe(r.source==='ffx'?'AE 近似 · '+r.steps.length+' 种效果':r.kind==='template'?(r.steps.length?r.steps.length+' 种效果 · ':'')+'字幕样式':r.steps.map(s=>Recipes.fxName[s.effect]).join(' + '))+'</small></span>'+ic('right')+'</button>').join('');
    $('plugList').innerHTML=cards||'<div class="empty">可从文件导入，也可以把当前参数存为自己的配方。</div>';
    list('[data-recipe]').forEach(b=>b.onclick=()=>pick(all.find(x=>x.id===b.dataset.recipe)));
    if(chosen)pick(chosen);
    else pick(null)
  }
  function pick(item){
    pending=null;current=item&&copy(item);
    $('plugCopy').textContent='存为插件';$('plugAccept').hidden=true;
    $('plugRemove').hidden=!current||!current.source;
    for(const b of list('[data-recipe]'))b.classList.toggle('active',b.dataset.recipe===current?.id);
    $('plugSettings').hidden=$('plugUse').hidden=$('plugExport').hidden=$('plugCopy').hidden=!item;
    $('plugNotice').textContent='';
    $('plugScene').hidden=!Recipes.adaptive(item);
    $('plugCompare').classList.remove('lit');$('plugCompare').textContent='查看原画';
    if(!item){
      cancelAnimationFrame(tick);$('plugDemoSub').hidden=true;
      $('plugTitle').textContent='我的插件';$('plugDesc').textContent='选择「导入插件」载入预设，或先在剪辑模板和效果插件里调好参数再保存。';
      $('plugSummary').replaceChildren();$('plugBar').style.width='0%';
      $('plugFoot').textContent='';$('plugContent').classList.add('emptyPlugin');return
    }
    $('plugContent').classList.remove('emptyPlugin');
    if(Recipes.adaptive(item)){
      const options=Object.entries(Recipes.scenes).filter(([k])=>item.steps.some(s=>s.when===k));
      $('plugScene').innerHTML=options.map(([k,v])=>'<option value="'+k+'">试看 · '+v+'</option>').join('');
      let near='';
      if(place()==='board')near=Recipes.treatment(Multi.board,Multi.pos);
      else if(place()==='review'&&FullSpan.active())near=FullSpan.marks(reelSelected).find(m=>Math.abs(m.t-reelAt)<4)?.treatment;
      if(options.some(([k])=>k===near))$('plugScene').value=near
    }
    $('plugTitle').textContent=item.name;$('plugDesc').textContent=item.desc;
    $('plugStrength').value=item.weight;$('plugFocus').value=item.focus;
    $('plugLength').value=100;$('plugSpacing').value=item.gap;
    $('plugStyle').value=item.style;
    $('plugMode').value=item.kind==='template'?'auto':'cursor';
    $('plugStyle').closest('label').hidden=item.kind!=='template';
    $('plugName').value=item.name;
    $('plugStrength').closest('label').hidden=!item.steps.length;
    $('plugLength').closest('label').hidden=!item.steps.length;
    $('plugFocus').closest('label').hidden=!item.steps.some(s=>['impact','punch'].includes(s.effect));
    $('plugReplace').closest('label').hidden=item.kind!=='template'||place()!=='board';
    if(item.source==='ffx'){
      $('plugNotice').textContent='使用点灯本地参数近似效果。未导入表达式、原始关键帧或第三方插件代码。'+
        (item.missing?.length?' 未转换 '+item.missing.join('、')+'。':'')
    }
    $('plugUse').disabled=!canUse();
    $('plugUse').textContent=!canUse()?'请先打开素材':place()==='board'?'应用到时间线':'套用并进入多轨';
    sync();play()
  }
  function sync(){
    if(!current)return;
    let src=[...saved,...stock,pending?.obj].find(x=>x?.id===current.id)||current;
    const length=+$('plugLength').value/100;
    current.weight=+$('plugStrength').value;current.gap=+$('plugSpacing').value;current.focus=+$('plugFocus').value;
    current.style=$('plugStyle').value;
    current.steps=src.steps.map(s=>({...s,len:round(clamp(s.len*length,.05,12)),at:round(clamp(s.at*length,-5,5))}));
    for(const key of ['Strength','Focus','Length','Spacing'])$('plug'+key+'Out').textContent=$('plug'+key).value+(key==='Spacing'?' 秒':'%');
    $('plugSpacing').closest('label').hidden=$('plugMode').value!=='auto'||!current.steps.length;
    $('plugSummary').innerHTML=previewSteps().map(s=>'<span>'+safe(Recipes.fxName[s.effect])+' <b>'+s.len.toFixed(2)+' s</b></span>').join('')||'<span>只改字幕</span>';
    $('plugFoot').textContent=place()==='home'?'先导入回放即可套用':place()==='board'?'保留原工程，可按 Ctrl+Z 撤销': '新建可编辑时间线，保留原片和初剪';
    if(!pending&&place()==='review'&&FullSpan.active()&&$('plugMode').value==='cursor'&&(reelAt<reelSelected.a||reelAt>=reelSelected.b)&&current.steps.length){
      $('plugUse').disabled=true;$('plugFoot').textContent='先在黄色选段内定位播放头，或选择按看点应用'
    }else if(!pending)$('plugUse').disabled=!canUse()
  }
  function source(){
    if(place()==='review')return compactRows.map(q=>Multi.raw(q));
    return [clip]
  }
  function options(pos,range){
    return {pos,mode:$('plugMode').value,range,styles:(key,hot)=>LiveCC.config(key,hot),replace:$('plugReplace').checked}
  }
  async function apply(){
    if(!current||!canUse())return;
    const recipe=copy(current),uid=token,target=place();
    $('plugUse').disabled=true;
    try{
      let result,focusAt=0;
      if(target==='board'){
        const opts=options(Multi.pos,$('plugRange')?.checked?Multi.range(true):null);
        let issue;
        const ok=Multi.change(()=>{
          try{result=Recipes.apply(Multi.board,recipe,opts);if(result.ids.length)Multi.choose([result.ids[0]],result.ids[0],false)}
          catch(e){issue=e;throw e}
        });
        if(!ok){throw issue||Error('无法套用，请检查所选范围和轨道锁定状态。')}
        focusAt=result.points.reduce((a,b)=>Math.abs(a-Multi.pos)<Math.abs(b-Multi.pos)?a:b,result.points[0]??Multi.pos)
      }else{
        const selected=source(),owner=currentKey(),meta=project.meta,ratio='16:9';
        const plans=await request('boardPlans',{owner,clips:selected});
        if(token!==uid||!$('plugUse'))return;
        const b=new CutBoard(CutBoard.fresh(owner,recipe.name+' · '+scopeTitleForEdit(target),30,ratio));
        Multi.fromPlans(b,selected,plans,meta);
        let pos=0;
        if(target==='review'){
          const here=compactRows.find(x=>x.a<=reelAt&&x.b>reelAt);
          pos=Math.round((here?here.offset+reelAt-here.a:0)*b.fps)
        }else{
          for(let [x,y] of plans[0].ranges){pos+=Math.round(clamp(where-x,0,y-x)*b.fps);if(where<y)break}
        }
        const opts=options(pos,null);
        result=Recipes.apply(b,recipe,opts);
        focusAt=result.points.reduce((a,x)=>Math.abs(a-pos)<Math.abs(x-pos)?a:x,result.points[0]??pos);
        b.doc.cursor=clamp(focusAt,0,b.duration-1);
        await saveNow();if(token!==uid)return;
        await Multi.open(b.doc,true)
      }
      if($('plugUse'))hideModal();
      Multi.seek(Math.max(0,focusAt),true);
      if(result.ids.length){
        const list=result.ids.map(id=>Multi.board.at(id));
        const first=list.reduce((x,y)=>Math.abs(x.start-focusAt)<Math.abs(y.start-focusAt)?x:y);
        Multi.choose([first.id],first.id,false);Multi.right('inspector',true);Multi.render()
      }
      toast(recipe.name+'　·　'+result.ids.length+' 个效果，'+result.texts+' 条字幕。可在轨道上调整。',false,3500)
    }catch(e){
      if($('plugNotice'))$('plugNotice').textContent=e.message;else showError(e)
    }finally{if($('plugUse'))$('plugUse').disabled=false}
  }
  function scopeTitleForEdit(target){return target==='review'?(FullSpan.active()?reelSelected.title:scopeTitle(currentScope)):clip.title}
  async function read(path=''){
    const stamp=token;
    try{
      if(!path)path=await request('choose',{kind:'plugin'});if(!path)return;
      const obj=await request('pluginsRead',{path});
      if(token!==stamp||!$('plugNotice'))return;
      pick(obj);pending={path,obj};
      $('plugRemove').hidden=true;$('plugUse').disabled=true;$('plugExport').hidden=true;
      $('plugCopy').hidden=true;$('plugAccept').hidden=false;
      $('plugNotice').textContent=(obj.source==='ffx'?'识别到 '+obj.matches.join('、')+'。'+$('plugNotice').textContent:'检查通过。配方只使用点灯内置效果。');
      $('plugFoot').textContent='预览通过后选择「确认导入」，原文件保留。'
    }catch(e){toast(e.message,true,5000);if($('plugNotice'))$('plugNotice').textContent=e.message}
  }
  function plain(){
    if(!current)throw Error('请选择模板或效果');
    return {...Recipes.portable(current),name:$('plugName').value.trim().slice(0,36)||current.name}
  }
  async function storePreset(){
    try{
      const d=pending?{path:pending.path,id:pending.obj.id}:{recipe:plain()};
      const got=await request('pluginsAdd',d);
      saved=await request('pluginsList');if(!$('plugList'))return;
      shelf('user',got.id);toast('已添加到我的插件')
    }catch(e){toast(e.message,true)}
  }
  async function sendPreset(){
    try{
      const recipe=plain();let folder=await request('folder');if(!folder)return;
      const got=await request('pluginsExport',{folder,recipe});toast('已导出 '+got.file,false,5200)
    }catch(e){toast(e.message,true)}
  }
  async function open(tab='template',id='',path=''){
    if(activeJob)return;
    pauseMedia();hideMenus();if(reviewActive)pauseReel();
    if(window.Multi?.active)Multi.pause();
    if(!$('dialog').hidden)hideModal();
    const stamp=++token;
    try{
      saved=await request('pluginsList');
      if(stamp!==token)return;
      const styleChoices=[['keep','保留原样'],...Object.entries(LiveCC.themes).map(([k,v])=>[k,v[0]])];
      const range=place()==='board'&&Multi.range(true);
      modal(titleBar('模板与插件','fx')+
        '<div id="plugTabs"><button data-plug="template">剪辑模板</button><button data-plug="effect">效果插件</button><button data-plug="user">我的插件</button><div class="grow"></div><button id="plugImport" title="支持 .ddplugin 与部分 .ffx">'+ic('import')+'导入插件</button></div>'+
        '<div class="plugBody"><aside id="plugList"></aside><main id="plugContent">'+
        '<div class="plugStage"><div id="plugFrame"><canvas id="plugScreen"></canvas><div class="plugSubtitle" id="plugDemoSub"></div></div><div class="plugProgress"><i id="plugBar"></i></div>'+
        '<div class="row plugCompare"><span id="plugPreviewLabel"></span><div class="grow"></div><select id="plugScene" hidden aria-label="选择一种场景试看" title="只切换预览，套用时将依据实际看点选择效果"></select><button class="textbtn" id="plugCompare">查看原画</button></div>'+
        '<h3 id="plugTitle"></h3><p id="plugDesc"></p><div id="plugSummary"></div></div>'+
        '<div id="plugSettings"><div class="plugSubject">'+ic('multi')+'<span>'+safe(scope())+'</span></div>'+
        label('应用范围',select('plugMode',[['auto','精选看点 · 控制频率'],['marks','按时间线标记'],['cursor','只在播放头']] ) )+
        (range?'<label class="plugCheck"><input type="checkbox" id="plugRange" checked>仅当前选区或入出点</label>':'')+
        label('字幕样式',select('plugStyle',styleChoices))+
        slider('plugStrength','效果强度',1,200,1)+slider('plugLength','持续时间',40,200,5)+slider('plugFocus','水平焦点',0,100,1)+slider('plugSpacing','最小间隔',6,300,1)+
        '<label class="plugCheck"><input type="checkbox" id="plugReplace" checked>替换此前自动套用的效果</label>'+
        '<div class="plugSave"><input id="plugName" maxlength="36" title="我的配方名称"><button class="textbtn" id="plugCopy">存为插件</button></div>'+
        '<button class="secondary" id="plugAccept" hidden>确认导入</button>'+
        '<p id="plugNotice"></p></div></main></div>'+
        '<div class="plugHint">本机渲染　·　支持 .ddplugin 与部分 AE .ffx 的效果近似。不会运行 .aex、脚本或表达式。</div>'+
        '<div class="actions"><button class="secondary" id="plugExport">导出配方</button><button id="plugRemove" title="仅移除列表条目，原预设和已用效果不变" class="textbtn">移出我的插件</button><span id="plugFoot"></span><div class="grow"></div><button class="secondary" data-close>关闭</button><button class="primary" id="plugUse"></button></div>','plugDialog',stop);
      snapshot();
      $('plugScene').onchange=()=>{sync();play()};
      list('[data-plug]').forEach(b=>b.onclick=()=>shelf(b.dataset.plug));
      for(const k of ['Strength','Focus','Length','Spacing','Style','Mode'])$('plug'+k).oninput=sync;
      $('plugCompare').onclick=()=>{$('plugCompare').textContent=$('plugCompare').classList.toggle('lit')?'查看效果':'查看原画'};
      $('plugUse').onclick=apply;$('plugImport').onclick=()=>read();$('plugAccept').onclick=$('plugCopy').onclick=storePreset;
      $('plugExport').onclick=sendPreset;
      $('plugRemove').onclick=async()=>{
        try{saved=await request('pluginsRemove',{id:current.id});shelf('user');toast('已移出列表，原文件和时间线不变')}catch(e){toast(e.message,true)}
      };
      shelf(tab,id);if(path)await read(path)
    }catch(e){showError(e)}
  }
  $('homePlugins').onclick=$('studioPlugins').onclick=()=>open();
  return {open,read,apply,shelf,get active(){return current},get library(){return saved}}
})();
