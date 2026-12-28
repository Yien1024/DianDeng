'use strict';
// The original clock is authoritative even when a proxy reloads or playback seeks backwards.
const LiveCC=(()=>{
  const themes={
    clear:['白字黑边','#ffffff','#13131d','#ffda63',false,6],
    lemon:['奶油黄','#fff7e6','#211924','#ffda63',false,7],
    ink:['黑底白字','#fafafa','#11131d','#ffdf7b',true,0],
    mint:['薄荷绿','#f6fffe','#0d222a','#7dffe1',false,6],
    peach:['蜜桃粉','#fff8fc','#29152d','#ffb2cf',false,6],
    blue:['浅海蓝','#f3f9ff','#10172c','#6cdcff',false,6]
  };
  const sizes=[5.3,6.1,7.1],sizeNames=['小号','中号','大号'];
  const height=51;
  let follow=true,rows=[],shown=[],indices=new Map(),current=null,pinned=null,editing=false,prev=-2,lastWindow='',shouldPaint=false;
  const isOpen=()=>!$('ccPanel').hidden;
  const selected=()=>state.review.captionStyle??={theme:'clear',place:'safe',size:1};
  const config=(theme,hot=false)=>{
    const style=FullSpan.active()?selected():{theme:'clear',place:'safe',size:1};
    const meta=themes[theme]||themes[style.theme]||themes.clear;
    return {color:hot?meta[3]:meta[1],edge:meta[2],box:meta[4],stroke:meta[5],shadow:2,bold:true,
       size:(sizes[style.size]||6.1)+(hot?.25:0),x:0,y:style.place==='top'?-34:style.place==='low'?40:33.5}
  };
  function dress(el,style,H){
    let fs=H*style.size*.01;
    Object.assign(el.style,{top:(50+style.y)+'%',left:'50%',fontSize:fs+'px',lineHeight:'1.26',fontWeight:700,
      color:style.color,background:style.box?style.edge+'cc':'transparent',padding:style.box?'.08em .25em':'0',
      webkitTextStroke:style.box?'0px':(fs*style.stroke*.02)+'px '+style.edge,
      textShadow:style.box?'none':'0 '+fs*.035+'px 2px #0009'})
  }
  function layout(){
    if(!FullSpan.active()||!project)return;
    const v=$('reviewPlayer'),aspect=project.meta.width/project.meta.height,H=Math.min(v.clientHeight,v.clientWidth/aspect);
    const screen=$('reelSubtitle');
    Object.assign(screen.style,{width:aspect*H+'px',height:H+'px',fontSize:''});
    dress(screen.firstElementChild,config(),H)
  }
  function mode(){
    const on=FullSpan.active();
    $('ccOpen').hidden=!on;
    if(!on){
      close();
      $('reelSubtitle').firstElementChild.removeAttribute('style')
    }
  }
  function activeAt(t){
    let l=0,r=rows.length;
    while(l<r){let mid=l+((r-l)>>1);if(rows[mid].a<=t+.0001)l=mid+1;else r=mid}
    const x=rows[l-1];
    return x&&x.b>t?x:null
  }
  function indexText(){
    const str=$('ccSearch').value.trim().toLowerCase();
    shown=rows.filter(x=>(!sequenceMode||x.inside)&&(!str||x.text.toLowerCase().includes(str)||clock(x.a,true).includes(str)));
    indices=new Map(shown.map((x,i)=>[x.id,i]));lastWindow='';
    $('ccCount').textContent=str?'找到 '+shown.length+' 条':'段内 '+reelCaptions.length+' 条 · 全场 '+rows.length+' 条';
    $('ccRows').scrollTop=0;paint()
  }
  function paint(){
    if(!isOpen())return;
    const area=$('ccRows');
    if(!rows.length){
      area.innerHTML='<div class="ccNone">这场回放还没有字幕。'+(bootInfo?.voice&&project.meta.tracks.length?'<button class="secondary" id="ccListen">本机听写全场</button>':'')+'<button class="secondary" id="ccSub">导入字幕文件</button><small>将另存一份分析，当前剪辑会保留。</small></div>';
      if($('ccListen'))$('ccListen').onclick=()=>rebuild('listen');
      $('ccSub').onclick=()=>rebuild('sub');
      return
    }
    if(!shown.length){area.innerHTML='<div class="empty">没有匹配的台词</div>';return}
    const first=clamp(Math.floor(area.scrollTop/height)-4,0,shown.length-1);
    const end=Math.min(shown.length,first+Math.ceil(area.clientHeight/height)+10);
    const sig=[first,end,current?.id,pinned?.id].join('/');
    if(lastWindow===sig)return;
    lastWindow=sig;
    const top=area.scrollTop;
    area.innerHTML='<div style="height:'+shown.length*height+'px;position:relative">'+shown.slice(first,end).map((x,i)=>
      '<button style="top:'+(first+i)*height+'px" data-line="'+(first+i)+'" class="ccLine'+(x===current?' ccPlaying':'')+(x===pinned?' ccPinned':'')+(x.inside?' inSpan':'')+'" title="'+safe(x.text)+'"><time>'+clock(x.a,true,true)+'   —   '+clock(x.b,true,true)+(x.changed?'　已改':'')+'</time><span>'+safe(x.text||'（已隐藏）')+'</span></button>').join('')+'</div>';
    area.scrollTop=top
  }
  function load(q,c){
    const old=pinned?.id;rows=[];current=pinned=null;prev=-2;editing=false;
    const settings=selected();$('ccSkin').value=settings.theme;$('ccPlacement').value=settings.place;$('ccSize').textContent=sizeNames[settings.size];
    $('reelSubtitle').hidden=true;
    for(const [i,[a,b,text]] of project.lines.entries()){
      let [left,right]=c.timing?.[i]||[a,b];
      if(c.extra?.some(y=>y.text?.trim()&&Math.min(right,y.b)-Math.max(left,y.a)>.08))continue;
      rows.push({id:i,a:left,b:right,text:c.edits?.[i]??text,inside:Math.min(right,q.b)-Math.max(left,q.a)>=.069,
        changed:c.edits?.[i]!=null||!!c.timing?.[i]})
    }
    (c.extra||[]).forEach((x,i)=>rows.push({...x,id:-1-i,inside:Math.min(x.b,q.b)-Math.max(x.a,q.a)>=.069}));
    rows.sort((l,r)=>l.a-r.a||l.b-r.b);
    reelCaptions=rows.filter(x=>x.inside&&x.text);
    if(old!=null&&isOpen())pinned=rows.find(r=>r.id===old);
    $('reelCC').hidden=false;
    $('reelCC').title=rows.length?'显示或隐藏跟播字幕  C':'添加本机字幕';
    $('reelCC').classList.toggle('lit',!!state.review.captions&&!!rows.length);
    $('reelCC').setAttribute('aria-pressed',String(!!state.review.captions&&!!rows.length));
    if(isOpen()){indexText();setEditor(pinned)}
    layout();sync()
  }
  async function rebuild(mode){
    try{
      pauseReel();let sub=mode==='sub'?await request('choose',{kind:'subtitle'}):'';
      if(mode==='sub'&&!sub)return;
      const meta=project.meta;
      let opts={...project.options,mode,sub,embedded:null};
      await saveNow();
      const got=await perform('analyze',{path:meta.path,options:opts},'为回放生成字幕',meta.name,'只使用本机处理，原项目保留。');
      openProject(got,'off',currentScope==='inside10'?'span20':currentScope);
      state.review.captions=true;saveReview();open()
    }catch(e){showError(e)}
  }
  function sync(){
    if(!FullSpan.active()||!reelSelected)return;
    const row=activeAt(reelAt),screen=$('reelSubtitle'),el=screen.firstElementChild;
    let value=row?.text;
    if(editing&&pinned&&row?.id===pinned.id)value=$('ccText').value;
    if(!state.review.captions||!value){if(!screen.hidden)screen.hidden=true}
    else{
      if(el.textContent!==value)el.textContent=value;
      if(screen.hidden)screen.hidden=false
    }
    if(prev===row?.id)return;
    prev=row?.id;current=row;
    if(!isOpen())return;
    if(follow&&!editing&&row){
      pinned=row;setEditor(row);center(row)
    }
    paint()
  }
  function center(row){
    let i=indices.get(row?.id);
    if(i==null)return;
    let area=$('ccRows');
    area.scrollTop=Math.max(0,i*height-(area.clientHeight-height)*.43);paint()
  }
  function setFollow(on){
    follow=on;
    $('ccFollow').classList.toggle('lit',on);$('ccFollow').setAttribute('aria-pressed',String(on));
    if(on&&current){pinned=current;setEditor(current);center(current)}
  }
  function setEditor(row){
    const ok=!!row&&row.id>=0;
    $('ccEdit').hidden=!rows.length;
    $('ccBatch').hidden=!rows.length;
    $('ccSettings').hidden=!rows.length;
    $('ccAt').textContent=ok?clock(row.a,true,true)+' — '+clock(row.b,true,true):'选一句修改';
    for(const id of ['ccSave','ccBegin','ccEnd','ccText','ccUndo'])$(id).disabled=!ok;
    $('ccText').value=ok?row.text:'';
    if(ok)$('ccUndo').disabled=!row.changed;
    editing=false
  }
  function selectRow(row){
    if(!row)return;
    pauseReel();setFollow(false);pinned=row;
    setEditor(row);paint();seekReel(clamp(row.a+.03,sequenceMode?reelSelected.a:0,sequenceMode?reelSelected.b-.02:project.meta.duration));
  }
  function open(search=false){
    if(!FullSpan.active())return;
    $('reviewPage').classList.remove('hidePool');$('reelPool').classList.add('showCC');$('ccPanel').hidden=false;
    $('ccOpen').classList.add('lit');$('ccSearch').value='';
    if(rows.length){infoCC(true);pinned=current||rows.find(r=>r.a>=reelAt)||rows.at(-1)}
    setFollow(true);indexText();setEditor(pinned);center(pinned);alignReview();
    if(search){$('ccSearch').focus();$('ccSearch').select()}
  }
  function close(){
    $('reelPool').classList.remove('showCC');$('ccPanel').hidden=true;$('ccOpen').classList.remove('lit');editing=false;
    if(FullSpan.active())sync()
  }
  function infoCC(on){
    state.review.captions=on;$('reelCC').classList.toggle('lit',on);$('reelCC').setAttribute('aria-pressed',String(on));
    sync();saveReview()
  }
  function write(kind){
    const x=pinned;if(!x||x.id<0||!FullSpan.active())return;
    let i=x.id,e=state.review.transcript??={edits:{},timing:{}};
    if(kind==='undo'){
      delete e.edits[i];delete e.timing[i];
      for(const record of Object.values(state.review.spans||{})){delete record.edits?.[i];delete record.timing?.[i]}
    }else if(kind==='save'){
      e.edits[i]=$('ccText').value.trim().slice(0,144)
    }else{
      const a=kind==='a'?round(reelAt):x.a,b=kind==='b'?round(reelAt):x.b,j=rows.indexOf(x);
      if(a<(rows[j-1]?.b??0)-.001||b>(rows[j+1]?.a??project.meta.duration)+.001||b-a<.08){
        toast('请在相邻台词之间设置，至少保留 0.08 秒');return
      }
      e.timing[i]=[a,b]
    }
    editing=false;const y=$('ccRows').scrollTop;
    prepareReelCC();$('ccRows').scrollTop=y;paint();saveReview();toast(kind==='undo'?'已还原本句':'已保存，跟播与导出同步更新')
  }
  function deduplicate(s){
    // Deliberately conservative. Keep laughter, expressive reduplication, numbers and names.
    return s.replace(/(然后呢|然后|那个|就是|我觉得|怎么说|我跟你说|我以为|他们|我们|我想说|我跟他|给我|他说|我说)(?:[ ，,]*\1)+/gu,'$1')
      .replace(/([我你他她])\1+(?=[以想跟给是去在说到看选把打有刚])/gu,'$1')
      .replace(/(?<![一二三四五六七八九十零百千万])一一(?=[辆张条个杯位件把瓶只碗场趟])/gu,'一')
      .replace(/(这个|那个)(?:\1)+/gu,'$1')
  }
  function batch(){
    if(!FullSpan.active()||!rows.length)return;
    pauseReel();setFollow(false);
    const shared=state.review.transcript??={edits:{},timing:{}};
    const undoable=()=> (shared.lastBatch||[]).filter(([i,was,now])=>shared.edits[i]===now);
    modal(titleBar('批量校对字幕','tag')+
      '<div class="batchForm"><div class="row"><select id="batchMode" aria-label="校对方式"><option value="replace">查找替换</option><option value="tidy">清理重复口误</option></select>'+
      '<select id="batchScope" aria-label="校对范围"><option value="inside">当前选段</option><option value="whole">整场回放</option></select></div>'+
      '<div id="batchPair"><input spellcheck="false" id="batchFind" maxlength="52" placeholder="听错的词或人名"><span>→</span><input spellcheck="false" id="batchPut" maxlength="52" placeholder="替换为，留空可删除"></div>'+
      '<p id="batchInfo"></p>'+
      '<div class="row batchSummary"><span id="batchCount"></span><div class="grow"></div><button class="textbtn" id="batchAll">取消全选</button></div>'+
      '<div id="batchList"></div>'+
      '<small>仅修改勾选的字幕。连续选段按原片时间共享校对结果，已建好的多轨工程保持原样。</small></div>'+
      '<div class="actions"><button class="secondary" id="batchUndo"'+(undoable().length?'':' disabled')+'>撤销上次校对</button><div class="grow"></div><button class="secondary" data-close>取消</button><button class="primary" id="batchGo">应用</button></div>','ccDialog');
    let proposed=[],included=new Set(),limit=0;
    const syncCount=()=>{
      $('batchCount').textContent=proposed.length?'已选 '+included.size+' / '+proposed.length+' 句':'没有需要修改的台词';
      $('batchGo').disabled=!included.size;
      $('batchGo').textContent='应用'+(included.size?' '+included.size+' 句':'');
      $('batchAll').hidden=!proposed.length;
      $('batchAll').textContent=proposed.length===included.size?'取消全选':'全选'
    };
    const renderNext=()=>{
      const start=limit,lst=$('batchList');
      limit=Math.min(proposed.length,start+80);
      const html=proposed.slice(start,limit).map(([row,value])=>'<label><input type="checkbox" data-accept="'+row.id+'" '+(included.has(row.id)?'checked':'')+'><time>'+clock(row.a,true)+'</time><div><del>'+safe(row.text)+'</del><strong>'+safe(value||'（隐藏本句）')+'</strong></div></label>').join('');
      lst.insertAdjacentHTML('beforeend',html)
    };
    const preview=()=>{
      const tidy=$('batchMode').value==='tidy',a=$('batchFind').value,b=$('batchPut').value;
      $('batchPair').hidden=tidy;
      $('batchInfo').textContent=tidy?'检查“我我觉得”“然后然后”等连续重复，跳过已改过的台词。请核对需要保留的语气。':'逐字匹配，先在下方核对每句的改动。';
      proposed=[];limit=0;let over=0;
      for(const row of rows){
        if(!row.text||row.id<0||($('batchScope').value==='inside'&&!row.inside)||tidy&&row.changed)continue;
        let next=tidy?deduplicate(row.text):(a?row.text.split(a).join(b):row.text);
        if(next===row.text)continue;
        if(next.length>144){over++;continue}
        proposed.push([row,next.trim()])
      }
      if(over)$('batchInfo').textContent+=' 已跳过 '+over+' 条超过 144 字的台词。';
      included=new Set(proposed.map(([row])=>row.id));
      $('batchList').replaceChildren();$('batchList').scrollTop=0;renderNext();syncCount()
    };
    const finish=msg=>{
      hideModal();let anchor=pinned?.id;
      $('ccSearch').value='';prepareReelCC();
      if(anchor!=null)center(rows.find(x=>x.id===anchor));
      saveReview();toast(msg)
    };
    $('batchList').onchange=e=>{
      const id=Number(e.target.dataset.accept);
      if(e.target.checked)included.add(id);else included.delete(id);syncCount()
    };
    $('batchList').onscroll=e=>{let el=e.target;if(limit<proposed.length&&el.scrollTop+el.clientHeight>el.scrollHeight-140)renderNext()};
    $('batchAll').onclick=()=>{
      if(included.size===proposed.length)included.clear();else included=new Set(proposed.map(([row])=>row.id));
      for(const el of list('[data-accept]'))el.checked=included.has(Number(el.dataset.accept));
      syncCount()
    };
    $('batchGo').onclick=()=>{
      const undo=[];
      for(const [row,next] of proposed)if(included.has(row.id)){
        undo.push([row.id,shared.edits[row.id]??null,next]);shared.edits[row.id]=next
      }
      shared.lastBatch=undo;finish('已校对 '+undo.length+' 句，可在校对面板撤销')
    };
    $('batchUndo').onclick=()=>{
      const redo=undoable();
      for(const [id,was] of redo)if(was===null)delete shared.edits[id];else shared.edits[id]=was;
      delete shared.lastBatch;finish('已还原 '+redo.length+' 句，保留之后的手动改字')
    };
    $('batchMode').onchange=$('batchScope').onchange=preview;
    $('batchFind').oninput=$('batchPut').oninput=preview;
    $('batchFind').value=$('ccSearch').value.slice(0,52);
    preview();$('batchFind').focus()
  }
  $('ccSkin').innerHTML=Object.entries(themes).map(([k,v])=>'<option value="'+k+'">'+v[0]+'</option>').join('');
  $('ccSkin').onchange=()=>{selected().theme=$('ccSkin').value;layout();infoCC(true)};
  $('ccPlacement').onchange=()=>{selected().place=$('ccPlacement').value;layout();infoCC(true)};
  $('ccSize').onclick=()=>{let p=selected();p.size=(p.size+1)%3;$('ccSize').textContent=sizeNames[p.size];layout();infoCC(true)};
  $('ccOpen').onclick=()=>isOpen()?close():open();
  $('ccHide').onclick=close;
  $('ccFollow').onclick=()=>setFollow(!follow);
  $('ccBatch').onclick=batch;
  $('ccRows').onwheel=()=>setFollow(false);
  $('ccRows').onscroll=()=>{if(!shouldPaint){shouldPaint=true;requestAnimationFrame(()=>{shouldPaint=false;paint()})}};
  $('ccRows').onclick=e=>{let btn=e.target.closest('[data-line]');if(btn)selectRow(shown[+btn.dataset.line])};
  $('ccSearch').oninput=()=>{setFollow(false);indexText()};
  $('ccSearch').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)selectRow(shown[0]);if(e.key==='Escape')close()};
  $('ccText').onfocus=()=>{pauseReel();setFollow(false);editing=true};
  $('ccText').oninput=()=>{editing=true;sync()};
  $('ccText').onblur=ev=>{
    if(!editing||!pinned||pinned.id<0||!isOpen()||!FullSpan.active())return;
    if(['ccSave','ccUndo'].includes(ev.relatedTarget?.id))return;
    if($('ccText').value!==pinned.text)write('save');else editing=false
  };
  $('ccText').onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='Enter'){e.preventDefault();write('save')}
    if(e.key==='Escape'){editing=false;setEditor(pinned);sync();$('ccText').blur()}
  };
  for(const [id,op] of [['ccUndo','undo'],['ccSave','save'],['ccBegin','a'],['ccEnd','b']])$(id).onclick=()=>write(op);
  const legacy=$('reelCC').onclick;
  $('reelCC').onclick=()=>{if(!FullSpan.active())legacy();else if(rows.length)infoCC(!state.review.captions);else open()};
  return {config,selected,themes,dress,mode,layout,open,close,load,sync,activeAt,rows:()=>rows}
})();
