'use strict';
const ColorDesk=(()=>{
  const bands={lift:'暗部',gamma:'中间调',gain:'亮部',offset:'偏移'};
  const en={lift:'Lift',gamma:'Gamma',gain:'Gain',offset:'Offset'};
  const controls=[
    ['temperature','色温',0,-100,100],['tint','色调',0,-100,100],['exposure','曝光',0,-3,3,.05],
    ['contrast','对比度',0,-100,100],['pivot','中心点',45,0,100],['saturation','饱和度',0,-100,150],
    ['vibrance','自然饱和度',0,-100,100],['hue','色相',0,-180,180]
  ];
  let picker=null,mirrored=false,scopeMode='parade',lastScope=0,scopePending=0;
  const openState=()=>!$('colorDesk').hidden;
  function open(){
    if(reviewActive)editCurrentMark();
    if(!clip||reviewActive)return;
    if(sourceMode)setSourceMode(false);
    if(!Library.canLook(Library.active()))Library.select('');
    $('colorDesk').hidden=false;document.body.classList.add('grading');
    MixMonitor.stopMove();switchPane('layer');build();
    requestAnimationFrame(()=>{sourceLayout();MixMonitor.tick(true)})
  }
  function close(){
    if(!openState())return;
    $('colorDesk').hidden=true;document.body.classList.remove('grading');
    MixMonitor.bypass(false);mirrored=false;
    if(clip){showInspector(inspectorOn);if(pane==='layer')inspector();requestAnimationFrame(drawAll)}
  }
  function read(field,def=0){
    let l=Library.active(),obj=Library.target();
    if(!obj)return def;
    let v=field.startsWith('visual.')?(l||clip.visual)?.[field.slice(7)]:field.split('.').reduce((p,k)=>p?.[k],obj);
    return v??def
  }
  function write(field,value){
    let l=Library.active(),obj=Library.target();
    if(field.startsWith('visual.')){
      obj=l||(clip.visual??={});field=field.slice(7)
    }
    const parts=field.split('.');
    for(let k of parts.slice(0,-1))obj=(obj[k]??={});
    obj[parts.at(-1)]=value
  }
  function row(key,title,def,a,b,step=1,slide=true){
    b=Math.max(a,b);
    let v=read(key,def);
    const common=' data-field="'+key+'" aria-label="'+title+'" min="'+round(a)+'" max="'+round(b)+'" step="'+step+'" value="'+round(v)+'" data-default="'+def+'"';
    return '<div class="gradeField'+(slide?'':' compact')+'"><span title="双击重置">'+title+'</span>'+
      (slide?'<input type="range"'+common+'>':'')+'<input type="number"'+common+'><button title="重置'+title+'" data-zero="'+key+'">'+ic('reset')+'</button></div>'
  }
  function dropdown(title,key,opts,def='',id=''){
    const v=read(key,def);
    return '<label class="gradeSelect"><span>'+title+'</span><select id="'+id+'" data-field="'+key+'">'+opts.map(([id,t])=>
      '<option value="'+safe(id)+'"'+(v===id?' selected':'')+'>'+safe(t)+'</option>').join('')+'</select></label>'
  }
  function check(k,label,def=false,id=''){
    return '<label class="layerCheck"><input id="'+id+'" data-field="'+k+'" type="checkbox" '+(read(k,def)?'checked':'')+'><span>'+label+'</span></label>'
  }
  const button=(id,label,icon='',cls='flat')=>'<button id="'+id+'" class="'+cls+'">'+(icon?ic(icon):'')+label+'</button>';
  const section=(label,body,tools='',name='')=>'<section class="inspectBlock '+name+'"><div class="blockTitle">'+label+'<div class="grow"></div>'+tools+'</div>'+body+'</section>';
  function titlePicker(l){
    let choices=[['','V1　主画面'],...(clip.layers||[]).filter(x=>!openState()||Library.canLook(x)).map(x=>[x.id,Library.label(x)])];
    return '<div class="layerChooser row"><select id="layerChoice" title="选择要编辑的图层">'+choices.map(([id,t])=>'<option value="'+safe(id)+'" '+(id===Library.selected?'selected':'')+'>'+safe(t)+'</option>').join('')+'</select>'+
      (l?'<button id="toggleLayer" class="iconbtn" title="'+(l.enabled===false?'启用':'停用')+'图层">'+ic(l.enabled===false?'noeye':'eye')+'</button><button id="eraseLayer" class="iconbtn" title="移除图层">'+ic('clearbin')+'</button>':'')+'</div>'
  }
  function colorBlock(){
    let g=Library.target()?.grade||{};
    let choices=[['','无 LUT'],...Library.items.filter(x=>x.kind==='lut'||x.hasCube).map(m=>[m.id,m.name+(m.offline?' · 离线':'')])];
    if(g.lut&&!choices.some(x=>x[0]===g.lut))choices.push([g.lut,'素材离线']);
    return section('一级调色',dropdown('LUT','grade.lut',choices,'','chooseLUT')+(g.lut?row('grade.mix','LUT 强度',100,0,100):'')+
      controls.map(a=>row('grade.'+a[0],...a.slice(1))).join('')+
      '<div class="row gradeActions">'+button('newLUT','导入 LUT','plus')+button('bakeLUT','导出 .cube','send')+'</div>',
      button('restoreColour','重置','reset','textbtn'),'colorBlock')
  }
  function keyBlock(){
    let v=Library.target()?.key||{};
    return section(check('key.enabled','绿幕抠像',false,'keyOn'),
      '<div class="keyColors"><input type="color" id="keyColor" aria-label="抠除颜色" data-field="key.color" value="'+safe(v.color||'#00ff00')+'">'+
      button('pickKey','取色','pipette')+button('makeGreen','绿幕')+button('makeBlue','蓝幕')+'</div>'+
      (v.enabled?row('key.similarity','颜色容差',28,.1,99,.1)+row('key.softness','边缘柔化',12,0,100,.1)+row('key.spill','溢色抑制',52,0,100):'')+
      (v.enabled&&!Library.active()?'<div class="blockNote">把新背景放在 V0。没有背景时，透明区域显示为黑色。</div>':''),
      button('restoreKey','重置','reset','textbtn'),'keyBlock')
  }
  function transformBlock(){
    return section('变换',dropdown('画面适配','visual.fit',[['contain','完整显示'],['fill','铺满并裁切'],['stretch','拉伸填满']],'contain','layerFit')+
      row('visual.scale','缩放 %',100,3,350,.1)+row('visual.x','水平位置',0,-150,150,.1)+row('visual.y','垂直位置',0,-150,150,.1)+
      row('visual.rotate','旋转角度',0,-180,180,.1)+row('visual.opacity','不透明度',100,0,100),
      button('toggleMove','画面拖拽','expandView','textbtn')+button('restoreMotion','重置','reset','textbtn'))
  }
  function mediaBlock(l){
    let m=Library.get(l.asset);
    const visual=Library.canLook(l),audio=m?.audio;
    const limit=Math.min(cutPlan.duration-l.start,m?.duration?m.duration-(l.offset||0):Infinity);
    let startEnd='<div class="timeFields">'+row('start','开始 / 秒',0,0,cutPlan.duration-.03,.001,false)+row('length','时长 / 秒',1,.033,limit,.001,false)+'</div>';
    if(m?.duration)startEnd+=row('offset','素材入点',0,0,Math.max(0,m.duration-.033),.001);
    startEnd+='<div class="followSetting">'+check('follow','开始时间跟随原片剪点')+'</div>';
    if(l.start+l.length>cutPlan.duration+.01)startEnd+='<p class="blockNote">素材超出片尾，导出时只保留片内部分。</p>';
    let part=section('时间线',startEnd+(visual?dropdown('画面轨道','track',[['v3','V3　叠加 2'],['v2','V2　叠加 1'],['back','V0　背景']],'v2','laneChoice'):''),
      button('locateLayer','定位','pin','textbtn')+button('copyLayer','复制','plus','textbtn'));
    if(l.track==='fx')return part+section('效果',l.effect==='mirror'?'<div class="blockNote">在此区间左右翻转整个画面，字幕正常显示。</div>':row('amount','强度',100,0,100));
    if(m?.offline||!m)part+='<div class="offlineNote">原素材已离线。'+(m?button('fixOffline','重新链接','chain'):'请重新导入素材。')+'</div>';
    if(audio)part+=section(check('sound','使用素材声音',l.track==='a3'),row('volume','音量 %',100,0,200));
    part+=section(visual&&audio?'画面和声音淡化':audio?'声音淡化':'画面淡化',row('fadeIn','淡入 / 秒',0,0,l.length/2,.01)+row('fadeOut','淡出 / 秒',0,0,l.length/2,.01));
    return part
  }

  function inspector(keep=false){
    if(!clip)return;
    let root=$('layerPane'),top=root.scrollTop,l=Library.active();
    const art=Library.canLook(l);
    const actions='<div class="row gradeActions">'+button('saveLook','存为特效预设','send')+(openState()?'':button('gradeLayer','调色页','grade'))+'</div>';
    root.innerHTML=titlePicker(l)+(art?actions:'')+
       (openState()?colorBlock()+keyBlock():art?keyBlock()+transformBlock():'')+
       (l&&!openState()?mediaBlock(l):'')+(art&&!openState()?colorBlock():'')+
       (!l&&!openState()?'<div class="blockNote">当前调整整条 V1 主画面。需要只影响几秒时，将内置特效拖到 FX 轨。</div>':'');
    const bind=(name,fn)=>{let el=root.querySelector('#'+name);if(el)el.onclick=fn};
    $('layerChoice').onchange=e=>Library.select(e.target.value);
    bind('locateLayer',()=>{pauseMedia();go(axisInfo().source(Math.min(cutPlan.duration-.03,l.start+.018)))});
    bind('eraseLayer',()=>Library.remove(l));
    bind('copyLayer',()=>Library.duplicate(l));
    bind('toggleLayer',()=>{beforeChange();l.enabled=l.enabled===false;Library.changed(true)});
    bind('toggleMove',()=>MixMonitor.move(!MixMonitor.moving));
    bind('gradeLayer',open);
    bind('restoreMotion',()=>{beforeChange();if(l){for(let k of ['x','y','scale','rotate','opacity','fit'])delete l[k]}else delete clip.visual;Library.changed(true)});
    bind('restoreKey',()=>{beforeChange();delete Library.target().key;MixMonitor.stopMove();Library.changed(true)});
    bind('restoreColour',resetGrade);
    bind('makeGreen',()=>keyColor('#00ff00'));
    bind('makeBlue',()=>keyColor('#0000ff'));
    bind('pickKey',()=>MixMonitor.move(true,true));
    bind('newLUT',()=>Library.choose('lut'));
    bind('bakeLUT',()=>save('lut'));
    bind('saveLook',()=>save('preset'));
    bind('fixOffline',()=>Library.choose('link',l.asset));
    bindWidgets(root);root.scrollTop=keep?top:0;
    updateFields()
  }
  function keyColor(c){
    beforeChange();let v=Library.target();
    v.key={...v.key,enabled:true,color:c};Library.changed(true)
  }
  function resetGrade(){
    beforeChange();delete Library.target().grade;Library.changed(true)
  }
  function save(type){
    let isLut=type==='lut';
    Library.promptName(isLut?'导出调色 LUT':'保存调色与抠像参数',isLut?'我的调色':'我的特效',async name=>{
      let folder=await request('folder');if(!folder)return;
      const obj=Library.target();
      const result=await perform('savePreset',{folder,name,type,grade:obj.grade||{},key:obj.key||{}},'保存预设',name,
        isLut?'保存 33 阶 RGB 调色表。抠像与位置保持独立。':'保存可再编辑的调色与绿幕设置，包含已套用的 LUT。');
      if(result.errors?.length)throw Error(result.errors[0].message);
      Library.assign(result);
      if(Library.opened){Library.setGroup(isLut?'lut':'effect');Library.highlight(result.added[0])}
      modal(titleBar('已保存并加入素材库','check')+'<p>'+safe(result.path)+'</p><div class="actions"><button id="openPreset" class="secondary">打开文件夹</button><button class="primary" data-close>完成</button></div>');
      $('openPreset').onclick=()=>request('reveal',{path:result.folder})
    },'选择文件夹')
  }
  function setField(el,forced){
    let k=el.dataset.field,raw=el.value,box=el.type==='checkbox';
    let v=box?el.checked:el.tagName==='SELECT'||el.type==='color'?raw:raw===''?null:clamp(Number(raw),+el.min,+el.max);
    if(forced!=null)v=forced;
    if(v==null||Number.isNaN(v))return;
    if(sourceMode)setSourceMode(false);
    beforeChange('layer'+Library.selected+k);
    write(k,v);
    let l=Library.active();
    if(l&&(k==='start'||k==='follow'))Library.bindTime(l);
    if(k==='key.color')write('key.enabled',true);
    if(l&&['start','offset','length'].includes(k)){
      let d=Library.get(l.asset)?.duration||0;
      l.length=round(Math.min(l.length,cutPlan.duration-l.start,d?d-(l.offset||0):Infinity));
      l.fadeIn=Math.min(l.fadeIn||0,l.length*.5);l.fadeOut=Math.min(l.fadeOut||0,l.length*.5)
    }
    if(k==='track'||k==='start'||k==='length'||k==='offset'){pauseMedia();drawTrim()}
    updateFields(el);MixMonitor.tick(true);markChanged();
    if(el.tagName==='SELECT'||box||el.type==='color'||forced!=null){
      Library.changed(true)
    }
  }
  function bindWidgets(root){
    for(let el of root.querySelectorAll('[data-field]')){
      if(el.tagName==='SELECT'||el.type==='checkbox'||el.type==='color')el.onchange=()=>setField(el);
      else{
        el.oninput=()=>setField(el);
        el.onchange=()=>{
          if(el.type==='number')el.value=read(el.dataset.field,+el.dataset.default);
          if(['start','length','offset'].includes(el.dataset.field))Library.changed(true,true)
        };
        el.onkeydown=e=>{if(e.key==='Enter')el.blur()}
      }
    }
    for(let btn of root.querySelectorAll('[data-zero]')){
      const el=btn.closest('.gradeField').querySelector('input');
      btn.onclick=()=>setField(el,+el.dataset.default);
      btn.closest('.gradeField').querySelector('span').ondblclick=btn.onclick
    }
  }
  function updateFields(skip=null){
    if(!clip)return;
    for(let input of list('#layerPane [data-field],#colorDesk [data-field]')){
      if(input===skip||input.type==='checkbox'||input.type==='color'||input.tagName==='SELECT')continue;
      let v=read(input.dataset.field,+input.dataset.default);
      if(+input.value!==v)input.value=round(v)
    }
    if(!openState())return;
    for(let w of list('[data-wheel]')){
      const k=w.dataset.wheel,p=read('grade.'+k,{});
      const dot=w.querySelector('.wheelDot');
      dot.style.left=(50+47*(p.x||0))+'%';dot.style.top=(50+47*(p.y||0))+'%';
      const x=p.x||0,y=p.y||0;
      const vals=[p.l||0,-y*56,.866*x*56+.5*y*56,-.866*x*56+.5*y*56];
      for(let [i,span] of [...w.parentElement.querySelectorAll('.wheelDigits b')].entries())span.textContent=(vals[i]/100).toFixed(2)
    }
  }
  function wheelHtml(k){
    return '<div class="wheelGroup"><div class="row wheelTitle"><strong>'+bands[k]+'</strong><small>'+en[k]+'</small>'+
      '<button class="iconbtn small" data-clear="'+k+'" title="重置'+bands[k]+'">'+ic('reset')+'</button></div>'+
      '<div class="wheelDisc" data-wheel="'+k+'" title="拖动偏色，双击重置"><div class="wheelDot"></div></div>'+
      '<div class="wheelDigits"><b></b><b></b><b></b><b></b></div>'+
      '<input class="wheelLum" type="range" min="-100" max="100" step="1" data-default="0" data-field="grade.'+k+'.l" value="0" aria-label="'+bands[k]+'亮度"></div>'
  }
  function build(){
    if(!openState())return;
    let desk=$('colorDesk');
    desk.innerHTML='<section class="wheels"><div class="gradeTitle row">'+ic('grade')+'<b>一级调色</b><span>色轮</span><div class="grow"></div><small>'+safe(Library.label(Library.active()))+'</small>'+
      button('beforeColour','对比原画','twoViews','flat'+(mirrored?' active':''))+button('zeroAll','重置','reset')+'</div><div class="wheelsGrid">'+
      Object.keys(bands).map(wheelHtml).join('')+'</div></section>'+
      '<section class="scopes"><div class="gradeTitle row">'+ic('wave')+'<b>示波器</b><div class="grow"></div><select id="scopeMode"><option value="parade">RGB 分量图</option><option value="wave">亮度波形</option><option value="hist">直方图</option></select>'+button('backToEdit','时间线','editPage')+'</div><div class="scopeFrame"><canvas id="scopeCanvas"></canvas></div></section>';
    bindWidgets(desk);updateFields();
    $('zeroAll').onclick=resetGrade;
    $('beforeColour').onclick=()=>{mirrored=!mirrored;$('beforeColour').classList.toggle('active',mirrored);MixMonitor.bypass(mirrored)};
    $('backToEdit').onclick=close;
    $('scopeMode').value=scopeMode;$('scopeMode').onchange=e=>{scopeMode=e.target.value;lastScope=0;MixMonitor.tick()};
    for(let b of list('[data-clear]'))b.onclick=()=>{
      beforeChange();const g=Library.target().grade;if(g)delete g[b.dataset.clear];Library.changed(true)
    };
    for(let disc of list('[data-wheel]')){
      const k=disc.dataset.wheel;
      disc.onpointerdown=e=>{
        if(e.button!==0)return;
        picker=disc;disc.setPointerCapture(e.pointerId);beforeChange();disc.onpointermove(e)
      };
      disc.onpointermove=e=>{
        if(picker!==disc)return;
        const r=disc.getBoundingClientRect();
        let x=((e.clientX-r.left)/r.width-.5)/.47,y=((e.clientY-r.top)/r.height-.5)/.47;
        const d=Math.max(1,Math.hypot(x,y));
        write('grade.'+k+'.x',round(x/d));write('grade.'+k+'.y',round(y/d));
        updateFields();MixMonitor.tick();markChanged()
      };
      disc.onpointerup=disc.onpointercancel=disc.onlostpointercapture=()=>picker=null;
      disc.ondblclick=()=>desk.querySelector('[data-clear="'+k+'"]').click()
    }
    lastScope=0;MixMonitor.tick(true)
  }

  const scan=document.createElement('canvas'),sw=218,sh=122;
  scan.width=sw;scan.height=sh;
  const reader=scan.getContext('2d',{willReadFrequently:true});
  function scope(image,window){
    if(!openState()||!$('scopeCanvas'))return;
    let t=performance.now();clearTimeout(scopePending);
    if(t-lastScope<95){
      scopePending=setTimeout(()=>MixMonitor.tick(),102-(t-lastScope));return
    }
    lastScope=t;
    const ctx=paintCanvas($('scopeCanvas'));if(!ctx)return;
    const {g,w,h}=ctx;
    const [u,v,du,dv]=window||[0,0,1,1],mw=image.videoWidth||image.width,mh=image.videoHeight||image.height;
    if(!mw||!mh||w<=35||h<=40)return;
    reader.drawImage(image,u*mw,v*mh,du*mw,dv*mh,0,0,sw,sh);
    let data=reader.getImageData(0,0,sw,sh).data;
    const colors=['#ff5649','#44eb98','#5d96ff'];
    g.fillStyle='#17171a';g.fillRect(0,0,w,h);
    g.font='10px Consolas';g.textAlign='right';g.textBaseline='middle';g.lineWidth=.65;
    let left=30,top=11,bottom=h-12,tw=w-left-8,th=bottom-top;
    for(let i=0;i<=8;i++){
      let y=bottom-i*th/8;
      g.fillStyle=i%2?'#2a2b31':'#383940';g.fillRect(left,y,tw,.65);
      if(i%2===0){g.fillStyle='#8f929c';g.fillText(scopeMode==='hist'?Math.round(i*12.5)+'%':Math.round(1023*i/8),left-5,y)}
    }
    for(let i=0;i<=12;i++){
      g.fillStyle=i%4?'#222329':'#393b44';g.fillRect(left+tw*i/12,top,.7,th)
    }
    g.globalCompositeOperation='lighter';
    if(scopeMode==='hist'){
      let bins=colors.map(()=>new Uint32Array(256));
      for(let j=0;j<data.length;j+=4)for(let k=0;k<3;k++)bins[k][data[j+k]]++;
      let peak=Math.max(...bins.flatMap(a=>[...a]));
      for(let k=0;k<3;k++){
        g.beginPath();g.moveTo(left,bottom);
        for(let i=0;i<256;i++)g.lineTo(left+tw*i/255,bottom-th*Math.sqrt(bins[k][i]/peak));
        g.lineTo(left+tw,bottom);g.closePath();g.fillStyle=colors[k]+'66';g.strokeStyle=colors[k];g.fill();g.stroke();
      }
    }else{
      let parts=scopeMode==='wave'?1:3;
      let points=new Uint8ClampedArray(sw*256*4);
      for(let k=0;k<parts;k++){
        points.fill(0);
        let rgb=parts===1?[160,217,255]:[[255,57,35],[45,246,103],[72,132,255]][k];
        for(let i=0;i<sw*sh;i++){
          let c=parts===1?Math.round(.2126*data[4*i]+.7152*data[4*i+1]+.0722*data[4*i+2]):data[i*4+k];
          let pos=4*((255-c)*sw+i%sw);
          points[pos]=rgb[0];points[pos+1]=rgb[1];points[pos+2]=rgb[2];points[pos+3]+=54
        }
        const tile=document.createElement('canvas');tile.width=sw;tile.height=256;
        tile.getContext('2d').putImageData(new ImageData(points,sw,256),0,0);
        g.drawImage(tile,left+k*tw/parts,top,tw/parts,th)
      }
    }
    g.globalCompositeOperation='source-over'
  }
  $('pageColor').onclick=()=>openState()?close():open();
  return {get opened(){return openState()},close,open,inspector,updateFields,build,scope}
})();
