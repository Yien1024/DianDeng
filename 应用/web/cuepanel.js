'use strict';
const CuePanel=(()=>{
  function open(){
    if(activeJob)return;
    const mult=!!window.Multi?.active;
    const board=mult?Multi.board:null;
    const canInsert=mult||(!$('studio').hidden&&clip&&!reviewActive);
    const play=new Audio();play.volume=.65;play.preload='none';
    const end=()=>{play.pause();play.removeAttribute('src');play.load()};
    const listHTML=LocalCues.map((x,j)=>'<section class="cueEntry" data-ci="'+j+'"><button class="cuePlay" data-preview="'+j+'" title="试听 '+safe(x.name)+'" aria-label="试听 '+safe(x.name)+'">'+ic('play')+'</button>'+
      '<b>'+safe(x.name)+'</b><span class="cueWave" aria-hidden="true">'+x.heights.map(v=>'<i style="height:'+v+'px"></i>').join('')+'</span>'+
      '<button data-libcue="'+j+'" class="secondary">加入素材库</button>'+(canInsert?'<button class="cueUse" data-usecue="'+j+'">'+ic('plus')+'放到播放头</button>':'')+'</section>').join('');
    modal(titleBar('音效库','volume')+'<p class="cueNote">点击左侧试听，或把声音放到时间线。</p>'+listHTML+
       '<div class="cueBottom"><span>Kenney　/　CC0　·　已随软件提供，可离线使用</span><button data-close class="secondary">完成</button></div>','cueDialog',end);
    const clear=()=>{for(let el of list('.cueEntry'))el.classList.remove('hearing')};
    play.onended=clear;
    for(const b of list('[data-preview]'))b.onclick=async()=>{
      play.pause();clear();
      const x=LocalCues[+b.dataset.preview];
      play.src='sfx/'+encodeURIComponent(x.name)+'.wav';
      b.parentElement.classList.add('hearing');
      try{await play.play()}catch(e){clear();if(!$('dialog').hidden&&qOpen())toast('这段音效暂时无法播放')}
    };
    const qOpen=()=>$('modal').classList.contains('cueDialog');
    const insert=async(index,use)=>{
      if(activeJob||!LocalCues[index])return;
      const target=mult?Multi.pos:null,doc=project;
      hideModal();
      try{
        const info=await perform('assetCue',{cue:LocalCues[index].name},'添加短音效',LocalCues[index].name,'正在本机准备音效');
        if(info.errors?.length||!info.added?.length)throw Error(info.errors?.[0]?.message||'添加音效失败');
        Library.assign(info);
        if(use&&canInsert){
          if(mult&&Multi.active&&Multi.board===board){
            const m=Library.get(info.added[0]),q=board.track('a3');
            const len=Math.max(1,Math.round(m.duration*board.fps));
            const free=q?.kind==='audio'&&!q.lock&&!board.sorted('a3').some(x=>x.start<target+len&&board.end(x)>target);
            Multi.insert(info.added[0],target,free?'a3':null);
          }else if(!mult&&project===doc&&!window.Multi?.active&&!reviewActive)Library.insert(info.added[0]);
        }else toast('已加入素材库 · '+LocalCues[index].name)
      }catch(e){showError(e)}
    };
    for(const b of list('[data-libcue]'))b.onclick=()=>insert(+b.dataset.libcue,false);
    for(const b of list('[data-usecue]'))b.onclick=()=>insert(+b.dataset.usecue,true);
  }
  $('showCues').onclick=open;
  return {open};
})();
