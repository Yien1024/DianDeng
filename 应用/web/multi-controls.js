'use strict';
const mbButtons=(items,cls='')=>items.map(([id,label,icon,tip])=>'<button class="mbMini '+cls+'" data-act="'+id+'" title="'+safe(tip||label)+'">'+(icon?ic(icon):'')+safe(label)+'</button>').join('');
const mbPath=(obj,k,def)=>k.split('.').reduce((p,x)=>p?.[x],obj)??def;
function mbAssign(obj,k,v){
  const keys=k.split('.');while(keys.length>1){const part=keys.shift();obj=obj[part]??={}}
  obj[keys[0]]=v
}
const mbField=(k,label,def,lo,hi,step=1,keyframe=false)=>{
  const data='data-field="'+k+'" data-default="'+def+'" min="'+lo+'" max="'+hi+'" step="'+step+'"';
  return '<div class="mbField" data-key="'+k+'"><span title="双击重置">'+safe(label)+'</span><input type="range" '+data+'><input type="number" '+data+'>'+
    (keyframe?'<button class="mbDiamond" data-keyframe="'+k+'" title="在播放头位置添加或移除关键帧">'+ic('diamond')+'</button>':'<button class="mbReset" data-reset="'+k+'" title="还原此项">'+ic('reset')+'</button>')+'</div>'
};
const mbCheck=(k,label,on=false)=>'<label class="mbCheck"><input type="checkbox" data-field="'+k+'" data-default="'+(+on)+'"><span>'+safe(label)+'</span></label>';
const mbChannels=()=>mbSelect('channels','声道映射',[['stereo','原立体声'],['mono','左右混合为单声道'],['left','左声道复制到两边'],['right','右声道复制到两边'],['swap','左右互换']],'stereo');
const mbSelect=(k,label,opts,def='')=>'<label class="mbLine"><span>'+safe(label)+'</span><select data-field="'+k+'" data-default="'+safe(def)+'">'+opts.map(([val,text])=>'<option value="'+safe(val)+'">'+safe(text)+'</option>').join('')+'</select></label>';
const mbColor=(k,name,def)=>'<label class="mbSwatch"><input type="color" data-field="'+k+'" data-default="'+def+'">'+safe(name)+'</label>';
const mbSection=(name,s,body,on=true,buttons='')=>'<details class="mbGroup" data-group="'+name+'" '+(on?'open':'')+'><summary><b>'+safe(s)+'</b>'+buttons+'</summary><div>'+body+'</div></details>';
const mbDbTag=d=>d<=-60?'−∞':(d>0?'+':'')+Number(d||0).toFixed(1);
const mbKnobs={x:0,y:0,scale:100,opacity:100,db:0};
class BoardControls{
  constructor(app){
    this.app=app;this.root=$('mProps');this.mix=$('mMixer');this.colorOpen=false;this.direct=false;this.mode='';this.pressed=null;
    this.root.oninput=e=>this.input(e.target,false);
    this.root.onchange=e=>this.input(e.target,true);
    this.root.onclick=e=>this.click(e);
    this.root.ondblclick=e=>{let key=e.target.closest('.mbField')?.dataset.key;if(key&&e.target.tagName==='SPAN')this.reset(key)};
    this.root.onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT')e.target.blur()};
    this.mix.oninput=e=>this.mixChange(e.target,false);
    this.mix.onchange=e=>this.mixChange(e.target,true);
    this.mix.onclick=e=>{
      let id=e.target.closest('[data-channel]')?.dataset.channel;
      let btn=e.target.closest('[data-button]')?.dataset.button;if(!btn)return;
      if(btn==='pick'){app.track('pick',id);app.right('inspector')}
      else if(btn==='reset'){
        let t=id==='$main'?this.b.doc.master:this.b.track(id);
        app.change(()=>Object.assign(t,CutBoard.bus(),{threshold:-18,ratio:3}))
      }else app.track(btn,id,e)
    };
    this.mix.ondblclick=e=>{
      let v=e.target.closest('[data-param]');
      if(v){v.value=0;this.mixChange(v,true)}
    };
    const box=$('mAdjust');
    box.onpointerdown=e=>this.down(e);box.onpointermove=e=>this.move(e);
    box.onpointerup=box.onpointercancel=box.onlostpointercapture=e=>this.up(e)
  }
  get b(){return this.app.board}
  get c(){return this.app.primary}
  get target(){
    if(this.c&&!this.app.targetBus)return this.c;
    return this.app.trackId==='$main'?this.b.doc.master:this.b.track(this.app.trackId)||this.b.doc.master
  }
  get local(){return this.c?clamp(this.app.pos-this.c.start,0,this.c.len-1):0}
  get isClip(){return !!this.c&&!this.app.targetBus}
  get kind(){return this.isClip?this.b.kind(this.c):this.target.kind||'master'}
  get editable(){return !this.isClip||!this.b.track(this.c.track).lock}
  read(k,fallback){
    let o=this.target;
    if(k==='time')return o.start/this.b.fps;
    if(k==='length')return o.len/this.b.fps;
    if(k==='rate')return o.rate*100;
    if(k==='fi'||k==='fo')return (o[k]||0)/this.b.fps;
    if(this.isClip&&k in mbKnobs)return CutBoard.value(o,k,this.local,fallback);
    return mbPath(o,k,fallback)
  }
  setParam(o,k,val,at){
    if(o.anim?.[k]?.length)CutBoard.point(o,k,at,val);else mbAssign(o,k,val)
  }
  timeBlock(c,kind){
    const time=(k,name,max=14400)=>'<label><span>'+name+'</span><input type="number" step="0.001" min="0" max="'+max+'" data-field="'+k+'" data-default="0"></label>';
    let media=['video','audio'].includes(kind)&&!c.still;
    let s='<div class="mbTimes">'+time('time','开始 / 秒')+time('length','时长 / 秒')+(media?time('off','素材入点',86400):'')+'</div>';
    if(media)s+='<div class="mbRate"><span>速度 %</span><input type="number" step="1" min="25" max="400" data-field="rate" data-default="100">'+
        [50,100,150,200].map(n=>'<button class="mbMini" data-speed="'+n+'">'+(n/100)+'×</button>').join('')+'</div>';
    if(media)s+='<div class="mbRow">'+mbButtons([['match','匹配源帧'],...(kind==='video'?[['freeze','定格']]:[]),['reverse','倒放合成']])+'</div>';
    if(media&&kind==='video'&&this.app.originalAudio(c))s+='<div class="mbRow">'+mbButtons([['splitSpeech','分离人声','wave'],['expandAudio','铺开录音轨','mixer']])+'</div>';
    if(media&&kind==='audio')s+='<div class="mbRow">'+mbCheck('loop','循环素材')+'</div>';
    if(kind!=='fx')s+='<div class="mbTimes">'+time('fi','淡入 / 秒')+time('fo','淡出 / 秒')+'</div>';
    return mbSection('timing','时间与速度',s,true)
  }
  clipPanel(c){
    const k=this.b.kind(c);
    let body='<div class="mbClipBar"><input type="text" data-field="name" maxlength="90" title="修改片段名"><button class="mbMini eye" data-act="enabled" title="切换启用 D">'+ic(c.enabled===false?'noeye':'eye')+'</button><button class="mbMini" data-act="delete" title="删除">'+ic('clearbin')+'</button></div>';
    if(this.app.selected.size>1)body+='<div class="mbInfo">已选 '+this.app.selected.size+' 个片段　·　正在调整 '+safe(this.b.num(this.b.track(c.track)))+'</div>';
    if(!this.editable)body+='<div class="mbInfo">轨道已锁定。点轨道左侧的锁图标解锁。</div>';
    const sync=this.b.drift(c);
    if(sync)body+='<div class="mbInfo mbSyncOff">与 '+this.b.num(this.b.track(sync.mate.track))+' 的源帧相差 '+(sync.delta>0?'+':'')+sync.delta+' 帧</div><div class="mbRow">'+
      mbButtons([['syncMove','移动回同步'],['syncSlip','滑移回同步']])+'</div>';
    const move=mbButtons([['transform','画面拖动','expandView']]);
    if(k==='title'){
      body+=mbSection('text',c.graphic?'图文标题':'字幕','<textarea data-field="text" maxlength="800" rows="3" placeholder="输入文字"></textarea><div class="mbRow">'+
        mbColor('color','文字','#ffffff')+mbColor('edge','描边','#14141b')+mbCheck('bold','加粗',true)+mbCheck('box','底色')+'</div>'+
        mbField('size','字号 %',7.5,2,32,.1)+mbField('stroke','描边',6,0,25,.5)+mbField('shadow','阴影',2,0,15,.5)+
        mbField('x','水平位置',0,-100,100,.1)+mbField('y','垂直位置',39,-100,100,.1)+mbCheck('graphic','作为图文叠加，不写入 SRT')+
        '<div class="mbRow">'+mbButtons([['styleLane','整轨应用样式','font'],['textList','批量校对','transcript']])+'</div>',true,move)
    }
    if(k==='audio'){
      body+=mbSection('sound','片段音频',mbField('db','音量 dB',0,-60,18,.1,true)+mbChannels()+mbField('pan','左右平衡',0,-100,100)+
         '<div class="mbRow">'+mbButtons([['loudness','响度标准化','levels'],['silence','检测停顿'],['bus','轨道效果']])+'</div>'+
         '<div class="mbRow">'+mbButtons([['splitSpeech',c.stemSet?'切换原混音 / 分轨':'分离人声和背景','wave']])+'</div>'+
         '<div class="mbInfo">双击波形内的音量线，加一个关键帧。</div>');
      const origin=this.app.originalAudio(c);
      if(origin?.tracks.length>1){
        const choices=origin.tracks.map((x,i)=>[origin.uid(i),(x.name||'音轨 '+(i+1))+' · '+(x.codec||'')]);
        if(!choices.some(row=>row[0]===c.asset))choices.push([c.asset,'原录音轨']);
        body+=mbSection('streams','源文件轨道',mbSelect('asset','原始音轨',choices)+
          '<div class="mbRow">'+mbButtons([['expandAudio','铺开录音轨','mixer']])+'</div>')
      }
    }
    if(k==='fx'){
      body+=mbSection('fx','调整特效',mbSelect('effect','效果',[...Library.effects.map(x=>[x.effect,x.name]),['punch','画面推近']])+
        (c.effect==='mirror'?'':mbField('amount',c.effect==='punch'?'放大 %':'强度 %',100,0,100))+
        (['punch','impact'].includes(c.effect)?mbField('focus','主体位置',50,0,100)+(c.effect==='punch'?mbCheck('primaryOnly','只推近主回放，保留上层素材位置'):''):''))
    }
    if(k==='video'){
      let tabs='<div class="mbTabs"><button data-act="transformPane" class="'+(!this.colorOpen?'chosen':'')+'">'+ic('movie')+'画面</button><button data-act="colorPane" class="'+(this.colorOpen?'chosen':'')+'">'+ic('grade')+'调色与抠像</button></div>';
      body+=tabs;
      if(this.colorOpen){
        body+=mbSection('key','色度键','<div class="mbRow">'+mbCheck('key.enabled','启用抠像')+mbColor('key.color','底色','#00ff00')+mbButtons([['pick','取色','pipette']])+'</div>'+
          '<div class="mbRow">'+mbButtons([['green','绿幕'],['blue','蓝幕'],['resetKey','重置']])+'</div>'+
          mbField('key.similarity','颜色容差',28,.1,99,.1)+mbField('key.softness','边缘柔化',12,0,100,.1)+mbField('key.spill','溢色抑制',52,0,100),true);
        const luts=Library.items.filter(m=>m.kind==='lut'||m.hasCube).map(m=>[m.id,m.name]);
        body+=mbSection('grade','一级调色',mbSelect('grade.lut','LUT',[['','无'],...luts])+mbField('grade.mix','LUT 强度',100,0,100)+
          [['temperature','色温'],['tint','色调'],['exposure','曝光',-3,3,.01],['contrast','对比度'],['saturation','饱和度',-100,150],['vibrance','自然饱和度'],['hue','色相',-180,180]].map(([id,s,lo=-100,hi=100,step=1])=>mbField('grade.'+id,s,0,lo,hi,step)).join('')+
          '<div class="mbRow">'+mbButtons([['resetGrade','重置调色','reset'],['saveLook','保存为预设','send']])+'</div>')
      }else{
        body+=mbSection('visual','变换',mbSelect('fit','画面适配',[['contain','完整显示'],['fill','填充画面'],['stretch','拉伸至画幅']],'contain')+
          mbField('scale','缩放 %',100,3,300,.1,true)+mbField('x','水平位置',0,-180,180,.1,true)+mbField('y','垂直位置',0,-180,180,.1,true)+
          mbField('rotate','旋转角度',0,-180,180,.1)+mbField('opacity','不透明度',100,0,100,.1,true)+
          '<div class="mbRow">'+mbCheck('flipX','水平翻转')+mbCheck('flipY','垂直翻转')+mbButtons([['clearVisual','重置','reset']])+'</div>',true,move);
        body+=mbSection('crop','裁剪',mbField('left','左 %',0,0,90,.1)+mbField('right','右 %',0,0,90,.1)+mbField('top','上 %',0,0,90,.1)+mbField('bottom','下 %',0,0,90,.1),false)
      }
    }
    if(['video','audio'].includes(k))body+=this.animationPanel(c);
    body+=this.timeBlock(c,k);
    body+=mbSection('tags','片段与标记','<div class="mbRow">'+mbColor('colorTag','片段颜色',mbColors[k])+mbButtons([['moreClip','更多操作','more']])+'</div>');
    return body
  }
  animationPanel(c){
    let count=new Set(Object.values(c.anim||{}).flat().map(q=>q.f)).size;
    return '<div class="mbAnim"><span>'+ic('diamond',!!count)+' 关键帧 '+count+'</span><div class="grow"></div>'+
      mbButtons([['prevKey','上一个','left'],['nextKey','下一个','right'],['clearKeys','清除','reset']])+'</div>'+
      '<div class="mbRow">'+mbButtons([['motion',this.b.kind(c)==='audio'?'音量包络与淡化':'动画与淡化预设','diamond']])+'</div>'
  }
  busPanel(t){
    const main=t===this.b.doc.master,master='总线';
    let body=main?'<div class="mbClipBar"><b>'+ic('mixer')+'　总混音</b></div>':'<div class="mbClipBar"><input type="text" data-field="name" maxlength="38">'+mbButtons([['moreTrack','更多','more']])+'</div>';
    if(!main){
      body+='<div class="mbRow mbBusRow">'+mbCheck('lock','锁定')+mbCheck('mute',t.kind==='audio'?'静音':'隐藏')+
        (t.kind==='audio'?mbCheck('solo','独奏'):'')+mbColor('color','轨道色',mbColors[t.kind])+'</div>'
    }
    if(!main&&t.kind!=='audio'){
      body+=mbSection('lane','轨道管理','<div class="mbRow">'+mbButtons([['upTrack','上移'],['downTrack','下移'],['addLike','新增同类轨道','plus']])+'</div><div class="mbRow">'+mbButtons([['allLane','选中本轨片段'],['collapse','折叠 / 展开'],['deleteTrack','移除轨道']])+'</div>')+
        mbSection('editHelp','在时间线上操作','<p>拖动片段中间来移动，两端可修剪，上方白点调整淡入或淡出。选中一段后按 Ctrl+B 切开，按 Alt+J 接回连续的切口。</p><p>想跨轨多选，用 Ctrl 逐个点选，或按住 Shift 从空白处框选。</p>');return body
    }
    body+=mbSection('level',main?'主输出':'轨道混音',mbField('db','推子 dB',0,-60,18,.1)+mbChannels()+mbField('pan','左右平衡',0,-100,100)+
      (main?mbCheck('limit','输出限幅，预防过载',true):
        t.id!==(this.b.doc.trigger||'a1')?mbCheck('duck','主声出现时自动压低本轨'): '<div class="mbInfo">本轨作为配乐避让的主声来源。</div>')+
      mbSelect('$trigger','主声来源',this.b.lanes('audio').map(x=>[x.id,this.b.num(x)+' · '+x.name]),'a1'));
    body+=mbSection('eq','均衡器','<canvas class="mbEq" id="mEq"></canvas>'+
      mbSelect('hp','低切滤波',[[0,'关闭'],[55,'55 Hz'],[80,'80 Hz'],[100,'100 Hz'],[120,'120 Hz'],[150,'150 Hz']],'0')+
      mbField('lo','低频 180 Hz',0,-15,15,.1)+mbField('mid','中频 1.2 k',0,-15,15,.1)+mbField('hi','高频 6.2 k',0,-15,15,.1)+
      '<div class="mbRow">'+mbButtons([['voiceEq','口播清晰'],['softEq','柔和'],['resetEq','还原','reset']])+'</div>');
    body+=mbSection('comp','动态处理',mbCheck('compress','启用压缩')+mbField('threshold','阈值 dB',-18,-42,-4,.5)+mbField('ratio','压缩比',3,1,12,.1));
    if(!main)body+='<div class="mbRow mbBusRow">'+mbButtons([['prevBus','上一轨','left'],['nextBus','下一轨','right'],['master','总混音','mixer']])+'</div>';
    return body
  }
  show(){
    if(!this.app.active)return;
    const key=(this.isClip?this.c.id:this.target.id||'$main')+this.colorOpen;
    let same=key===this.mode,saved=this.root.scrollTop;
    let open=Object.fromEntries([...this.root.querySelectorAll('details')].map(q=>[q.dataset.group,q.open]));
    this.mode=key;
    this.root.innerHTML=this.isClip?this.clipPanel(this.c):this.busPanel(this.target);
    $('mTargetName').textContent=this.isClip?this.b.num(this.b.track(this.c.track))+'　'+(this.c.name||'片段'):this.target===this.b.doc.master?'主输出':this.b.num(this.target)+'　'+this.target.name;
    if(same)for(let el of this.root.querySelectorAll('details'))if(el.dataset.group in open)el.open=open[el.dataset.group];
    if(!this.editable)for(let el of this.root.querySelectorAll('input,button,select,textarea'))el.disabled=true;
    this.sync();this.root.scrollTop=same?saved:0
  }
  sync(skip=null){
    if(!this.app.active)return;
    for(let el of this.root.querySelectorAll('[data-field]')){
      if(el===skip||el===document.activeElement&&el.matches('input[type="number"],textarea,input[type=text]'))continue;
      let k=el.dataset.field,def=el.dataset.default||'',v=k==='$trigger'?this.b.doc.trigger||'a1':this.read(k,def);
      if(el.type==='checkbox')el.checked=v===true||v==='1'||v===1;
      else el.value=['number','range'].includes(el.type)?round(Number(v)):v
    }
    if(this.isClip)for(let el of this.root.querySelectorAll('[data-keyframe]')){
      let q=this.c.anim?.[el.dataset.keyframe]||[];
      el.classList.toggle('animated',!!q.length);el.classList.toggle('here',q.some(p=>p.f===this.local))
    }
    if($('mEq'))this.curve();
    this.mixSync(skip)
  }
  input(el,final){
    const k=el.dataset.field;if(!k||!this.editable||!el.isConnected)return;
    const app=this.app,o=this.target,b=this.b;
    let val=el.value;
    if(el.type==='number'&&!final)return;
    if(el.type==='checkbox')val=el.checked;
    if(['number','range'].includes(el.type)){
      if(!val||!Number.isFinite(Number(val))){el.value=round(this.read(k,0));return}
      val=clamp(Number(val),Number(el.min),Number(el.max))
    }
    if(k==='hp')val=Number(val);
    const structural=['time','length','off','rate','effect','asset','loop','$trigger','lock','mute','solo'];
    if(!final&&structural.includes(k))return;
    const refresh=final&&structural.includes(k);
    app.change(()=>{
      if(this.isClip)b.requireOpen([o]);
      let sync=[o,...b.items.filter(c=>c!==o&&o.link&&c.link===o.link&&b.links&&app.selected.has(c.id))];
      switch(k){
        case 'time': b.move(sync,Math.round(val*b.fps)-o.start);break;
        case 'length': b.trim(sync,'right',Math.round(val*b.fps)-o.len,false,app.ripple);break;
        case 'off': b.slip(sync,Math.round((val-o.off)*b.fps/o.rate));break;
        case 'rate': b.rate(sync,val/100,app.ripple);break;
        case 'fi':case 'fo': CutBoard.fade(o,k,Math.min(o.len-o[k==='fi'?'fo':'fi'],Math.round(val*b.fps)));break;
        case 'loop':
          o.loop=val;
          if(!val){let n=b.durationOf(o);if(n)o.off%=n;o.len=Math.min(o.len,b.maxLength(o));Object.assign(o,b.piece(o,o.start,o.start+o.len,true))}
          break;
        case '$trigger': b.doc.trigger=val;break;
        case 'name':o.name=final?val.trim()||'未命名':val;break;
        case 'text':o.text=val;if(!o.graphic)o.name=val.slice(0,32)||'字幕';break;
        default: this.setParam(o,k,val,this.local)
      }
    },'field:'+(o.id||'master')+':'+k,refresh);
    if(!refresh){
      if(k==='name'&&!this.isClip||k==='color')app.rail.layout();
      this.sync(el)
    }
  }
  reset(k){
    let el=this.root.querySelector('[data-field="'+k+'"]');if(!el||!this.editable)return;
    el.value=el.dataset.default;this.input(el,true)
  }
  click(e){
    const el=e.target.closest('button');if(!el||!this.editable)return;
    e.preventDefault();
    let {reset,keyframe,act,speed}=el.dataset;
    const app=this.app,c=this.c,t=this.target,b=this.b;
    if(reset){this.reset(reset);return}
    if(keyframe){
      let f=this.local,v=CutBoard.value(c,keyframe,f,mbKnobs[keyframe]);
      app.change(()=>CutBoard.point(c,keyframe,f,v,c.anim?.[keyframe]?.some(p=>p.f===f)));return
    }
    if(speed){let box=this.root.querySelector('[data-field="rate"]');box.value=speed;this.input(box,true);return}
    let id=t.id;
    switch(act){
      case 'colorPane':case 'transformPane':this.colorOpen=act==='colorPane';this.show();return;
      case 'moreClip':case 'moreTrack':app.menu(act==='moreClip'?'clip':'track',e.clientX,e.clientY,id);return;
      case 'green':case 'blue': app.change(()=>c.key={...c.key,color:act==='green'?'#00ff00':'#0000ff',enabled:true});return;
      case 'resetKey': app.pick='';app.change(()=>delete c.key);return;
      case 'resetGrade': app.change(()=>delete c.grade);return;
      case 'clearVisual': app.change(()=>{
        for(let k of ['fit','flipX','flipY','x','y','rotate','opacity','scale','left','right','top','bottom'])delete c[k];
        delete c.anim
      });return;
      case 'prevKey':case 'nextKey':{
        let pts=Object.values(c.anim||{}).flat().map(q=>q.f+c.start).sort((x,y)=>x-y);
        let next=act==='prevKey'?pts.findLast(f=>f<app.pos):pts.find(f=>f>app.pos);
        if(next!=null)app.seek(next);else toast('这个方向没有更多关键帧');return
      }
      case 'clearKeys':app.change(()=>{
        for(let k in c.anim||{})c[k]=CutBoard.value(c,k,this.local,mbKnobs[k]);
        delete c.anim
      });return;
      case 'bus':app.track('pick',c.track);return;
      case 'master':app.track('pick','$main');return;
      case 'prevBus':case 'nextBus':{
        let all=b.lanes('audio'),q=all[(all.indexOf(t)+all.length+(act==='prevBus'?-1:1))%all.length];
        if(q)app.track('pick',q.id);return
      }
      case 'voiceEq':case 'softEq':case 'resetEq':
        app.change(()=>Object.assign(t,act==='voiceEq'?{lo:-1.5,mid:2.5,hi:1.5,hp:80}:act==='softEq'?{lo:2,mid:0,hi:-2.5,hp:55}:{lo:0,mid:0,hi:0,hp:0}));return;
      case 'upTrack':case 'downTrack':case 'addLike':case 'allLane':case 'collapse':case 'deleteTrack':app.track(act,id,e);return;
      default:if(act)app.command(act,el)
    }
  }
  curve(){
    let el=$('mEq'),w=el.clientWidth,h=el.clientHeight,t=this.target;
    if(!w||!h)return;
    const r=devicePixelRatio;el.width=Math.round(w*r);el.height=Math.round(h*r);
    let ctx=el.getContext('2d');ctx.scale(r,r);ctx.lineWidth=1;
    const xp=f=>w*Math.log(f/20)/Math.log(1000);
    ctx.fillStyle='#89919f';ctx.font='9px Segoe UI';
    for(let f of [30,100,300,1000,3000,10000]){
      let x=xp(f);ctx.fillRect(x,0,.35,h-12);
      ctx.fillText(f<1000?f:f/1000+'k',x-6,h-3)
    }
    for(let v of [-12,0,12])ctx.fillRect(0,(h-10)*(.5-v/40),w,.4);
    ctx.beginPath();
    const bump=(x,q)=>Math.exp(-.5*(Math.log2(x/q)/.98)**2);
    for(let i=0;i<=w;i++){
      let f=20*Math.pow(1000,i/w),v=(t.lo||0)*bump(f,180)+(t.mid||0)*bump(f,1200)+(t.hi||0)*bump(f,6200)-10*Math.log10(1+((t.hp||0)/f)**4);
      ctx.lineTo(i,(h-10)*(.5-v/40))
    }
    ctx.strokeStyle='#55dac0';ctx.lineWidth=1.5;ctx.stroke();ctx.lineTo(w,h-10);ctx.lineTo(0,h-10);ctx.closePath();
    ctx.fillStyle='#53d3b41b';ctx.fill()
  }
  mixer(){
    let b=this.b;
    let output=[...b.lanes('audio'),b.doc.master].map(t=>{
      const main=t===b.doc.master,id=main?'$main':t.id,num=main?'BUS':b.num(t);
      let name=main?'总混音':t.name;
      return '<section class="mbChannel '+(main?'mbMaster':'')+'" data-channel="'+id+'"><button data-button="pick" class="mbStripName" title="'+safe(name)+' · 点击调整均衡器和动态处理">'+
        '<strong>'+num+'</strong><span>'+safe(name)+'</span></button><button data-button="pick" class="mbInsert" title="进入效果设置"><i>EQ</i><i>压缩</i></button>'+
        '<div class="mbPan"><input title="左右平衡 · 双击回中" type="range" data-param="pan" min="-100" max="100"><small></small></div>'+
        '<div class="mbSolo">'+(main?'<button data-button="limit" title="启用输出限幅">限幅</button>':'<button data-button="solo" title="独奏监听">S</button><button data-button="mute" title="静音">M</button>')+'</div>'+
        '<div class="mbFader"><div class="mbTicks">'+[18,12,6,0,-6,-12,-24,-36,-48,-60].map(x=>'<b style="top:'+((18-x)*100/78)+'%">'+(x===-60?'−∞':x)+'</b>').join('')+'</div>'+
        '<input type="range" data-param="db" min="-60" max="18" step=".1" title="推子 · 双击归零">'+
        '<div class="mbLED"><div></div></div></div><div class="mbPeak">−∞</div>'+
        '<input type="number" data-param="db" min="-60" max="18" step=".1" aria-label="'+safe(name)+' 音量 dB">'+
        '<button data-button="reset" title="重置本轨的混音和均衡器">重置</button></section>'
    }).join('');
    let left=this.mix.scrollLeft;this.mix.innerHTML=output;this.mix.scrollLeft=left;this.mixSync()
  }
  mixChange(el,final){
    const id=el.closest('[data-channel]')?.dataset.channel,k=el.dataset.param;
    if(!k||!id||!final&&el.type==='number')return;
    const t=id==='$main'?this.b.doc.master:this.b.track(id);
    if(!t)return;
    let n=clamp(Number(el.value)||0,+el.min,+el.max);
    this.app.change(()=>t[k]=n,'strip:'+id+':'+k,false);
    if(final)el.value=n;this.sync(el)
  }
  mixSync(skip=null){
    for(let row of this.mix.querySelectorAll('[data-channel]')){
      const id=row.dataset.channel;
      let t=id==='$main'?this.b.doc.master:this.b.track(id);if(!t)continue;
      for(let el of row.querySelectorAll('[data-param]'))if(el!==skip&&el!==document.activeElement)el.value=t[el.dataset.param]??0;
      for(let el of row.querySelectorAll('[data-button]'))el.classList.toggle('lit',!!t[el.dataset.button]);
      row.querySelector('.mbPan small').textContent=t.pan?(t.pan<0?'左 ':'右 ')+Math.abs(t.pan):'中置';
      row.querySelector('.mbInsert i').classList.toggle('lit',!!(t.hp||t.lo||t.mid||t.hi));
      row.querySelector('.mbInsert i:last-child').classList.toggle('lit',!!t.compress)
    }
  }
  tick(scene,f){
    let now=performance.now(),app=this.app;
    if(app.rightSide==='mixer'&&(!this.tickAt||now-this.tickAt>40)){
      this.tickAt=now;
      for(let row of this.mix.children){
        let n=app.player.playing?app.player.sound.peaks[row.dataset.channel]??-60:-60;
        row.querySelector('.mbLED div').style.height=clamp(-n/60,0,1)*100+'%';
        let peak=row.querySelector('.mbPeak');peak.textContent=mbDbTag(n);peak.classList.toggle('over',n>0)
      }
    }
    const node=$('mAdjust'),box=$('mBox'),c=this.c;
    node.classList.toggle('pipette',!!app.pick);
    if(app.pick){node.hidden=false;box.hidden=true;return}
    node.hidden=!this.direct||!this.isClip||!this.editable||!['video','title'].includes(this.kind)||f<c.start||f>=this.b.end(c)||app.player.playing;
    if(node.hidden)return;
    let g=scene.list.find(q=>q.id===c.id)?.geo;
    if(this.kind==='title'){
      let title=$('mText').querySelector('[data-title="'+c.id+'"]');
      if(title)g={x:.5+(c.x||0)*.01,y:.5+(c.y??39)*.01,r:0,w:title.offsetWidth/node.clientWidth,h:title.offsetHeight/node.clientHeight}
    }
    box.hidden=!g;if(!g)return;
    Object.assign(box.style,{left:100*g.x+'%',top:100*g.y+'%',width:100*g.w+'%',height:100*g.h+'%',transform:'translate(-50%,-50%) rotate('+g.r+'rad)'})
  }
  down(e){
    if(e.button!==0)return;
    const app=this.app;
    if(app.pick){
      let col=app.player.sample(e);if(!col){toast('请点击素材画面内的底色');return}
      const item=this.b.at(app.pick);app.pick='';
      app.change(()=>{this.b.requireOpen([item]);item.key={...item.key,enabled:true,color:col}});return
    }
    if(!this.c||!this.editable||$('mBox').hidden)return;
    e.preventDefault();app.pause();
    let c=this.c,r=$('mScreen').getBoundingClientRect(),p=$('mBox').getBoundingClientRect();
    this.pressed={id:c.id,s:app.snapShot(),x:e.clientX,y:e.clientY,w:r.width,h:r.height,tx:CutBoard.value(c,'x',this.local,0),ty:CutBoard.value(c,'y',this.local,this.kind==='title'?39:0),z:this.kind==='title'?c.size||7.5:CutBoard.value(c,'scale',this.local,100),
      a:p.left+p.width/2,b:p.top+p.height/2,scale:!!e.target.closest('i')};
    $('mAdjust').setPointerCapture(e.pointerId)
  }
  move(e){
    const p=this.pressed;if(!p)return;
    const c=this.b.at(p.id);if(!c)return;
    let title=this.b.kind(c)==='title',dx=(e.clientX-p.x)/p.w*100,dy=(e.clientY-p.y)/p.h*100;
    if(p.scale){
      const s=p.z*Math.hypot(e.clientX-p.a,e.clientY-p.b)/Math.max(1,Math.hypot(p.x-p.a,p.y-p.b));
      this.setParam(c,title?'size':'scale',round(title?clamp(s,2,32):clamp(s,3,300)),this.local)
    }else{
      let n=title?100:180,soft=v=>Math.abs(v)<.75&&!e.altKey?0:round(clamp(v,-n,n));
      this.setParam(c,'x',soft(p.tx+dx),this.local);this.setParam(c,'y',soft(p.ty+dy),this.local)
    }
    this.app.player.request();this.sync()
  }
  up(){
    const p=this.pressed;if(!p)return;
    this.pressed=null;this.app.commit(p.s)
  }
}
