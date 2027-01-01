'use strict';
const Scan=(()=>{
  const possible=()=>!!(project?.meta&&state&&$('home').hidden&&!window.Multi?.active);
  function open(filter='plan'){
    if(!possible()||activeJob)return;
    if(!available){toast('请先重新连接原片。',true);return}
    if(reviewBusy){toast('正在准备回放，请稍等');return}
    hideMenus();pauseMedia();
    const src=project,key=currentKey(),rev=state.review??={};
    const d=DigestCore.build(src,rev),deck=ScanCore.build(src,d,rev);
    if(d.duration<.5){toast('回放太短，无法预览。');return}
    const resumeReel=suspendReelIO();
    const {plan,seconds}=deck;
    const book=rev.scan??={},finder=ScanFind.index(src,deck);
    const rows=deck.rows.concat(finder.recover(book.found));
    let chart,hits=[],refresh=0,limit=80,prior=null;
    const flags=book.flags??={},titles=book.titles??={};
    const name=x=>ScanCore.label(x,src,state.clips,titles);
    const status=x=>flags[x.id]||'';
    const time=x=>clock(x.t,true);
    const wants=()=>rows.filter(x=>flags[x.id]==='keep').sort((a,b)=>a.t-b.t);
    const summary=deck.count===d.all.length?'全场 '+d.all.length+' 处看点':d.all.length+' 处候选中选播 '+deck.count+' 处';
    const badges={keep:'想剪',skip:'跳过',seen:'看过'};
    let route='plan',term='',now=null,shown=[],buffer=null,token=0,pending=null,nextRead=null,closed=false;
    let moving=false,playing=false,range=null,ready=false,frame=0,manual=false,autoJump=false;
    const invalidate=()=>{
      if(pending)cancel(pending.reqId);pending=null;
      if(nextRead)cancel(nextRead.p.reqId);nextRead=null;
    };
    const leave=()=>{
      closed=true;token++;invalidate();cancelAnimationFrame(frame);clearTimeout(refresh);chart?.close();resumeReel();
      document.removeEventListener('keydown',keys,true)
    };
    const count=plan.length;
    const ticks=()=>rows.map((x,i)=>'<button data-sc-tick="'+i+'" title="'+safe(time(x)+'　'+name(x))+'" style="left:'+(x.t/d.duration*100)+'%"></button>').join('');
    modal('<div class="scHead">'+ic('lamp')+'<b>全场速看</b><span>原片 '+clock(d.duration,true)+'</span>'+ic('right')+
      '<strong>'+clock(Math.round(seconds))+'</strong><span>'+summary+' · '+count+' 段</span><div class="grow"></div><span id="scCount"></span>'+
      '<button id="scClose" class="iconbtn small" data-close aria-label="关闭">'+ic('x')+'</button></div>'+
      '<div class="scLine"><span>00:00</span><div id="scMap">'+ticks()+'</div><span>'+clock(d.duration,true)+'</span>'+
      '<div id="scLegend"></div><div id="scChartBox"><canvas id="scChart" aria-label="全场线索，点击补看。也可以在找梗里输入时间码"></canvas><i id="scCursor" hidden></i><span id="scHover" hidden></span></div><div id="scScale"></div></div>'+
      '<div class="scBody"><aside><div id="scFilters">'+[['plan','速看'],['todo','待看'],['keep','想剪'],['skip','跳过'],['all','全部'],['find','找梗']].map(([k,v])=>'<button data-sc-filter="'+k+'">'+v+'</button>').join('')+
      '</div><div class="scFind">'+ic('search')+'<input id="scSearch" maxlength="70" type="search" placeholder="找话题、台词、原片时间" aria-label="搜索当前列表"><small id="scFound"></small></div>'+
      '<div id="scFinderInfo" hidden><div><b id="scScope"></b><label><input type="checkbox" id="scOutside">只看速看外</label></div><span id="scHint"></span></div>'+
      '<div id="scList"></div><button id="scGlobal" type="button" title="在整场原片找遗漏的内容　Ctrl+K">全场找梗　Ctrl+K</button></aside><section id="scMonitor">'+
      '<div class="scMeta"><span id="scTag"></span><button id="scTitle" title="修改速看章节名"></button><div class="grow"></div><button id="scListen" title="从命中时间前两秒开始播放" hidden>听这一句</button><button id="scSource">'+ic('film')+'回到原片</button></div>'+
      '<div id="scView"><video id="scVideo" playsinline preload="auto"></video><div id="scCaption" hidden></div><div id="scBusy">准备画面…</div></div>'+
      '<div id="scQuote"></div><div class="scTransport"><button class="iconbtn" id="scPrev" title="上一段　←">'+ic('left')+'</button>'+
      '<button class="iconbtn" id="scPlay" title="播放或暂停　空格">'+ic('play')+'</button><button class="iconbtn" id="scNext" title="下一段　→">'+ic('right')+'</button>'+
      '<time id="scTC"></time><div id="scSeek"><i id="scLamp"></i><input id="scPosition" aria-label="当前片段进度" type="range" min="0" step=".01" value="0"></div>'+
      '<time id="scEnd"></time><select id="scSpeed" title="播放速度" aria-label="播放速度">'+[1,1.25,1.5,1.75,2].map(r=>'<option value="'+r+'">'+r+'×</option>').join('')+'</select>'+
      '<button id="scCC" title="显示或隐藏字幕">CC</button></div>'+
      '<div class="scActions"><button class="secondary" id="scExtend" title="多看前后各 15 秒，只改变本次预览">多看前后</button>'+
      '<label><input id="scAuto" type="checkbox" checked>连播</label><div class="grow"></div>'+
      '<button class="flat" id="scReset" title="撤回当前判断，放回待看">重置</button><button id="scSkip" class="secondary">跳过 <kbd>2</kbd></button>'+
      '<button id="scKeep" class="secondary">'+ic('star')+'想剪 <kbd>1</kbd></button></div>'+
      '</section></div><footer class="scFoot"><span id="scNote"></span><div class="grow"></div>'+
      '<button id="scReceive" class="secondary">接收选段</button><button id="scOut" class="secondary">'+ic('send')+'导出速看</button><button id="scBoard" class="primary">想剪的片段进多轨</button></footer>','scanDialog',leave);
    const v=$('scVideo'),listEl=$('scList'),load=$('scBusy'),scrub=$('scPosition'),sub=$('scCaption');
    v.muted=muted;
    chart=scanChart(finder.graph,d.duration,clock,t=>findAt(t));
    $('scCC').setAttribute('aria-pressed',String(book.cc!==false));$('scCC').disabled=!d.total;
    $('scSpeed').value=String([1,1.25,1.5,1.75,2].includes(book.speed)?book.speed:1);
    $('scAuto').checked=book.auto!==false;
    const tip=text=>{load.textContent=text;load.hidden=!text};
    const announce=()=>{
      const keep=wants().length,watched=plan.filter(x=>status(x)).length;
      $('scCount').textContent='速看进度 '+watched+' / '+count+'　·　想剪 '+keep;
      $('scBoard').disabled=!keep;
      $('scBoard').textContent='想剪 '+keep+' 段进多轨';
      $('scOut').disabled=!count&&!keep;
      $('scNote').textContent=route==='find'?'补看不会改动速看或初剪。按 1 加入想剪，按 2 跳过。':keep?'进多轨会补回上下文，原初剪保持不变。':'按 1 标记想剪，按 2 跳过。点击上方线索图可以补看。';
      for(const el of list('[data-sc-tick]')){
        const x=rows[+el.dataset.scTick];
        el.className=(x===now?'here ':'')+(status(x)||'')+(x.planned?'':' extra')
      }
      for(const id of ['scKeep','scSkip','scExtend','scSource','scPlay','scTitle'])$(id).disabled=!now;
      $('scKeep').setAttribute('aria-pressed',String(!!now&&status(now)==='keep'));
      $('scSkip').setAttribute('aria-pressed',String(!!now&&status(now)==='skip'));
      $('scReset').disabled=!now||!status(now)
    };
    function repaint(scroll=false){
      for(const f of list('[data-sc-filter]'))f.setAttribute('aria-pressed',String(route===f.dataset.scFilter));
      const finding=route==='find';
      $('scFinderInfo').hidden=!finding;$('scGlobal').hidden=finding;
      $('scSearch').placeholder=finding?'台词、近音词或时间码':'找话题、台词、原片时间';
      $('scSearch').setAttribute('aria-label',finding?'搜索全场字幕或原片时间':'搜索当前列表');
      $('scGlobal').textContent=term?'在全场继续找　Ctrl+K':'全场找梗　Ctrl+K';
      if(finding){paintHits(scroll);announce();return}
      shown=rows.slice().sort((x,y)=>x.t-y.t).filter(x=>(route==='all'||route==='plan'&&x.planned||route==='todo'&&!status(x)||route===status(x))&&
        (!term||[name(x),x.title,x.reply,x.why,time(x),...x.captions.map(c=>c.s)].join(' ').toLowerCase().includes(term)));
      $('scFound').textContent=shown.length+' 段';
      const keepY=listEl.scrollTop;
      listEl.innerHTML=shown.map(x=>{
        const f=status(x);
        return '<button data-sc-row="'+rows.indexOf(x)+'" aria-pressed="'+(x===now)+'" title="'+safe(name(x))+'">'+
          '<span class="scThumb">'+(x.picture?'<img alt="" loading="lazy" src="'+media(x.picture)+'">':ic('movie'))+'<small>'+clock(x.b-x.a)+'</small></span>'+
          '<span class="scLabel"><span><time>'+time(x)+'</time><em class="'+(f||'')+'">'+safe(badges[f]||(x.recommended?'推荐':x.planned?x.why:'备选'))+'</em></span>'+
          '<b>'+safe(name(x))+'</b></span></button>'
      }).join('')||'<div class="scEmpty">'+(term?'本组没有匹配的内容。':route==='keep'?'边看边按 1，把想剪的内容留在这里。':route==='skip'?'还没有跳过的看点。':'本组已看完。')+'</div>';
      listEl.scrollTop=keepY;
      if(scroll)listEl.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest'});
      announce()
    }
    function setPlaying(value){
      playing=value;$('scPlay').innerHTML=ic(value?'pause':'play');
      $('scPlay').setAttribute('aria-label',value?'暂停':'播放')
    }
    function pause(){
      v.pause();setPlaying(false);cancelAnimationFrame(frame)
    }
    function relative(t){return clamp(t-buffer.a,0,Math.max(0,(v.duration||buffer.b-buffer.a)-.023))}
    function tick(){
      if(closed||!now||!buffer)return;
      const t=clamp(buffer.a+v.currentTime,range.a,range.b);
      const line=book.cc!==false&&range.captions.find(c=>c.a<=t*1000&&t*1000<c.b);
      if(line&&sub.textContent!==line.s)sub.textContent=line.s;
      sub.hidden=!line;
      if(!manual)scrub.value=t-range.a;
      $('scTC').textContent=clock(t,true);
      if(playing&&ready&&!v.seeking&&!manual&&t>=range.b-.035){finish();return}
      if(playing&&range.b-t<12&&$('scAuto').checked&&!nextRead)prefetch();
      if(playing){cancelAnimationFrame(frame);frame=requestAnimationFrame(tick)}
    }
    function neighbour(delta){
      let i=shown.indexOf(now);
      if(i>=0)return shown[i+delta];
      return delta>0?shown.find(x=>!now||x.t>now.t):shown.filter(x=>!now||x.t<now.t).at(-1)
    }
    function prefetch(){
      const x=neighbour(1);if(!x)return;
      const p=request('read',{key,a:x.a,b:x.b,windowed:true,compatible:false});
      nextRead={x,p};p.catch(()=>{if(nextRead?.p===p)nextRead=null})
    }
    function setFlag(choice){
      if(!now)return;
      if(now.found&&choice==='seen'&&!rows.includes(now))return;
      if(choice&&!pin(now))return;
      if(choice)flags[now.id]=choice;else delete flags[now.id];
      if(!choice&&now.found&&rows.includes(now)&&!titles[now.id]){
        rows.splice(rows.indexOf(now),1);savePins()
      }
      markChanged()
    }
    function finish(){
      if(!now||!ready||moving||closed)return;
      const next=neighbour(1);
      pause();
      if(!status(now))setFlag('seen');
      if(next&&$('scAuto').checked)select(next,true);
      else{
        repaint(true);tip(next?'看完这一段，按 → 继续':'本组已看完');
        if(!next&&!plan.some(x=>!status(x))&&route==='plan'){book.cursor='';markChanged()}
      }
    }
    function play(){
      if(!now||closed)return;
      if(!ready){
        if(moving){autoJump=!autoJump;setPlaying(autoJump)}
        else select(now,true);
        return
      }
      if(!buffer)return;
      if(v.ended||buffer.a+v.currentTime>=range.b-.08)v.currentTime=relative(range.a);
      tip('');v.playbackRate=+$('scSpeed').value;
      setPlaying(true);cancelAnimationFrame(frame);frame=requestAnimationFrame(tick);
      const stamp=token;
      v.play().catch(e=>{if(!closed&&stamp===token&&e.name!=='AbortError'){pause();tip('点击画面继续播放')}})
    }
    function toggle(){if(moving||!playing)play();else pause()}
    async function select(x,go=false,extended=false,compat=false){
      if(!x||closed)return;
      $('scListen').disabled=true;
      const stamp=++token;
      const ahead=!extended&&!compat&&nextRead?.x===x?nextRead.p:null;
      if(ahead)nextRead=null;
      invalidate();pause();manual=false;now=x;buffer=null;
      ready=false;moving=true;autoJump=go;setPlaying(go);sub.hidden=true;
      const a=extended?Math.max(0,x.a-15):x.a,b=extended?Math.min(d.duration,x.b+15):x.b;
      const match=route==='find'?hits.find(hit=>hit.row===x):null;
      const pivot=match?.t??x.t;
      range={a,b,pivot,captions:extended?deck.lines.filter(c=>c.b>a*1000&&c.a<b*1000):x.captions};
      $('scExtend').textContent=extended?'回到速看':'多看前后';
      $('scTitle').textContent=name(x);$('scTitle').title=name(x)+'　·　点击改名';
      $('scTag').textContent=x.why||'看点';
      $('scQuote').textContent=x.hasText?[x.title,x.reply].filter(Boolean).map(t=>'「'+t+'」').join('  '):x.signals.join(' · ')||'按画面和声音判断';
      $('scListen').hidden=!match;$('scListen').textContent=match?.parts?'听这一句':'看这里';
      if(match?.parts){
        const surround=[match.prev?safe(match.prev.slice(-24)):'',emphasis(match),match.next?safe(match.next.slice(0,24)):''];
        $('scQuote').innerHTML=surround.filter(Boolean).join('<span class="scSep"> · </span>')
      }
      $('scQuote').title=$('scQuote').textContent;
      $('scTC').textContent=clock(a,true);$('scEnd').textContent=clock(b,true);
      scrub.max=b-a;scrub.value=0;scrub.disabled=false;$('scLamp').hidden=false;
      $('scLamp').style.left=clamp((pivot-a)/(b-a)*100,0,100)+'%';
      $('scLamp').title=(match?'命中 ':'看点 ')+clock(pivot,true);
      chart.at(pivot);
      if(route!=='find'&&book.cursor!==x.id){book.cursor=x.id;markChanged()}
      tip('正在读取原片…');repaint(true);
      const fail=()=>{
        if(closed||stamp!==token)return;
        if(!compat){select(x,autoJump,extended,true);return}
        pause();ready=moving=false;tip('画面读取失败，点击重试或切到下一段')
      };
      try{
        pending=ahead||request('read',{key,a,b,windowed:true,compatible:compat});
        const file=await pending;
        if(closed||stamp!==token)return;
        buffer=file;pending=null;
        const enter=()=>{
          if(closed||stamp!==token||!buffer)return;
          const begin=()=>{
            if(closed||stamp!==token||!moving)return;
            ready=true;moving=false;$('scListen').disabled=false;tip('');tick();
            if(autoJump)play()
          };
          v.onseeked=()=>{v.onseeked=null;begin()};
          const pos=relative(a);
          if(Math.abs(v.currentTime-pos)<.005&&v.readyState>=2)begin();
          else v.currentTime=pos
        };
        v.onerror=fail;
        v.onloadeddata=()=>{v.onloadeddata=null;enter()};
        if(v.src===media(file.file)&&v.readyState>=2){v.onloadeddata=null;enter()}
        else{v.src=media(file.file);v.load()}
      }catch(e){
        if(closed||stamp!==token||e.cancel)return;
        if(ahead&&!compat){select(x,autoJump,extended);return}
        pause();moving=false;tip(e.message||'读取失败，点击重试')
      }
    }
    function step(delta){
      const next=neighbour(delta);
      if(next)select(next,playing);else toast(delta>0?'已经是最后一段':'已经是第一段')
    }
    function decide(flag){
      if(!now||refresh)return;
      const next=neighbour(1),go=playing;
      if(flag&&flag===status(now)){setFlag('');repaint(true);return}
      setFlag(flag);
      if(flag&&next&&route!=='keep'&&route!=='skip')select(next,go);
      else{pause();autoJump=false;repaint(true)}
    }
    function keys(e){
      if(!closed&&!e.isComposing&&e.ctrlKey&&!e.shiftKey&&!e.altKey&&e.code==='KeyK'){
        e.preventDefault();e.stopImmediatePropagation();enterFind();return
      }
      if(closed||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.target.closest('select,textarea,input:not([type="range"])'))return;
      const acts={Space:toggle,ArrowLeft:()=>step(-1),ArrowRight:()=>step(1),Digit1:()=>decide('keep'),Digit2:()=>decide('skip')};
      if(acts[e.code]){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)acts[e.code]()}
    }
    document.addEventListener('keydown',keys,true);
    v.onclick=$('scPlay').onclick=toggle;v.onended=finish;
    load.onclick=toggle;
    $('scPrev').onclick=()=>step(-1);$('scNext').onclick=()=>step(1);
    $('scKeep').onclick=()=>decide('keep');$('scSkip').onclick=()=>decide('skip');$('scReset').onclick=()=>decide('');
    $('scAuto').onchange=e=>{book.auto=e.target.checked;markChanged()};
    $('scCC').onclick=()=>{
      book.cc=book.cc===false;$('scCC').setAttribute('aria-pressed',String(book.cc));
      markChanged();if(!playing)tick()
    };
    $('scSpeed').onchange=e=>{v.playbackRate=book.speed=+e.target.value;markChanged()};
    $('scExtend').onclick=()=>{if(now)select(now,playing,range.a===now.a&&range.b===now.b)};
    $('scTitle').onclick=()=>{
      if(!now||$('scTitle').querySelector('input'))return;
      const before=name(now),x=now;pause();autoJump=false;
      const edit=document.createElement('input');edit.maxLength=42;edit.value=before;
      $('scTitle').replaceChildren(edit);edit.select();
      const done=save=>{
        if(closed||now!==x||!edit.isConnected)return;
        edit.onblur=null;
        if(save){
          const value=edit.value.trim();
          if(value){if(pin(x))titles[x.id]=value}else delete titles[x.id];
          markChanged();repaint()
        }
        $('scTitle').textContent=name(x);$('scTitle').title=name(x)+'　·　点击改名'
      };
      edit.onkeydown=e=>{if(!e.isComposing&&['Escape','Enter'].includes(e.key)){e.stopPropagation();e.preventDefault();done(e.key==='Enter')}};
      edit.onblur=()=>done(true)
    };
    scrub.onpointerdown=()=>{manual=true};
    scrub.onpointerup=scrub.onpointercancel=scrub.onchange=()=>{manual=false};
    scrub.oninput=()=>{
      if(buffer&&ready){
        v.currentTime=relative(Math.min(range.b-.035,range.a+Number(scrub.value)));
        tip('');if(!playing)tick()
      }
    };
    function hear(go=false){
      if(!buffer||!ready)return;
      v.currentTime=relative(Math.max(range.a,range.pivot-(go?2:1)));tip('');
      if(go)play();else if(!playing)tick()
    }
    $('scListen').onclick=()=>hear(true);
    $('scLamp').onclick=()=>hear();
    function emphasis(hit){
      if(!hit.parts)return safe(hit.quote);
      const [left,target,right]=hit.parts;
      return (left.length>23?'…':'')+safe(left.slice(-23))+'<mark>'+safe(target)+'</mark>'+safe(right.slice(0,38))+(right.length>38?'…':'')
    }
    function savePins(){
      book.found=rows.filter(x=>x.found).map(x=>Math.round(x.t*1000));
      $('scMap').innerHTML=ticks()
    }
    function pin(x){
      if(!x?.found||rows.includes(x))return true;
      if(rows.some(r=>r.id===x.id))return true;
      if((book.found||[]).length>=850){toast('补看标记已满，请先重置一些判断。',true);return false}
      rows.push(x);savePins();return true
    }
    function paintHits(scroll){
      const q=term.trim(),outside=$('scOutside').checked;
      const count=deck.lines.length;
      $('scFound').textContent=hits.length+' 段';
      $('scScope').textContent=q?'全场 '+count+' 条字幕':'可能漏看的地方';
      $('scHint').textContent=q?(ScanFind.timecode(q)!=null?'按原片时间定位，点击上方图表也可以跳转。':
        count?'用 | 同时搜几个词，如 上舰|上剑。相近命中合并。':'本场没有字幕。请输入时间码，例如 01:05:20。'):
        '取自速看外的'+(finder.graph.messages?'弹幕、':'')+'声画变化。也可以直接搜台词或时间。';
      $('scOutside').disabled=!q;
      if(!q&&!finder.graph.tracks.length)$('scHint').textContent='可直接输入台词或时间码，例如 01:05:20。';
      const position=listEl.scrollTop;
      const current=shown.indexOf(now);
      if(scroll&&current>=limit)limit=Math.ceil((current+1)/80)*80;
      listEl.innerHTML=hits.slice(0,limit).map((hit,i)=>{
        const {row:x,t,quote,reason}=hit;
        const next=hit.next||hit.prev;
        const flag=status(x),label=flag?badges[flag]:x.planned?'速看内':x.found?'速看外':'备选';
        return '<button data-sc-hit="'+i+'" aria-pressed="'+(x===now)+'" title="'+safe(quote)+'">'+
          '<span class="scLabel"><span><time>'+clock(t,true)+'</time><small>'+safe(reason)+'</small>'+
          '<em class="'+(flag||'')+'">'+label+'</em></span><b>'+emphasis(hit)+'</b>'+
          (next?'<span class="scReply">'+(hit.next?'接着　':'前句　')+safe(next)+'</span>':'')+'</span></button>'
      }).join('')+(hits.length>limit?'<button id="scMore">显示更多　'+limit+' / '+hits.length+'</button>':'')||
        '<div class="scEmpty">'+(!q?'没有发现明显的遗漏。点击上方图表，或输入台词、原片时间。':
          ScanFind.timecode(q)>=d.duration?'时间超出当前原片。':outside?'速看外没有匹配。取消勾选可搜索整场。':!count?'没有可搜索的字幕，请按时间定位。':'没找到相关台词。可试试更短的词或同音字。')+'</div>';
      listEl.scrollTop=position;
      if(scroll)listEl.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest'})
    }
    function stopPreview(){
      token++;invalidate();pause();now=null;range=buffer=null;ready=moving=autoJump=false;
      v.onloadeddata=v.onseeked=v.onerror=null;v.removeAttribute('src');v.load();
      sub.hidden=true;$('scListen').hidden=true;$('scCursor').hidden=true;$('scLamp').hidden=true;
      for(const id of ['scQuote','scTag','scTC','scEnd'])$(id).textContent='';
      $('scTitle').textContent='全场找梗';scrub.value=0;scrub.disabled=true;
      tip('点击图表补看，或搜索原片台词和时间码')
    }
    function rebuildHits(){
      clearTimeout(refresh);refresh=0;
      if(closed||route!=='find')return;
      limit=80;listEl.scrollTop=0;
      hits=term?finder.search(term,rows,$('scOutside').checked):finder.overlooked(rows);
      shown=hits.map(x=>x.row);
      if(shown.length)select(shown[0]);
      else{stopPreview();repaint()}
    }
    function enterFind(){
      if(route!=='find'){prior=now;route='find';$('scOutside').checked=false;rebuildHits()}
      $('scSearch').focus();$('scSearch').select()
    }
    function findAt(t){
      if(route!=='find')prior=now;
      route='find';$('scOutside').checked=false;
      $('scSearch').value=term=clock(Math.floor(t),true);rebuildHits();
      $('scSearch').blur()
    }
    listEl.onclick=e=>{
      const row=e.target.closest('[data-sc-row]'),result=e.target.closest('[data-sc-hit]');
      if(row)select(rows[+row.dataset.scRow],playing);
      if(result){$('scSearch').blur();select(shown[+result.dataset.scHit],playing)}
      if(e.target.id==='scMore'){limit+=80;paintHits(false)}
    };
    $('scMap').onclick=e=>{
      const tick=e.target.closest('[data-sc-tick]');if(!tick)return;
      const x=rows[+tick.dataset.scTick];
      if(route==='find'||!shown.includes(x)){clearTimeout(refresh);refresh=0;route=x.planned?'plan':'all';$('scSearch').value=term=''}
      select(x,playing)
    };
    function changeFilter(){
      pause();autoJump=false;repaint();listEl.scrollTop=0;
      if(shown.length&&!shown.includes(now))select(shown.includes(prior)?prior:shown[0]);
      else if(now&&shown.includes(now))listEl.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest'});
      prior=null
    }
    for(const f of list('[data-sc-filter]'))f.onclick=()=>{
      if(f.dataset.scFilter==='find'){enterFind();return}
      clearTimeout(refresh);refresh=0;
      if(route==='find'&&f.dataset.scFilter==='plan'&&prior&&plan.includes(prior))now=null;
      route=f.dataset.scFilter;$('scSearch').value=term='';changeFilter()
    };
    $('scGlobal').onclick=enterFind;
    $('scOutside').onchange=rebuildHits;
    $('scSearch').oninput=e=>{
      term=e.target.value.trim().toLowerCase();
      if(route!=='find'){changeFilter();return}
      clearTimeout(refresh);refresh=0;
      if(e.isComposing)return;
      stopPreview();hits=shown=[];listEl.replaceChildren();announce();
      $('scFound').textContent='查找中';
      refresh=setTimeout(rebuildHits,200)
    };
    $('scSearch').onkeydown=e=>{
      if(e.isComposing||e.code!=='Enter'||route!=='find')return;
      e.preventDefault();if(refresh)rebuildHits();e.target.blur()
    };
    $('scSource').onclick=async()=>{
      if(!now)return;
      const target=ready?clamp(buffer.a+v.currentTime,range.a,range.b):now.t;
      hideModal();
      if(!reviewActive)openReview(src.profiles.span20?'span20':undefined);
      for(let i=0;i<180&&reviewBusy;i++)await sleepUi(50);
      if(src!==project||!reviewActive||reviewBusy||!$('dialog').hidden)return;
      if(sequenceMode)setSequence(false);
      $('rangeZoom').value=0;rangeCenter=null;
      const containing=reviewRows.find(q=>q.a<=target&&target<q.b);
      if(containing)selectReview(containing.id,{at:target,save:false});else seekReel(target);
      drawReview();toast('已回到原片 '+clock(target,true))
    };
    $('scReceive').onclick=()=>{
      pause();hideModal();
      modal(titleBar('接收选段','lamp')+
        '<p>把离线审片页里「传回选段」的文字粘贴到这里。确认后只更新判断，保留原初剪和时间线。</p>'+
        '<textarea id="scPaste" maxlength="20000" placeholder="粘贴审片结果，或复制文本文件里的全部内容" aria-label="审片结果"></textarea>'+
        '<div id="scIncoming" aria-live="polite"></div><div id="scIncomingList"></div>'+
        '<label class="scBox" id="scReplaceBox" hidden><input id="scReplace" type="checkbox">冲突时采用对方的判断</label>'+
        '<div class="actions"><button id="scReturn" class="secondary">返回速看</button><div class="grow"></div><button id="scApply" class="primary" disabled>确认合并</button></div>','scConfirm');
      const field=$('scPaste'),result=$('scIncoming'),box=$('scReplaceBox'),replace=$('scReplace'),preview=$('scIncomingList'),apply=$('scApply');
      function verify(){
        preview.replaceChildren();box.hidden=true;apply.disabled=true;apply.textContent='确认合并';
        const text=field.value.trim();
        if(!text){result.textContent='粘贴后可以先核对章名与原片时间。';return []}
        let incoming;
        try{incoming=ScanCore.feedback(text,src.reviewRef,rows,flags)}
        catch(e){result.textContent=e.message;return []}
        const conflicts=incoming.filter(x=>x.conflict).length;
        const chosen=incoming.filter(x=>x.flag==='keep').length;
        const list=incoming.filter(x=>x.prev!==x.flag&&(!x.conflict||replace.checked));
        box.hidden=!conflicts;
        result.textContent='想剪 '+chosen+' 段　·　跳过 '+(incoming.length-chosen)+' 段'+(conflicts?'　·　'+conflicts+' 段冲突，'+(replace.checked?'采用对方判断':'保留你的判断'):'');
        preview.innerHTML=incoming.map(({row:x,flag,prev,conflict})=>
          '<div><time>'+time(x)+'</time><span title="'+safe(name(x))+'">'+safe(name(x))+'</span>'+
          '<small class="'+(conflict?'conflict':flag)+'">'+(conflict?badges[prev]+' → ':'')+badges[flag]+(prev===flag?' · 已有':'')+'</small></div>').join('');
        apply.textContent=list.length?'合并 '+list.length+' 段':'没有需要合并的判断';
        apply.disabled=!list.length;return list
      }
      field.oninput=()=>{replace.checked=false;verify()};replace.onchange=verify;
      $('scReturn').onclick=()=>{hideModal();open()};
      apply.onclick=async()=>{
        if(project!==src||currentKey()!==key||activeJob)return;
        const list=verify();if(!list.length)return;
        apply.disabled=field.disabled=replace.disabled=true;
        for(const {row,flag} of list)flags[row.id]=flag;
        markChanged();
        try{
          await saveNow();
          if(!field.isConnected||project!==src)return;
          hideModal();open('keep');toast('已合并 '+list.length+' 段判断')
        }catch(e){hideModal();showError(e)}
      };
      verify();field.focus()
    };
    function restore(){
      const picks=wants();
      const chapters=['rough20','rough30'].flatMap(k=>src.profiles[k]?rowsFor(k,'story'):[]);
      const items=ScanCore.contexts(picks,src,chapters,rev);
      return items.map(q=>({...q,title:titles[q.id]||q.title||name(q)}))
    }
    function brief(item){return {...ScanCore.raw(item,src.markers),title:name(item)}}
    async function deliver(send){
      if(closed||activeJob)return;
      pause();autoJump=false;
      const keep=wants(),full=restore(),pieces=plan.map(brief);
      const long=full.reduce((sum,x)=>sum+x.b-x.a,0);
      const line=keep.length?keep.length+' 处想剪　·　补回上下文后 '+full.length+' 段　·　'+clock(Math.ceil(long),true):'';
      hideModal();
      if(send){
        if(!full.length)return;
        modal(titleBar('新建多轨时间线','multi')+'<p>'+line+'</p>'+
          '<p>相邻内容有重叠时合成一段。原片时间、已改字幕和段内看点会一起带入。原初剪与已有的多轨时间线均保留。</p>'+
          '<div class="actions"><button id="scBack" class="secondary">返回速看</button><div class="grow"></div><button id="scBrief" class="secondary">只带速看片段</button><button id="scFull" class="primary">带上下文新建</button></div>','scConfirm');
        const build=async extra=>{
          const items=extra?full:keep.map(brief);
          hideModal();
          try{await Multi.createBoard(key,'想剪 · '+items.length+' 段'+(extra?' · 带上下文':''),30,'16:9',items.map(x=>Multi.raw(x)))}
          catch(e){showError(e)}
        };
        $('scFull').onclick=()=>build(true);$('scBrief').onclick=()=>build(false)
      }else{
        modal(titleBar('导出全场速看','send')+
          '<div class="opRow"><label>内容</label><select id="scType"><option value="plan" '+(count?'':'disabled')+'>速看 '+count+' 段 · '+clock(Math.round(seconds))+'</option>'+
          (keep.length?'<option value="keep">只导出想剪的 '+keep.length+' 段</option><option value="full">想剪 · 带上下文 '+clock(Math.ceil(long),true)+'</option>':'')+'</select></div>'+
          '<div class="opRow"><label>交接方式</label><select id="scPixels"><option value="720">720p 章节视频</option><option value="1080">1080p 章节视频</option><option value="0">只导出原片时间码 CSV</option></select></div>'+
          '<label class="scBox"><input id="scPage" type="checkbox">附带离线审片页</label><p id="scAdvice"></p>'+
          '<div class="actions"><button id="scBack" class="secondary">返回速看</button><div class="grow"></div><button id="scSave" class="primary">选择文件夹并导出</button></div>','scConfirm');
        if(!count)$('scType').value='keep';
        const explain=()=>{
          const csv=!+$('scPixels').value,context=$('scType').value==='full',page=$('scPage');
          page.disabled=csv||context;
          $('scAdvice').textContent=csv?'只导出表格，按原片时间交接，不附审片页。':context?'补回上下文会合并相邻看点。如需收回逐段判断，请选速看或只导出想剪的段落。':page.checked?
            '把 MP4 和同名 HTML 放在一起。对方用浏览器打开，可搜台词、点章跳转，再把判断复制给你。':'视频保留原声、可开关的字幕和原片时间。勾选后多附一页 HTML，对方无需安装点灯即可按章挑选。'
        };
        $('scPixels').onchange=$('scType').onchange=$('scPage').onchange=explain;explain();
        $('scSave').onclick=async()=>{
          const pixels=+$('scPixels').value,choice=$('scType').value;
          const reviewPage=!!pixels&&choice!=='full'&&$('scPage').checked;
          const items=choice==='full'?full:choice==='keep'?keep.map(brief):pieces;
          const clips=items.map(Rough.outgoing);
          if(!clips.length||clips.length>150){toast('一次可交接 1 至 150 段。',true);return}
          $('scSave').disabled=true;
          try{
            const folder=await request('folder');
            if(!folder||project!==src)return;
            await saveNow();
            const r=await perform('export',{key,folder,mode:pixels?'handoff':'markers',clips,settings:{pixels,soft:true,profile:'scan',reviewPage}},'导出全场速看',src.meta.name,'仅写入本次选择的范围，原回放保留。');
            modal(titleBar('速看已导出','check')+'<p>'+r.files.map(x=>safe(x)).join('<br>')+'</p>'+(reviewPage?'<p>把这两个文件放在同一个文件夹。双击 HTML 审片，收到判断后点「接收选段」。</p>':'')+'<p>'+clips.length+' 段　·　'+clock(Math.ceil(clips.reduce((n,x)=>n+x.b-x.a,0)),true)+'</p><div class="actions"><button class="secondary" data-close>完成</button><button id="scAgain" class="primary">返回速看</button></div>');
            $('scAgain').onclick=()=>{hideModal();open()}
          }catch(e){showError(e)}finally{if($('scSave'))$('scSave').disabled=false}
        }
      }
      $('scBack').onclick=()=>{hideModal();open()}
    }
    $('scBoard').onclick=()=>deliver(true);$('scOut').onclick=()=>deliver(false);
    const start=plan.find(x=>x.id===book.cursor&&!status(x))||plan.find(x=>!status(x))||plan[0];
    if(filter==='keep'&&wants().length){route='keep';select(wants()[0])}
    else if(start)select(start);else enterFind()
  }
  $('scOpen').onclick=open;
  document.addEventListener('keydown',e=>{
    if(e.ctrlKey&&e.shiftKey&&!e.altKey&&e.code==='KeyK'&&!e.repeat&&$('dialog').hidden&&possible()){
      e.preventDefault();e.stopImmediatePropagation();open()
    }
  },true);
  return {open}
})();
