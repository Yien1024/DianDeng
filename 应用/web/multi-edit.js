'use strict';
Object.assign(BoardDesk.prototype,{
  split(all=false){
    const b=this.board;this.pause();
    this.change(()=>{
      let next=b.split(this.pos,[...this.selected],all);
      this.choose(next,next.find(id=>b.at(id).track===this.trackId)||next[0],false)
    })
  },
  stitch(){
    this.pause();this.change(()=>{
      let ids=this.board.stitch(this.items,this.pos);this.choose(ids,ids.find(id=>this.board.at(id).track===this.trackId)||ids[0],false)
    })
  },
  wipe(ripple=false){
    const b=this.board,r=this.range();this.pause();
    this.change(()=>{
      let start=this.pos;
      if(r){b.erase(...r,ripple);start=r[0]}
      else {if(this.items.length)start=Math.min(...this.items.map(c=>c.start));b.remove(this.items,ripple)}
      if(ripple)this.pos=Math.min(b.duration,start);
      this.choose([],null,false)
    })
  },
  copyItems(){
    const range=this.range();
    const rows=range?this.board.range(...range):this.items;
    if(!rows.length)throw Error('先选择需要复制的片段');
    this.clipboard=copy(rows);this.status('已复制 '+rows.length+' 个片段')
  },
  paste(mode='over',target=null){
    const b=this.board;let items=this.clipboard;
    if(!items?.length)throw Error('请先复制片段');
    let at=target??this.pos;
    this.pause();
    this.change(()=>{
      let rows=CutBoard.remap(copy(items));if(rows.some(c=>!b.track(c.track)))throw Error('原轨道已删除，请重新复制');
      let ids=b.place(rows,at,mode);this.choose(ids,ids[0],false);b.fixLinks();this.pos=at
    });this.rail.reveal()
  },
  addTrack(kind){
    this.change(()=>{
      const t=this.board.addTrack(kind);
      this.trackId=t.id;this.choose([],null,false);this.targetBus=true
    });
    this.rail.ensureTrack(this.trackId)
  },
  track(act,id,e={}){
    const b=this.board,t=id==='$main'?this.d.master:b.track(id);
    if(!t)return;
    const take=()=>{this.trackId=id;this.targetBus=true;this.pick='';this.focus=null;this.selected.clear();this.controls.direct=false};
    if(act==='menu'){this.menu('track',e.clientX,e.clientY,id);return}
    if(act==='inspector'){this.right('inspector',true);return}
    if(act==='pick'){
      take();this.render();this.rail.ensureTrack(id);return
    }
    if(act==='rename'){
      Library.promptName('轨道名称',t.name,name=>this.change(()=>{t.name=name}));return
    }
    if(act==='allLane'){
      let ids=b.sorted(id).map(c=>c.id);
      this.trackId=id;this.select(ids,ids[0],false);return
    }
    if(act==='deleteTrack'){
      const n=b.sorted(id).length;
      const erase=()=>this.change(()=>{
        b.dropTrack(t);if((this.d.trigger||'a1')===id)this.d.trigger=b.lanes('audio')[0].id;
        if(this.trackId===id)this.trackId=b.lanes('video').at(-1).id
      });
      if(n)confirmation('移除轨道「'+t.name+'」','时间线上的 '+n+' 个片段会一起移除，原始文件保留。','移除轨道',erase,'clearbin');else erase();return
    }
    this.change(()=>{
      if(['lock','mute','solo','limit'].includes(act)){
        t[act]=!t[act];
        if(act==='solo'&&t.solo)t.mute=false;
        if(act==='mute'&&t.mute)t.solo=false
      }else if(act==='collapse')t.collapsed=!t.collapsed;
      else if(act==='upTrack'||act==='downTrack'){if(!b.swapTrack(t,act==='upTrack'?-1:1))throw Error('已到同类轨道的边缘')}
      else if(act==='addLike'||act==='duplicateTrack'){
        let dest=b.addTrack(t.kind,t.name+(act==='duplicateTrack'?' 副本':' 2'),t.id);
        if(act==='duplicateTrack'){
          const uid=dest.id;
          Object.assign(dest,copy(t),{id:uid,name:dest.name,lock:false,solo:false,mute:true});
          let q=CutBoard.remap(copy(b.sorted(id)));
          for(let c of q)c.track=uid;
          b.items.push(...q);b.fixLinks()
        }
        this.trackId=dest.id;this.choose([],null,false);this.targetBus=true
      }else if(act==='enableAll')for(let q of b.tracks)q.solo=false;
      else if(act==='trigger')this.d.trigger=t.id;
      else if(act==='resetBus')Object.assign(t,CutBoard.bus(),{threshold:-18,ratio:3})
    });
    if(['upTrack','downTrack','addLike','duplicateTrack'].includes(act))this.rail.ensureTrack(this.trackId)
  },
  addMarker(where,name,note,color){
    let b=this.board;
    this.change(()=>{
      let m=b.markers.find(q=>q.f===where);
      if(m)Object.assign(m,{name,note,color});else b.markers.push({f:where,name,note,color})
    })
  },
  marker(m){
    const b=this.board,f=m?.f??Math.min(this.pos,Math.max(0,b.duration-1));
    m??=b.markers.find(q=>q.f===f);
    modal(titleBar('时间线标记 · '+mbFmt(f,b.fps),'marker')+
      '<label class="mbLine"><span>章节标题</span><input type="text" id="mbMarkName" value="'+safe(m?.name||'标记 '+pad(b.markers.length+1))+'" maxlength="90"></label>'+
      '<label class="mbLine"><span>颜色</span><input type="color" id="mbMarkColor" value="'+safe(m?.color||'#ffcb61')+'"></label>'+
      '<textarea id="mbMarkNote" placeholder="留给切片老师的备注" rows="3" maxlength="480">'+safe(m?.note)+'</textarea>'+
      '<div class="actions">'+(m?'<button id="mbMarkDelete" class="flat">删除标记</button>':'')+'<div class="grow"></div><button class="secondary" data-close>取消</button><button class="primary" id="mbMarkSave">保存</button></div>');
    if(m)$('mbMarkDelete').onclick=()=>{hideModal();this.change(()=>{this.d.markers=b.markers.filter(q=>q!==m)})};
    $('mbMarkSave').onclick=()=>{
      this.addMarker(f,$('mbMarkName').value.trim()||'标记',$('mbMarkNote').value.trim(),$('mbMarkColor').value);hideModal()
    };
    $('mbMarkName').onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')$('mbMarkSave').click()};
    $('mbMarkName').select()
  },
  newTitle(graphic=false){
    const b=this.board,range=this.range(true);
    const start=range?.[0]??this.pos,length=range?range[1]-range[0]:b.fps*(graphic?4:3);
    let t=b.track(this.trackId);
    const ok=this.change(()=>{
      t=b.choose('title',t?.kind==='title'?t.id:'',start,length,true);
      const label=graphic?'图文标题':'输入字幕';
      let q=CutBoard.item(t.id,start,length,'',label,{graphic,text:label,size:graphic?10:7.5,y:graphic?0:39,bold:true,fi:graphic?Math.round(.18*b.fps):0,fo:graphic?Math.round(.18*b.fps):0});
      b.items.push(b.fades(q));this.choose([q.id],q.id);this.pos=start;this.tool='select'
    });
    if(ok){this.rail.ensureTrack(t.id);this.editText(this.primary)}
  },
  editText(c){
    this.pause();this.select([c.id],c.id,false);this.right('inspector',true);
    let el=$('mProps').querySelector('textarea');if(el){el.focus();el.select()}
  },
  goTime(){
    const fps=this.board.fps;
    Library.promptName('跳到时间码或秒数',mbFmt(this.pos,fps),v=>{
      let parts=v.replaceAll('：',':').split(':').map(Number);
      if(!parts.length||parts.length>4||!parts.every(n=>Number.isFinite(n)&&n>=0))throw Error('请输入 时:分:秒:帧 或秒数');
      let f=parts.length===4?parts.pop():0;
      this.seek(f+parts.reduce((a,b)=>a*60+b,0)*fps,true)
    },'定位')
  },
  settings(){
    const b=this.board,d=b.doc;
    modal(titleBar('时间线设置','gear')+
      '<label class="mbLine"><span>时间线名称</span><input type="text" id="mbDocName" maxlength="80" value="'+safe(d.name)+'"></label>'+
      '<label class="mbLine"><span>画幅</span>'+mbRatioSelect('mbDocRatio',d.ratio)+'</label>'+
      '<label class="mbLine"><span>底色</span><input id="mbDocBg" type="color" value="'+safe(d.background||'#000000')+'"></label>'+
      '<label class="mbLine"><span>交叉叠化时长 / 秒</span><input type="number" id="mbCrossSec" step="0.05" min="0.05" max="8" value="'+(d.transition||.4)+'"></label>'+
      '<p class="subtle">'+b.fps+' fps　·　'+b.tracks.length+' 条轨道　·　'+b.items.length+' 个片段<br>新建时间线时可选择 30 或 60 fps，已有剪点按原帧率保存。</p>'+
      '<div class="actions"><button data-close class="secondary">取消</button><button class="primary" id="mbDocOK">应用</button></div>');
    $('mbDocOK').onclick=()=>{
      this.change(()=>{
        d.name=$('mbDocName').value.trim()||d.name;d.ratio=$('mbDocRatio').value;d.background=$('mbDocBg').value;
        d.transition=clamp(+$('mbCrossSec').value||.4,.05,8)
      });hideModal()
    }
  },
  help(){
    modal(titleBar('多轨剪辑 · 快捷键','help')+
      '<div class="mbHelp">'+[
        ['先把素材放上来','Ctrl+I 导入素材。右键素材选入点和出点。F9 插入，F10 覆盖，Shift+F12 追加。拖放到指定轨也可以。'],
        ['选择与移动','A 选择，Ctrl 多选，Shift 拖空白处框选。Alt 单选链接中的一项。N 吸附。按住 Ctrl 滚轮缩放时间线。'],
        ['裁剪与修剪','B 刀片。Ctrl+B 切开，Ctrl+Shift+B 切全部。拖动两端修剪，Shift 加波纹。T 卷动切口，Y 滑移源素材，Shift+Y 滑动中间片段。'],
        ['片头、片尾与源素材','Q 收掉片头到播放头，W 收掉播放头到片尾。F 匹配源帧。右键素材可替换所选内容并保留剪点。'],
        ['章节粗剪','索引 → 标记。点章节的更多按钮可以移动、循环或删除整章。Ctrl+Shift+S 先保存一份副本。'],
        ['删除与合并','Delete 留空，Shift+Delete 在所有未锁轨道上收掉时间。Alt+J 接回连续切口。不同素材可编组或合成为新素材。'],
        ['选择一段时间','R 拖选范围。I / O 设入点和出点，Alt+X 清除。M 加章节标记。Ctrl+G 编组，Ctrl+Shift+G 解组。'],
        ['播放与检查','空格播放，J / K / L 倒放、暂停和前进。← → 逐帧，↑ ↓ 找剪点。Shift+Z 适配时间线，Ctrl+F 专注预览。'],
        ['画面与声音','检查器里点菱形写关键帧。双击音量线加点，拉上角手柄做淡入淡出。混音器的 S 只控制独奏监听，M 静音会影响导出。'],
        ['保存与交付','自动保存到本机。Ctrl+Z 撤销，Ctrl+Shift+Z 重做，Ctrl+S 保存。Ctrl+E 交付视频或工程，Ctrl+Shift+E 拆分素材并交给其他软件接剪。']
      ].map(([s,p])=>'<section><b>'+s+'</b><p>'+p+'</p></section>').join('')+'</div><div class="actions"><button class="primary" data-close>知道了</button></div>','mbProjectDialog')
  },
  menu(kind,x,y,id){
    const b=this.board,c=this.primary,n=this.selected.size,d=this.d,t=b.track(id||this.trackId);
    const act=(s,cmd,disable=false)=>[s,()=>this.command(cmd),disable],tr=(s,cmd,disable=false)=>[s,()=>this.track(cmd,t.id),disable];
    const hasRange=this.range(),empty=!n&&!hasRange;
    const sep=null;
    let choices=[];
    const newRows=[['video','视频轨'],['audio','音频轨'],['title','字幕轨'],['fx','特效轨']].map(([kind,s])=>['新增'+s,()=>this.addTrack(kind)]);
    const trackAudio=this.items.find(q=>b.kind(q)==='audio'),pickedAudio=b.kind(c||{})==='audio'?c:trackAudio;
    const dest=b.track(pickedAudio?.track||this.trackId),src=dest?.kind==='audio'?dest:b.lanes('audio').find(q=>q.id===(d.trigger||'a1'))||b.lanes('audio')[0];
    const editAudio=(name,key)=>[name,()=>{if(pickedAudio)this.select([pickedAudio.id],pickedAudio.id,false);return this.command(key)},!pickedAudio];
    const retime=[act('匹配源帧　 F','match'),act('定格当前画面…','freeze'),act('倒放合成…','reverse',!n),act('动画与淡化预设…','motion',!n),act('分离人声 / 恢复原混音…','splitSpeech'),act('找回声音 / 铺开录音轨…','expandAudio',!this.originalAudio(c))];
    const quick=[act('波纹剪掉片头到播放头　 Q','trimHead'),act('波纹剪掉播放头到片尾　 W','trimTail')];
    const merges=[act('接回连续切口　 Alt+J','stitch',!n),act('合成为新素材…','compound',!n),sep,act('编组　 Ctrl+G','group',n<2),act('取消编组　 Ctrl+Shift+G','ungroup',!this.items.some(c=>c.group))];
    const joins=[act('链接选中片段　 Ctrl+Alt+L','link',n<2),act('解除链接','unlink',!this.items.some(c=>c.link))];
    const remove=[act('删除并留空　 Del','delete',empty),act('波纹删除　 Shift+Del','rippleDelete',empty)];
    const copyActions=[act('剪切　 Ctrl+X','cut',empty),act('复制　 Ctrl+C','copy',empty),act('粘贴　 Ctrl+V','paste',!this.clipboard),act('粘贴插入　 Ctrl+Shift+V','pasteInsert',!this.clipboard),act('原位后复制　 Ctrl+D','duplicate',!n)];
    const view=[act('适配整个时间线　 Shift+Z','fit'),act('专注预览　 Ctrl+F','expand'),act('标题安全框','guides'),act('切换画面直接调整','transform'),act('成片预览','preview'),sep,act('打开混音器','mixPage'),act('重置面板位置','resetView')];
    const markers=[act('添加标记　 M','mark'),act('上一个标记　 Shift+↑','prevMark'),act('下一个标记　 Shift+↓','nextMark'),act('查看标记索引','marksIndex'),act('本章范围、移动与删除…','chapter',!b.markers.length),sep,act('设置入点　 I','setIn'),act('设置出点　 O','setOut'),act('清除入出点　 Alt+X','clearIO'),act('跳到时间码…','goto')];
    const lanes=[act('所有轨道适应窗口','fitTracks'),act('增高轨道','taller'),act('降低轨道','shorter'),act('标准轨道高度','normal'),act('折叠全部轨道','fold'),act('展开全部轨道','unfold')];
    if(kind==='track'&&t){
      let rows=b.lanes(t.kind);
      choices=[tr('重命名…','rename'),['轨道检查器',()=>{this.track('pick',t.id);this.right('inspector',true)}],
        tr('选中本轨片段','allLane'),tr(t.collapsed?'展开轨道':'折叠轨道','collapse'),tr(t.lock?'解锁':'锁定','lock'),tr(t.mute?'重新启用':t.kind==='audio'?'静音':'隐藏轨道','mute')];
      if(t.kind==='audio')choices.push(tr(t.solo?'取消独奏':'独奏监听','solo'),tr('设为配乐避让的主声来源','trigger'),tr('清除所有独奏','enableAll'));
      choices.push(sep,tr('上移轨道','upTrack',rows[0]===t),tr('下移轨道','downTrack',rows.at(-1)===t),tr('新增同类轨道','addLike'),tr('复制整轨并停用','duplicateTrack'),tr('移除轨道…','deleteTrack',t.lock))
    }else if(kind==='clip'){
      choices=[act('在播放头分割　 Ctrl+B','split'),act('接回连续切口　 Alt+J','stitch'),act('合成为新素材…','compound'),act('交叉叠化　 Ctrl+T','crossfade'),sep,
        act(c?.enabled===false?'启用片段　 D':'停用片段　 D','enabled'),act('检查器 · 速度与时长','speed'),...retime,act('复制属性','copyAttrs'),act('粘贴属性','pasteAttrs',!this.propsCopy),sep,
        act('复制片段　 Ctrl+D','duplicate'),act(this.items.some(c=>c.group)?'取消编组':'编组',this.items.some(c=>c.group)?'ungroup':'group',n<2),...joins,sep,...remove]
    }else if(kind==='blank')choices=[...newRows,sep,act('消除当前位置的空隙','gap'),act('插入空白…','space'),...copyActions.slice(2,4),act('新建字幕','caption'),act('添加标记','mark')];
    else if(kind==='file')choices=[act('切换或新建时间线…　 Ctrl+N','projects'),act('导入素材…　 Ctrl+I','import'),act('保存　 Ctrl+S','save'),act('另存为副本　 Ctrl+Shift+S','copyBoard'),sep,act('时间线设置…','settings'),act('交付…　 Ctrl+E','export'),act('跨软件接剪…　 Ctrl+Shift+E','exchange'),act('导出剪辑工程…','xml'),sep,act('返回原工作区','exit'),act('项目管理器','home')];
    else if(kind==='edit')choices=[act('撤销　 Ctrl+Z','undo',!this.stack.length),act('重做　 Ctrl+Shift+Z','redo',!this.redos.length),sep,...copyActions,...remove,...quick,sep,act('全选　 Ctrl+A','all'),act('取消选择　 Ctrl+Shift+A','none'),act('选中播放头后的所有片段','after'),act('选中播放头前的所有片段','before')];
    else if(kind==='media')choices=[act('分割　 Ctrl+B','split'),act('分割所有未锁轨道　 Ctrl+Shift+B','splitAll'),...merges,...joins,sep,act('启用 / 停用　 D','enabled'),act('速度与时长…','speed'),...retime,act('测量与响度标准化…','loudness'),act('检测并修剪停顿…','silence'),act('导出调色 LUT…','saveLut'),act('复制属性','copyAttrs'),act('粘贴属性','pasteAttrs',!this.propsCopy)];
    else if(kind==='audio')choices=[
      act('打开混音器','mixPage'),['音轨效果 · '+b.num(src)+' '+src.name,()=>{this.right('inspector',true);this.track('pick',src.id)}],
      ['总线与输出限幅',()=>{this.right('inspector',true);this.track('pick','$main')}],newRows[1],sep,
      act('分离人声 / 恢复原混音…','splitSpeech'),act('找回声音 / 铺开录音轨…','expandAudio',!this.originalAudio(c)),editAudio('测量与响度标准化…','loudness'),editAudio('音量包络与淡化…','motion'),
      act('检测并修剪停顿…','silence'),act('本机听写为字幕…','listen',!bootInfo?.voice),sep,
      ['把 '+b.num(src)+' 设为配乐避让的主声',()=>this.track('trigger',src.id)],['清除所有独奏',()=>this.track('enableAll',src.id)],
      act(this.player.sound.mute?'恢复监听':'静音监听','mute')];
    else if(kind==='line'||kind==='more')choices=[...newRows,sep,act('插入空白…','space'),act('消除空隙','gap'),act('交叉叠化　 Ctrl+T','crossfade'),act('检测并修剪停顿…','silence'),act('添加字幕','caption'),act('添加标题','graphic'),sep,...lanes.slice(0,4),act('时间线设置…','settings')];
    else if(kind==='marks')choices=markers;
    else if(kind==='playback')choices=[act('播放 / 暂停　 空格','play'),act('后退播放　 J','j'),act('停止　 K','stop'),act('向前播放　 L','l'),act('循环　 /','loop'),sep,act('上个剪辑点　 ↑','prevEdit'),act('下个剪辑点　 ↓','nextEdit'),act('跳到开头　 Home','start'),act('跳到结尾　 End','end'),act('静音监听','mute'),act('导出效果预览','preview')];
    else if(kind==='view'||kind==='monitorMenu')choices=view;
    else if(kind==='newTrack')choices=newRows;
    else if(kind==='laneMenu')choices=lanes;
    else if(kind==='merge')choices=merges;
    else if(kind==='title')choices=[act('添加字幕 · 可导出 SRT','caption'),act('添加图文标题','graphic'),sep,act('导入字幕文件…','loadSub'),act('本机听写生成字幕…','listen',!bootInfo?.voice),act('批量校对字幕…','textList')];
    if(choices.length)Library.menu(x,y,choices)
  },
  keys(e){
    if(e.isComposing||!$('working').hidden)return;
    const k=e.key.toLowerCase(),ctrl=e.ctrlKey||e.metaKey,shift=e.shiftKey;
    if(k==='escape'){
      e.preventDefault();
      if(!$('dialog').hidden){hideModal();return}
      if(!$('assetMenu').hidden){Library.menuClose();return}
      if(this.rail.drag){this.rail.abort();return}
      if(this.pick){this.pick='';this.buttons();this.player.request();return}
      if(this.root.classList.contains('mbFull')){this.command('expand');return}
      if(e.target.matches?.('input,textarea,select')){e.target.blur();return}
      this.tool='select';this.command('none');return
    }
    if(!$('dialog').hidden)return;
    if(ctrl&&k==='s'){e.preventDefault();this.command(shift?'copyBoard':'save');return}
    if(e.target.matches?.('input:not([type=range]):not([type=checkbox]),textarea,select')||e.target.isContentEditable)return;
    const map=ctrl?{
      a:shift?'none':'all',b:shift?'splitAll':'split',c:'copy',x:'cut',v:shift?'pasteInsert':'paste',d:'duplicate',f:'expand',g:shift?'ungroup':'group',
      i:'import',l:e.altKey?'link':'links',t:'crossfade',n:'projects',z:shift?'redo':'undo',y:'redo',e:shift?'exchange':'export',o:'projects'
    }:e.altKey?{x:'clearIO',j:'stitch',arrowleft:'nudgeL',arrowright:'nudgeR'}:{
      ' ':'play',j:'j',k:'stop',l:'l',i:'setIn',o:'setOut',m:'mark',a:'select',b:'blade',t:'roll',r:'range',y:shift?'slide':'slip',d:'enabled',n:'snap',z:shift?'fit':null,
      delete:shift?'rippleDelete':'delete',backspace:shift?'rippleDelete':'delete',arrowleft:shift?'back10':'back',arrowright:shift?'next10':'next',
      arrowup:shift?'prevMark':'prevEdit',arrowdown:shift?'nextMark':'nextEdit',home:'start',end:'end','+':'plus','=':'plus','-':'minus','/':'loop',
      f:'match',q:'trimHead',w:'trimTail',f1:'help',f9:'insert',f10:'overwrite',f12:shift?'append':null,',':'nudgeL','.':'nudgeR'
    };
    if(map[k]){e.preventDefault();e.stopPropagation();if(!e.repeat||/^(back|next|nudge|plus|minus)/.test(map[k]))this.command(map[k])}
  },
  async command(k,el=null){
    if(!this.active)return;
    const b=this.board,d=b.doc,c=this.primary,items=this.items;
    try{
      if(k.startsWith('menu-')||['monitorMenu','laneMenu','newTrack','more','merge','title'].includes(k)){
        let r=el?.getBoundingClientRect();this.menu(k.replace('menu-',''),r?.left||innerWidth*.45,r?.bottom||innerHeight*.28);return
      }
      const changeAll=fn=>this.change(()=>{if(!items.length)throw Error('请先选择一个或多个片段');b.requireOpen(items);for(let x of items)fn(x)});
      switch(k){
        case 'exit':case 'goMedia':case 'goReview':case 'goCut':case 'home':await this.exit(k);return;
        case 'projects':await this.picker();return;
        case 'save':await this.save();toast('已保存到本机');return;
        case 'copyBoard':await this.copyBoard();return;
        case 'saveLook':case 'saveLut':this.saveLook(k==='saveLut');return;
        case 'import':await Library.choose();return;
        case 'assets':case 'shots':case 'stock':case 'index':this.bin(k);return;
        case 'mixer':case 'inspector':this.right(k);return;
        case 'hideRight':this.right('');return;
        case 'bus':this.track('pick',c?.track||'$main');this.right('inspector',true);return;
        case 'desk':this.controls.colorOpen=false;this.right('inspector',true);this.root.classList.remove('mbFull');return;
        case 'mixPage':this.right('mixer',true);return;
        case 'color':{
          let q=this.items.find(x=>b.kind(x)==='video')||[...b.items].reverse().find(x=>b.kind(x)==='video'&&x.start<=this.pos&&b.end(x)>this.pos)||b.items.find(x=>b.kind(x)==='video');
          if(!q)throw Error('先把一段画面放到时间线上');
          this.controls.colorOpen=true;this.select([q.id],q.id);this.right('inspector',true);
          if(q.start>this.pos||b.end(q)<=this.pos)this.seek(q.start);return
        }
        case 'settings':this.settings();return;
        case 'plugins':PluginDesk.open();return;
        case 'exchange':Exchange.open();return;
        case 'export':case 'xml':this.delivery(k==='xml'?'xml':'movie');return;
        case 'preview':await this.preview();return;
        case 'help':this.help();return;
        case 'play':this.player.toggle();return;
        case 'j':case 'l':{
          const dir=k==='j'?-1:1,s=this.player.shuttle;
          this.player.play(this.player.playing&&Math.sign(s)===dir?dir*Math.min(Math.abs(s)*2,4):dir);
          this.status((dir>0?'播放 ':'倒放 ')+Math.abs(this.player.shuttle)+'×');return
        }
        case 'stop':this.pause();this.status('');return;
        case 'goto':this.goTime();return;
        case 'start':this.seek(0);return;
        case 'end':this.seek(b.duration);return;
        case 'back':case 'next':case 'back10':case 'next10':this.seek(this.pos+(k.startsWith('back')?-1:1)*(k.endsWith('10')?10:1));return;
        case 'prevMark':case 'nextMark':case 'prevEdit':case 'nextEdit':{
          let points=k.endsWith('Mark')?b.markers.map(m=>m.f):b.items.flatMap(q=>[q.start,b.end(q)]);
          const prev=k.startsWith('prev');
          this.seek(prev?Math.max(0,...points.filter(f=>f<this.pos)):Math.min(b.duration,...points.filter(f=>f>this.pos)),true);return
        }
        case 'loop':this.player.loop=!this.player.loop;break;
        case 'mute':this.player.sound.mute=!this.player.sound.mute;break;
        case 'pick':case 'transform':{
          if(!c||!['video','title'].includes(b.kind(c)))throw Error('请先选中要调整的画面或文字');
          b.requireOpen([c]);this.pause();
          if(c.start>this.pos||this.pos>=b.end(c))this.seek(c.start);
          if(k==='pick'){this.pick=this.pick?'':c.id;this.controls.direct=false}
          else {this.controls.direct=!this.controls.direct;this.pick=''}
          break
        }
        case 'viewFit':if(!this.root.classList.contains('mbFull')){this.size();return}
        case 'expand':this.root.classList.toggle('mbFull');this.size();break;
        case 'guides':$('mGuides').hidden=!$('mGuides').hidden;break;
        case 'resetView':
          for(let key of ['--mbLeft','--mbRight','--mbLaneHeight'])this.root.style.removeProperty(key);
          this.rail.fitTracks=false;this.rail.h=1;this.root.classList.remove('mbFull');this.bin('assets',true);this.right('inspector',true);this.rail.fit();return;
        case 'fitTracks':this.rail.fitTracks=true;this.rail.root.scrollTop=0;this.rail.layout();return;
        case 'taller':case 'shorter':case 'normal':this.rail.fitTracks=false;this.rail.h=k==='normal'?1:clamp(this.rail.h+(k==='taller'?.25:-.25),.6,3);this.rail.layout();return;
        case 'fold':case 'unfold':this.change(()=>{for(let t of b.tracks)t.collapsed=k==='fold'});return;
        case 'fit':this.rail.fit();return;
        case 'plus':case 'minus':this.rail.zoomTo(this.rail.zoom+(k==='plus'?10:-10));return;
        case 'select':case 'blade':case 'range':case 'roll':case 'slip':case 'slide':this.tool=k;this.status('');if(k!=='range')this.rangeHead=this.rangeTail=null;this.rail.visible();break;
        case 'links':b.links=!b.links;this.status('音视频联动选择已'+(b.links?'打开':'关闭'));break;
        case 'snap':case 'ripple':this[k]=!this[k];this.status((k==='snap'?'吸附':'波纹修剪')+'已'+(this[k]?'打开':'关闭'));break;
        case 'undo':case 'redo':this.undo(k==='redo');return;
        case 'new':await this.picker();return;
        case 'insert':case 'overwrite':case 'append':this.insert(Library.chosen,null,null,false,k);return;
        case 'split':case 'splitAll':this.split(k==='splitAll');return;
        case 'stitch':this.stitch();return;
        case 'compound':case 'reverse':await this.compound(k==='reverse');return;
        case 'freeze':this.freezeStill();return;
        case 'match':await this.matchSource();return;
        case 'vup':VupKit.open();return;
        case 'splitSpeech':Speech.pick();return;
        case 'expandAudio':this.expandAudio();return;
        case 'syncMove':case 'syncSlip':this.pause();if(this.change(()=>b.syncToMate(c,k==='syncSlip')))this.seek(clamp(this.pos,c.start,b.end(c)-1));return;
        case 'chapter':this.chaptersAt(this.pos,el);return;
        case 'trimHead':case 'trimTail':this.fastTrim(k==='trimHead');return;
        case 'delete':case 'rippleDelete':this.wipe(k==='rippleDelete');return;
        case 'copy':case 'cut':this.copyItems();if(k==='cut')this.wipe(false);return;
        case 'paste':case 'pasteInsert':this.paste(k==='paste'?'over':'insert');return;
        case 'duplicate':this.copyItems();this.paste('over',Math.max(...this.clipboard.map(x=>b.end(x))));return;
        case 'group':case 'link':case 'ungroup':case 'unlink':this.change(()=>b.link(items,k.includes('group')?'group':'link',!k.startsWith('un')));return;
        case 'enabled':{
          if(items.some(q=>q.stemSet||q.stemOff!=null)){
            this.change(()=>StemEdit.enableSelection(b,items));return
          }
          const state=c?.enabled===false;changeAll(q=>q.enabled=state);return
        }
        case 'nudgeL':case 'nudgeR':if(items.length)this.change(()=>b.move(items,k==='nudgeL'?-1:1),'nudge');return;
        case 'crossfade':this.change(()=>{
          if(!c||!['audio','video'].includes(b.kind(c)))throw Error('请选择相邻的音频或视频片段');
          let n=b.crossfade(c,(d.transition||.4)*b.fps);this.status('交叉叠化　'+n+' 帧')
        });return;
        case 'gap':this.change(()=>{this.pos=b.gap(this.pos)});return;
        case 'space':Library.promptName('插入空白 · 秒数','1',v=>this.change(()=>{
          let f=Math.round(Number(v)*b.fps);if(!f||f<0)throw Error('请输入正数');
          b.space(this.pos,f)
        }));return;
        case 'copyAttrs':
          if(!c)throw Error('请先选中片段');this.propsCopy={kind:b.kind(c),obj:copy(c)};toast('已复制片段属性');return;
        case 'pasteAttrs':{
          if(!this.propsCopy||!items.some(q=>b.kind(q)===this.propsCopy.kind))throw Error('需要相同类型的片段');
          const {kind,obj}=this.propsCopy;
          const fields={audio:['db','pan','channels'],fx:['effect','amount','focus'],title:['size','bold','color','edge','box','shadow','stroke','x','y'],video:['x','y','scale','fit','opacity','rotate','flipX','flipY','left','right','top','bottom','key','grade']}[kind];
          changeAll(q=>{
            if(b.kind(q)!==kind)return;
            for(let k of fields)if(obj[k]!=null)q[k]=copy(obj[k]);else delete q[k];
            for(let k of fields)if(q.anim)delete q.anim[k];
            CutBoard.fade(q,'fi',obj.fi);CutBoard.fade(q,'fo',obj.fo);b.fades(q)
          });return
        }
        case 'speed':if(c){this.right('inspector',true);let q=$('mProps').querySelector('[data-group=timing]');if(q){q.open=true;q.scrollIntoView({block:'nearest'});q.querySelector('[data-field=rate]')?.select()}}return;
        case 'loudness':await this.loudness();return;
        case 'silence':this.silencePanel();return;
        case 'motion':this.motionPreset();return;
        case 'after':case 'before':case 'all':case 'none':{
          let ids=b.items.filter(q=>!b.track(q.track).lock&&(k==='all'||k==='after'&&q.start>=this.pos||k==='before'&&b.end(q)<=this.pos)).map(c=>c.id);
          this.select(ids,ids[0],false);return
        }
        case 'mark':this.marker();return;
        case 'loadSub':await this.loadSub();return;
        case 'listen':this.listen();return;
        case 'textList':this.textList();return;
        case 'styleLane':this.styleLane();return;
        case 'marksIndex':this.showMarks=true;this.bin('index',true);return;
        case 'setIn':case 'setOut':case 'clearIO':this.change(()=>{
          this.rangeHead=this.rangeTail=null;
          if(k==='clearIO'){d.in=d.out=null;return}
          if(k==='setIn'){d.in=Math.min(this.pos,Math.max(0,b.duration-1));if(d.out!=null&&d.out<=d.in)d.out=null}
          else {d.out=Math.min(b.duration,this.pos+1);if(d.in!=null&&d.in>=d.out)d.in=null}
        });return;
        case 'graphic':case 'caption':this.newTitle(k==='graphic');return
      }
      this.buttons();this.player.request()
    }catch(e){showError(e)}
  }
});
window.Multi=new BoardDesk();
