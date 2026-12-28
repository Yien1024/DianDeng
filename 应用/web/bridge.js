'use strict';
const $=id=>document.getElementById(id),list=q=>[...document.querySelectorAll(q)];
const safe=s=>String(s??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]));
const media=name=>'https://media.diandeng.local/'+encodeURIComponent(name);
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),round=x=>Math.round(x*1000)/1000,pad=x=>String(x).padStart(2,'0');
function clock(t,full=false,tenth=false){
  let dec=Math.max(0,Math.floor((Number(t)||0)*10+.0001));
  let s=Math.floor(dec/10),h=Math.floor(s/3600);
  return (h||full?pad(h)+':':'')+pad(Math.floor(s/60)%60)+':'+pad(s%60)+(tenth?'.'+(dec%10):'');
}
function bytes(size){return size>1024**3?(size/1024**3).toFixed(1)+' GB':Math.max(0,Math.round(size/1024**2))+' MB'}
const copy=o=>JSON.parse(JSON.stringify(o));
const sleepUi=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const requests=new Map();
let serial=0,notification,dialogExit=null,activeJob=null,bootInfo=null,fromFile='',hostReady=false;
const bridge=window.chrome?.webview;
function request(cmd,data={},progress=null,objects=null){
  let id='r'+(++serial),p=new Promise((yes,no)=>{
    requests.set(id,{yes,no,progress});
    try{
      let msg={id,cmd,data};
      if(objects)bridge.postMessageWithAdditionalObjects(msg,objects);else bridge.postMessage(msg);
    }catch(err){requests.delete(id);no(err)}
  });
  p.reqId=id;return p;
}
function cancel(id){if(id&&requests.has(id))return request('cancel',{target:id}).catch(()=>{});}
if(bridge)bridge.addEventListener('message',e=>{
  let r=e.data;
  if(r.type==='closing'){closeWindow();return}
  if(r.type==='file'){if(hostReady)inspectFile(r.path);else fromFile=r.path;return}
  if(r.type==='fatal'){
    for(let item of requests.values())item.no(new Error(r.error));
    requests.clear();fatal(r.error);return
  }
  let it=requests.get(r.id);if(!it)return;
  if(typeof r.progress==='number'){it.progress?.(r);return}
  requests.delete(r.id);
  if(r.ok)it.yes(r.result);
  else {let err=new Error(r.error||'操作没有完成。');err.cancel=!!r.cancel;it.no(err)}
});
function toast(message,error=false,ms=2550){
  clearTimeout(notification);
  $('toast').hidden=false;$('toast').textContent=message;$('toast').classList.toggle('error',error);
  notification=setTimeout(()=>$('toast').hidden=true,ms);
}
function modal(body,kind='',exit=null){
  if(window.Multi?.active)Multi.pause();
  if(typeof reviewActive!=='undefined'&&reviewActive)pauseReel();
  $('modal').className='dialog '+kind;$('modal').innerHTML=body;
  $('dialog').hidden=false;dialogExit=exit;
  $('modal').querySelectorAll('[data-close]').forEach(b=>b.onclick=hideModal);
  icons($('modal'));
}
function titleBar(label,icon='lamp'){return '<h2>'+ic(icon)+safe(label)+'<button class="iconbtn small" data-close title="关闭">'+ic('x')+'</button></h2>'}
function hideModal(){
  if($('dialog').hidden)return;
  const o=$('modal').querySelector('video');if(o){o.pause();o.removeAttribute('src');o.load()}
  $('dialog').hidden=true;$('modal').replaceChildren();let cb=dialogExit;dialogExit=null;cb?.();
}
function fatal(message){$('splash').hidden=true;modal(titleBar('点灯没有成功启动','warn')+'<p>'+safe(message)+'</p><div class="actions"><button class="secondary" data-close>知道了</button></div>')}
function showError(e){
  if(e?.cancel){toast('已取消，原片没有改动');return}
  let message=String(e?.message||e||'请再试一次');
  modal(titleBar('这一步没有完成','warn')+'<p>'+safe(message)+'</p><div class="actions"><button class="primary" data-close>知道了</button></div>');
}
function confirmation(title,description,button,callback,icon='reset'){
  modal(titleBar(title,icon)+'<p>'+safe(description)+'</p><div class="actions"><button data-close class="secondary">取消</button><button id="confirmBtn" class="primary">'+safe(button)+'</button></div>');
  $('confirmBtn').onclick=()=>{hideModal();Promise.resolve().then(callback).catch(showError)};
}
function showHelp(){
  pauseMedia();
  modal(titleBar('点灯 · 使用帮助','help')+
  '<p>导入完整直播，默认从整场中选一段连续 20 分钟。点「选段依据」跳回原片试听。切换偏好会重新比较整场，原来的选择会保留。</p>'+
  '<div class="infoCard"><b>从全场到精切</b>左侧的首选和备选只取其一。拖动黄色范围或按 I / O 平移整段。段内选 10 分钟只比较当前初剪，全场选 10 分钟会从头比较。按 L 补灯，「精切此处」复制附近一小段，「整段多轨」保留全部画面和声音。</div>'+
  '<div class="infoCard"><b>跟播字幕与模板</b>按 C 开关画面字幕，Ctrl+F 搜索全场台词。在「校对」中批量替换人名或清理重复。打开「模板与插件」对比套用前后的画面，套用后可在多轨移动、删除和撤销。支持 .ddplugin 和部分 .ffx 的本机近似。</div>'+
  '<div class="infoCard"><b>加素材、抠绿幕、调色</b>按 Ctrl+I 多选文件。双击素材加到播放头，或拖进时间线。右键可将素材放到背景轨 V0。选中图层，在右侧「取色」点绿幕，调整边缘。底部「调色」可调色轮和套用 LUT。按 Ctrl+B 切开图层，Delete 移除，Ctrl+Z 撤销。</div>'+
  '<div class="infoCard"><b>导出与接剪</b>导出连续视频时，可选 B 站画面字幕或可开关字幕。交接 MP4 自带跳转章节，接手人可拖入点灯继续剪。需要拼接短片段时，切到「多段合辑」，按 F 选择章节。Ctrl+Shift+E 打开跨软件接剪。</div>'+
  '<div id="helpKeys">'+[['播放或暂停','空格'],['看高光','J'],['逐帧查看','← / →'],['切换片段','↑ / ↓'],['起点和终点','I / O'],['选择和切刀','A / B'],['一刀切开','Ctrl + B'],['吸附','N'],['适配时间线','Shift + Z'],['增加一盏灯','L'],['搜索台词','Ctrl + F'],['剪掉选区','Del'],['精切撤销','Ctrl + Z'],['初剪勾选 / 精切收藏','F']].map(([x,y])=>'<div>'+x+'<kbd>'+y+'</kbd></div>').join('')+'</div>'+
  '<hr><p>有字幕时可直接用规则判断。'+(bootInfo?.voice?'没有字幕时，离线听写会用本机的 SenseVoiceSmall 生成文字，再由规则找候选。':'此版本不含离线听写，可导入字幕或手动补字。')+'纯声画模式不加载模型。所有灯都只是建议，导出前请核对台词和剪点。</p>'+
  '<p class="subtle">'+(bootInfo?.voice?'SenseVoiceSmall by FunAudioLLM / FunASR, Alibaba Group · ':'纯规则版 · ')+'软件版本 '+safe(bootInfo.version)+'<br>组件来源和许可随附在「应用 / 许可」。</p>'+
  '<div class="actions"><button class="primary" data-close>知道了</button></div>');
}
async function perform(cmd,data,title,file,hint='在本机处理，原视频不会改动。'){
  if(window.Multi?.active)Multi.pause();
  if(activeJob)throw Error('请先等待上一项操作结束。');
  pauseMedia();hideModal();
  $('working').hidden=false;
  $('opTitle').textContent=title;$('opFile').textContent=file||'';
  $('operationHint').textContent=hint;$('stageLabel').textContent='准备中';
  $('opDetails').textContent='';$('progressBar').style.width='0%';$('percent').textContent='0%';
  $('opTime').textContent='00:00';$('cancel').disabled=false;$('cancel').textContent='取消';
  let started=Date.now(),tm=setInterval(()=>{$('opTime').textContent=clock((Date.now()-started)/1000)},500);
  let last=0;
  try{
    let promise=request(cmd,data,r=>{
      last=Math.max(last,Math.floor(r.progress*100));
      $('stageLabel').textContent=r.label||'正在处理';
      $('opDetails').textContent=r.detail||'';
      $('progressBar').style.width=last+'%';$('percent').textContent=last+'%';
    });
    activeJob=promise.reqId;return await promise
  }finally{clearInterval(tm);activeJob=null;$('working').hidden=true}
}
$('cancel').onclick=()=>{$('cancel').disabled=true;$('cancel').textContent='正在取消…';cancel(activeJob)};

function recentCard(q){
  return '<div class="recentItem" role="button" tabindex="0" data-recent="'+q.id+'"><div class="recentPic">'+(q.cover?'<img src="'+media(q.cover)+'">':ic('movie'))+'</div><div class="recentInfo"><b>'+safe(q.name)+'</b><small>'+(q.exists?clock(q.duration,true)+'　·　'+q.count+' 处高光':'原文件已移动')+'</small></div><button class="removeRecent iconbtn small" title="仅从最近列表移除">'+ic('x')+'</button></div>'
}
function bindRecent(container,cb){
  container.querySelectorAll('[data-recent]').forEach(el=>{
    const key=el.dataset.recent;
    el.onclick=async e=>{
      if(e.target.closest('.removeRecent')){e.stopPropagation();bootInfo=await request('forget',{key});cb();return}
      try{pauseMedia();await saveNow();let result=await request('open',{key});hideModal();await openProject(result)}
      catch(ex){showError(ex)}
    };
    el.onkeydown=e=>{if(e.key==='Enter')el.click()};
  })
}
function renderHistory(){
  let rows=bootInfo?.recent||[];
  $('history').innerHTML=rows.length?'<div class="row historyHead"><h2>最近打开</h2></div><div class="recentGrid">'+rows.slice(0,9).map(recentCard).join('')+'</div>':'';
  bindRecent($('history'),renderHistory);$('firstHelp').hidden=rows.length>0;
  $('emptyCache').textContent='清理预览缓存'+(bootInfo?.cache?' · '+bytes(bootInfo.cache):'');
}
async function showHome(){
  ColorDesk.close();Library.menuClose();MixMonitor.reset();
  pauseMedia();await saveNow();stopProxy();hideMenus();
  closeReview(false);
  $('studio').hidden=true;$('editTools').hidden=true;$('projectname').hidden=true;
  $('home').hidden=false;$('homehead').hidden=false;document.body.classList.remove('zoomed');
  $('splash').hidden=true;document.body.classList.add('home');$('saveLabel').textContent='';bootInfo=await request('hello');renderHistory()
}
async function recentPicker(){
  pauseMedia();bootInfo=await request('hello');
  modal(titleBar('切换回放','folder')+'<div style="display:grid;gap:8px;margin:16px 0">'+bootInfo.recent.map(recentCard).join('')+'</div><div class="actions"><button id="backHome" class="flat">回放首页</button><div class="grow"></div><button id="moreReplay" class="primary">'+ic('plus')+'导入回放</button></div>');
  bindRecent($('modal'),recentPicker);
  $('backHome').onclick=()=>{hideModal();showHome()};
  $('moreReplay').onclick=()=>{hideModal();chooseFile()}
}
async function chooseFile(){
  pauseMedia();const path=await request('choose',{kind:'video'});if(path)await inspectFile(path)
}
async function inspectFile(path){
  if(activeJob)return;
  pauseMedia();await saveNow();
  try{
    let info=await perform('inspect',{path},'读取回放',path.split(/[\\/]/).pop());
    showImport(info);
  }catch(e){showError(e)}
}
function showImport(q){
  let hasTrack=q.tracks.length>0,canListen=bootInfo.voice&&hasTrack;
  let sub='',chat='';
  let select=(val,name,note,checked)=>'<label class="chooseMode"><input type="radio" name="source" value="'+val+'" '+(checked?'checked':'')+'><div><b>'+name+'</b><span>'+note+'</span></div></label>';
  modal(titleBar('导入回放','movie')+
    '<div class="details">'+(q.cover?'<img src="'+media(q.cover)+'">':'')+'<div><b>'+safe(q.name)+'</b>'+clock(q.duration,true)+'　·　'+q.width+' × '+q.height+'　·　'+bytes(q.bytes)+'</div></div>'+
    (q.tracks.length>1?'<label class="setting">人声音轨<select id="chooseTrack">'+q.tracks.map(t=>'<option value="'+t.index+'">'+(t.index+1)+' · '+safe(t.name)+'</option>').join('')+'</select></label>':'')+
    (q.handoff?select('chapters','继续剪这条交接视频','恢复 '+q.handoff.items.length+' 个章节、字幕和原片时间码，无需重新听写。',true):'')+
    (q.subtracks.length?select('embedded','使用内嵌字幕','直接读取视频里的文字轨道，不加载模型。',!q.handoff)+'<select class="full" id="embedTrack">'+q.subtracks.map(t=>'<option value="'+t.stream+'">'+safe(t.name)+'</option>').join('')+'</select>':'')+
    (canListen?select('listen','本机听写，自动打灯','附带离线语音识别。根据台词、语气和画面找看点。',!q.subtracks.length&&!q.handoff):'')+
    select('sub','已有字幕文件','导入 SRT、ASS 或 VTT，直接用规则读台词。',false)+
    '<div class="fileline" id="subFile" hidden><span id="subtitleName" class="filename">尚未选择字幕</span><button id="chooseSub" class="textbtn">选择字幕</button></div>'+
    select('signal','纯声画分析','不加载模型，保留原片画面，不自动生成字幕。',!canListen&&!q.subtracks.length&&!q.handoff)+
    '<label class="setting" id="scopeChoice">选段方式<select id="initialScope"><option value="span20">全场选 1 段 · 连续 20 分钟</option><option value="span30">全场选 1 段 · 连续 30 分钟</option><option value="span10">全场选 1 段 · 连续 10 分钟</option><option value="rough20">多段合辑 · 共 20 分钟内</option><option value="rough30">多段合辑 · 共 30 分钟内</option><option value="fine10">合辑细切 · 共 10 分钟内</option><option value="auto">AI 自选 · 不限时长</option></select></label>'+
    '<p id="scopeHint"></p>'+
    '<details id="moreImport"><summary>更多选项</summary><label class="setting" title="交接视频始终保留回放原声">精切配乐<select id="initialBed"><option value="off">保留原声</option><option value="bounce">轻快 · 拍拍手</option><option value="mystery">悬念 · 踮脚走</option></select></label><label class="setting" id="langField">听写语言<select id="lang"><option value="zh">普通话</option><option value="auto">自动判断</option><option value="yue">粤语</option><option value="ja">日语</option><option value="en">英语</option><option value="ko">韩语</option></select></label><label class="setting">分析画面变化<input type="checkbox" id="motion" class="toggle" checked '+(!hasTrack?'disabled':'')+'></label><div class="fileline"><span class="filename" id="chatName">可选 B 站弹幕 XML / ASS</span><button id="chooseChat" class="textbtn">导入弹幕</button></div></details>'+
    '<div class="actions"><button data-close class="secondary">取消</button><button class="primary" id="analyze">'+ic('lamp')+'开始点灯</button></div>');
  const source=()=>document.querySelector('input[name="source"]:checked').value;
  async function pickText(){
    const f=await request('choose',{kind:'subtitle'});if(!f)return;
    sub=f;$('subtitleName').textContent=f.split(/[\\/]/).pop()
  }
  function sourceHint(){
    const id=$('initialScope').value,n=Number(id.slice(4)),t=clock(q.duration,true);
    $('scopeHint').textContent=source()==='chapters'?'这条交接片长 '+t+'。要重新从全场找一段，请导入完整直播回放。':
      id.startsWith('span')?(q.duration<n*60?'原片只有 '+t+'，将连续保留全部内容。':'扫描整场 '+t+'，优先显示连续 '+n+' 分钟。'):
      id==='fine10'?'先从整场生成 20 分钟合辑，再从已选片段中细切。':'扫描整场 '+t+'，把多处看点按时间顺序排列。'
  }
  $('initialScope').onchange=sourceHint;
  function setSource(){
    sourceHint();
    $('subFile').hidden=source()!=='sub';$('langField').hidden=source()!=='listen';
    const resume=source()==='chapters';$('scopeChoice').hidden=resume;$('moreImport').hidden=resume;
    if($('chooseTrack'))$('chooseTrack').closest('label').hidden=resume;
    $('initialScope').querySelector('[value=auto]').textContent=(source()==='listen'?'AI 自选':'自动选择')+' · 不限时长';
    $('analyze').innerHTML=ic(resume?'editPage':'lamp')+(resume?'打开章节':'开始点灯');
    if($('embedTrack'))$('embedTrack').hidden=source()!=='embedded';
  }
  setSource();
  list('input[name="source"]').forEach(b=>b.onchange=()=>{setSource();if(source()==='sub'&&!sub)pickText()});
  $('chooseSub').onclick=pickText;
  $('chooseChat').onclick=async()=>{
    if(chat){chat='';$('chatName').textContent='可选 B 站弹幕 XML / ASS';$('chooseChat').textContent='导入弹幕';return}
    const c=await request('choose',{kind:'chat'});if(c){chat=c;$('chatName').textContent=c.split(/[\\/]/).pop();$('chooseChat').textContent='移除'}
  };
  $('analyze').onclick=async()=>{
    if(source()==='sub'&&!sub){await pickText();if(!sub)return}
    const bed=$('initialBed').value;
    const profile=source()==='chapters'?'received':$('initialScope').value;
    const options={mode:source(),track:Number($('chooseTrack')?.value||0),lang:$('lang').value,motion:$('motion').checked,
      sub,chat,embedded:Number($('embedTrack')?.value||0)};
    try{
      let result=await perform('analyze',{path:q.path,options},'正在给回放点灯',q.name,
        '全程留在本机。'+(profile.startsWith('span')?'扫描整场 '+clock(q.duration,true)+'，寻找连续 '+profile.slice(4)+' 分钟。':'取消后再次导入可接着处理。')+'');
      const resumed=!!result.state?.clips?.length;
      bootInfo=await request('hello');openProject(result,bed,profile);
      markChanged();await saveNow();
      if(profile!=='received'&&result.project?.profiles?.rough30)await FilmCompare.imported(result.project);
      else if(!result.project.warnings.length&&result.project.markers.length)toast(profile.startsWith('span')?'已比较整场回放，黄色范围是推荐的连续一段':resumed?'已打开原有项目，保留手动修改':profile==='received'?'已恢复原片位置和章节':'勾选想要的片段，再导出交接视频或继续细切')
    }catch(e){showError(e)}
  };
}
async function closeWindow(){
  if(activeJob){
    await request('stay');
    if(confirm('当前操作未完成，取消并退出点灯？')){cancel(activeJob);if(window.Multi?.active)await Multi.save();await saveNow();request('exit')}
    return;
  }
  try{if(document.activeElement?.isContentEditable||['INPUT','TEXTAREA'].includes(document.activeElement?.tagName))document.activeElement.blur();if(window.Multi?.active)await Multi.save();await saveNow();request('exit')}
  catch(e){await request('stay');if(confirm('编辑记录没有保存成功，确定直接退出吗？'))request('exit')}
}
function initDrop(){
  window.addEventListener('dragover',e=>{
    e.preventDefault();
    if(!activeJob&&$('dialog').hidden&&e.dataTransfer.types.includes('Files')){
      $('dropName').textContent=Library.fileTarget(e)?'松开以添加到素材库':'松开以导入回放';
      e.dataTransfer.dropEffect='copy';$('dragShield').hidden=false
    }
  });
  window.addEventListener('dragleave',e=>{if(!e.relatedTarget||e.clientY<=0||e.clientX<=0)$('dragShield').hidden=true});
  window.addEventListener('drop',async e=>{
    e.preventDefault();$('dragShield').hidden=true;
    if(activeJob||!$('dialog').hidden||!e.dataTransfer.files.length)return;
    if(Library.fileTarget(e)){
      try{let paths=await request('droppedAssets',{},null,[...e.dataTransfer.files]);if(paths.length)await Library.add(paths)}
      catch(err){showError(err)}return
    }
    try{let path=await request('dropped',{},null,[e.dataTransfer.files[0]]);if(path)await inspectFile(path);else chooseFile()}
    catch(e){toast('请通过「导入回放」选择视频');chooseFile()}
  });
}
$('import').onclick=$('new').onclick=chooseFile;
$('brand').onclick=()=>{if(!$('studio').hidden)recentPicker()};
$('projectname').onclick=recentPicker;$('help').onclick=showHelp;
$('dialog').addEventListener('click',e=>{if(e.target===$('dialog'))hideModal()});
$('emptyCache').onclick=()=>confirmation('清理预览缓存','清理临时预览和长素材的额外预览段。保留原件、在用素材的首页预览、分析结果和所有编辑。','清理',async()=>{bootInfo=await request('clean');renderHistory();toast('已清理临时预览')},'folder');
