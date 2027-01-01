'use strict';
(()=>{
  const $=id=>document.getElementById(id),v=$('player');
  const data=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob($('data').textContent),c=>c.charCodeAt(0))));
  const {chapters,lines,ref}=data,last=chapters.length-1,duration=chapters[last].end;
  const localKey=['diandeng','review',ref,chapters.map(x=>x.id).join('.')].join('/');
  const labels={keep:'想剪',skip:'跳过'},pad=n=>String(n).padStart(2,'0');
  const clock=(t,full=false)=>{
    const h=Math.floor(t/3600),m=Math.floor(t/60)%60,s=Math.max(0,Math.floor(t)%60);
    return (h||full?pad(h)+':':'')+pad(m)+':'+pad(s)
  };
  const put=(node,s)=>{if(node.textContent!==s)node.textContent=s};
  const element=(tag,s)=>{const node=document.createElement(tag);node.textContent=s;return node};
  const timeAt=c=>clock(c.origin+c.lamp,true);
  const flags=chapters.map(()=>''),ticks=[],searchable=chapters.map((c,i)=>
    [c.label,c.kind,timeAt(c),clock(c.origin,true),clock(c.at),pad(i+1),
      ...lines.filter(l=>l[1]>c.at&&l[0]<c.end).map(l=>l[2])].join(' ').toLowerCase());
  let active=0,mode='all',term='',shown=[],ready=false,cc=!!lines.length,raf=0,pending=0,manual=false,selectedURL='';
  let storageOK=true,interacted=false;
  try{
    const state=JSON.parse(localStorage.getItem(localKey)||'null');
    if(state?.flags?.length===flags.length){
      state.flags.forEach((flag,i)=>{if(flag==='keep'||flag==='skip')flags[i]=flag});
      if(Number.isInteger(state.at)&&chapters[state.at])active=state.at;
      if([1,1.25,1.5,1.75,2].includes(state.rate))$('rate').value=String(state.rate);
      $('auto').checked=state.auto!==false;cc=cc&&state.cc!==false
    }
  }catch{storageOK=false}
  pending=chapters[active].at;
  function save(){
    try{localStorage.setItem(localKey,JSON.stringify({flags,at:active,rate:+$('rate').value,auto:$('auto').checked,cc}))}
    catch{storageOK=false}
    if(!storageOK)put($('foot'),'浏览器未保存进度，关页前请先传回选段')
  }
  const status=()=>{
    const keep=flags.filter(x=>x==='keep').length,skip=flags.filter(x=>x==='skip').length;
    return {keep,skip,done:keep+skip}
  };
  const match=i=>(mode==='all'||mode==='todo'&&!flags[i]||mode===flags[i])&&(!term||searchable[i].includes(term));
  const setMode=(next,clear=false)=>{
    mode=next;
    if(clear){term='';$('find').value=''}
    for(const b of $('tabs').children)b.setAttribute('aria-pressed',String(b.dataset.mode===mode))
  };
  function showActive(scroll){
    const c=chapters[active];
    put($('number'),pad(active+1)+' / '+pad(chapters.length));
    put($('title'),c.label);$('title').title=c.label;
    const i=shown.indexOf(active);
    $('prev').disabled=i<=0;$('next').disabled=i<0||i+1>=shown.length;
    for(const k of ['keep','skip'])$(k).setAttribute('aria-pressed',String(flags[active]===k));
    $('reset').disabled=!flags[active]||i<0;
    $('keep').disabled=$('skip').disabled=!ready||i<0;
    for(const el of $('list').querySelectorAll('button')){
      const yes=+el.dataset.i===active;
      el.setAttribute('aria-current',String(yes));
      if(yes&&scroll)el.scrollIntoView({block:'nearest'})
    }
    ticks.forEach((el,j)=>el.setAttribute('aria-current',String(j===active)))
  }
  function list(scroll=false){
    const n=status(),frag=document.createDocumentFragment();
    put($('progress'),'已判断 '+n.done+' / '+chapters.length+'　想剪 '+n.keep);$('send').disabled=!n.done;
    shown=[];
    chapters.forEach((c,i)=>{
      ticks[i].className=flags[i];
      if(!match(i))return;
      shown.push(i);
      const el=element('button','');el.dataset.i=i;el.className=flags[i];el.title=c.label;
      el.append(element('span',pad(i+1)),element('small',timeAt(c)+'　·　'+clock(Math.round(c.end-c.at))),
                element('em',labels[flags[i]]||c.kind||'待看'),element('b',c.label));
      el.onclick=()=>go(i,!v.paused);frag.append(el)
    });
    put($('found'),shown.length+' 段');
    if(!shown.length)frag.append(element('p',term?'没有匹配的台词或章名。':mode==='todo'?'这一组都看完了。':'还没有这样的选段。'));
    const y=$('list').scrollTop;$('list').replaceChildren(frag);$('list').scrollTop=y;
    showActive(scroll)
  }
  function textAt(t){
    let lo=0,hi=lines.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(lines[mid][0]<=t)lo=mid+1;else hi=mid}
    for(let i=lo-1;i>=Math.max(0,lo-6);i--)if(lines[i][0]<=t&&t<lines[i][1])return lines[i][2];
    return ''
  }
  function display(t){
    const c=chapters[active];
    if(!manual)$('scrub').value=t;
    put($('elapsed'),clock(t));put($('origin'),'原片 '+clock(c.origin+Math.max(0,t-c.at),true));
    const s=cc?textAt(t):'';put($('cap'),s);$('cap').hidden=!s
  }
  function layout(){
    if(!v.videoWidth||!v.clientWidth)return;
    const height=Math.min(v.clientHeight,v.clientWidth*v.videoHeight/v.videoWidth);
    $('cap').style.bottom=((v.clientHeight-height)/2+height*.105)+'px';
    $('cap').style.fontSize=Math.min(54,Math.max(13,height*.054))+'px'
  }
  function play(){
    if(!ready)return;
    interacted=true;v.playbackRate=+$('rate').value;
    v.play().catch(()=>{if(!v.error)put($('hint'),'点击视频继续播放')})
  }
  function go(i,resume=false,at=chapters[i]?.at,scroll=true){
    if(!chapters[i])return;
    if(i!==active||Math.abs(pending-at)>.5)interacted=true;
    active=i;pending=Math.max(chapters[i].at,Math.min(at,chapters[i].end-.005));
    if(interacted)$('bigPlay').hidden=true;
    if(!resume)v.pause();
    if(!match(i)){setMode('all',true);list(scroll)}else showActive(scroll);
    display(pending);save();
    if(!ready)return;
    v.currentTime=pending;if(resume)play()
  }
  function toggle(){
    if(!ready)return;
    if(!v.paused){v.pause();return}
    if(v.ended||v.currentTime>=duration-.005)go(shown[0]??0,true);
    else if(v.currentTime>=chapters[active].end-.06&&shown.includes(active))go(shown[shown.indexOf(active)+1]??active,true);
    else play()
  }
  function decide(flag){
    if(!ready||!shown.includes(active))return;
    const i=shown.indexOf(active),next=shown[i+1],old=flags[active],running=!v.paused;
    flags[active]=old===flag?'':flag;save();list();
    if(flags[active]&&i>=0&&next!=null&&mode!=='keep'&&mode!=='skip')go(next,running);
    else if(!shown.includes(active)&&shown.length)go(shown[Math.min(Math.max(0,i),shown.length-1)]);
    else v.pause()
  }
  const atTime=t=>{const i=chapters.findIndex(c=>c.end>t+.00005);return i<0?last:i};
  function tick(){
    if(!ready||manual||v.seeking)return;
    const t=Math.min(duration,v.currentTime),index=atTime(t);
    if(index!==active){
      const n=shown.indexOf(active),next=n<0?undefined:shown[n+1];
      if(index>active&&!v.paused&&n>=0){
        if(!$('auto').checked||next===undefined){go(active,false,chapters[active].end-.045);return}
        if(next!==index){go(next,true);return}
      }
      active=index;showActive(true);save()
    }
    display(t)
  }
  function loop(){
    tick();
    if(!v.paused)raf=requestAnimationFrame(loop)
  }
  function transport(){
    $('bigPlay').hidden=!ready||!v.paused||interacted;$('play').setAttribute('aria-label',v.paused?'播放':'暂停');
    $('playShape').setAttribute('d',v.paused?'M6 3v18l14-9z':'M5 4h5v16H5zM14 4h5v16h-5z');
    cancelAnimationFrame(raf);if(!v.paused)loop()
  }
  function notice(text){
    ready=false;v.pause();$('notice').hidden=false;$('bigPlay').hidden=true;
    put($('noticeTitle'),text);put($('fileName'),data.video);
    for(const k of ['scrub','play','keep','skip','lamp'])$(k).disabled=true
  }
  v.onloadedmetadata=()=>{
    if(!Number.isFinite(v.duration)||Math.abs(v.duration-duration)>.35){
      notice('视频时长不匹配，请选择与审片页一起导出的 MP4');return
    }
    for(const k of ['scrub','play','keep','skip','lamp'])$(k).disabled=false;
    ready=true;$('notice').hidden=true;
    for(const t of Array.from(v.textTracks||[]))t.mode='disabled';
    go(active,false,pending);layout();transport()
  };
  v.onerror=()=>notice('请把配套视频和审片页放在同一个文件夹，或手动选择视频');
  v.onseeked=tick;v.onplaying=v.onpause=v.onended=transport;
  v.onclick=$('bigPlay').onclick=$('play').onclick=toggle;
  v.onloadeddata=()=>{layout();tick()};
  $('local').onchange=e=>{
    const file=e.target.files[0];e.target.value='';if(!file)return;
    if(selectedURL)URL.revokeObjectURL(selectedURL);
    selectedURL=URL.createObjectURL(file);v.src=selectedURL;v.load()
  };
  $('scrub').max=duration;
  $('scrub').onpointerdown=()=>{manual=true};
  $('scrub').oninput=e=>{
    const t=Math.min(duration-.005,+e.target.value);
    go(atTime(t),!v.paused,t,false)
  };
  $('scrub').onpointerup=$('scrub').onpointercancel=$('scrub').onchange=()=>{manual=false;tick();showActive(true)};
  const step=n=>{const i=shown.indexOf(active);if(i>=0&&shown[i+n]!=null)go(shown[i+n],!v.paused)};
  $('prev').onclick=()=>step(-1);$('next').onclick=()=>step(1);
  $('lamp').onclick=()=>go(active,!v.paused,chapters[active].at+chapters[active].lamp-1);
  $('rate').onchange=()=>{v.playbackRate=+$('rate').value;save()};
  $('auto').onchange=save;
  $('cc').disabled=!lines.length;$('cc').setAttribute('aria-pressed',String(cc));
  $('cc').onclick=()=>{cc=!cc;$('cc').setAttribute('aria-pressed',String(cc));save();display(v.currentTime)};
  $('mute').onclick=()=>{v.muted=!v.muted;put($('mute'),v.muted?'静音':'有声')};
  const full=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await $('stage').requestFullscreen()
    }catch{put($('hint'),'当前浏览器不支持全屏')}
  };
  $('full').onclick=full;
  window.addEventListener('resize',layout);
  document.addEventListener('fullscreenchange',layout);
  $('keep').onclick=()=>decide('keep');$('skip').onclick=()=>decide('skip');$('reset').onclick=()=>decide('');
  function filter(){
    v.pause();list();$('list').scrollTop=0;
    if(shown.length&&!shown.includes(active))go(shown[0])
  }
  $('find').oninput=e=>{term=e.target.value.trim().toLowerCase();filter()};
  for(const b of $('tabs').children)b.onclick=()=>{setMode(b.dataset.mode,true);filter()};
  chapters.forEach((c,i)=>{
    const btn=element('button','');
    btn.title=pad(i+1)+'　'+c.label+'　·　'+timeAt(c);
    btn.setAttribute('aria-label',btn.title);
    btn.style.width=((c.end-c.at)/duration*100)+'%';btn.onclick=()=>go(i,!v.paused);
    ticks.push(btn);$('ticks').append(btn)
  });
  function response(){
    const rows=[],parts=[];
    for(const [i,c] of chapters.entries()){
      const flag=flags[i];if(!flag)continue;
      rows.push(pad(i+1)+'　'+timeAt(c)+'　'+labels[flag]);
      parts.push((flag==='keep'?'K':'S')+c.id)
    }
    return ['点灯 · 速看选段',data.version+'/'+ref+'/'+parts.join(','),'','章节　原片时间　判断',...rows].join('\n')
  }
  $('send').onclick=()=>{
    v.pause();const n=status();
    put($('chosen'),'想剪 '+n.keep+' 段　·　跳过 '+n.skip+' 段　·　未判断 '+(chapters.length-n.done)+' 段');
    $('feedback').value=response();put($('copy'),'复制选段');$('share').showModal()
  };
  $('dismiss').onclick=()=>$('share').close();
  $('copy').onclick=async()=>{
    $('feedback').focus();$('feedback').select();
    try{await navigator.clipboard.writeText($('feedback').value);put($('copy'),'已复制')}
    catch{put($('copy'),'已选中，请复制')}
  };
  $('download').onclick=()=>{
    const file=new Blob(['\ufeff',$('feedback').value],{type:'text/plain;charset=utf-8'});
    const link=document.createElement('a');
    link.href=URL.createObjectURL(file);link.download='点灯_审片选段.txt';link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),10000)
  };
  document.addEventListener('keydown',e=>{
    if($('share').open||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.target.closest('select,input:not([type="range"]),textarea'))return;
    const action={Space:toggle,ArrowLeft:()=>step(-1),ArrowRight:()=>step(1),Digit1:()=>decide('keep'),Digit2:()=>decide('skip'),KeyF:full};
    if(action[e.code]){e.preventDefault();if(!e.repeat)action[e.code]()}
  });
  put($('total'),clock(Math.round(duration)));put($('summary'),chapters.length+' 章　·　'+clock(Math.round(duration)));
  list(true);display(pending);transport();save();
  if(!/^点灯_全场速看_[1-9]\d{0,2}章\.mp4$/.test(data.video)){notice('无效的审片文件名');return}
  v.src=encodeURIComponent(data.video);v.load()
})();
