'use strict';
// The same media can move between editors. Tabs select the destination's import instructions.
const Exchange=(()=>{
  const targets=[
    ['any','通用','section','多款软件共用一套素材','从 Media 拖入编号素材，或直接导入时间线。PR 选 Timeline.xml，达芬奇选 Resolve.fcpxml。'],
    ['pr','Premiere Pro','Pr','导入 XML 序列','在项目面板选「文件 → 导入」，打开 Timeline.xml。双击新序列即可继续剪。'],
    ['resolve','达芬奇','Da','导入 XML 时间线','选择「文件 → 导入 → 时间线」，打开 Resolve.fcpxml。勾选自动导入源片段，保留立体声。'],
    ['jy','剪映','剪','按编号放上主轨','新建草稿，导入 Media 内的素材。按名称升序全选，点第一段缩略图的「＋」。'],
    ['bcut','必剪','必','按编号批量导入','在必剪电脑版新建剪辑，导入 Media 内素材，再按文件名顺序排列。没有导入字幕选项时，选「压进画面」。']
  ];
  let selected='any',last=null;
  function targetFor(k){return targets.find(x=>x[0]===k)||targets[0]}
  function tabs(){
    return '<div class="exTargets" role="group" aria-label="接剪软件">'+targets.map(([id,name,sym])=>
      '<button type="button" data-ex="'+id+'">'+(id==='any'?ic('multi'):'<b>'+sym+'</b>')+'<span>'+name+'</span></button>').join('')+'</div>'
  }
  function choose(id){
    selected=targetFor(id)[0];
    list('#modal [data-ex]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.ex===selected)));
    $('exHeading').textContent=targetFor(id)[3];$('exSteps').textContent=targetFor(id)[4]
  }
  const row=(k,title,values,def)=>'<label class="exRow" id="'+k+'Row"><span>'+title+'</span><select id="'+k+'">'+values.map(([key,val])=>'<option value="'+key+'" '+(String(def)===String(key)?'selected':'')+'>'+safe(val)+'</option>').join('')+'</select></label>';
  const tick=(id,text,checked)=>'<label class="exTick" id="'+id+'Row"><input type="checkbox" id="'+id+'" '+(checked?'checked':'')+'>'+text+'</label>';
  const tips=()=>'<div class="exTips"><b id="exHeading"></b><p id="exSteps"></p></div>';
  function open(preset={}){
    if(activeJob)return;
    const board=window.Multi?.active?Multi:null;
    const origin=board?'board':reviewActive?'review':'precision';
    const review=origin==='review',precise=origin==='precision',single=review&&FullSpan.active();
    if(board&&!board.board.duration){toast('请先把素材放到时间线上');return}
    if(!board&&(!project?.meta||!clip||!available)){toast('请先打开一场可用的回放');return}
    if(review&&!compactRows.length){hideModal();toast('先在初剪里勾选要交给别人的章节');return}
    if(review&&overBudget()){hideModal();toast('勾选时长已超过目标，请先收短章节或减少选择');return}
    if(board){board.pause();Library.menuClose()}else if(review)pauseReel();else pauseMedia();
    const stars=precise?state.clips.filter(c=>c.starred).sort((a,b)=>a.a-b.a):[];
    const scope=board?[['all','整条时间线'],['range','入出点或选区'],['clips','所选片段覆盖的范围']].filter(v=>board.extent(v[0])):
       review?[['chapters',single?'当前连续 1 段':'已勾选的 '+compactRows.length+' 章']]:[['one','当前精切片段'],...(stars.length?[['star','收藏的 '+stars.length+' 段']]:[])];
    let defaultScope=preset.scope||(board&&board.range(true)?'range':scope[0][0]);
    if(!scope.some(x=>x[0]===defaultScope))defaultScope=scope[0][0];
    const heights=board?[720,1080,1440,2160]:[720,1080];
    const split=board?[['cuts','按主轨剪点'],['marks','按章节标记'],['one','整个范围合成一段']]:
      review?[['stories',single?'整个范围保留为一段':'每章一个文件']]:[['cuts','按精切剪点'],['stories','每个故事一个文件']];
    const title=board?board.d.name:review?scopeTitle(currentScope):clip.title;
    const here=board?'多轨':review?(currentScope==='fine10'?'细切':'初剪'):'精切';
    modal(titleBar('跨软件接剪','send')+
      '<section class="exSource"><b>'+here+'</b><span>'+safe(title)+'</span><button class="flat" id="exRelink" title="选择已移动的 DD_Cuts.json，生成新的时间线">'+ic('join')+'重新定位</button></section>'+
      tabs()+'<div class="exGrid"><section class="exConfig">'+
      row('exScope','导出范围',scope,defaultScope)+
      (precise?row('exPicture','画面与声音',[['edited','保留效果和混音'],['raw','原构图原声，只取剪口']],'edited'):'')+
      row('exSplit','素材拆分',split,split[0][0])+
      row('exHeight','画面短边',heights.map(h=>[h,h+'p'+(h===1080?'  ·  推荐':'')]),preset.height||1080)+
      (!board&&project.meta.fps>48?row('exFps','输出帧率',[[30,'30 fps'],[60,'60 fps']],'30'):'')+
      row('exCC','普通字幕',[['srt','可编辑 SRT'],['burn','压进画面，同时保留 SRT'],['off','不导出普通字幕']],selected==='bcut'?'burn':'srt')+
      '<div class="exOptions">'+(board?tick('exStems','另存分轨 WAV 和分轨时间线',true):'')+
      tick('exASCII','纯编号文件名，适合跨系统使用',false)+'</div>'+
      '<p class="exHint" id="exHint"></p></section>'+
      '<section class="exPreview"><div id="exStats" aria-live="polite">正在读取剪点…</div><div id="exSamples"></div><div id="exFiles"></div>'+tips()+'</section></div>'+
      '<div class="actions">'+(last?'<button class="flat" id="exLast">上次导出</button>':'')+
      '<div class="grow"></div><button class="secondary" data-close>取消</button><button class="primary" id="exRun" disabled>'+ic('export')+'选择文件夹并导出</button></div>','exDialog');
    let version=0,alive=$('exRun'),finalData=null,manualCC=false;
    const form=()=>{
      const v=id=>$(id)?.value;
      const cfg={origin,target:selected,height:+v('exHeight'),fps:+v('exFps')||30,split:v('exSplit'),captions:v('exCC'),
                 ascii:$('exASCII').checked,stems:!!$('exStems')?.checked,edited:v('exPicture')!=='raw',crf:18};
      if(board){
        const [start,end]=board.extent(v('exScope'));
        return {...cfg,doc:board.d,start,end,name:title}
      }
      let clips;
      if(review)clips=compactRows.map(x=>{
        if(single)return FullSpan.outgoing(x);
        let c=clipById(x.id);
        return {id:x.id,a:x.a,b:x.b,t:x.t,title:x.title,edits:c?.edits,timing:c?.timing,extra:c?.extra}
      });
      else clips=v('exScope')==='star'?stars:[clip];
      return {...cfg,key:currentKey(),clips,name:review?title:clips.length===1?clip.title:'精切收藏',settings:review?{}:pref()}
    };
    async function update(){
      const seq=++version;if(alive!==$('exRun'))return;
      alive.disabled=true;finalData=null;
      if(precise){
        const orig=$('exPicture').value==='raw';
        $('exSplit').querySelector('[value=stories]').disabled=orig;
        if(orig)$('exSplit').value='cuts'
      }
      const d=form();
      try{
        const p=await request('exchangePlan',d);
        if(seq!==version||alive!==$('exRun'))return;
        $('exStats').innerHTML='<strong>'+p.count+' 段</strong><span>'+clock(p.seconds,true,true)+'　·　'+(p.picture?p.width+' × '+p.height+'　'+p.fps+' fps':'48 kHz WAV')+'</span>';
        const digits=i=>String(i+1).padStart(4,'0');
        $('exSamples').innerHTML=p.sample.map(([name,n],i)=>'<div>'+ic(p.picture?'movie':'wave')+'<span title="'+safe(name)+'">DD_'+digits(i)+(d.ascii?'':'_'+safe(name))+(p.picture?'.mp4':'.wav')+'</span><small>'+clock(n/p.fps,false,true)+'</small></div>').join('')+
          (p.count>p.sample.length?'<div class="exMore">另有 '+(p.count-p.sample.length)+' 段</div>':'');
        $('exFiles').textContent=['XML / FCPXML','剪点表',p.subs?p.subs+' 条字幕':'',p.stems?p.stems+' 条音轨':''].filter(Boolean).join('  ·  ');
        if(board){$('exStemsRow').hidden=!p.picture;$('exHeightRow').hidden=!p.picture;$('exCCRow').hidden=!p.picture}
        let memo=single?'视频和原声各保留一整段。看点写入时间线标记，字幕单独可改。':review?'保留原构图、所选原声和字幕修改。每章单独成段，不写入精切特效。':board?
         (p.picture?'叠加图层合成到各段，MP4 使用总混音。需要分层时用「交付 → 剪辑工程」。':'范围内仅有音频，将导出独立 WAV。')+
         (p.lane&&d.split==='cuts'?' 剪点取自「'+p.lane+'」。':''):'按精切顺序保留剪口，已删除的范围不会导出。';
        if(d.captions!=='off'&&!p.subs&&p.picture)memo+=' 所选范围没有可导出的普通字幕。';
        if(p.subs&&d.captions==='burn'&&p.picture)memo+=' 导入时无需再叠加字幕。';
        if(d.split==='marks'&&p.count===1)memo+=' 当前范围只有一段，可先按 M 加标记。';
        $('exHint').textContent=memo;
        finalData=d;alive.disabled=false
      }catch(e){
        if(seq===version&&alive===$('exRun')){$('exStats').textContent='请检查导出范围';$('exSamples').replaceChildren();$('exFiles').textContent='';$('exHint').textContent=e.message}
      }
    }
    list('#modal .exConfig input,#modal .exConfig select').forEach(el=>el.onchange=()=>{
      if(el.id==='exCC')manualCC=true;
      update()
    });
    list('#modal [data-ex]').forEach(b=>b.onclick=()=>{
      choose(b.dataset.ex);
      if(!manualCC)$('exCC').value=selected==='bcut'?'burn':'srt';
      update()
    });
    $('exRelink').onclick=locate;
    if($('exLast'))$('exLast').onclick=()=>show(last);
    alive.onclick=async()=>{
      if(!finalData||activeJob)return;
      const chosen=finalData;
      try{
        const folder=await request('folder');
        if(!folder||alive!==$('exRun'))return;
        if(board)await board.save();else await saveNow();
        const res=await perform('exchange',{...chosen,folder},'正在导出接剪素材',chosen.name,'按帧对齐画面、声音和字幕。取消将清理本次未完成的输出。');
        show(res)
      }catch(e){showError(e)}
    };
    choose(selected);update()
  }
  async function locate(){
    try{
      const path=await request('exchangePick');
      if(!path)return;
      show(await perform('exchangeLocate',{path},'重新定位接剪包','DD_Cuts.json','检查原有素材并生成本机 XML 和 FCPXML。原文件和时间线会保留。'),true)
    }catch(e){showError(e)}
  }
  function show(r,moved=false,destination=r.target){
    last=r;
    const dest=targetFor(destination)[0];
    const files=[['media',r.picture?'movie':'wave',r.count+' 段'+(r.picture?'视频':'音频'),'Media',r.count]];
    function sequence(set,name){
      if(!set?.length)return;
      files.push([set[0],'multi',name+' · 剪点',set[0],1]);
      if(r.audio&&set[1])files.push([set[1],'mixer',name+' · 分轨',set[1],1])
    }
    if(dest==='any'||dest==='pr')sequence(r.timelines,'PR');
    if(dest==='any'||dest==='resolve')sequence(r.resolve,'达芬奇');
    if(dest==='resolve'&&r.marks)files.push(['Resolve_Markers.edl','multi',r.marks+' 个时间线标记','Resolve_Markers.edl',1]);
    if(r.audio)files.push(['audio','wave',r.audio+' 条分轨 WAV','Audio',r.audio]);
    if(r.subs&&!r.missingSrt)files.push(['Timeline.srt','text','全片字幕','Timeline.srt',1]);
    const item=([key,icon,text,detail,count])=>'<section class="exFile"><div class="exFileName">'+ic(icon)+'<div><b>'+safe(text)+'</b><small>'+safe(detail)+'</small></div></div>'+
      (['audio','media'].includes(key)?'<button class="exPaths" data-file="'+safe(key)+'" data-count="'+count+'" title="在导入窗口的文件名栏粘贴，可一次选中整批素材">复制路径</button>':'')+
      '<button class="exCopy" data-file="'+safe(key)+'" data-count="'+count+'">'+(['audio','media'].includes(key)?'复制文件':'复制路径')+'</button>'+
      (key.endsWith('.edl')?'':'<button class="exDrag" data-file="'+safe(key)+'" data-count="'+count+'" title="按住并拖到剪辑软件的素材区">'+ic('move')+'拖出</button>')+'</section>';
    modal(titleBar(moved?'已生成本机时间线':'接剪素材已就绪','check')+
      '<div class="exDoneTop">'+r.count+' 段　·　'+clock(r.frames/r.fps,true,true)+'　·　'+(r.picture?r.width+' × '+r.height+'　'+r.fps+' fps':'立体声 WAV')+'</div>'+
      tabs()+'<div class="exFileBox">'+files.map(item).join('')+'</div>'+tips()+
      '<p class="exPath">'+safe(r.folder)+'</p>'+
      '<div class="actions"><button data-close class="flat">完成</button><div class="grow"></div><button class="secondary" id="exShowRoot">'+ic('folder')+'打开接剪包</button><button class="primary" id="exMedia">'+ic(r.picture?'movie':'wave')+'打开素材文件夹</button></div>','exDialog exDone');
    list('#modal [data-ex]').forEach(b=>{
       b.setAttribute('aria-pressed',String(b.dataset.ex===dest));
       b.onclick=()=>{selected=b.dataset.ex;show(r,moved,selected)}
    });
    $('exHeading').textContent=targetFor(dest)[3];
    let msg=targetFor(dest)[4].replaceAll('Timeline.xml',r.timelines[0]).replaceAll('Resolve.fcpxml',r.resolve[0]);
    if(!r.picture)msg='可在素材面板批量导入 Media 中的 WAV，按编号拼接。PR 或达芬奇也可使用对应的时间线。';
    if(r.burn||!r.subs)msg=msg.replace('没有导入字幕选项时，选「压进画面」。','');
    if(r.burn)msg+=' 字幕已压在画面上，无需再加字幕。';
    if(r.missingSrt)msg+=' 原包的 Timeline.srt 缺失。';
    else if(r.subs&&!r.burn){
      if(dest==='pr')msg+=' 将 Timeline.srt 导入并拖到新序列，在「新字幕轨道」选「源时间码」，保留首句前的留白。';
      else if(dest==='jy')msg+=' 播放头回到开头，选「文本 → 导入本地字幕」，再点 Timeline.srt 的「＋」。';
      else if(dest==='resolve')msg+=' 单独导入 Timeline.srt，按时间码放置，保留首句前的留白。';
      else msg+=' 全片用 Timeline.srt，单段用 Subtitles 里的同名 SRT。PR 字幕选「源时间码」。';
    }
    if(r.audio)msg+=['pr','resolve'].includes(dest)?' 剪点版和分轨版选一个导入即可。':' 手动加 WAV 请关闭 MP4 原声。';
    if(dest==='resolve'&&r.marks)msg+=' 需要高光标记时，在媒体池右键时间线，从 EDL 导入时间线标记。';
    $('exSteps').textContent=msg;
    const reveal=part=>request('reveal',{path:r.folder+part}).catch(e=>toast(e.message,true));
    $('exShowRoot').onclick=()=>reveal('');$('exMedia').onclick=()=>reveal('/Media');
    for(const btn of list('#modal [data-file]')){
      const part=btn.dataset.file,count=+btn.dataset.count;
      const transfer=async action=>{
        try{
          const move=await request('exchangeTransfer',{folder:r.folder,part,count,action});
          if(action!=='drag')toast(action==='path'?'已复制 '+move.count+' 个路径，请粘贴到导入窗口的「文件名」栏':'已复制 '+move.count+' 个文件');
          else if(!move.sent)toast('松开前拖到素材区。也可以点「打开素材文件夹」')
        }catch(e){toast(e.message,true)}
      };
        if(btn.classList.contains('exPaths'))btn.onclick=()=>transfer('path');
        else if(btn.classList.contains('exCopy'))btn.onclick=()=>transfer(['audio','media'].includes(part)?'copy':'path');
      else{
        btn.onpointerdown=e=>{
          if(e.button!==0)return;
          e.preventDefault();btn.setPointerCapture(e.pointerId);
          const reset=()=>{btn.onpointermove=btn.onpointerup=btn.onpointercancel=btn.onlostpointercapture=null};
          btn.onpointermove=z=>{
            if(!(z.buttons&1))return reset();
            if(Math.hypot(z.clientX-e.clientX,z.clientY-e.clientY)>3){
              reset();if(btn.hasPointerCapture(z.pointerId))btn.releasePointerCapture(z.pointerId);
              transfer('drag')
            }
          };
          btn.onpointerup=()=>{reset();toast('按住「拖出」，拖到目标软件的素材区')};
          btn.onpointercancel=btn.onlostpointercapture=reset
        };
        btn.onkeydown=e=>{if(e.key==='Enter'||e.key===' ')btn.previousElementSibling.click()}
      }
    }
  }
  $('exchangeNow').onclick=()=>open();
  $('locatePackage').onclick=locate;
  window.addEventListener('keydown',e=>{
    if(!window.Multi?.active&&e.ctrlKey&&e.shiftKey&&e.key.toLowerCase()==='e'&&!e.isComposing&&$('dialog').hidden&&!activeJob){
      e.preventDefault();e.stopImmediatePropagation();
      if(!$('studio').hidden)open();else locate()
    }
  },true);
  return {open,locate,show}
})();
