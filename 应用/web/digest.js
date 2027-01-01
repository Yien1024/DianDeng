'use strict';
const Digest=(()=>{
  const present=()=>!!(project?.meta&&state&&$('home').hidden&&!window.Multi?.active);
  const choose=(m)=>clock(m.t,true);
  function open(){
    if(!present()||activeJob)return;
    if(reviewBusy){toast('正在准备回放，请稍等');return}
    hideMenus();pauseMedia();
    if(!project.markers?.length){toast('这场回放尚无看点标记，可导入带字幕的原片再试');return}
    const d=DigestCore.build(project,state.review||{});
    if(!d.all.length){toast('还没有能定位到原片的标记');return}
    let full=false,term='';
    const top=d.best,ids=new Set(top.map(x=>x.id)),key=currentKey(),mnt=project;
    const groups=d.all.map((x,j)=>'<button data-dp="'+j+'" aria-label="定位 '+choose(x)+'" class="ddTick '+(ids.has(x.id)?'ddBest':'')+'" style="left:'+clamp(x.t/d.duration*100,0,100)+'%" title="'+safe(choose(x)+'　'+x.title)+'"><i></i></button>').join('');
    modal(
      '<div class="ddHead"><b>'+ic('lamp')+'全场提要</b><span>'+safe(project.meta.name)+'</span><button class="iconbtn small" data-close title="关闭">'+ic('x')+'</button></div>'+
      '<div class="ddSummary"><div><strong>先看这 '+top.length+' 处</strong><span>整场 <b>'+clock(d.duration,true)+'</b></span>'+
      (d.total?'<span><b>'+d.total.toLocaleString('en-US')+'</b> 句台词</span>':'<span>仅看声画标记</span>')+
      '<span><b>'+d.all.length+'</b> 处候选</span></div>'+
      '<div id="ddSwitch"><button id="ddTop" class="on">推荐</button><button id="ddAll">全部看点</button></div></div>'+
      '<div id="ddBar"><div id="ddRuler">'+groups+'</div><div class="ddScale">'+Array.from({length:5},(_,i)=>'<span>'+clock(d.duration*i/4,true)+'</span>').join('')+'</div></div>'+
      '<div id="ddSearch" hidden>'+ic('search')+'<input id="ddFind" autocomplete="off" maxlength="80" aria-label="筛选看点" placeholder="搜索看点中的台词、时间或类型"><span id="ddCount"></span></div>'+
      '<div id="ddRows"></div>'+
      '<div class="ddFoot"><span id="ddNotice">'+(d.total?'从全场字幕与标记中提取'+(d.corrected?'，含已改字幕':''):'按原片标记整理，未生成台词')+'。'+(available?'点击时间回看原片。':'原片暂时离线。')+'</span>'+
      '<button id="ddWatch">'+ic('play')+'全场速看</button><button id="ddSave">'+ic('send')+'导出提要</button></div>','ddDialog');
    const paint=()=>{
      const filtered=(full?d.all:top).filter(m=>!full||!term||[m.title,m.reply,m.why,...m.signals,choose(m)].join(' ').toLowerCase().includes(term));
      $('ddTop').classList.toggle('on',!full);$('ddAll').classList.toggle('on',full);
      $('ddSearch').hidden=!full;$('ddCount').textContent=filtered.length+' / '+d.all.length;
      $('ddRows').classList.toggle('expanded',full);
      $('ddRows').innerHTML=filtered.map((x,i)=>{
        let line=x.reply?'「'+x.reply+'」':x.signals.filter(y=>y!==x.why).join('  ·  ')||x.type;
        let isBest=ids.has(x.id);
        return '<button class="ddItem" data-dd="'+d.all.indexOf(x)+'" '+(available?'':'disabled')+' title="'+safe(x.title+'　'+line+'　'+x.signals.join(' · '))+'">'+
          '<span class="ddShot">'+(x.picture?'<img alt="" src="'+media(x.picture)+'">':ic('movie'))+'</span>'+
          '<span class="ddCopy"><span class="ddMeta"><b>'+safe(x.why)+'</b><time>'+choose(x)+'</time>'+(full&&isBest?'<em>推荐</em>':'')+'</span>'+
          '<strong>'+safe(x.title)+'</strong><span class="ddReply">'+safe(line)+'</span></span>'+
          '<span class="ddGo">'+ic('play')+'<span>回到原片</span></span></button>'
      }).join('')||'<div class="empty">未找到匹配的看点</div>';
      $('ddRows').scrollTop=0;
      for(let b of list('[data-dd]')){
        b.onclick=()=>jump(d.all[+b.dataset.dd]);
        b.onmouseenter=()=>document.querySelector('[data-dp="'+b.dataset.dd+'"]')?.classList.add('ddHot');
        b.onmouseleave=()=>document.querySelector('[data-dp="'+b.dataset.dd+'"]')?.classList.remove('ddHot')
      }
    };
    const jump=async x=>{
      if(!available||!x||project!==mnt)return;
      hideModal();
      if(!reviewActive)openReview(project.profiles?.span20?'span20':undefined);
      for(let i=0;i<180&&reviewBusy;i++)await sleepUi(50);
      if(project!==mnt||!reviewActive||reviewBusy||!$('dialog').hidden)return;
      if(sequenceMode)setSequence(false);
      $('rangeZoom').value=0;rangeCenter=null;
      // Source time, never the local 20 min clock. Do not change the current cut.
      const dest=x.hasText?x.when+.045:x.t;
      seekReel(clamp(dest,0,project.meta.duration-.04));
      if(FullSpan.active()&&d.total){LiveCC.open();LiveCC.sync()}
      drawReview();
      toast('已定位原片 '+clock(dest,true)+'　·　'+x.why,false,1600);
    };
    for(let b of list('[data-dp]')){b.disabled=!available;b.onclick=()=>jump(d.all[+b.dataset.dp])}
    $('ddTop').onclick=()=>{full=false;paint()};
    $('ddAll').onclick=()=>{full=true;paint();$('ddFind').focus()};
    $('ddFind').oninput=e=>{term=e.target.value.trim().toLowerCase();paint()};
    $('ddWatch').disabled=!available;
    $('ddWatch').onclick=()=>{hideModal();Scan.open()};
    $('ddSave').onclick=async()=>{
      const btn=$('ddSave'),notice=$('ddNotice');
      btn.disabled=true;
      try{
        const folder=await request('folder');
        if(!folder||project!==mnt)return;
        const rows=(full?d.all:top).map(x=>({id:x.id,when:x.when,title:x.title,why:x.why,reply:x.reply,hasText:x.hasText,corrected:x.corrected}));
        const res=await request('digestExport',{key,folder,rows});
        notice.textContent='已保存　'+res.name;notice.title=res.path;
      }catch(e){showError(e)}finally{btn.disabled=false}
    };
    const update=()=>{$('ddSave').innerHTML=ic('send')+(full?'导出全部 '+d.all.length+' 处':'导出提要')};
    for(let id of ['ddTop','ddAll'])$(id).addEventListener('click',update);
    paint();
  }
  $('digestOpen').onclick=open;
  document.addEventListener('keydown',e=>{
    if(e.ctrlKey&&e.shiftKey&&!e.altKey&&e.code==='KeyD'&&!e.repeat&&$('dialog').hidden&&present()){
      e.preventDefault();e.stopImmediatePropagation();open()
    }
  },true);
  return {open}
})();
