'use strict';
// A choice is a single range on the uncut source. Alternatives and seek points
// live outside state.clips, so they cannot get concatenated or inherit old trims.
const FullSpan=(()=>{
  const is=(key=currentScope)=>['span20','span30','span10','inside10'].includes(key);
  const active=()=>reviewActive&&is();
  const exact=t=>clock(t+.00001,true)+'.'+String(Math.round(t*1000)%1000).padStart(3,'0');
  const rangeText=q=>exact(q.a)+' → '+exact(q.b);
  const info=()=>state.review;
  const book=()=>info().spans??={};
  const edits=q=>(book()[q.id]??={edits:{},timing:{},extra:[],pins:[],chapterNames:{}});
  const sourceClip=q=>{
    if(!q?.continuous)return Rough.subtitles(q,clipById(q.id)||(q?.found?{}:null));
    const e=edits(q),shared=info().transcript;
    return {...e,edits:{...e.edits,...shared?.edits},timing:{...e.timing,...shared?.timing},extra:e.extra||[]}
  };
  const parent=()=>info().spanParent==='span30'?'span30':'span20';
  const entry=(key=currentScope)=>project.profiles[key];
  const taste=()=>['story','chat','game'].includes(info().taste)?info().taste:'balanced';
  const shelf=(key=currentScope)=>taste()==='balanced'?key:key+'_'+taste();
  const spanCache=new WeakMap();
  async function rank(key,t,token){
    const doc=project;
    if((entry(key)?.taste||'balanced')===t&&entry(key))return true;
    let pool=spanCache.get(doc);
    if(!pool){pool=new Map();spanCache.set(doc,pool)}
    const old=entry(key);
    if(old)pool.set((old.taste||'balanced')+key,old);
    const result=pool.get(t+key)||await request('rankSpan',{key:currentKey(),profile:key,taste:t});
    if(token!==reviewSerial||!reviewActive||doc!==project)return false;
    if(!result?.choices?.length)throw Error('未能生成选段，请重新选择偏好。');
    doc.profiles[key]=result;pool.set(t+key,result);
    return true
  }
  function pick(key=currentScope){
    const p=entry(key);
    const i=info().spanIndex?.[shelf(key)]||0;
    return p?.choices?.[i]||p?.choices?.[0]
  }
  function marks(q){
    const e=edits(q);
    return project.markers.concat(e.pins||[]).filter(m=>m.t>=q.a&&m.t<q.b)
      .map(m=>({...m,title:e.chapterNames?.[m.id]||m.spanLabel||m.title})).sort((x,y)=>x.t-y.t)
  }
  function selected(key=currentScope){
    const p=entry(key),base=pick(key);
    if(!base)return null;
    const e=edits(base),start=e.start??base.a;
    const length=e.free?clamp(e.length??p.seconds,.5,Math.min(p.hi-p.lo,p.target+120)):p.seconds;
    let a=round(clamp(start,p.lo,Math.max(p.lo,p.hi-length)));
    let q={...base,a,b:round(a+length),origin:a,free:!!e.free,shifted:Math.abs(a-base.a)>.0005||Math.abs(length-p.seconds)>.0005};
    const lights=marks(q);
    if(q.shifted){
      const top=lights.slice().sort((u,v)=>v.pts-u.pts)[0];
      q.t=top?.t??a;q.image=top?.image||'';q.title=top?.title||'自定连续选段';
      q.signals=[q.free?'已调整头尾':'已移动范围',lights.length+' 处看点'];q.reason=q.free?'已独立设置起止时间':'手动选择起点，保持片长';
      q.cues=project.lines.filter(x=>x[0]<q.b&&x[1]>a).length
    }
    q.title=e.title||q.title;q.count=lights.length;
    return q
  }
  function outgoing(q){
    if(!q.continuous)return q;
    const e=edits(q);
    const use=sourceClip(q);
    return {...q,continuous:true,edits:use.edits,timing:use.timing,extra:use.extra,pins:e.pins,chapterNames:e.chapterNames,intro:e.intro}
  }
  async function load(key,token,save){
    let full=key==='inside10'?parent():key;
    if((entry(full)?.taste||'balanced')!==taste()&&!await rank(full,taste(),token))return;
    if(key==='inside10'){
      const main=selected(parent());
      if(!main||markDuration(main)<=600){toast('当前长度已在 10 分钟以内');return}
      let sig=[main.id,main.a,main.b].join('/');
      if(info().spanFrom!==sig||!entry(key)){
        const result=await request('insideSpan',{key:currentKey(),a:main.a,b:main.b,taste:taste()});
        if(token!==reviewSerial||!reviewActive)return;
        if(info().spanFrom!==sig){
          (info().spanIndex??={})[shelf('inside10')]=0
        }
        for(const row of result.choices)row.id+='@'+Math.round(main.a*1000)+'-'+Math.round(main.b*1000);
        result.items=result.choices.slice(0,1);
        info().spanFrom=sig;project.profiles[key]=result
      }
    }else if(key!=='span10')info().spanParent=key;
    if(token!==reviewSerial||!reviewActive)return;
    if(!entry(key)?.choices?.length)throw Error('缺少完整回放的选段数据。请重新导入原片。');
    currentScope=key;info().profile=key;
    info().captions??=!!project.lines.length;
    sequenceMode=false;chosenOnly=false;rangeCenter=null;$('rangeZoom').value=0;
    refresh()
  }
  function refresh(at,play=false){
    const q=selected();reelSelected=q;reviewRows=[q];packSequence();
    buildRangeList();selectReview(q.id,{at:at??q.a,play,scroll:false});
    $('rangeList').scrollTop=0
  }
  function choose(i){
    if(reviewBusy||!active()||!entry().choices[i])return;
    pauseReel();(info().spanIndex??={})[shelf()]=i;
    sequenceMode=false;rangeCenter=null;$('rangeZoom').value=0;
    refresh()
  }
  function setModes(){
    const yes=is(),got=!!project.profiles.received;
    $('reviewPage').classList.toggle('continuous',yes);
    $('tasteRow').hidden=!yes;
    if(yes){
      $('spanTaste').value=taste();
      $('spanTaste').disabled=currentScope==='inside10';
      $('spanTaste').title=currentScope==='inside10'?'回到初剪可以更换全场偏好':'按新偏好重新比较整场回放，原选择会保留';
    }
    $('spanModes').hidden=got||!project.profiles.span20;
    $('oneSpan').classList.toggle('selected',yes);$('manySpans').classList.toggle('selected',!yes);
    $('oneSpan').setAttribute('aria-pressed',String(yes));$('manySpans').setAttribute('aria-pressed',String(!yes));
    $('manySpans').disabled=!project.markers.length;
    for(const b of list('[data-profile]')){
      let key=b.dataset.profile;
      b.hidden=key==='inside10'?!yes:!project.profiles[key]||is(key)!==yes;
      if(key==='inside10')b.disabled=currentScope==='span10'||project.meta.duration<=600
    }
    $('rangeOrder').hidden=$('selectBin').hidden=$('reviewOnlyStar').hidden=yes;
    $('reviewOnlyStar').classList.toggle('lit',!yes&&chosenOnly);
    $('watchSequence').textContent=yes?'看片段':'串看';
    $('watchSequence').title=yes?'从入点开始连续播放到出点':'从头播放已勾选章节';
    $('scopeTotalTitle').textContent=yes?'片长':'合计';
    $('focusRangeTitle').textContent=yes?'原片范围':'当前标记';
    $('scopeBar').firstChild.style.marginLeft='0';
    $('reviewFinish').innerHTML=ic('send')+(yes?'导出连续视频':'导出交接视频');
    $('reviewMulti').textContent=yes?'精切此处':'串到多轨';
    $('reviewMulti').title=yes?'把播放头附近的一小段复制到精切页':'把勾选的章节和字幕送到一条新的多轨时间线';
    $('editMark').textContent=yes?'整段多轨':'精切这一段';
    $('editMark').title=yes?'新建多轨时间线，整段视频、原声和可改字幕一起保留  Enter':'只精切这一段  Enter';
    $('rangeIn').title=yes?'把起点移到播放头，保持片长  I':'从播放头开始，保留高光位置  I';
    $('rangeOut').title=yes?'把终点移到播放头，保持片长  O':'在播放头结束，保留高光位置  O';
    $('previousMark').title=yes?'上一个段内看点  ↑':'上一处标记  ↑';
    $('nextMark').title=yes?'下一个段内看点  ↓':'下一处标记  ↓';
    $('narrowMark').title=yes?'在当前连续段落内再选连续 10 分钟':'根据已勾选的初剪片段进一步细切';
    if(!yes){$('narrowMark').hidden=false;$('scopeDetail').removeAttribute('title')}
  }
  function listRanges(){
    const p=entry(),q=reelSelected;
    $('rangeListTitle').textContent=currentScope==='inside10'?'段内细切':'全场选段';
    $('rangeCount').textContent='· 只取一段';
    let cards=p.choices.map((item,i)=>{
      const on=item.id===q.id,card=on?q:item;
      const badge=on&&q.shifted?'手动':i===0?'首选':'备选 '+i;
      const desc=card.count+' 处看点'+(card.cues?' · '+card.cues+' 条字幕':'');
      return '<button class="spanCard '+(on?'selected':'')+'" data-choice="'+i+'" aria-pressed="'+on+'" title="'+safe([card.title,rangeText(card),desc,card.reason].join('\n'))+'">'+
        '<div class="spanStill">'+(card.image?'<img alt="" src="'+media(card.image)+'">':ic('movie'))+'<b>'+badge+'</b></div>'+
        '<div class="spanBrief"><strong>'+safe(card.title)+'</strong><time>'+clock(card.a,true)+' → '+clock(card.b,true)+'</time><small>'+safe(desc)+'</small></div>'+
        '<i class="spanRadio"></i></button>'
    }).join('');
    const points=marks(q);
    let links=points.map((m,i)=>'<div class="spanCue"><button data-jump="'+i+'" title="'+safe(exact(m.t)+'　'+m.title)+'"><time>'+clock(m.t,true)+'</time><span>'+safe(m.title)+'</span></button>'+
      '<button class="iconbtn small" title="编辑看点名称" data-cue="'+i+'">'+ic('more')+'</button></div>').join('');
    $('rangeList').innerHTML=cards+'<div class="spanInfo"><b>段内看点</b><span>原片时间</span></div><div id="spanCues">'+
      (links||'<div class="empty">按 L 在所选范围内添加看点</div>')+'</div>';
    $('allStarCount').textContent=(q.shifted?'手动调整':'已选 1 段')+'　·　'+exact(q.a)+' — '+exact(q.b);
    for(const id of ['reviewFinish','reviewCSV','watchSequence','reviewMulti','editMark'])$(id).disabled=false;
    list('[data-choice]').forEach(b=>b.onclick=()=>choose(+b.dataset.choice));
    list('[data-jump]').forEach(b=>b.onclick=()=>jump(points[+b.dataset.jump]));
    list('[data-cue]').forEach(b=>b.onclick=()=>pin(points[+b.dataset.cue]));
  }
  function detail(){
    const q=reelSelected,p=entry(),inside=currentScope==='inside10',short=p.seconds<p.target-.001;
    $('rangeSourceCount').textContent=inside?'段内连续 1 段':'全场连续 1 段';
    $('scopeBar').firstChild.style.marginLeft=100*q.a/project.meta.duration+'%';
    $('scopeBar').title='原片 '+rangeText(q);
    $('scopeDetail').textContent=short?'原片短于目标时长，连续保留全部内容。':
      inside?'只在 '+clock(p.lo,true)+' 至 '+clock(p.hi,true)+' 内比较。点击「回到初剪」可恢复原来的选段。':
      (q.shifted?'已移动选段，片长保持不变。':'已比较整场 '+durText(p.hi)+' 的 '+p.compared.toLocaleString('zh-CN')+' 个起点。')+'拖动黄色范围可以整段平移。';
    $('scopeDetail').title='逐秒比较 '+p.grid+' 个位置，另检查 '+(p.compared-p.grid)+' 个停顿位置。保留选段内全部画面和原声。';
    if(q.free){
      $('scopeDetail').textContent='自由调整 · 拖动两端或使用 I / O，段内画面和原声连续保留。';
      $('rangeIn').title='仅将入点移到播放头  I';$('rangeOut').title='仅将出点移到播放头  O'
    }
    $('narrowMark').hidden=currentScope==='span10'||!inside&&q.b-q.a<=600;
    $('narrowMark').textContent=inside?'回到初剪':'段内细切';
    $('narrowMark').disabled=false;
    $('narrowMark').title=inside?'回到之前的连续初剪范围':'只在这一段里选连续 10 分钟';
    $('reelTip').textContent=sequenceMode?'当前片段连续播放':'拖黄色范围平移，拖两端单独调整';
    $('labelCount').textContent='1 段';
    $('reelOverview').firstElementChild.textContent=sequenceMode?'连续选段':'整场回放';
    document.querySelector('#rangeLabels .rulerName').textContent=sequenceMode?'选段时间':'原片时间';
    $('trimInfo').textContent='整场 '+durText(project.meta.duration)+'　→　连续 '+clock(chapterLength);
    $('rangeReset').disabled=!q.shifted&&!q.free;
    $('rangeIn').disabled=$('rangeOut').disabled=!q.free&&p.hi-p.lo<=p.seconds+.0001;
    $('rngTiming').innerHTML='<span>'+rangeText(q)+'</span>';
    $('rngTiming').title='在完整原片中的起点和终点，精确到毫秒';
    $('rngEdited').hidden=true;
    $('rngReason').textContent=(!q.shifted&&q.why?.notes?.[0])||q.signals?.join(' · ')||'整段保留';
    $('why').innerHTML='<span class="label">连续 1 段</span><div class="separator"></div><span>'+q.count+' 处看点 · 保留全部原声和画面</span>';
    $('why').title='仅导出当前一段，段内看点用来跳转'
  }
  function jump(m){
    let t=clamp(m.t-2.1,reelSelected.a,reelSelected.b-.05);
    if(+$('rangeZoom').value){rangeCenter=reviewPos(t);drawReview()}
    seekReel(t,!reel.paused)
  }
  function step(dir){
    const points=marks(reelSelected);
    if(!points.length){seekReel(reelSelected.a);return}
    jump(dir>0?(points.find(x=>x.t>reelAt+2.35)||points[0]):(points.slice().reverse().find(x=>x.t<reelAt+1.86)||points.at(-1)))
  }
  function shift(start,at,reset=false){
    const p=entry(),q=reelSelected;
    const length=reset?p.seconds:q.b-q.a;
    const a=round(clamp(start,p.lo,Math.max(p.lo,p.hi-length)));
    pauseReel();
    if(reset){const e=edits(q);delete e.start;delete e.length;delete e.free}
    else edits(q).start=a;
    if(!reset&&Math.abs(start-a)>.01)toast('已对齐可用范围边界，保持片长');
    refresh(reset?pick().a:clamp(at??a,a,a+length-.035))
  }
  function resize(side,t,preview=false){
    if(!active()||reviewBusy)return;
    const q=reelSelected,e=edits(q),a=side==='a'?t:q.a,b=side==='b'?t:q.b;
    if(b-a<.499)return;
    pauseReel();e.free=true;e.start=a;e.length=round(b-a);
    refresh(clamp(preview?(side==='a'?a:b-2):reelAt,a,b-.04))
  }
  function toggleFree(){
    if(!active()||reviewBusy)return;
    const q=reelSelected,e=edits(q),p=entry();
    pauseReel();
    e.free=!q.free;
    if(e.free)e.length=round(q.b-q.a);
    else{delete e.length;e.start=clamp(q.a,p.lo,p.hi-p.seconds)}
    const actual=selected();
    refresh(clamp(reelAt,actual.a,actual.b-.04))
  }
  function trim(side){
    if(!active()||reviewBusy)return;
    if(side==='reset')shift(pick().a,null,true);
    else if(reelSelected.free)Rough.change(side,reelAt);
    else shift(side==='a'?reelAt:reelAt-entry().seconds,reelAt)
  }
  function rename(name){
    const q=reelSelected;
    edits(q).title=name.trim().replace(/[\r\n]+/g,' ').slice(0,42)||pick().title;
    q.title=edits(q).title;packSequence();listRanges();updateReview();saveReview()
  }
  function pin(m=null){
    if(!active()||reviewBusy)return;
    const q=reelSelected,t=m?.t??reelAt,e=edits(q);
    if(t<q.a||t>=q.b){toast('请先把播放头放在黄色范围内');return}
    pauseReel();
    let manual=m&&(e.pins||[]).some(p=>p.id===m.id);
    if(!m&&(e.pins||[]).length>=75){toast('此段已有 75 个手动看点');return}
    modal(titleBar(m?'编辑看点':'添加段内看点','lamp')+
      '<p>原片 '+exact(t)+'　·　选段内 '+clock(t-q.a,false,true)+'</p>'+
      '<input id="spanCueName" maxlength="42" aria-label="看点名称" value="'+safe(m?.title||('看点 '+clock(t,true)))+'">'+
      '<p>只添加定位标记，画面和声音保持连续。</p><div class="actions">'+(manual?'<button class="secondary" id="spanDel">删除标记</button>':'')+
      '<div class="grow"></div><button data-close class="secondary">取消</button><button id="spanSave" class="primary">保存</button></div>');
    const sync=()=>{hideModal();refresh(t)};
    if(manual)$('spanDel').onclick=()=>{e.pins=e.pins.filter(p=>p.id!==m.id);if(e.chapterNames)delete e.chapterNames[m.id];sync()};
    $('spanSave').onclick=()=>{
      const title=$('spanCueName').value.trim()||'看点 '+clock(t,true);
      if(m){
        if(manual)e.pins.find(p=>p.id===m.id).title=title;
        (e.chapterNames??={})[m.id]=title
      }else (e.pins??=[]).push({id:'p'+Date.now().toString(36),t,title,a:Math.max(q.a,t-5),b:Math.min(q.b,t+6),pts:25,kind:'手动'});
      sync()
    };
    $('spanCueName').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('spanSave').click()}};
    $('spanCueName').select()
  }
  function local(){
    const q=reelSelected,t=round(reelAt);
    if(!q||!active())return;
    if(t<q.a||t>=q.b){toast('先在黄色范围内选一个位置');return}
    if(state.clips.length>=800){toast('精切列表已满');return}
    const m=marks(q).find(x=>x.a<=t&&t<x.b);
    const a=Math.max(q.a,m?m.a:t-25),b=Math.min(q.b,m?m.b:t+35);
    const row={id:'h'+Date.now().toString(36),t:m?m.t:t,a:round(a),b:round(b),title:m?.title||'局部精切 '+clock(t,true),kind:'手动',via:'手动',rank:0,signals:['连续选段内'],reason:'保留原片位置'};
    const c=initialClip(row);
    c.settings.trim=false;
    for(const k of ['edits','timing','extra'])c[k]=copy(sourceClip(q)[k]||c[k]);
    state.clips.unshift(c);closeReview(true);filter='all';showPool(true);setGrid(true);switchPane('caption');
    sourceMode=false;resetView();activate(c.id);go(t);markChanged();
    toast('已复制附近 '+clock(b-a)+' 到精切页，连续选段已保留')
  }
  async function board(){
    if(!active()||reviewBusy)return;
    pauseReel();reviewBusy=true;
    try{
      const q=reelSelected;
      const src=Multi.raw(q),key=currentKey();
      await saveNow();
      await Multi.createBoard(key,q.title||scopeTitle(currentScope),30,'16:9',[src])
    }catch(e){showError(e)}
    finally{reviewBusy=false}
  }
  function narrow(){
    if(!reviewBusy)loadProfile(currentScope==='inside10'?parent():'inside10')
  }
  async function changeTaste(){
    const t=$('spanTaste').value,key=currentScope;
    if(!active()||reviewBusy||key==='inside10'||t===taste()){$('spanTaste').value=taste();return}
    const token=++reviewSerial;
    pauseReel();reviewBusy=true;$('spanTaste').disabled=true;
    try{
      if(!await rank(key,t,token))return;
      info().taste=t;
      await load(key,token,true);saveReview()
    }catch(e){$('spanTaste').value=taste();showError(e)}
    finally{if(token===reviewSerial){reviewBusy=false;$('spanTaste').disabled=false}}
  }
  async function explain(){
    if(reviewBusy||!active())return;
    const q=reelSelected,p=entry(),tonality=$('spanTaste').selectedOptions[0].textContent;
    pauseReel();
    try{
      const evidence=q.shifted||!q.why?await request('spanEvidence',{key:currentKey(),taste:taste(),a:q.a,b:q.b}):q.why;
      if(!active()||q!==reelSelected)return;
      const text=sourceClip(q).edits;
      const phrase=i=>i!=null?(text[i]??project.lines[i]?.[2]??''):'';
      const snippet=s=>[phrase(s.lead),phrase(s.line)].filter(Boolean).map(x=>'<span>'+safe(x)+'</span>').join('')||'<span>'+safe(s.title)+'</span>';
      const rows=evidence.samples.slice().sort((a,b)=>a.at-b.at);
      const rule={
        balanced:'综合比较台词、语气、画面变化和段内节奏，优先保留有铺垫和回应的内容。',
        story:'优先找先交代背景、再出现转折或反应的段落。同一话题持续展开也会加分。',
        chat:'寻找提问、接话和主播的反应。导入弹幕记录后，还会比较互动集中的位置。',
        game:'优先找画面动作与声音变化同时出现的时段，结合对局关键词判断。'
      }[taste()];
      const where=currentScope==='inside10'?'初剪范围 '+clock(p.lo,true)+' — '+clock(p.hi,true):'全场 '+clock(p.hi,true);
      const head=q.shifted?'范围已手动调整，以下线索来自当前范围。':p.compared===1?'回放未长于目标时长，保留完整内容。':
        where+'　·　比较 '+p.grid.toLocaleString('zh-CN')+' 个逐秒起点和 '+(p.compared-p.grid).toLocaleString('zh-CN')+' 个停顿位置';
      const detail=(evidence.counts||[]).slice(0,4).map(([label,n])=>'<span>'+safe(label)+' <b>'+n+'</b></span>').join('');
      modal(titleBar('选段依据 · '+tonality,'lamp')+
        '<div class="sourceWhy"><div class="sourceWhere">'+safe(head)+'</div><p>'+safe(rule)+'连续谢礼、重复台词和设备调试会降低推荐顺序。</p>'+
        (detail?'<div class="whyCounts">'+detail+'</div>':'')+
        (evidence.notes||[]).map(n=>'<p class="whyNote">'+safe(n)+'</p>').join('')+
        (rows.length?'<h3>回到原片试听</h3>'+rows.map((s,i)=>'<button class="whySample" data-evidence="'+i+'"><div><time>'+clock(s.start,true)+'</time><small>'+safe(s.label)+'</small></div><div>'+snippet(s)+'</div>'+ic('play')+'</button>').join(''):'')+
        '<small>判断依据来自本机分析。'+(project.lines.length?'台词可能有听写错误，点击可听原声。':'可在字幕面板添加台词。')+'</small></div>'+
        '<div class="actions"><button data-close class="secondary">返回选段</button></div>','whyDialog');
      list('[data-evidence]').forEach(button=>button.onclick=()=>{
        const row=rows[+button.dataset.evidence];hideModal();
        seekReel(clamp(row.start-.5,q.a,q.b-.04),true)
      })
    }catch(e){showError(e)}
  }
  $('spanTaste').onchange=changeTaste;
  $('spanWhy').onclick=explain;
  $('oneSpan').onclick=()=>{if(!reviewBusy&&!is())loadProfile(currentScope==='rough30'?'span30':'span20')};
  $('manySpans').onclick=()=>{if(!reviewBusy&&is())loadProfile(parent()==='span30'?'rough30':'rough20')};
  return {is,active,load,pick,entry,selected,marks,choose,setModes,listRanges,sourceClip,outgoing,detail,step,trim,shift,resize,toggleFree,rename,pin,board,local,narrow,rangeText,exact}
})();
