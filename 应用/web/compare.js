'use strict';
const FilmCompare=(()=>{
  const ready=()=>!!(project?.meta&&project.profiles?.rough30&&project.profiles.rough20&&state?.review&&$('home').hidden&&!window.Multi?.active);
  function data(style=Rough.style()){
    const opts={};
    for(const n of [30,20]){
      const k='rough'+n,sk='span'+n;
      const profiles=project.profiles;
      opts[k]={rows:rowsFor(k,style).map(q=>({...q,kept:isKept(q.id,k,style)}))};
      if(profiles[sk]?.choices?.length){
         const pick=FullSpan.selected(sk),e=state.review.spans?.[pick.id]||{};
         opts[sk]={...pick,pins:e.pins||[]};
      }
    }
    const options=WholeFilm.compare(project.meta.duration,opts,project.markers);
    for(const row of options){
      const part=row.segment;
      if(part)row.lights.push(...part.pins.filter(p=>p.t>=part.a&&p.t<part.b))
    }
    return options;
  }
  function strip(max,imgRows){
    let photos='';
    const items=imgRows.filter(m=>m.image).sort((a,b)=>a.t-b.t);
    if(!items.length)return '';
    const count=Math.min(10,items.length);
    for(let i=0;i<count;i++){
      const q=items[Math.round(i*(items.length-1)/(count-1||1))];
      photos+='<div><img src="'+media(q.image)+'" alt=""><span>'+clock(q.t,true)+'</span></div>'
    }
    return '<div class="fcContact" aria-label="全场看点缩略图">'+photos+'</div>'
  }
  function open(auto=false,style=Rough.style()){
    if(!ready()){if(!auto)toast('请先导入完整回放。');return}
    if(activeJob||reviewBusy){if(!auto)toast('正在准备回放，请稍等');return}
    const doc=project,source=doc.meta,max=source.duration,rows=data(style);
    const rec=DigestCore.build(doc,state.review);
    const autoCount=rec.best.length;
    const markerPos=t=>Math.min(100,Math.max(0,100*t/max)).toFixed(5)+'%';
    const startTitle=auto?'整场分析完成':'选段对照';
    const seam=r=>'<i style="left:'+markerPos(r.a)+';width:'+markerPos(r.b-r.a)+'"></i>';
    const row=q=>{
      const dur=WholeFilm.duration(q.seconds),count=q.rows.length;
      const label=q.total===count?'共 '+dur:'已勾选 '+count+' / '+q.total;
      return '<button class="fcRow" id="fcR'+q.minutes+'" data-fc="rough'+q.minutes+'" '+((!q.total||!available)?'disabled':'')+'>'+
         '<span class="fcLimit"><b>'+q.minutes+'</b> 分钟内</span>'+
         '<span class="fcTrack" aria-hidden="true">'+q.rows.map(seam).join('')+'</span>'+
         '<span class="fcCount"><strong>'+count+'</strong>'+(count===q.total?' 段':'<small>/ '+q.total+' 段</small>')+'</span><span class="fcTime" title="'+safe(label)+'">'+dur+'</span>'+ic('right')+'</button>'
    };
    const cont=q=>{
      if(!q.segment)return '';
      const a=q.segment.a,b=q.segment.b,actual=b-a,short=actual<60*q.minutes-.04&&actual>=max-.04;
      return '<button class="fcSpan" id="fcS'+q.minutes+'" data-fc="span'+q.minutes+'" '+(!available?'disabled':'')+'>'+
        '<span class="fcStart"><b>'+(q.segment.free?WholeFilm.duration(actual)+' · 手动':q.minutes+' 分钟')+'</b><small>'+(short?'已覆盖整场':clock(a,true)+' – '+clock(b,true))+'</small></span>'+
        '<span class="fcInside"><strong>'+q.lights.length+'</strong> 处看点</span>'+ic('right')+'</button>'
    };
    const banners=rows.map(cont).join('');
    hideMenus();pauseMedia();
    modal('<div class="fcTop">'+ic('lamp')+'<h3>'+startTitle+'</h3><span>'+safe(source.name)+'</span><button class="iconbtn small" data-close title="关闭">'+ic('x')+'</button></div>'+
      '<div class="fcBody"><div class="fcMeta"><b>整场 '+clock(max,true)+'</b>'+(doc.lines.length?'<span>'+doc.lines.length.toLocaleString('en-US')+' 句台词</span>':'')+'<span>'+doc.markers.length+' 处标记</span><em>已保留原片</em></div>'+
      strip(max,doc.markers)+
      '<div class="fcHead"><b>多段合辑</b><div class="fcStyle" role="group" aria-label="初剪节奏"><button data-fcstyle="story">保留上下文</button><button data-fcstyle="tight">紧凑</button></div><div class="grow"></div><small>已选片段</small><small>合计时长</small></div>'+
      rows.map(row).join('')+
      (banners?'<div class="fcHead single"><b>连续一段</b><span>只取一个时间范围，保留前后文</span></div><div class="fcTwins">'+banners+'</div>':'')+
      '</div><div class="fcEnd"><span>'+(available?(doc.markers.length?'点击任一行查看，仍可调整范围':'未找到明确看点，可回到原片手动标记'):'原片离线，请重新导入')+'</span><div class="grow"></div><button class="secondary" data-close>回到编辑器</button>'+(autoCount?'<button class="primary" id="fcBest">'+ic('lamp')+'先看推荐的 '+autoCount+' 处</button>':'')+'</div>','fcDialog');
    for(const b of list('[data-fcstyle]')){
      b.classList.toggle('selected',b.dataset.fcstyle===style);
      b.setAttribute('aria-pressed',String(b.dataset.fcstyle===style));
      b.onclick=()=>{if(b.dataset.fcstyle!==style)open(auto,b.dataset.fcstyle)}
    }
    if($('fcBest'))$('fcBest').onclick=()=>{hideModal();Digest.open()};
    for(const target of list('[data-fc]'))target.onclick=async()=>{
      if(doc!==project||activeJob||reviewBusy||!available)return;
      const key=target.dataset.fc;
      if(Rough.multi(key))state.review.roughStyle=style;
      hideModal();
      if(!reviewActive)openReview(key);else await loadProfile(key);
      if(currentScope===key&&!FullSpan.is(key)&&compactRows.length&&!sequenceMode)setSequence(true);
    };
  }
  async function imported(doc){
    if(!doc?.profiles?.rough30||doc.profiles.received||doc!==project)return;
    for(let i=0;i<120&&(reviewBusy||activeJob)&&doc===project;i++)await sleepUi(50);
    if(!reviewBusy&&!activeJob&&doc===project&&$('dialog').hidden&&reviewActive)open(true)
  }
  $('fcOpen').onclick=()=>open();
  return {data,open,imported};
})();
