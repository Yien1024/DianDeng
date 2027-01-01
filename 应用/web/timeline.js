'use strict';
let drag=null,lastSeekAt=0,tool='pointer',snapOn=true,editLocked=false,repeatClip=false,soloTrack='',axis=null,zoomCenter=null;
let sheet=null,sheetReq=null,peaksBySong=new Map(),bedSong='',bedPeaks=[],rowData=null,captionBlocks=[],drawQueued=false;
const palette={background:'#28282d',row:'#202025',grid:'#141418',ink:'#e1e1e4',sub:'#a57a46',subHot:'#b67b40',picture:'#336c98',lower:'#336e9f',voice:'#3f885f',bed:'#377950',mute:'#42474c',head:'#ff443c'};
function frameCode(t,fps=30){
  let index=Math.round(Math.max(0,t||0)*fps),f=index%fps,sec=Math.floor(index/fps);
  return pad(Math.floor(sec/3600))+':'+pad(Math.floor(sec/60)%60)+':'+pad(sec%60)+':'+pad(f)
}
function paintCanvas(el){
  let rect=el.getBoundingClientRect(),dpr=window.devicePixelRatio||1,w=rect.width,h=rect.height;
  if(w<1||h<1)return null;
  if(el.width!==Math.round(w*dpr)||el.height!==Math.round(h*dpr)){el.width=Math.round(w*dpr);el.height=Math.round(h*dpr)}
  let g=el.getContext('2d');g.setTransform(el.width/w,0,0,el.height/h,0,0);g.clearRect(0,0,w,h);
  return {g,w,h}
}
let longFilm=null;
function requestLongFilm(value){
  if(!clip||!project||value.a<=clip.a&&value.b>=clip.b){longFilm=null;return}
  const stamp=[currentKey(),clip.id,clip.a,clip.b].join('|');
  if(longFilm?.stamp===stamp)return;
  if(longFilm?.request)cancel(longFilm.request);
  const n=Math.max(5,Math.min(16,Math.ceil((clip.b-clip.a)/9)));
  const row=longFilm={stamp,a:clip.a,b:clip.b,photos:[]};
  const clips=Array.from({length:n},(_,i)=>({id:String(i),t:row.a+(row.b-row.a)*(i+.5)/n}));
  const req=request('posters',{key:currentKey(),clips});row.request=req.reqId;
  req.then(items=>{
    if(longFilm!==row)return;
    row.photos=items.map(it=>{
      const img=new Image();img.onload=()=>{if(longFilm===row&&!reviewActive)drawTrim()};
      if(it.image)img.src=media(it.image);
      return img
    })
  }).catch(()=>{}).finally(()=>{row.request=null})
}
function requestStrip(value,token){
  requestLongFilm(value);
  if(sheet?.srcName===value.file){drawTrim();return}
  sheet=null;cancel(sheetReq);
  let pending=request('strip',{key:currentKey(),source:value});sheetReq=pending.reqId;
  pending.then(info=>{
    if(token!==proxyToken||!info.file)return;
    let picture=new Image();picture.onload=()=>{
      if(token!==proxyToken)return;
      sheet={img:picture,a:value.a,b:value.b,n:info.n,srcName:value.file,peaks:info.peaks||[]};drawTrim()
    };picture.src=media(info.file)
  }).catch(()=>{}).finally(()=>{if(sheetReq===pending.reqId)sheetReq=null})
}
function loadMusicWave(song){
  if(song===bedSong)return;
  bedSong=song;bedPeaks=peaksBySong.get(song)||[];
  if(song==='off'||bedPeaks.length)return;
  request('waveform',{music:song}).then(peaks=>{
    if(peaksBySong.size>10)peaksBySong.clear();peaksBySong.set(song,peaks);
    if(bedSong===song){bedPeaks=peaks;drawTrim()}
  }).catch(()=>{})
}
function waveSample(x1,x2){
  const arr=project.wave;
  let i=Math.max(0,Math.floor(x1*10)),n=Math.min(Math.max(i+1,Math.ceil(x2*10)),arr.length);
  let avg=0,peak=0;
  for(let p=i;p<n;p++){let z=arr[p];avg+=z;if(z>peak)peak=z}
  return (peak*.5+.50*(avg/Math.max(1,n-i)))/100
}
function trackRows(){
  const parent=$('trackShelf').getBoundingClientRect().top;
  let rects={};
  for(let e of list('#trackShelf [data-row]')){
    let r=e.getBoundingClientRect();rects[e.dataset.row]={y:Math.round(r.top-parent),h:Math.round(r.bottom-parent)-Math.round(r.top-parent)};
  }
  return rects
}
function trackState(){
  if(!clip)return;
  let s=pref();
  let count=(cutPlan?.ranges.length||0)+' 个片段';
  $('videoCount').textContent=count;
  $('voiceCount').textContent=project.meta.tracks.length?count:'无音轨';
  $('bedCount').textContent=s.music==='off'?'未配乐':'1 个片段';
  $('muteVoice').classList.toggle('mutedBtn',!s.voice);
  $('muteBed').classList.toggle('mutedBtn',!s.volume&&s.music!=='off');
  $('showCaps').innerHTML=ic(s.captions?'eye':'noeye');
  $('showCaps').classList.toggle('mutedBtn',!s.captions);
  $('lockEdit').innerHTML=ic(editLocked?'lock':'unlock');$('lockEdit').classList.toggle('locked',editLocked);
  $('soloVoice').classList.toggle('soloBtn',soloTrack==='voice');
  $('soloBed').classList.toggle('soloBtn',soloTrack==='bed');
  $('soloVoice').disabled=$('muteVoice').disabled=!project.meta.tracks.length;
  $('soloBed').disabled=$('muteBed').disabled=s.music==='off';
  $('loopPlay').classList.toggle('hotBtn',repeatClip);
  $('magnet').classList.toggle('toolOn',snapOn);
  if(s.music==='off'&&soloTrack==='bed'){soloTrack='';$('soloBed').classList.remove('soloBtn')}
  for(let id of ['pointer','range','blade'])$(id+'Tool').classList.toggle('toolOn',tool===id);
  $('trimStage').dataset.tool=tool;
  for(let btn of list('[data-choose]'))btn.classList.toggle('chosen',btn.dataset.choose===pane);
  $('trimInfo').textContent=tool==='blade'?'点视频切开 · A 退出':tool==='range'?'拖选后按 Delete':editLocked?'剪点已锁定':slice?'Delete 剪掉选区':(cutPlan?.reduced>.15?'已剪短 '+cutPlan.reduced.toFixed(1)+' 秒':'拖动两端修剪')
}
function chooseTool(id){
  tool=id;slice=null;trackState();drawTrim()
}
function toggleSnap(){snapOn=!snapOn;trackState()}
function resetView(clearSolo=true){
  $('timeZoom').value=0;zoomCenter=null;axis=null;slice=null;drag=null;
  if(clearSolo){soloTrack='';editLocked=false;tool='pointer'}
}
function toggleSolo(key){
  soloTrack=soloTrack===key?'':key;
  if(sourceMode)setSourceMode(false);
  trackState();applyVideoLook();syncBed(true);MixMonitor.tick();drawTrim()
}
function muteLane(key){
  let val=pref()[key];
  let field=key==='voice'?'savedVoice':'savedMusic';
  if(val>0)clip[field]=val;
  changeSetting(key,val>0?0:(clip[field]||(key==='voice'?100:29)));
  if(soloTrack===(key==='voice'?'voice':'bed'))toggleSolo(soloTrack)
}
// The timeline collapses deleted gaps. Source view keeps their original lengths.
function axisInfo(){
  let a=clip.a,b=clip.b,raw=sourceMode;
  const pieces=(raw?[[a,b]]:cutPlan.ranges).map(x=>[...x]);
  const length=raw?b-a:cutPlan.duration;
  const emit=t=>{
    if(t<=a)return t-a;
    if(t>=b)return length+t-b;
    if(raw)return t-a;
    let p=0;for(let [l,r] of pieces){if(t<=l)break;p+=Math.min(t,r)-l}
    return p
  };
  const source=(p,tail=false)=>{
    if(p<0)return a+p;
    if(p>length+.0001)return b+p-length;
    if(raw)return p+a;
    let z=0;
    for(let [l,r] of pieces){
      let end=z+r-l;
      if(p<end-.0001||tail&&p<end+.0001)return l+Math.max(0,p-z);
      z=end
    }
    return pieces.at(-1)?.[1]??b
  };
  let padBefore=Math.max(0,a-sceneA),padAfter=Math.max(0,sceneB-b);
  let lo=-padBefore,hi=length+padAfter;
  if(!raw&&padBefore<=2.01)lo=-Math.min(padBefore,Math.max(.045,length*.035));
  if(!raw&&padAfter<=2.01)hi=length+Math.min(padAfter,Math.max(.045,length*.055));
  let all=Math.max(.04,hi-lo);
  let factor=Math.pow(Math.max(1,Math.min(128,all/1.4)),Number($('timeZoom').value)/100);
  let span=all/factor;
  let center=clamp(zoomCenter??emit(where),lo+span/2,hi-span/2);
  let left=center-span/2;
  return {a,b,pieces,raw,length,lo,hi,left,right:left+span,span,center,emit,source,
    at:t=>((emit(t)-left)/span),from:(u,tail=false)=>source(left+u*span,tail)}
}
function xPct(t){return 100*(axis?.at(t)??0)}
function moveView(delta){
  if(!axis||!clip)return;
  zoomCenter=axis.center+axis.span*delta;drawTrim()
}
function zoomAt(v,t=where){
  if(!clip)return;
  if(axis)zoomCenter=axis.emit(t);
  $('timeZoom').value=clamp(v,0,100);if(v<=0)zoomCenter=null;
  drawTrim()
}
function zoomStep(n,t=where){zoomAt(+$('timeZoom').value+n*16,t)}
function positionHead(){
  if(!clip)return;
  const x=xPct(where);
  if(!drag&&!video.paused&&axis&&(x>100.2||x<-.2)&&+$('timeZoom').value>0&&!drawQueued){
    drawQueued=true;requestAnimationFrame(()=>{drawQueued=false;if(clip&&axis&&+$('timeZoom').value>0){zoomCenter=axis.emit(where)+axis.span*.25;drawTrim()}})
  }
  $('headLine').hidden=x<-.05||x>100.05;
  $('headLine').style.left=clamp(x,0,100)+'%';
  $('largePlay').style.left=clamp(where/project.meta.duration*100,0,100)+'%';
}
function setHandle(id,x){
  $(id).style.left=clamp(x,0,100)+'%';$(id).hidden=x<-.12||x>100.12||editLocked
}
function drawTrim(){
  if(!project||!clip||!cutPlan||$('studio').hidden)return;
  Library.rows();
  let ctx=paintCanvas($('trimWave'));if(!ctx)return;
  let {g,w,h}=ctx;
  rowData=trackRows();captionBlocks=[];
  let {st,v,a,m}=rowData;
  axis=drag?.frozen||axisInfo();
  let px=t=>axis.at(t)*w;
  let sx=px(clip.a),ex=px(clip.b);
  function box(x,y,l,ht,color,r=2){
    if(l<.3||ht<.3||x>w||x+l<0)return;
    g.fillStyle=color;g.beginPath();g.roundRect(x,y,l,ht,Math.min(l/2,ht/2,r));g.fill()
  }
  function label(value,x,y,maxWidth,fg,px=10,font='"Segoe UI","Microsoft YaHei UI",sans-serif'){
    if(maxWidth<6)return;
    g.save();g.beginPath();g.rect(x-1,y-9,maxWidth,18);g.clip();g.textBaseline='middle';g.textAlign='left';g.font=px+'px '+font;g.fillStyle=fg;g.fillText(value,x,y+.25);g.restore()
  }
  function segment(l,r,row,fill){
    const x=Math.round(px(l))+.5,ww=Math.round(px(r))-x-.65;
    if(x+ww<0||x>w||ww<.45)return;
    let y=row.y+1,ht=row.h-2;
    box(x,y,ww,ht,fill);
    return {x,y,ww,ht}
  }
  function cropArea(info){
    g.save();g.beginPath();g.rect(info.x+.25,info.y+.25,Math.max(0,info.ww-.5),info.ht-.5);g.clip()
  }
  function linkGlyph(x,y,fg){
    g.save();g.translate(x,y);g.rotate(-Math.PI/4);g.strokeStyle=fg;g.lineWidth=1;
    for(let d of [-5.6,-.7]){g.beginPath();g.roundRect(d,-1.9,6.3,3.8,1.9);g.stroke()}
    g.beginPath();g.moveTo(-2.5,0);g.lineTo(2.5,0);g.stroke();g.restore()
  }
  g.fillStyle='#28282e';g.fillRect(0,0,w,h);
  g.fillStyle='#222227';g.fillRect(0,0,w,st.y);
  let realStep=[1/30,2/30,5/30,10/30,.5,1,2,5,10,15,20,30,60,120].find(x=>x*w/axis.span>=96)||120;
  let tcOffset=sourceMode?clip.a:0;
  let first=Math.floor((axis.left+tcOffset)/realStep)*realStep;
  let increment=realStep/5;
  for(let i=0;i<Math.ceil(axis.span/increment)+9;i++){
    let ti=first+i*increment;
    if(ti<-.00001)continue;
    let x=Math.round((ti-tcOffset-axis.left)/axis.span*w);
    if(i%5===0){
      g.fillStyle='#76767e';g.fillRect(x,st.y-6,1,6);
      if(x>=-2)label(frameCode(ti),x+3,st.y/2-1,88,'#acacb1',10.6,'Consolas,monospace')
    }else{g.fillStyle='#4a4a53';g.fillRect(x,st.y-3,1,3)}
  }
  for(let row of Object.values(rowData)){g.fillStyle='#17171b';g.fillRect(0,row.y-1,w,1)}
  g.fillStyle='#131315';g.fillRect(0,a.y-1,w,2);
  for(let [left,right] of cutPlan.ranges){
    let info=segment(left,right,v,palette.picture);if(!info)continue;
    let {x,y,ww,ht}=info;
    cropArea(info);
    let cap=ht>32?15:11,ph=ht-cap,tw=Math.max(14,Math.ceil(ph*16/9));
    if(ph>=9&&ww>=5){
      g.fillStyle='#3981ab';g.fillRect(x,y,ww,ph);
      if(sheet&&sheet.a<=right&&sheet.b>=left||longFilm?.photos?.length){
        let thumb=(t,x0)=>{
          if(!sheet||t<sheet.a||t>sheet.b){
            if(longFilm?.photos.length){
              const k=clamp(Math.floor((t-longFilm.a)/(longFilm.b-longFilm.a)*longFilm.photos.length),0,longFilm.photos.length-1);
              const im=longFilm.photos[k];
              if(im?.naturalWidth)g.drawImage(im,x0,y,tw,ph)
            }
            return
          }
          let i=clamp(Math.floor((t-sheet.a)/(sheet.b-sheet.a)*sheet.n),0,sheet.n-1),sw=sheet.img.naturalWidth/sheet.n;
          g.drawImage(sheet.img,i*sw,0,sw,sheet.img.naturalHeight,x0,y,tw,ph)
        };
        // Start from the first visible tile. A zoomed timeline may extend far off screen.
        for(let k=Math.max(0,Math.floor(-x/tw)),limit=Math.min(ww,w-x);k*tw<limit;k++){
          let offset=k*tw;
          let when=left+(right-left)*(offset+Math.min(tw,ww-offset)/2)/ww;
          thumb(when,x+offset)
        }
      }else{
        let im=$('lights').querySelector('.active img');
        if(im?.naturalWidth>0)g.drawImage(im,x,y,tw,ph)
      }
    }
    g.fillStyle=palette.lower;g.fillRect(x,y+ph,ww,cap);
    let leftText=Math.max(3,x+5);
    if(ww>45){
      let yy=y+ph+cap*.5;
      if(project.meta.tracks.length)linkGlyph(leftText+5,yy,'#f1f6fa');
      let offset=project.meta.tracks.length?16:1;
      label(project.meta.name,leftText+offset,yy,x+ww-leftText-offset-1,'#f3f8fe',10.6)
    }
    g.restore();
    if(project.meta.tracks.length)drawSound(left,right,a,false)
  }
  function drawSound(left,right,row,bed){
    const s=pref(),faint=bed?(!s.volume||sourceMode||soloTrack==='voice'):(!s.voice||soloTrack==='bed');
    let info=segment(left,right,row,faint?palette.mute:(bed?palette.bed:palette.voice));if(!info)return;
    let {x,y,ww,ht}=info;cropArea(info);
    let labelArea=ht>=27?12:0,mid=y+(ht-labelArea)/2,wide=ht-labelArea;
    const level=bed?s.volume/100:s.voice/100;
    g.fillStyle=faint?'#a1aaa6':bed?'#b8e6c8':'#cff4dc';
    if(!bed||bedPeaks.length){
      let srcIndex=0;
      for(let i=Math.floor(Math.max(0,x));i<Math.min(x+ww,w);i++){
        let seconds=axis.left+(i+.4)/w*axis.span;
        let val;
        if(bed){
          let n=bedPeaks.length;
          let at=sourceMode?playheadTime(axis.source(seconds),false):seconds;
          val=bedPeaks[Math.max(0,Math.floor(at*40))%n]/100;
        }else if(sheet?.peaks?.length&&sheet.a<=left&&sheet.b>=right){
          let x1=left+Math.max(0,i-x)/(ww+1)*(right-left);
          let sx=Math.max(0,Math.floor((x1-sheet.a)*100));
          let ex=Math.min(sheet.peaks.length,Math.max(sx+1,Math.ceil((x1-sheet.a+axis.span/w)*100)));
          let max=0,sum=0;
          for(let p=sx;p<ex;p++){let q=sheet.peaks[p];max=Math.max(max,q);sum+=q}
          val=(max*.72+sum/Math.max(1,ex-sx)*.28)/100
        }else{
          let t=left+(i+.5-x)/(ww+1)*(right-left);
          let f=t*10,j=Math.floor(f),p=project.wave;
          let z=((p[j]||0)*(1-(f-j))+(p[j+1]||0)*(f-j))/100;
          val=(right-left)*10>ww?waveSample(t,t+axis.span/w):z;
        }
        let size=Math.min(wide-1,Math.max(1,Math.pow(val,bed?.95:1.06)*(wide-.5)*Math.min(1.0,Math.sqrt(level)*(bed?1.15:1.06))));
        g.fillRect(i,mid-size/2,1.02,size)
      }
    }
    let gy=y+clamp(.57-.25*level,.15,.80)*wide;
    g.fillStyle=faint?'#2629309c':'#173b29b5';g.fillRect(x,Math.round(gy),ww,1);
    if(labelArea){
      g.fillStyle=faint?'#36393a':bed?'#33704a':'#387953';
      g.fillRect(x,y+ht-labelArea,ww,labelArea);
      let name=bed?($('musicSelect').selectedOptions[0]?.text||'背景音乐'):project.meta.name;
      let lx=Math.max(4,x+5);
      if(!bed)linkGlyph(lx+5,y+ht-6,'#edfaf5');
      label((bed?'♫   ':'')+name,lx+(bed?0:15),y+ht-6,x+ww-lx-(bed?2:17),'#edfaf5',10.3)
    }
    g.restore()
  }
  if(pref().music!=='off')drawSound(clip.a,clip.b,m,true);
  else label('＋  点击选择配乐',Math.max(10,sx+7),m.y+m.h/2,w-14,'#85858e',11.2);
  for(let line of cutPlan.rows){
    if(line.excluded||!line.text)continue;
    let info=segment(line.a,line.b,st,!pref().captions?'#5a5652':line.hot?'#af8348':'#8e7251');
    if(!info)continue;
    captionBlocks.push({...info,line});
    let {x,y,ww,ht}=info;
    let start=Math.max(5,x+5);
    label(line.text,start,y+ht*.5,x+ww-start-1,pref().captions?'#fff4e3':'#b1aba3',11.2)
  }
  if(sourceMode)for(let [l,r] of cutPlan.gaps){
    let x=px(l),ww=px(r)-x;
    g.save();g.beginPath();g.rect(x,st.y,ww,h-st.y);g.clip();
    g.fillStyle='#222125bb';g.fillRect(x,st.y,ww,h-st.y);
    g.strokeStyle='#785e5e88';g.lineWidth=1;
    for(let line=x-h;line<x+ww;line+=8){g.beginPath();g.moveTo(line,h);g.lineTo(line+h,0);g.stroke()}
    if(ww>=36)label('已剪',x+ww/2-11,v.y+v.h/2,ww,'#ceaaa1',11);
    g.restore();
  }
  if(clip.t>=clip.a&&clip.t<=clip.b){
    let x=px(clip.t);g.fillStyle='#ffcb51';g.beginPath();g.moveTo(x-5,1);g.lineTo(x+5,1);g.lineTo(x+5,8);g.lineTo(x,12);g.lineTo(x-5,8);g.fill()
  }
  if(slice){
    let x=px(slice[0]),width=px(slice[1])-x;
    g.fillStyle='#ffffff16';g.fillRect(x,v.y,width,a.y+a.h-v.y);
    g.strokeStyle='#ff5343';g.lineWidth=2;
    for(let row of [v,a])g.strokeRect(x+1,row.y+1,width-2,row.h-2)
  }
  setHandle('gripA',xPct(clip.a));setHandle('gripB',xPct(clip.b));
  for(let grip of [$('gripA'),$('gripB')]){grip.style.top=v.y+'px';grip.style.height=v.h+a.h+'px'}
  $('moreLeft').disabled=sceneA<.01||sceneB-sceneA>350;
  $('moreRight').disabled=sceneB>=project.meta.duration-.01||sceneB-sceneA>350;
  let d=slice?Math.max(0,axis.emit(slice[1])-axis.emit(slice[0])):0;
  $('removeRange').classList.toggle('toolOn',d>0);
  $('removeRange').querySelector('span').textContent=d?'剪掉 '+d.toFixed(1)+' 秒':'剪掉选区';
  $('removeRange').disabled=editLocked;
  $('startHere').disabled=$('endHere').disabled=editLocked;
  Library.draw();trackState();positionHead()
}
function drawOverview(){
  if(!project||!clip||$('studio').hidden)return;
  let ctx=paintCanvas($('bigWave'));if(!ctx)return;
  let {g,w,h}=ctx,n=project.meta.duration,ratio=n/w;
  g.fillStyle='#82828a';
  for(let x=0;x<w;x+=3){let v=Math.max(1,waveSample(x*ratio,(x+2.7)*ratio)*h*.52);g.fillRect(x,h*.62-v*.5,1.7,v)}
  let start=clip.a/n*w,end=clip.b/n*w;
  g.fillStyle='#aeaeac50';g.fillRect(start,5,Math.max(4,end-start),h-6);
  $('pins').innerHTML=state.clips.map(c=>'<button class="pin '+(clip.id===c.id?'active':'')+(c.starred?' fav':'')+'" data-pin="'+safe(c.id)+'" style="left:'+100*c.t/n+'%" aria-label="'+safe(c.title)+'"></button>').join('');
  positionHead()
}
function drawAll(){drawTrim();drawOverview()}
function absoluteTime(e,id,begin,end){let el=$(id).getBoundingClientRect();return round(clamp(begin+(e.clientX-el.left)/el.width*(end-begin),begin,end))}
function boxText(x,y,text,at){
  $('pinTip').innerHTML='<span class="number">'+clock(at,true)+'</span>'+safe(text);
  $('pinTip').hidden=false;
  $('pinTip').style.left=clamp(x-$('pinTip').offsetWidth/2,10,innerWidth-$('pinTip').offsetWidth-10)+'px';
  $('pinTip').style.top=(y-$('pinTip').offsetHeight-14)+'px'
}
function hideTip(){$('pinTip').hidden=true}
$('bigStage').onmousemove=e=>{
  const pin=e.target.closest('.pin');
  let point=absoluteTime(e,'bigStage',0,project.meta.duration);
  let c=pin?clipById(pin.dataset.pin):null;
  boxText(e.clientX,$('bigStage').getBoundingClientRect().top,c?c.title:'在这里点灯',c?c.t:point);
};
$('bigStage').onmouseleave=hideTip;
$('bigStage').onclick=e=>{
  const pin=e.target.closest('.pin');hideTip();
  if(pin){if(!sortedClips().some(x=>x.id===pin.dataset.pin))filter='all';reviewSearch(false);activate(pin.dataset.pin)}
  else {let t=absoluteTime(e,'bigStage',0,project.meta.duration);manual(t)}
};
function gripHover(e,t){
  let box=$('trimStage').getBoundingClientRect();
  $('hoverTime').textContent=frameCode(sourceMode?t:axis.emit(t));
  $('hoverTime').hidden=false;$('hoverTime').style.left=clamp(e.clientX-box.left,38,box.width-39)+'px';
}
function paintPosition(t,force=false){
   let now=performance.now();
   if(force||now-lastSeekAt>66){
     lastSeekAt=now;
     if(videoSource?.ready&&videoSource.a<=t&&videoSource.b>=t){where=t;syncSeek()}
   }
   where=t;showTime();applyVideoLook();
}
function changeRange(which,t){
  if(which==='a')clip.a=round(clamp(t,Math.max(sceneA,clip.b-360),clip.b-.46));
  else clip.b=round(clamp(t,clip.a+.46,Math.min(sceneB,clip.a+360)));
  recompute();drawTrim();updateHead();
}
function splitAt(t){
  if(!clip||editLocked)return toast('请先解锁 V1');
  let target=cutPlan.ranges.find(([a,b])=>t>a+.108&&t<b-.108);
  if(!target)return toast('请在片段中间切开');
  if(cutPlan.ranges.length>=78||clip.splits.length>=78)return toast('剪点较多，建议分段导出');
  beforeChange();pauseMedia();clip.splits.push(round(t));clip.splits.sort((a,b)=>a-b);
  slice=null;refreshEdits();go(t,false)
}
function pointerRange(e,tail=false,mode='seek'){
  let rect=$('trimStage').getBoundingClientRect(),u=clamp((e.clientX-rect.left)/rect.width,0,1);
  let map=drag?.frozen||axis;
  if(!map)return where;
  let result=round(map.from(u,tail));
  if(!snapOn||e.altKey||mode==='free')return result;
  let points=[clip.t,...map.pieces.flat(),...cutPlan.rows.filter(q=>!q.excluded).flatMap(q=>[q.a,q.b])];
  let best=5.25;
  for(let z of points){
    if(mode==='a'&&z===clip.a||mode==='b'&&z===clip.b)continue;
    let gap=Math.abs(map.at(z)-u)*rect.width;
    if(gap<best&&Math.abs(result-z)<Math.max(.1,6*map.span/rect.width)){best=gap;result=z}
  }
  return round(result)
}
function hit(e){
  const r=$('trimStage').getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
  let lane=Object.entries(rowData||{}).find(([id,q])=>y>=q.y&&y<q.y+q.h)?.[0]||'ruler';
  let cap=lane==='st'?captionBlocks.find(q=>x>=q.x&&x<q.x+q.ww):null;
  let edge=cap&&(cap.ww>9)?(x-cap.x<5?'a':cap.x+cap.ww-x<5?'b':''):'';
  return {lane,x,cap,edge};
}
function setTiming(q,x,y){
  let a=round(x),b=round(y);
  if(q.manual){let obj=clip.extra[-1-Number(q.i)];obj.a=a;obj.b=b}
  else clip.timing[q.i]=[a,b];
  recompute();drawTrim();
}
function retime(line,edge,t){
  let prev=clip.a,next=clip.b;
  for(let q of cutPlan.rows){
    if(q.i===line.i||q.excluded)continue;
    if(q.b<=line.a+.001)prev=Math.max(prev,q.b);
    if(q.a>=line.b-.001)next=Math.min(next,q.a)
  }
  if(!line.manual){
    let ix=Number(line.i);
    prev=Math.max(prev,project.lines[ix][0]-4);
    next=Math.min(next,project.lines[ix][1]+4)
  }
  if(edge==='a')setTiming(line,clamp(t,Math.min(prev,line.b-.08),line.b-.08),line.b);
  else setTiming(line,line.a,clamp(t,line.a+.08,Math.max(line.a+.08,next)))
}
$('trimStage').onpointerdown=e=>{
  if(e.button!==0||!clip||!axis||drag)return;
  pauseMedia();
  let {lane,cap,edge}=hit(e),t=pointerRange(e);
  if(lane==='v'&&pane==='layer')Library.select('',false);
  let kind=e.target.id==='gripA'?'a':e.target.id==='gripB'?'b':lane==='ruler'?'ruler':'seek';
  if(kind==='seek'&&lane==='m'){switchPane('audio');if(pref().music==='off'){$('musicSelect').focus();return}}
  if(kind==='seek'&&lane==='st'){
    if(!cap){go(t);switchPane('caption');return}
    if(!edge){switchPane('caption');lastTouch=0;go(cap.line.a+.025);updateCaption(true);return}
    kind='caption'
  }
  if(kind==='seek'&&tool==='blade'&&(lane==='v'||lane==='a')){splitAt(t);return}
  if((kind==='a'||kind==='b')&&editLocked)return;
  $('trimStage').setPointerCapture(e.pointerId);
  drag={start:t,kind,prevA:clip.a,prevB:clip.b,x:e.clientX,moved:false,lane,cap,edge,frozen:axis};
  slice=null;drawTrim();if(kind==='seek'||kind==='ruler')paintPosition(t,true)
};
$('trimStage').onpointermove=e=>{
  if(!clip||!axis)return;
  let {lane,edge,cap}=hit(e);
  let t=pointerRange(e,drag&&e.clientX>drag.x,drag?.kind||'seek');
  if(!drag){
    $('trimStage').style.cursor=edge?'ew-resize':cap||lane==='m'?'pointer':lane==='ruler'?'ew-resize':tool==='blade'?'crosshair':tool==='range'?'text':'default';
    if(lane==='ruler'||edge||tool==='blade')gripHover(e,t);else $('hoverTime').hidden=true;
    return
  }
  gripHover(e,t);
  if(!drag.moved&&Math.abs(drag.x-e.clientX)<3)return;
  if(!drag.moved&&['a','b','caption'].includes(drag.kind))beforeChange();
  drag.moved=true;
  if(drag.kind==='ruler'){paintPosition(t);return}
  if(drag.kind==='caption'){
    retime(drag.cap.line,drag.edge,pointerRange(e,false,'free'));paintPosition(t);return
  }
  if(drag.kind==='seek'){
    let a=clamp(Math.min(drag.start,t),clip.a,clip.b),b=clamp(Math.max(drag.start,t),clip.a,clip.b);
    slice=!editLocked&&drag.lane!=='m'&&axis.emit(b)-axis.emit(a)>.085?[a,b]:null;drawTrim();paintPosition(t)
  }else{
    changeRange(drag.kind,t);
    paintPosition(drag.kind==='a'?clip.a:Math.max(clip.a,clip.b-.054));
  }
};
function release(e){
  if(!drag)return;
  const d=drag;drag=null;
  if($('trimStage').hasPointerCapture(e.pointerId))$('trimStage').releasePointerCapture(e.pointerId);
  if((d.kind==='a'||d.kind==='b')&&d.moved){
    if(cutPlan.duration<.34){
      clip.a=d.prevA;clip.b=d.prevB;undoStack.pop();buttonsHistory();toast('请至少保留一点可播放的内容')
    }
    refreshEdits();
  }else if(d.kind==='caption'&&d.moved){refreshEdits();switchPane('caption')}
  else if(!d.moved&&d.kind==='seek'&&!editLocked&&!sourceMode&&tool==='pointer'&&['v','a'].includes(d.lane)&&cutPlan.ranges.length>1){
    let q=cutPlan.ranges.find(([a,b])=>where>=a&&where<b);
    if(q)slice=[...q];drawTrim()
  }
  $('hoverTime').hidden=true;
  go(where,false);
}
$('trimStage').onpointerup=release;$('trimStage').onpointercancel=release;
$('trimStage').onpointerleave=()=>{$('hoverTime').hidden=true};
$('trimStage').ondblclick=e=>{
  if(e.target.closest('[data-piece]'))return;
  if(editLocked||!axis)return;
  let t=pointerRange(e,false,'free');
  if(!sourceMode){
    let near=clip.splits.findIndex(s=>Math.abs(axis.at(s)-axis.at(t))*$('trimStage').clientWidth<8);
    if(near>=0&&tool!=='blade'){beforeChange();clip.splits.splice(near,1);slice=null;refreshEdits();return}
    if(hit(e).lane==='v')switchPane('cut');
    if(hit(e).lane==='a'||hit(e).lane==='m')switchPane('audio');
    return
  }
  let k=clip.cuts.findIndex(([a,b])=>t>=a&&t<=b);
  if(k>=0){beforeChange();clip.cuts.splice(k,1);slice=null;refreshEdits();toast('已恢复这段画面');return}
  let erased=cutPlan.rows.filter(q=>q.removed&&t>=q.a&&t<q.b);
  if(erased.length){markSmallEdit(erased[0],'removed');return}
  if(clip.settings.trim&&project.quiet.some(x=>x[0]<t&&x[1]>t)){changeSetting('trim',false);toast('已恢复长停顿')}
};
$('trimStage').addEventListener('wheel',e=>{
  if(!axis)return;e.preventDefault();
  if(e.ctrlKey||e.altKey)zoomStep(e.deltaY>0?-1:1,pointerRange(e,false,'free'));
  else if(+$('timeZoom').value>0)moveView(Math.sign(e.deltaY||e.deltaX)*.15);
  else if(!drag)frame(Math.sign(e.deltaY||e.deltaX));
},{passive:false});
$('moreLeft').onclick=()=>{sceneA=Math.max(0,sceneA-10);zoomAt(0)};
$('moreRight').onclick=()=>{sceneB=Math.min(project.meta.duration,sceneB+10);zoomAt(0)};
function trimTo(which){
  if(editLocked){toast('请先解锁 V1');return}pauseMedia();slice=null;
  if((which==='a'&&where>=clip.b-.46)||(which==='b'&&where<=clip.a+.46)){
    toast('起点要在终点前面，请先移动播放线');return
  }
  beforeChange();changeRange(which,where);if(cutPlan.duration<.34){goHistory();toast('请保留一部分片段');return}
  refreshEdits()
}
function removeSelection(){
  if(editLocked){toast('请先解锁 V1');return}if(!clip||!slice){toast('在视频或原声轨上拖选要剪的部分');return}
  pauseMedia();let next={...clip,cuts:[...clip.cuts,slice]};
  let remaining=intervalsFor(next);
  if(remaining.duration<.34){toast('请至少保留一部分画面');return}
  if(remaining.ranges.length>80){toast('这段的剪点过多，建议拆成两条片段');return}
  beforeChange();let start=slice[0];clip.cuts=next.cuts;slice=null;sourceMode=false;
  refreshEdits();go(Math.max(clip.a,start-1.2));toast('已移除，按 Ctrl+Z 可撤销');
}
function resetClip(){
  if(editLocked){toast('请先解锁 V1');return}const index=state.clips.indexOf(clip),orig=project.markers.find(c=>c.id===clip.id);
  if(!orig&&state.clips.length<=1){toast('这是最后一个片段，可以拖动边缘调整范围');return}
  beforeChange();
  if(orig)state.clips[index]={...initialClip(orig),starred:clip.starred};
  else state.clips.splice(index,1);
  let target=state.clips[Math.min(index,state.clips.length-1)];
  activate(target.id);markChanged();toast(orig?'已还原到自动建议，可按 Ctrl+Z 撤销':'已移除手动标记，可按 Ctrl+Z 撤销')
}
function frame(dir){
  if(!clip)return;
  pauseMedia();let n=Math.max(1,project.meta.fps||30);
  let next=sourceMode?clamp((Math.round(where*n)+dir)/n,sceneA,sceneB):axis.source(clamp((Math.round(playheadTime(where)*30)+dir)/30,0,cutPlan.duration),dir<0);
  go(next,false)
}
new ResizeObserver(()=>{if(project&&!$('studio').hidden&&!window.Multi?.active)requestAnimationFrame(()=>{if(project&&!$('studio').hidden&&!window.Multi?.active)drawAll()})}).observe($('trimStage'));
$('startHere').onclick=()=>trimTo('a');$('endHere').onclick=()=>trimTo('b');
$('removeRange').onclick=removeSelection;$('resetClip').onclick=resetClip;
$('newLight').onclick=()=>manual(where);
