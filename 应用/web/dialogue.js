'use strict';
const Speech=(()=>{
  function pick(){
    if(!Multi.active)return;
    const desk=Multi,b=desk.board,cur=desk.primary||desk.cursorItem('audio');
    const set=StemEdit.group(b,cur);
    if(set.length){
      const isRaw=set.find(c=>c.stemPart==='raw')?.enabled!==false;
      const label=isRaw?'改听分轨':'恢复原混音';
      modal(titleBar('切换原混音和分轨','mixer')+'<p>当前使用'+(isRaw?'原始录音':'人声和背景两条独立音轨')+'。这一步会同步切换这一组片段的启用状态，保留所有素材与音量调整。</p><div class="actions"><button class="secondary" data-close>取消</button><button class="primary" id="spRestore">'+label+'</button></div>');
      $('spRestore').onclick=()=>{
        hideModal();desk.pause();
        desk.change(()=>{const c=StemEdit.toggle(b,cur);desk.choose([c.id],c.id,false)})
      };
      return
    }
    const selected=StemEdit.candidates(b,desk.items.length?desk.items:cur?[cur]:[]);
    if(!selected.length){toast('选中原声或链接的视频，再点「分离人声」。缺少原声时先用「铺开录音轨」。',true,4300);return}
    const main=selected.find(x=>x.id===cur?.id)||selected.find(x=>x.link&&x.link===cur?.link)||selected[0];
    const lane=StemEdit.candidates(b,b.sorted(main.track));
    const options=[{title:'当前片段',items:[main]}];
    if(selected.length>1)options.push({title:'选中的 '+selected.length+' 段',items:selected});
    if(lane.length>1&&lane.length<=100&&!options.some(x=>x.items.length===lane.length&&x.items.every(y=>lane.includes(y))))
      options.push({title:'本轨全部原声 · '+lane.length+' 段',items:lane});
    const pointer=main.off+clamp(desk.pos-main.start,0,main.len)*main.rate/b.fps;
    for(const o of options)Object.assign(o,{board:b,clips:o.items.map(q=>StemEdit.row(b,q)),anchor:main.id});
    open({name:main.name,mode:'desk',owner:b.doc.owner,options,pointer,index:selected.length>1?1:0})
  }

  function review(){
    if(activeJob||!project)return;
    if(!project.meta.tracks?.length){toast('回放中没有可处理的音轨');return}
    const cur=reviewActive?reelSelected:clip;
    if(!cur){toast('请先选择一段回放');return}
    const options=[{title:reviewActive?'当前章节':'当前精切',records:[cur]}];
    if(reviewActive&&compactRows.length&&(compactRows.length>1||compactRows[0].id!==cur.id))
      options.push({title:'已勾选的 '+compactRows.length+' 个章节',records:compactRows.slice()});
    for(const o of options){
      o.clips=o.records.map(c=>({asset:'@main',off:c.a,seconds:c.b-c.a,name:c.title}));
      o.anchor=cur.id
    }
    open({name:cur.title,pointer:reviewActive?reelAt:where,owner:currentKey(),options,mode:reviewActive?'review':'edit'})
  }

  function asset(m){
    if(!m?.audio||m.offline){toast('请选择本机带声音的素材');return}
    const sel=Multi.active?Multi.sourceRange[m.id]:null;
    const start=sel?.a||0,end=sel?.b||m.duration;
    const options=[{title:'整份素材',clips:[{off:0,seconds:m.duration,asset:m.id,name:m.name}]}];
    if(start>0||end<m.duration)
      options.unshift({title:'素材入点到出点',clips:[{off:start,seconds:end-start,asset:m.id,name:m.name}]});
    open({name:m.name,pointer:start,owner:'',options,mode:'asset',media:m})
  }

  function previewIndex(o){
    const idx=o.items?.findIndex(c=>c.id===o.anchor)??o.records?.findIndex(c=>c.id===o.anchor)??0;
    return Math.max(idx,0)
  }
  function previewRow(o,t){
    const row=o.clips[previewIndex(o)],seconds=Math.min(12,row.seconds);
    return {...row,off:clamp(t-3,row.off,row.off+row.seconds-seconds),seconds}
  }

  // The two buffers share an AudioContext and sample clock. A/B doesn't restart playback.
  class Listen{
    constructor(){
      this.ctx=null;this.layers=[];this.mode='talk';this.pos=0;this.playing=false
    }
    clear(){
      this.stop();this.pos=0;this.layers=[];this.duration=0;
      if(this.ctx){this.ctx.close().catch(()=>{});this.ctx=null}
    }
    load(d){
      this.clear();
      const ctx=this.ctx=new AudioContext({sampleRate:d.rate});
      this.duration=d.frames/d.rate;
      this.layers=d.pcm.map((raw,i)=>{
        const buf=ctx.createBuffer(2,d.frames,d.rate),decoded=atob(raw);
        if(decoded.length!==d.frames*4)throw Error('试听音频未完整读取，请重新试听。');
        const pcm=new Int16Array(Uint8Array.from(decoded,x=>x.charCodeAt(0)).buffer);
        for(let ch=0;ch<2;ch++){
          const data=buf.getChannelData(ch);
          for(let n=0;n<d.frames;n++)data[n]=pcm[2*n+ch]/32768
        }
        const gain=ctx.createGain();gain.connect(ctx.destination);
        this.draw(buf,i);
        return {buf,gain}
      });
      this.adjust();this.update()
    }
    draw(buf,i){
      const canvas=$('spWave'+i),g=canvas.getContext('2d'),a=buf.getChannelData(0),b=buf.getChannelData(1);
      const n=canvas.width,h=canvas.height;
      g.clearRect(0,0,n,h);g.fillStyle=i?'#9cabc7':'#76d4c1';
      for(let k=0;k<n;k+=4){
        let peak=0;
        const end=Math.min(a.length,Math.ceil((k+4)*a.length/n));
        for(let j=Math.floor(k*a.length/n);j<end;j++)peak=Math.max(peak,Math.abs(a[j]),Math.abs(b[j]));
        const size=Math.min(h,Math.max(2,Math.sqrt(peak)*h*1.25));
        g.fillRect(k,(h-size)*.5,3,size)
      }
    }
    adjust(){
      const v=$('spLevel')?+$('spLevel').value:-14;
      const levels={dry:[1,1],talk:[1,0],bg:[0,1],mix:[1,v<=-60?0:10**(v/20)]};
      this.layers.forEach((x,i)=>{
        const param=x.gain.gain,now=this.ctx.currentTime;
        param.cancelScheduledValues(now);param.setTargetAtTime(levels[this.mode][i],now,.008)
      });
      for(const el of list('[data-sp-listen]'))el.setAttribute('aria-pressed',String(el.dataset.spListen===this.mode));
      if($('spLevelText'))$('spLevelText').textContent=v===-60?'静音':v+' dB'
    }
    position(){return this.playing?clamp(this.ctx.currentTime-this.started,0,this.duration):this.pos}
    update(){
      if(!$('spPlay')||!this.duration)return;
      const t=this.position();$('spTimer').textContent=clock(t,false,true)+' / '+clock(this.duration,false,true);
      $('spLine').style.left=(100*t/this.duration)+'%';
      $('spScrub').value=t/this.duration*1000;
      if(this.playing){
        if(t>=this.duration-.002){this.stop();this.pos=0;this.update();return}
        this.raf=requestAnimationFrame(()=>this.update())
      }
    }
    stop(){
      cancelAnimationFrame(this.raf);
      this.pos=this.position();this.playing=false;
      for(const layer of this.layers){try{layer.node?.stop();layer.node?.disconnect()}catch{}layer.node=null}
      if($('spPlay'))$('spPlay').innerHTML=ic('play')
    }
    async start(){
      if(this.playing||!this.ctx)return;
      const ctx=this.ctx;
      await ctx.resume();if(ctx!==this.ctx||this.playing)return;
      if(this.pos>=this.duration-.01)this.pos=0;
      const when=ctx.currentTime+.018;
      this.started=when-this.pos;
      for(const layer of this.layers){
        const node=ctx.createBufferSource();node.buffer=layer.buf;node.connect(layer.gain);
        node.start(when,this.pos);layer.node=node
      }
      this.playing=true;$('spPlay').innerHTML=ic('pause');this.update()
    }
    seek(t){
      const play=this.playing;
      this.stop();this.pos=clamp(t,0,this.duration);this.update();
      if(play)this.start().catch(showError)
    }
  }

  function open(cfg){
    if(activeJob)return;
    if(!bootInfo?.stems){toast('请使用带人声模型的 0.16 标准版或配套升级包',true,4000);return}
    pauseMedia();hideMenus();Library.menuClose();
    const multi=cfg.mode==='desk',lib=cfg.mode==='asset',listen=new Listen();
    let running='',alive=true,path='',current=cfg.options[cfg.index||0],sampleKey='',frozen=false;
    const close=()=>{alive=false;listen.clear();if(running)cancel(running)};
    const radios=(list,field)=>list.map(([key,name])=>'<button data-sp-'+field+'="'+key+'" aria-pressed="false">'+name+'</button>').join('');
    const select=cfg.options.map((o,i)=>'<option value="'+i+'" '+(o===current?'selected':'')+'>'+safe(o.title)+'</option>').join('');
    const tracks=lib&&(cfg.media.tracks||[]).length>1?'<select id="spStream" aria-label="音频流">'+cfg.media.tracks.map((t,i)=>'<option value="'+i+'">'+safe(t.name||('音轨 '+(i+1)))+'</option>').join('')+'</select>':'';
    const title=multi?'放入原时间线':'新建分轨时间线';
    modal(titleBar('分离人声','mixer')+
      '<div class="spHead"><b>'+safe(cfg.name||'当前片段')+'</b><span>本机处理　48 kHz</span></div>'+
      '<div class="spRow"><label>处理范围<select id="spScope">'+select+'</select></label>'+tracks+
      '<label>提取方式<select id="spMethod"><option value="center">居中人声</option><option value="split">左右声道分别处理</option></select></label><span class="grow"></span><b id="spLength"></b></div>'+
      '<div class="spMonitor"><div class="spRow"><button class="secondary" id="spTest">'+ic('play')+'生成 12 秒试听</button><span id="spHint"></span><span class="grow"></span><span id="spTimer"></span></div>'+
      '<div class="spTracks" id="spTracks" hidden><button id="spPlay" class="iconbtn" aria-label="播放或暂停试听">'+ic('play')+'</button>'+
      '<div class="spNames"><span>人声</span><span>背景</span></div><div id="spGraph"><canvas id="spWave0" width="1100" height="66"></canvas><canvas id="spWave1" width="1100" height="66"></canvas><i id="spLine"></i><input id="spScrub" type="range" min="0" max="1000" value="0" aria-label="试听进度"></div></div>'+
      '<div class="spRow spSwitch" id="spSwitch" hidden>'+radios([['dry','原混音'],['talk','只听人声'],['bg','只听背景'],['mix','调低背景']],'listen')+'</div></div>'+
      '<div class="spRow spGain"><label for="spLevel">背景音量</label><input type="range" id="spLevel" min="-60" max="0" value="-14"><b id="spLevelText"></b><button id="spZero" class="secondary">原音量</button><button id="spSolo" class="secondary">静音</button></div>'+
      '<div class="spNote">'+(lib?'推子只影响试听。':'推子只影响试听和时间线。')+'两条 WAV 始终按原音量保存。多人同时说话、歌声和游戏对白可能留在人声轨。</div>'+
      '<div class="spRow spDest"><span>保存到</span><span id="spFolder">本机素材库 / 人声分离</span><span class="grow"></span><button class="flat" id="spDefault" hidden>恢复默认</button><button class="secondary" id="spChoose">'+ic('folder')+'选择位置</button></div>'+
      '<div class="spRow spBottom"><span id="spSize"></span><span class="grow"></span><button class="secondary" data-close>取消</button><button id="spFiles" class="'+(lib?'primary':'secondary')+'">只存两轨 WAV</button>'+
      (lib?'':'<button class="primary" id="spGo">'+ic('multi')+title+'</button>')+'</div>','speechDialog',close);
    const stereo=()=>$('spMethod').value==='split';
    const method=()=>({owner:cfg.owner,stereo:stereo()});
    const refresh=()=>{
      const row=previewRow(current,cfg.pointer);
      const total=current.clips.reduce((s,c)=>s+c.seconds,0);
      $('spLength').textContent=clock(total,true,true);
      $('spSize').textContent=current.clips.length*2+' 个 WAV　约 '+bytes(total*384000);
      $('spTest').innerHTML=ic('play')+'生成 '+Math.round(row.seconds*10)/10+' 秒试听';
      const key=JSON.stringify([row,stereo()]);
      if(key!==sampleKey){
        sampleKey=key;listen.clear();$('spTracks').hidden=$('spSwitch').hidden=true;$('spTimer').textContent='';
        $('spHint').textContent='从素材 '+clock(row.off,true,true)+' 开始';
      }
      listen.adjust()
    };
    const busy=flag=>{
      frozen=flag;
      for(const el of list('.speechDialog button:not([data-close]),.speechDialog input,.speechDialog select'))el.disabled=flag
    };
    $('spScope').onchange=e=>{current=cfg.options[+e.target.value];refresh()};
    $('spMethod').onchange=refresh;
    if($('spStream'))$('spStream').onchange=e=>{
      const id=cfg.media.id,k=+e.target.value;
      for(const o of cfg.options)o.clips[0].asset=k?'@t:'+id+':'+k:id;
      refresh()
    };
    $('spTest').onclick=async()=>{
      if(frozen||running)return;
      const row=previewRow(current,cfg.pointer);
      listen.clear();$('spTracks').hidden=$('spSwitch').hidden=true;busy(true);
      $('spHint').textContent='正在本机分离…';
      const promise=request('speechSample',{...method(),clips:[row]},r=>{
        if(alive)$('spHint').textContent='本机分离中　'+Math.floor(r.progress*100)+'%'
      });
      running=promise.reqId;
      try{
        const result=await promise;
        if(!alive)return;
        listen.load(result);
        $('spTracks').hidden=$('spSwitch').hidden=false;$('spHint').textContent='可边听边切换音轨';
        await listen.start()
      }catch(e){if(alive)$('spHint').textContent=e.message}
      finally{running='';if(alive)busy(false)}
    };
    $('spPlay').onclick=()=>listen.playing?listen.stop():listen.start().catch(e=>toast(e.message,true));
    $('spScrub').oninput=e=>listen.seek(+e.target.value*listen.duration/1000);
    for(const b of list('[data-sp-listen]'))b.onclick=()=>{
      listen.mode=b.dataset.spListen;listen.adjust();if(!listen.playing)listen.start().catch(e=>toast(e.message,true))
    };
    const level=v=>{$('spLevel').value=v;listen.mode='mix';listen.adjust()};
    $('spLevel').oninput=e=>level(+e.target.value);
    $('spSolo').onclick=()=>level(-60);
    $('spZero').onclick=()=>level(0);
    const folder=v=>{
      path=v;$('spFolder').textContent=v||'本机素材库 / 人声分离';$('spFolder').title=v;
      $('spDefault').hidden=!v
    };
    $('spChoose').onclick=async()=>{
      listen.stop();
      try{const p=await request('folder');if(p&&alive)folder(p)}catch(e){if(alive)toast(e.message,true)}
    };
    $('spDefault').onclick=()=>folder('');
    async function run(insert){
      if(frozen||running||!alive||activeJob)return;
      const db=+$('spLevel').value;
      const call={...method(),folder:path};
      const option=current,source=project;
      try{
        listen.stop();busy(true);
        let staged;
        if(multi){
          if(!Multi.active||Multi.board!==option.board)throw Error('时间线已切换，请重新选择片段。');
          StemEdit.preflight(option.board,option.items,insert);
          call.clips=option.clips
        }else if(lib)call.clips=option.clips;
        else{
          if(!source||currentKey()!==cfg.owner||Multi.active)throw Error('回放已切换，请重新选择。');
          // Derive source ranges from exactly the same plans used to build the new timeline.
          // Existing fine cuts are honored, broad chapters are never shortened here.
          const clips=option.records.map(c=>cfg.mode==='review'?Multi.raw(c):copy(c));
          const plans=await request('boardPlans',{owner:cfg.owner,clips});
          if(!alive)return;
          const b=new CutBoard(CutBoard.fresh(cfg.owner,'分轨 · '+(option.records.length===1?cfg.name:'初剪 '+option.records.length+' 章'),30,'16:9'));
          Multi.fromPlans(b,clips,plans,source.meta);
          b.validate();
          const items=b.sorted('a1');
          StemEdit.preflight(b,items,insert);
          staged={b,items};call.clips=items.map(c=>StemEdit.row(b,c))
        }
        if(!alive)return;
        const total=call.clips.reduce((s,c)=>s+c.seconds,0);
        const out=await perform('speechSplit',call,'分离人声和背景',call.clips.length+' 段原声　·　'+clock(total,true),'按原片范围在本机处理。取消会移除这次未完成的文件。');
        Library.assign(out);
        if(insert){
          const b=staged?.b||option.board,items=staged?.items||option.items;
          if(!staged&&(!Multi.active||Multi.board!==b)){toast('分轨已保存在素材库。原时间线已经关闭。');return}
          if(staged){
            const ids=StemEdit.install(b,items,out.pairs,db);
            await Multi.open(b.doc,true);
            Multi.select([ids[0]],ids[0],false)
          }else{
            const ok=Multi.change(()=>{
              const voices=StemEdit.install(b,items,out.pairs,db);
              Multi.choose(voices,voices[0],false)
            });
            if(!ok)return
          }
          Multi.rail.ensureTrack(Multi.trackId);Multi.right('inspector',true);
          toast('人声和背景已对齐。原混音已停用，可在「分离人声」里切回来。',false,5400)
        }else{
          const files=[...new Set(out.pairs.flat())].length;
          modal(titleBar('分轨已保存','check')+'<p>已在素材库的「人声分离」中登记 '+files+' 份 WAV。'+(out.reused?'其中 '+out.reused+' 对沿用已有结果。':'')+'原时间线未改动。</p><p class="spPath">'+safe(out.folder||Library.get(out.pairs[0][0])?.path||'')+'</p><div class="actions">'+(path&&out.folder?'<button id="spShow" class="secondary">打开文件夹</button>':'')+'<button class="primary" data-close>完成</button></div>');
          if($('spShow'))$('spShow').onclick=()=>request('reveal',{path:out.folder}).catch(showError)
        }
      }catch(e){if(alive)hideModal();showError(e)}
    }
    $('spFiles').onclick=()=>run(false);
    if($('spGo'))$('spGo').onclick=()=>run(true);
    refresh()
  }
  $('speechOpen').onclick=review;
  return {asset,pick,review}
})();
