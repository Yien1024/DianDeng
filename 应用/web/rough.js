'use strict';
// Keep decisions for old projects in their original keys. A different rough
// cut never borrows exclusions or in/out points from an unrelated candidate.
const Rough=(()=>{
  const multi=k=>k==='rough20'||k==='rough30'||k==='auto'&&!!project?.profiles?.tightAuto;
  const style=()=>state?.review?.roughStyle==='tight'?'tight':'story';
  function init(r){
    if(!r.roughStyle){
      const changed=['rough20','rough30','auto'].some(k=>r.added?.[k]?.length||
        r.excluded?.[k]?.length||Object.keys(r.adjust?.[k]||{}).length);
      r.roughStyle=changed||r.fineFrom&&multi(r.base)?'tight':'story'
    }
  }
  function storage(key=currentScope,s=style()){
    if(key==='fine10'&&multi(state.review.base)&&s==='story')return 'fine_'+storage(state.review.base,s);
    return multi(key)&&s==='story'?(key==='auto'?'storyAuto':key.replace('rough','story')):key
  }
  function profile(key,s=style()){
    const alias=multi(key)&&s==='tight'?(key==='auto'?'tightAuto':key.replace('rough','tight')):key;
    return project.profiles[alias]||project.profiles[key]
  }
  function lamps(q){
    const ids=new Set(q.members||[q.id]);
    return project.markers.filter(m=>ids.has(m.id)&&q.a<=m.t&&m.t<q.b)
      .map(m=>({...m,title:clipById(m.id)?.title||m.title})).sort((x,y)=>x.t-y.t)
  }
  function subtitles(q,c){
    if(!c)return c;
    const shared=state.review.transcript;
    const sources=(q.members||[]).filter(id=>id!==q.id).map(clipById).filter(Boolean).concat(c);
    const edits={...shared?.edits},timing={...shared?.timing};
    const extra=[];
    for(const src of sources){
      // A copy made on the way into precision is not a local correction.
      // New whole-replay corrections remain visible until that line is edited.
      for(const [field,dest] of [['edits',edits],['timing',timing]]){
        for(const [i,value] of Object.entries(src[field]||{})){
          if(JSON.stringify(src.inherited?.[field]?.[i])===JSON.stringify(value))continue;
          dest[i]=value
        }
      }
      for(const x of src.extra||[])if(x.a<q.b&&x.b>q.a&&!extra.some(v=>v.a===x.a&&v.b===x.b&&v.text===x.text))extra.push(x)
    }
    // A multi-hour transcript may have many corrections. Pass only cues
    // whose original or corrected timing touches this chapter.
    for(const i of new Set([...Object.keys(edits),...Object.keys(timing)])){
      if(![project.lines[i],timing[i]].some(r=>r&&r[0]<q.b&&r[1]>q.a)){
        delete edits[i];delete timing[i]
      }
    }
    return {...c,edits,timing,extra}
  }
  function outgoing(q){
    if(q.continuous)return FullSpan.outgoing(q);
    const c=FullSpan.sourceClip(q),names={};
    const members=lamps(q).map(m=>{names[m.id]=m.title;return m.id});
    return {...q,members,chapterNames:names,edits:c?.edits||{},timing:c?.timing||{},extra:c?.extra||[],starred:c?.starred}
  }
  function limits(q,key=currentScope){
    if(q.continuous){
      const p=FullSpan.entry(key),max=Math.min(p.hi-p.lo,p.target+120);
      return [Math.max(p.lo,q.b-max),Math.min(p.hi,q.a+max)]
    }
    let raw=profileItems(key).find(x=>x.id===q.id)||q;
    if(!multi(key))return [raw.a,raw.b];
    let a=Math.max(0,q.b-360),b=Math.min(project.meta.duration,q.a+360);
    const adjusted=state.review.adjust?.[storage(key)]||{};
    for(const other of profileItems(key)){
      if(other.id===q.id)continue;
      const r=adjusted[other.id]||other;
      // Reserve neighbours' suggested ranges as well, so Reset never overlaps.
      if(other.b<=raw.a+.0001)a=Math.max(a,other.b,r.b);
      if(other.a>=raw.b-.0001)b=Math.min(b,other.a,r.a)
    }
    return [a,b]
  }
  function constrain(q,side,t){
    let [lo,hi]=limits(q);
    // Keep the primary lamp inside a multi-clip range. A continuous selection
    // has no mandatory lamp and can be slid to any position in its parent.
    if(side==='a')hi=Math.min(hi,q.b-.5,q.continuous?Infinity:q.t);
    else lo=Math.max(lo,q.a+.5,q.continuous?0:q.t+.001);
    return round(clamp(t,lo,hi))
  }
  function change(side,time,preview=false){
    const q=reelSelected;
    if(!q||reviewBusy||!reviewActive)return;
    const t=constrain(q,side,time);
    if(Math.abs(t-time)>.002){
      if(!preview){toast(q.continuous?'请在可用范围内调整，最多可比目标多留 2 分钟':'请保留主看点，避开相邻片段，每段最长 6 分钟');return}
      toast('已对齐到这一侧的可用边界')
    }
    if(q.continuous){FullSpan.resize(side,t,preview);return}
    trimReview(side,t,preview)
  }
  function styleUI(s){
    $('roughStyles').hidden=!multi(currentScope);
    for(const btn of list('#roughStyles button')){
      btn.classList.toggle('selected',btn.dataset.rough===s);
      btn.setAttribute('aria-pressed',String(btn.dataset.rough===s))
    }
  }
  function detail(q){
    const can=multi(currentScope)||q.continuous;
    styleUI(style());
    $('roomControls').hidden=!can;
    $('roomMarks').hidden=true;
    if(!can&&currentScope!=='received')return;
    const [a,b]=limits(q);
    $('moreHead').disabled=q.a-a<.001;
    $('moreTail').disabled=b-q.b<.001;
    $('moreHead').title='向前多留最多 5 秒，点击后检查新入点';
    $('moreTail').title='向后多留最多 5 秒，点击后检查新出点';
    const mode=$('resizeMode');
    if(q.continuous){
      mode.textContent=q.free?'自由调整':'定长平移';
      mode.title=q.free?'切换为定长平移，恢复所选档位的片长':'单独调整入点或出点，也可以直接拖两侧边缘';
      mode.classList.toggle('selected',!!q.free);
      mode.setAttribute('aria-pressed',String(!!q.free));
      return
    }
    mode.textContent='定位本段';mode.title='放大这段的原片时间轴，拖动两侧边缘调整';
    mode.classList.remove('selected');mode.removeAttribute('aria-pressed');
    const marks=lamps(q);
    if(marks.length>1){
      $('roomMarks').hidden=false;
      $('roomMarks').innerHTML='<span>段内看点</span>'+marks.map((m,i)=>
        '<button data-point="'+i+'" title="'+safe(m.title)+'">'+clock(m.t,true)+'</button>').join('');
      for(const b of list('#roomMarks button'))b.onclick=()=>{
        const m=marks[Number(b.dataset.point)];
        seekReel(Math.max(q.a,m.t-2),false)
      }
    }
    if(currentScope==='received')return;
    $('scopeDetail').textContent=budgetBlocked()?'交接总长上限 90 分钟，请缩短范围或减少勾选。':overBudget()?'手动加长了 '+durText(chapterLength-project.profiles[currentScope].target)+'，导出将保留你的调整。':
      (currentScope==='auto'?'本机按表现选段，不设总长。':style()==='story'?'保留铺垫、停顿和反应。':'短段串看，优先保留看点。')+'可拖两端或用 I / O 调整。';
    $('reelTip').textContent=sequenceMode?'按章节串看，点「定位本段」回原片调头尾':'拖选中段两端调头尾，双击进入精切'
  }
  function handle(hit,event){
    if(!reelSelected||!rangeAxis||sequenceMode||reviewBusy||!multi(currentScope)&&!FullSpan.active())return '';
    const lane=$('rangeLabels').children[1].getBoundingClientRect();
    if(event.clientY<lane.top||event.clientY>=lane.bottom)return '';
    const q=reelSelected;
    const dx=t=>Math.abs(hit.x-(t-rangeAxis.lo)*hit.rect.width/rangeAxis.span);
    let left=dx(q.a),right=dx(q.b);
    if(Math.min(left,right)>Math.min(7,Math.max(3,(q.b-q.a)*hit.rect.width/rangeAxis.span*.3)))return '';
    return left<right?'a':'b'
  }
  for(const btn of list('#roughStyles button'))btn.onclick=()=>{
    if(reviewBusy||!multi(currentScope)||btn.dataset.rough===style())return;
    if(!profile(currentScope,btn.dataset.rough)?.items.length){toast('本档暂时没有该类候选');return}
    state.review.roughStyle=btn.dataset.rough;
    chosenOnly=false;sequenceMode=false;
    loadProfile(currentScope,reelSelected?.id)
  };
  $('moreHead').onclick=()=>change('a',reelSelected.a-5,true);
  $('moreTail').onclick=()=>change('b',reelSelected.b+5,true);
  $('resizeMode').onclick=()=>{
    if(FullSpan.active()){FullSpan.toggleFree();return}
    if(sequenceMode)setSequence(false);
    $('reelFind').click()
  };
  return {init,multi,style,storage,profile,lamps,subtitles,outgoing,limits,constrain,change,detail,handle}
})();
