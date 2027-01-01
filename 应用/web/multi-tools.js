'use strict';
Object.assign(BoardDesk.prototype,{
  // Resolve the target from the cursor first so a stale selection cannot silently edit an earlier shot.
  cursorItem(kind){
    let b=this.board,f=this.pos;
    const has=q=>q&&q.start<=f&&f<b.end(q)&&(!kind||b.kind(q)===kind);
    return [this.primary,...this.items].find(has)||b.sorted(this.trackId).find(has)||
      b.sorted('v1').find(has)||b.items.find(q=>has(q)&&['video','audio'].includes(b.kind(q)))
  },
  fastTrim(head){
    const b=this.board,c=this.cursorItem();
    this.pause();
    if(this.change(()=>{
      const p=b.quickTrim(c,this.pos,head);
      this.pos=p;this.choose([c.id],c.id)
    })){
      this.seek(this.pos);this.status('已从全部轨道收掉片'+(head?'头':'尾')+'　·　Ctrl+Z 撤销')
    }
  },
  freezeStill(){
    const b=this.board,c=this.cursorItem('video'),f=this.pos;
    this.pause();
    if(!c||c.still)throw Error('请把播放头放在视频片段内');
    b.requireOpen([c]);
    const avail=b.end(c)-f;
    modal(titleBar('定格当前画面','film')+
      '<p>'+safe(c.name)+'　·　'+mbFmt(f,b.fps)+'</p>'+
      '<label class="mbLine"><span>定格方式</span><select id="mbHoldMode"><option value="overwrite">只替换画面，声音继续</option><option value="insert">插入停顿，后方整体后移</option></select></label>'+
      '<label class="mbLine"><span>时长 / 秒</span><input type="number" id="mbHoldLen" step=".01" min=".01" max="3600" value="'+round(Math.min(1,avail/b.fps))+'"></label>'+
      '<p class="subtle" id="mbHoldInfo"></p><div class="actions"><button class="secondary" data-close>取消</button><button class="primary" id="mbHoldMake">定格</button></div>');
    const mode=$('mbHoldMode'),info=$('mbHoldInfo'),len=$('mbHoldLen');
    const update=()=>{
      let n=Math.round(+len.value*b.fps);
      const valid=n>0&&n<=3600*b.fps&&(mode.value!=='overwrite'||n<=avail);
      $('mbHoldMake').disabled=!valid;
      info.textContent=(n>0?n+' 帧。':'请输入有效时长。')+(mode.value==='overwrite'?'最多 '+avail+' 帧。保留本轨以外的声音、字幕和叠加画面。':'其他片段和标记跟随后移，停顿处可加音效或字幕。')
    };
    mode.onchange=len.oninput=update;update();
    $('mbHoldMake').onclick=()=>{
      if(this.change(()=>{
        const still=b.freeze(c,f,Math.round(+len.value*b.fps),mode.value);
        this.choose([still.id],still.id,false)
      })){hideModal();this.seek(f);this.status('定格已加入 '+b.num(b.track(c.track)))}
    }
  },
  matchSource(){
    this.pause();
    let c=this.cursorItem()||this.primary,b=this.board;
    if(!c?.asset||c.still&&!c.freeze||!['video','audio'].includes(b.kind(c)))throw Error('请把播放头放在视频或声音片段上');
    const m=this.source(c.asset);
    if(!m||m.offline||!m.duration)throw Error('找不到这个片段的源文件');
    const off=c.loop?c.off%m.duration:c.off;
    const pos=off+(c.freeze?0:clamp(this.pos-c.start,0,c.len-1)*c.rate/b.fps);
    return this.cue(m,{a:off,b:Math.min(m.duration,off+(c.freeze?1:c.len*c.rate)/b.fps),at:c.loop?pos%m.duration:pos})
  },
  originalAudio(c){
    const id=c?.asset;
    if(!id||c.still||id.startsWith('@bed:'))return null;
    const main=id==='@main'||id.startsWith('@a:');
    const base=main?'@main':id.startsWith('@t:')?id.split(':')[1]:id;
    const m=this.source(base);
    if(!m?.audio||m.offline)return null;
    const suffix=main?'@a:':'@t:'+base+':';
    const index=id.startsWith(suffix)?Number(id.slice(suffix.length)):main?m.track||0:0;
    const tracks=m.tracks?.length?m.tracks:[{name:'原始录音',codec:''}];
    return {main,base,index,tracks,uid:i=>i===(main?m.track||0:0)?base:suffix+i}
  },
  expandAudio(){
    this.pause();
    const b=this.board,c=this.primary,info=this.originalAudio(c);
    if(!info)throw Error('请选择带有原始录音的视频或声音片段');
    const {base,tracks,uid}=info;
    const clips=b.sorted(c.track).filter(x=>this.originalAudio(x)?.base===base);
    const start=i=>tracks[i].name||'音轨 '+(i+1);
    const exists=(clip,i)=>b.items.some(x=>{
      if(b.kind(x)!=='audio'||clip.start!==x.start||clip.len!==x.len||Math.abs(clip.off-x.off)>.001||x.rate!==clip.rate)return false;
      const inf=this.originalAudio(x);return inf?.base===base&&inf.index===i
    });
    const rows=tracks.map((t,i)=>{
      const txt=[start(i),t.codec,t.channels?t.channels+' 声道':'',t.hz?t.hz+' Hz':''].filter(Boolean).join('　·　');
      return '<label class="mbCheck"><input type="checkbox" data-src-channel="'+i+'" '+(exists(c,i)?'':'checked')+'>'+safe(txt)+(exists(c,i)?'　已在片中':'')+'</label>'
    }).join('');
    const has=tracks.some((t,i)=>exists(c,i));
    modal(titleBar(tracks.length>1?'铺开源文件的录音轨':'找回源文件的声音','audio')+
      '<p>'+safe(this.source(base).name)+'　·　'+tracks.length+' 条录音</p>'+
      '<div class="mbChannels">'+rows+'</div>'+
      (clips.length>1?'<label class="mbCheck"><input type="checkbox" id="mbAudioAll">套用到本轨的 '+clips.length+' 段同源片段</label>':'')+
      '<label class="mbCheck"><input type="checkbox" id="mbAudioLink" checked>跟随原剪点，链接到对应片段</label>'+
      '<label class="mbCheck"><input type="checkbox" id="mbAudioMute" '+(has?'checked':'')+'>新轨先静音，避免与现有声音叠加</label>'+
      '<p class="subtle">仅使用录制时已保存的音轨。相同入点、时长、位置和速度的录音会自动跳过。'+(tracks.length===1?'这个文件只录了一轨。要提取说话声与背景，请使用「分离人声」。':'')+'</p>'+
      '<div class="actions"><button class="secondary" data-close>取消</button><button class="primary" id="mbAudioAdd">加入独立音轨</button></div>');
    $('mbAudioAdd').onclick=()=>{
      const picks=list('[data-src-channel]:checked').map(el=>+el.dataset.srcChannel);
      const source=$('mbAudioAll')?.checked?clips:[c];
      const link=$('mbAudioLink').checked;
      if(!picks.length){toast('请先勾选要加入的音轨');return}
      const plan=picks.map(i=>[i,source.filter(x=>!exists(x,i))]).filter(x=>x[1].length);
      if(!plan.length){toast('所选录音已在时间线上，无需再次添加');return}
      let n=0,first='';
      if(this.change(()=>{
        if(link)b.requireOpen(source);
        for(let [i,needed] of plan){
          const lane=b.addTrack('audio',start(i));lane.mute=$('mbAudioMute').checked;
          for(let old of needed){
            if(link)old.link||=CutBoard.id();
            const row=CutBoard.item(lane.id,old.start,old.len,uid(i),start(i),{off:old.off,rate:old.rate,loop:!!old.loop,link:link?old.link:undefined});
            b.items.push(row);n++;first||=row.id
          }
        }
        this.choose([first],first)
      })){
        hideModal();this.rail.ensureTrack(this.trackId);
        toast('已加入 '+plan.length+' 条音轨，共 '+n+' 个片段。'+(b.track(this.trackId).mute?'点 M 可取消静音。':''))
      }
    }
  },
  silencePanel(opts={}){
    const b=this.board,lanes=b.lanes('audio').filter(t=>!t.mute&&b.sorted(t.id).some(q=>q.enabled!==false));
    if(!lanes.length)throw Error('请先放入一段未静音的原声');
    const ref=opts.channel||lanes.find(t=>t.id===this.trackId)?.id||lanes.find(t=>t.id===(this.d.trigger||'a1'))?.id||lanes[0].id;
    const ranges=[['range','时间选区 / 入出点'],['clips','选中片段的范围'],['all','整条时间线']].filter(([k])=>this.extent(k));
    const field=(id,label,v,step,min,max)=>'<label class="mbLine"><span>'+label+'</span><input type="number" id="'+id+'" value="'+v+'" min="'+min+'" max="'+max+'" step="'+step+'"></label>';
    modal(titleBar('检测停顿','wave')+
      '<label class="mbLine"><span>听取音轨</span><select id="mbPauseLane">'+lanes.map(t=>'<option value="'+t.id+'" '+(t.id===ref?'selected':'')+'>'+b.num(t)+'　'+safe(t.name)+'</option>').join('')+'</select></label>'+
      '<label class="mbLine"><span>检测范围</span><select id="mbPauseRange">'+ranges.map(([k,v])=>'<option value="'+k+'" '+(opts.which===k?'selected':'')+'>'+v+'</option>').join('')+'</select></label>'+
      field('mbPauseDb','低于 / dBFS',opts.threshold??-39,1,-75,-10)+field('mbPauseMin','最短停顿 / 秒',opts.minimum??.7,.05,.15,30)+
      field('mbPausePad','两侧各留 / 秒',opts.pad??.14,.01,0,4)+
      '<p class="subtle">只检测中间的低音量段，保留开头、结尾和两侧余量。选择单独的说话轨效果最好。配乐或环境声过响时会漏检。</p>'+
      '<div class="actions"><button class="secondary" data-close>返回</button><button class="primary" id="mbPauseDetect">检测并逐段确认</button></div>');
    $('mbPauseDetect').onclick=async()=>{
      try{
        let which=$('mbPauseRange').value,[start,end]=this.extent(which);
        let config={channel:$('mbPauseLane').value,which,threshold:clamp(+$('mbPauseDb').value,-75,-10),minimum:clamp(+$('mbPauseMin').value,.15,30),pad:clamp(+$('mbPausePad').value,0,4)};
        let found=await perform('boardSilence',{doc:this.d,start,end,...config},'检测停顿',b.track(config.channel).name,'只检查指定轨道，不会直接剪掉内容。');
        this.silenceList(config,found.ranges)
      }catch(e){showError(e)}
    }
  },
  silenceList(opts,ranges){
    const b=this.board,t=b.track(opts.channel),oldLoop=this.player.loop,old=this.pos;
    let timer,playing;
    const stop=()=>{clearInterval(timer);this.pause();if(playing)playing.textContent='试听';playing=null;this.player.loop=oldLoop;this.buttons()};
    const rows=ranges.map((r,i)=>'<div class="mbRow"><label class="mbCheck"><input type="checkbox" data-gap="'+i+'" '+(r.marker?'':'checked')+'>'+
      mbFmt(r.a,b.fps)+'　—　'+mbFmt(r.b,b.fps)+'</label><span class="grow"></span><span>'+(r.marker?'含标记　':'')+((r.b-r.a)/b.fps).toFixed(2)+' 秒</span><button class="mbMini" data-gap-play="'+i+'">试听</button></div>').join('');
    modal(titleBar('确认停顿 · '+b.num(t)+' '+t.name,'wave')+
      (rows?'<div class="mbRow"><button id="mbGapAll" class="flat">全选 / 清空</button><span class="grow"></span><span id="mbGapInfo"></span></div><div class="mbChannels mbPauses">'+rows+'</div>'+
      '<label class="mbLine"><span>处理方法</span><select id="mbGapAction"><option value="ripple">整条时间线一起剪掉，后方收起</option><option value="lift">仅清除本轨声音，保留时间</option></select></label>'+
      '<p class="subtle">试听会从停顿前一秒播放当前混音。含标记的区间默认不选。请保留有笑声、反应或重要画面的停顿。</p>':
      '<p>这段时间没有检出可压缩的停顿。可以调高音量阈值或缩短最短停顿。</p>')+
      '<div class="actions"><button class="flat" id="mbGapAgain">重新设置</button><div class="grow"></div><button class="secondary" data-close>取消</button>'+
      (rows?'<button class="primary" id="mbGapApply">应用所选</button>':'')+'</div>','mbPauseDlg',()=>{stop();this.seek(old)});
    $('mbGapAgain').onclick=()=>{hideModal();this.silencePanel(opts)};
    if(!rows)return;
    const chosen=()=>list('[data-gap]:checked').map(el=>ranges[+el.dataset.gap]);
    const update=()=>{
      let pick=chosen();$('mbGapApply').disabled=!pick.length;
      $('mbGapInfo').textContent='已选 '+pick.length+' / '+ranges.length+' 段　·　合计 '+mbFmt(pick.reduce((s,r)=>s+r.b-r.a,0),b.fps)
    };
    $('mbGapAll').onclick=()=>{const check=chosen().length!==ranges.length;for(let el of list('[data-gap]'))el.checked=check;update()};
    for(let el of list('[data-gap]'))el.onchange=update;
    for(let el of list('[data-gap-play]'))el.onclick=()=>{
      let again=playing===el;stop();if(again)return;
      const r=ranges[+el.dataset.gapPlay];this.player.loop=false;
      playing=el;el.textContent='停止';this.seek(Math.max(0,r.a-b.fps));this.player.play();
      timer=setInterval(()=>{if(!this.player.playing||this.pos>=r.b+b.fps)stop()},40)
    };
    update();
    $('mbGapApply').onclick=()=>{
      const pick=chosen(),ripple=$('mbGapAction').value==='ripple';
      if(!pick.length)return;
      hideModal();
      if(this.change(()=>{
        if(ripple)b.requireOpen(b.items.filter(c=>b.end(c)>pick[0].a));else b.requireOpen(b.sorted(t.id));
        for(let {a,b:end} of [...pick].reverse())b.erase(a,end,ripple,ripple?null:new Set([t.id]));
        this.choose([]);this.pos=Math.max(0,pick[0].a-b.fps);
        if(ripple)this.d.in=this.d.out=null
      })){this.seek(this.pos);toast('已处理 '+pick.length+' 处停顿，Ctrl+Z 可一起撤销')}
    }
  },
  motionPreset(){
    const b=this.board,c=this.primary,k=c&&b.kind(c);
    if(!['video','audio'].includes(k))throw Error('先选中片段再应用动画或淡化');
    const audio=k==='audio',rows=this.items.filter(q=>b.kind(q)===k);
    const types=[...(audio?[['attenuate','中间压低，前后恢复']]:[['pop','轻弹出现'],['zoom','慢慢推近'],['left','从左滑入'],['right','从右滑入'],['exit','放大淡出']]),
      ['fade','两端淡入淡出'],['fadeIn','仅淡入'],['fadeOut','仅淡出']];
    this.pause();
    modal(titleBar(audio?'音量包络':'片段动画',audio?'wave':'diamond')+
      '<label class="mbLine"><span>效果</span><select id="mbAnimStyle">'+types.map(([id,name])=>'<option value="'+id+'">'+name+'</option>').join('')+'</select></label>'+
      '<label class="mbLine"><span>时长 / 秒</span><input id="mbAnimLen" type="number" step=".05" min=".01" max="60" value="'+(audio?.28:.35)+'"></label>'+
      (audio?'<label class="mbLine" id="mbDepthRow"><span>降幅 / dB</span><input id="mbAnimDepth" type="number" step=".5" min="1" max="60" value="12"></label>':'')+
      '<p class="subtle">应用到选中的 '+rows.length+' 个'+(audio?'声音':'画面')+'片段。会改写相关参数的关键帧或淡化手柄，其他参数保留。可逐帧调整或撤销。</p>'+
      '<div class="actions"><button data-close class="secondary">取消</button><button class="primary" id="mbAnimNow">应用</button></div>');
    $('mbAnimStyle').onchange=()=>{
      const id=$('mbAnimStyle').value;
      $('mbAnimLen').value=id==='zoom'?round(Math.min(10,c.len/b.fps)):id.startsWith('fade')?.24:.35;
      if(audio)$('mbDepthRow').hidden=id!=='attenuate'
    };
    $('mbAnimNow').onclick=()=>{
      const id=$('mbAnimStyle').value,n=Math.max(1,Math.round(clamp(+$('mbAnimLen').value,.01,60)*b.fps));
      const db=audio?clamp(+$('mbAnimDepth').value,1,60):0;
      if(this.change(()=>{
        b.requireOpen(rows);
        for(let q of rows)CutBoard.preset(q,id,n,db)
      })){
        hideModal();this.seek(['exit','fadeOut'].includes(id)?Math.max(c.start,b.end(c)-n-2):c.start);this.status('已应用到 '+rows.length+' 个片段')
      }
    }
  },
  swapSource(m){
    this.pause();
    const b=this.board,c=this.primary;
    if(!c||!c.asset||!['video','audio'].includes(b.kind(c)))throw Error('先选中时间线上的目标画面或声音');
    const v=b.kind(c)==='video',still=m.kind==='image';
    if(v&&m.kind==='audio'||!v&&!m.audio||m.offline)throw Error('当前素材无法替换这类片段');
    const partner=c.link&&b.links&&b.items.find(q=>q.link===c.link&&b.kind(q)===(v?'audio':'video')&&q.start===c.start&&q.len===c.len);
    const both=partner&&m.kind==='video'&&m.audio;
    const a=this.sourceRange[m.id]?.a||0,z=this.sourceRange[m.id]?.b||m.duration;
    const speed=still?1:(z-a)*b.fps/c.len,fast=+speed.toFixed(7);
    const canFit=!still&&fast>=.25&&fast<=4;
    const canUse=still||(z-a)*b.fps+.01>=c.len;
    if(!canUse&&!canFit)throw Error('素材太短，请延长素材范围或缩短目标片段');
    modal(titleBar('替换片段 · 保留剪点','film')+
      '<p>'+safe(c.name)+'　→　'+safe(m.name)+'</p>'+
      '<p class="subtle">替换后的时长仍为 '+mbFmt(c.len,b.fps)+'。位置、动画、调色和淡入淡出都保留。'+(still?'':'从素材第 '+round(a)+' 秒取用。')+'</p>'+
      (still?'':'<label class="mbLine"><span>适配时长</span><select id="mbSwapMode">'+(canUse?'<option value="1">正常速度，裁至目标时长</option>':'')+(canFit?'<option value="'+fast+'">用满素材范围 · '+round(fast*100)+'%</option>':'')+'</select></label>')+
      (both?'<label class="mbCheck"><input type="checkbox" id="mbSwapPair" checked>也替换链接的'+(v?'声音':'画面')+'</label>':'')+
      '<div class="actions"><button class="secondary" data-close>取消</button><button class="primary" id="mbSwapNow">替换</button></div>');
    $('mbSwapNow').onclick=()=>{
      const paired=both&&$('mbSwapPair').checked;
      let rows=paired?[c,partner]:[c];
      if(this.change(()=>{
        b.requireOpen(rows);
        for(let q of rows){
          delete q.loop;delete q.freeze;delete q.compound;delete q.sourceLength;
          Object.assign(q,{off:still?0:a,rate:still?1:+$('mbSwapMode').value,asset:m.id,name:m.name,still});
          if(!paired)delete q.link
        }
        b.fixLinks();this.choose(rows.map(q=>q.id),c.id,false)
      })){hideModal();this.seek(clamp(this.pos,c.start,b.end(c)-1));this.status('已保留片段长度并替换源素材')}
    }
  },
  chaptersAt(f,host){
    const b=this.board;
    if(!b.markers.length||f>=b.duration)throw Error('请先在时间线内用 M 加入章节标记');
    let s=b.chapter(f);
    const loc=host?.getBoundingClientRect(),pos=loc?.left||innerWidth*.5;
    const select=()=>{
      this.select([]);this.seek(s.a,true);this.rangeHead=s.a;this.rangeTail=s.b;
      this.buttons();this.rail.visible();this.status('已选中第 '+(s.i+1)+' 章　·　'+mbFmt(s.b-s.a,b.fps))
    };
    const run=op=>{
      this.pause();
      if(this.change(()=>{this.pos=b.editChapter(f,op);this.choose([])})){
        this.seek(this.pos,true);this.status('章节已'+({up:'前移',down:'后移',remove:'删除'})[op]+'　·　Ctrl+Z 撤销');
        if(this.binSide==='index')$('mShelfBody').querySelector('[data-jump="'+this.pos+'"]')?.scrollIntoView({block:'nearest'})
      }
    };
    const erase=()=>confirmation('删除整章','将从全部轨道移除「'+(s.mark?.name||'开场')+'」的 '+mbFmt(s.b-s.a,b.fps)+'，并收起后方内容。可按 Ctrl+Z 撤销。','删除整章',()=>run('remove'),'clearbin');
    Library.menu(pos,loc?.bottom||innerHeight*.28,[
      ['选中本章范围　'+mbFmt(s.b-s.a,b.fps),select],
      ['循环试看这一章',()=>{select();this.change(()=>{this.d.in=s.a;this.d.out=s.b});this.player.loop=true;this.buttons();this.player.play()}],
      ['编辑章节标记…',()=>{this.seek(s.a);this.marker(s.mark)}],null,
      ['整章前移',()=>run('up'),s.prev==null],['整章后移',()=>run('down'),s.next==null],['删除整章并收起…',erase]
    ])
  }
});
