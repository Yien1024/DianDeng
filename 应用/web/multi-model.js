'use strict';
// The time base is an integer frame clock. Only source offsets use seconds.
// Kept independent from the DOM so that every edit can be replayed in tests.
class CutBoard{
  static clone(o){return JSON.parse(JSON.stringify(o))}
  static clamp(v,a,b){return Math.min(Math.max(v,a),b)}
  static id(){
    let h=crypto.getRandomValues(new Uint32Array(3));return [...h].map(x=>x.toString(16).padStart(8,'0')).join('')
  }
  static bus(){return {db:0,pan:0,channels:'stereo',lo:0,mid:0,hi:0,hp:0,compress:false,duck:false}}
  static balance(pan=0,channels='stereo'){
    const p=CutBoard.clamp(pan*.01,-1,1);
    const mix={mono:[.5,.5,.5,.5],left:[1,0,1,0],right:[0,1,0,1],swap:[0,1,1,0]}[channels]||[1,0,0,1];
    return mix.map((n,i)=>n*Math.min(1,1+(i<2?-p:p)))
  }
  static track(kind,name,id=CutBoard.id()){
    return {kind,name,id,lock:false,mute:false,solo:false,...CutBoard.bus()}
  }
  static fresh(owner='',name='时间线 01',fps=30,ratio='16:9'){
    let t=CutBoard.track;
    return {id:CutBoard.id(),version:1,owner,name,fps,ratio,tracks:[
      t('title','字幕','st1'),t('fx','特效','fx1'),t('video','叠加','v2'),t('video','主画面','v1'),
      t('audio','原声','a1'),t('audio','配乐','a2'),t('audio','音效','a3')],
      items:[],markers:[],master:{...CutBoard.bus(),limit:true},in:null,out:null}
  }
  static item(track,start,len,asset='',name='片段',props={}){
    return {id:CutBoard.id(),track,start,len,asset,name,off:0,rate:1,fi:0,fo:0,enabled:true,...props}
  }
  constructor(data,lookup=()=>null){
    this.doc=data;this.lookup=lookup;this.links=true;
  }
  get fps(){return this.doc.fps}
  get duration(){return this.doc.items.reduce((p,c)=>Math.max(p,c.start+c.len),0)}
  get tracks(){return this.doc.tracks}
  get items(){return this.doc.items}
  get markers(){return this.doc.markers}
  at(id){return this.items.find(x=>x.id===id)}
  track(id){return this.tracks.find(x=>x.id===id)}
  kind(item){return this.track(item.track)?.kind}
  lanes(kind){return this.tracks.filter(x=>x.kind===kind)}
  num(track){
    let a=this.lanes(track.kind),i=a.indexOf(track);
    return ({video:'V',audio:'A',title:'ST',fx:'FX'})[track.kind]+(track.kind==='audio'?i+1:a.length-i)
  }
  sorted(track){return this.items.filter(c=>c.track===track).sort((a,b)=>a.start-b.start)}
  addTrack(kind,name='',after=''){
    const numbers={title:'字幕',fx:'特效',video:'视频',audio:'音频'};
    if(!numbers[kind])throw Error('未知轨道类型');
    if(this.tracks.length>=64)throw Error('单条时间线最多放 64 条轨');
    let group=this.lanes(kind),t=CutBoard.track(kind,name||numbers[kind]+' '+(group.length+1));
    let i=after?this.tracks.findIndex(x=>x.id===after&&x.kind===kind):-1;
    let order=Object.keys(numbers);
    if(i>=0)i++;else if(kind==='audio')i=this.tracks.length;
    else {i=this.tracks.findIndex(x=>order.indexOf(x.kind)>=order.indexOf(kind));if(i<0)i=this.tracks.length}
    this.tracks.splice(i,0,t);return t
  }
  swapTrack(t,amount){
    let group=this.lanes(t.kind),other=group[group.indexOf(t)+amount];
    if(!other)return false;
    if(t.lock||other.lock)throw Error('请先解锁要移动的轨道');
    let i=this.tracks.indexOf(t),j=this.tracks.indexOf(other);
    [this.tracks[i],this.tracks[j]]=[other,t];return true
  }
  dropTrack(t){
    if(t.lock)throw Error('请先解锁这条轨道');
    if(this.lanes(t.kind).length===1&&['audio','video'].includes(t.kind))throw Error('请至少保留一条音频轨和一条视频轨');
    this.doc.items=this.items.filter(c=>c.track!==t.id);this.tracks.splice(this.tracks.indexOf(t),1);this.fixLinks();
    if(t.kind==='audio'&&((this.doc.trigger||'a1')===t.id))this.doc.trigger=this.lanes('audio')[0].id
  }
  end(c){return c.start+c.len}
  durationOf(c){
    if(!c.asset||c.still||c.loop)return Infinity;
    return this.lookup(c.asset)?.duration||c.sourceLength||Infinity
  }
  maxLength(c){
    const n=this.durationOf(c);
    return Math.max(1,Math.round((n-(c.off||0))*this.fps/(c.rate||1)))
  }
  requireOpen(items){
    const q=items.find(c=>this.track(c.track)?.lock);
    if(q)throw Error('「'+this.track(q.track).name+'」已锁定。解锁轨道或按住 Alt 单独选择。')
  }
  expand(ids,linked=this.links){
    let keys=new Set(ids),links=new Set(),groups=new Set();
    for(let n=0;n<10;n++){
      const before=keys.size;
      for(let c of this.items)if(keys.has(c.id)){
        if(c.link&&linked)links.add(c.link);
        if(c.group)groups.add(c.group)
      }
      for(let c of this.items)if(links.has(c.link)||groups.has(c.group))keys.add(c.id);
      if(keys.size===before)break
    }
    return this.items.filter(c=>keys.has(c.id))
  }
  fixLinks(){
    for(let k of ['link','group']){
      let nums=new Map();for(let c of this.items)if(c[k])nums.set(c[k],(nums.get(c[k])||0)+1);
      for(let c of this.items)if(c[k]&&nums.get(c[k])<2)delete c[k]
    }
  }
  audible(t,solo=true){return !t.mute&&(!solo||t.kind!=='audio'||t.solo||!this.tracks.some(q=>q.kind==='audio'&&q.solo))}
  choose(kind,wanted='',a=0,len=0,clear=false){
    const dest=this.track(wanted);
    if(dest&&dest.kind===kind){
      if(dest.lock)throw Error('目标轨道已锁定');
      return dest
    }
    let rows=this.lanes(kind);
    if(kind!=='audio')rows.reverse();
    const free=t=>!this.items.some(c=>c.track===t.id&&c.start<a+len&&this.end(c)>a);
    return rows.find(t=>!t.lock&&(!clear||free(t)))||this.addTrack(kind)
  }
  static value(c,key,f,def=0){
    let l=c.anim?.[key];
    if(!l?.length)return c[key]??def;
    if(f<=l[0].f)return l[0].v;
    for(let i=1;i<l.length;i++){
      let b=l[i];if(b.f<f)continue;
      let a=l[i-1],t=(f-a.f)/Math.max(1,b.f-a.f);
      return a.v+(b.v-a.v)*t
    }
    return l.at(-1).v
  }
  static point(c,key,f,v,remove=false){
    f=CutBoard.clamp(Math.round(f),0,c.len-1);
    let anim=c.anim??={},q=(anim[key]||[]).filter(p=>p.f!==f);
    if(!remove)q.push({f,v});
    if(q.length>80)throw Error('每个参数最多 80 个关键帧');
    if(q.length)anim[key]=q.sort((a,b)=>a.f-b.f);
    else {delete anim[key];c[key]=v}
  }
  static preset(c,style,frames,depth=12){
    if(c.len<2)throw Error('制作动画至少需要两帧');
    const last=c.len-1,z=CutBoard.clamp(Math.round(frames),1,last);
    const val=k=>CutBoard.value(c,k,style==='exit'?last:0,k==='scale'||k==='opacity'?100:0);
    const add=(k,arr)=>{
      // Merge rounded points when a very short clip has fewer frames than a preset.
      const points=new Map();
      for(let [f,v] of arr)points.set(Math.round(f),Math.round(v*1000)/1000);
      c.anim??={};c.anim[k]=Array.from(points,([f,v])=>({f,v})).sort((a,b)=>a.f-b.f)
    };
    const scale=val('scale'),op=val('opacity'),x=val('x'),db=val('db');
    if(style==='pop'){
      add('scale',[[0,Math.max(3,scale*.64)],[z*.43,Math.min(300,scale*1.1)],[z*.75,scale*.976],[z,scale]]);
      add('opacity',[[0,0],[Math.max(1,z*.24),op]])
    }else if(style==='zoom'||style==='exit'){
      const big=Math.min(300,scale*1.16),start=style==='exit'?last-z:0;
      add('scale',[[start,scale],[start+z*.2,scale+.1*(big-scale)],[start+z*.76,scale+.91*(big-scale)],[start+z,big]]);
      if(style==='exit')add('opacity',[[start,op],[last,0]])
    }else if(style==='left'||style==='right'){
      const dir=style==='left'?-1:1;
      add('x',[[0,dir*116],[z*.5,x+(dir*116-x)*.19],[z*.77,x+(dir*116-x)*.025],[z,x]])
    }else if(style==='attenuate'){
      const pad=Math.min(z,Math.floor(last*.38));
      add('db',[[0,db],[pad,Math.max(-60,db-depth)],[last-pad,Math.max(-60,db-depth)],[last,db]])
    }else if(style==='fade'||style==='fadeIn'||style==='fadeOut'){
      const n=Math.min(z,style==='fade'?Math.floor(c.len/2):c.len);
      if(style!=='fadeOut')CutBoard.fade(c,'fi',Math.min(n,style==='fade'?n:c.len-c.fo));
      if(style!=='fadeIn')CutBoard.fade(c,'fo',Math.min(n,c.len-c.fi))
    }else throw Error('不支持这种动画')
  }
  // Partial fade windows survive edits made halfway up a ramp.
  static fade(c,key,length,full=length,skip=0){
    c[key]=CutBoard.clamp(Math.round(length),0,c.len);
    if(c[key]&&(full>c[key]||skip>0)){
      c[key+'N']=Math.max(c[key],Math.round(full));c[key+'S']=Math.max(0,Math.round(skip))
    }else{delete c[key+'N'];delete c[key+'S']}
  }
  static envelope(c,f){
    return CutBoard.clamp(Math.min(c.fi?(f+(c.fiS||0))/(c.fiN||c.fi):1,c.fo?(c.len-f+(c.foS||0))/(c.foN||c.fo):1),0,1)
  }
  // Keep the interpolated values at both edges when a clip is trimmed or split.
  piece(c,a,b,keep=false){
    if(b<=a)throw Error('至少保留一帧');
    const start=a-c.start,stop=b-c.start;
    const n={...CutBoard.clone(c),id:keep?c.id:CutBoard.id(),start:a,len:b-a};
    if(c.asset&&!c.still)n.off=Math.max(0,(c.off||0)+start*(c.rate||1)/this.fps);
    if(start>=0)CutBoard.fade(n,'fi',Math.min(n.len,(c.fi||0)-start),c.fiN||c.fi,(c.fiS||0)+start);
    if(stop<=c.len)CutBoard.fade(n,'fo',Math.min(n.len,(c.fo||0)-(c.len-stop)),c.foN||c.fo,(c.foS||0)+c.len-stop);
    for(let [k,list] of Object.entries(c.anim||{})){
      if(!list.length)continue;
      let a=list.filter(q=>q.f>=start&&q.f<stop).map(q=>({f:q.f-start,v:q.v}));
      if(start>list[0].f&&a[0]?.f!==0)a.unshift({f:0,v:CutBoard.value(c,k,start)});
      if(stop<=list.at(-1).f&&a.at(-1)?.f!==n.len-1)a.push({f:n.len-1,v:CutBoard.value(c,k,stop-1)});
      if(!a.length)a=[{f:0,v:CutBoard.value(c,k,start)}];
      n.anim[k]=a
    }
    return this.fades(n)
  }
  fades(c){
    c.fi=CutBoard.clamp(Math.round(c.fi||0),0,c.len);
    c.fo=CutBoard.clamp(Math.round(c.fo||0),0,c.len-c.fi);return c
  }
  split(f,ids=[],all=false){
    let picked=new Set(ids),next=[],splits=[],mapped=new Map();
    if(ids.length&&!all)this.requireOpen(this.items.filter(c=>picked.has(c.id)&&f>c.start&&f<this.end(c)));
    for(let c of this.items){
      if(f<=c.start||f>=this.end(c)||this.track(c.track).lock||(!all&&ids.length&&!picked.has(c.id))){next.push(c);continue}
      let left=this.piece(c,c.start,f,true),right=this.piece(c,f,this.end(c));
      for(let key of ['link','group'])if(c[key]){
        if(!mapped.has(c[key]))mapped.set(c[key],CutBoard.id());right[key]=mapped.get(c[key])
      }
      next.push(left,right);splits.push(right.id)
    }
    if(!splits.length)throw Error('请把播放头放在要切开的片段内部');
    this.doc.items=next;this.fixLinks();return splits
  }
  static remap(items){
    let map=new Map();
    for(let c of items){
      c.id=CutBoard.id();
      for(let key of ['link','group','stemSet'])if(c[key]){
        if(!map.has(c[key]))map.set(c[key],CutBoard.id());c[key]=map.get(c[key])
      }
    }
    return items
  }
  shiftMarkers(a,b,step){
    let keep=[];
    for(let m of this.markers){
      if(m.f>=a&&m.f<b)continue;
      if(m.f>=b)m.f=Math.max(0,m.f+step);
      keep.push(m)
    }
    this.doc.markers=keep
  }
  erase(a,b,ripple=false,tracks=null){
    if(a>=b)throw Error('请先标出一段范围');
    const step=ripple?a-b:0,rows=[],remap=new Map();
    for(let c of this.items){
      if(this.track(c.track).lock||tracks&&!tracks.has(c.track)||this.end(c)<=a){rows.push(c);continue}
      if(c.start>=b){c.start+=step;rows.push(c);continue}
      if(c.start<a)rows.push(this.piece(c,c.start,a,true));
      if(this.end(c)>b){
        let right=this.piece(c,b,this.end(c),c.start>=a);
        right.start+=step;
        if(c.start<a)for(let k of ['link','group'])if(c[k]){
          if(!remap.has(c[k]))remap.set(c[k],CutBoard.id());
          right[k]=remap.get(c[k])
        }
        rows.push(right)
      }
    }
    this.doc.items=rows;
    if(ripple&&!tracks)this.shiftMarkers(a,b,step);
    this.fixLinks()
  }
  space(f,n,tracks=null){
    if(!n)return;
    const next=[],map=new Map();
    for(let c of this.items){
      if(this.track(c.track).lock||tracks&&!tracks.has(c.track)||this.end(c)<=f){next.push(c);continue}
      if(c.start<f){
        let left=this.piece(c,c.start,f,true),right=this.piece(c,f,this.end(c));
        for(let k of ['link','group'])if(c[k]){
          if(!map.has(c[k]))map.set(c[k],CutBoard.id());right[k]=map.get(c[k])
        }
        next.push(left);c=right
      }
      c.start+=n;next.push(c)
    }
    if(!tracks)this.shiftMarkers(f,f,n);
    this.doc.items=next;this.fixLinks()
  }
  remove(items,ripple=false){
    this.requireOpen(items);
    if(!items.length)throw Error('请先选择要移除的片段');
    let intervals=[];
    for(let c of [...items].sort((a,b)=>a.start-b.start)){
      let p=intervals.at(-1);
      if(p&&c.start<=p[1])p[1]=Math.max(p[1],this.end(c));else intervals.push([c.start,this.end(c)])
    }
    this.doc.items=this.items.filter(c=>!items.includes(c));this.fixLinks();
    if(ripple)for(let [a,b] of intervals.reverse())this.erase(a,b,true)
  }
  chapter(f){
    const end=this.duration;
    if(!end)throw Error('时间线为空');
    const edges=[...new Set([0,...this.markers.map(m=>m.f).filter(v=>v>0&&v<end),end])].sort((a,b)=>a-b);
    const i=edges.findIndex(v=>v>CutBoard.clamp(f,0,end-1))-1;
    return {i,count:edges.length-1,prev:edges[i-1],a:edges[i],b:edges[i+1],next:edges[i+2],mark:this.markers.find(m=>m.f===edges[i])}
  }
  // Exchanging two half-open ranges keeps the source offset, level and animation of every slice.
  editChapter(f,op){
    const {a,b,prev,next}=this.chapter(f);
    if(op==='up'&&prev==null||op==='down'&&next==null)throw Error('这已经是最外侧的章节');
    const del=op==='remove';
    if(!del&&!['up','down'].includes(op))throw Error('没有选择章节操作');
    const lo=op==='up'?prev:a,mid=op==='up'?a:b,hi=del?this.duration:op==='up'?b:next;
    this.requireOpen(this.items.filter(c=>c.start<hi&&this.end(c)>lo));
    this.doc.in=this.doc.out=null;
    if(del){this.erase(a,b,true);return Math.min(a,this.duration)}
    if(lo===0&&!this.markers.some(m=>m.f===0))this.markers.push({f:0,name:'开场',color:'#ffcb61',note:''});
    for(let p of [lo,mid,hi])if(this.items.some(c=>c.start<p&&this.end(c)>p))this.split(p,[],true);
    const place=t=>t<lo||t>=hi?t:t<mid?t+hi-mid:t-(mid-lo);
    for(let c of this.items)c.start=place(c.start);
    for(let m of this.markers)m.f=place(m.f);
    this.doc.markers.sort((x,y)=>x.f-y.f);
    return place(a)
  }
  quickTrim(c,f,head){
    if(!c||f<=c.start||f>=this.end(c))throw Error('请把播放头放在目标片段内部');
    const lo=head?c.start:f,hi=head?f:this.end(c);
    this.requireOpen(this.items.filter(q=>this.end(q)>lo));
    const opening=head?this.markers.find(m=>m.f===lo):null;
    this.erase(lo,hi,true);
    if(opening&&!this.markers.some(m=>m.f===lo)){this.markers.push(opening);this.markers.sort((a,b)=>a.f-b.f)}
    this.doc.in=this.doc.out=null;return lo
  }
  freeze(c,at,len,mode='insert'){
    if(!c||this.kind(c)!=='video'||c.still||!c.asset||at<c.start||at>=this.end(c))throw Error('请把播放头放在一段视频内');
    if(!Number.isSafeInteger(len)||len<1||len>this.fps*3600)throw Error('定格时间请设在 1 帧至 1 小时之间');
    const time=at-c.start;
    let q=CutBoard.clone(c);
    for(let k of Object.keys(q.anim||{}))q[k]=CutBoard.value(c,k,time);
    for(let k of ['link','group','anim','loop','fiS','fiN','foS','foN'])delete q[k];
    const off=Math.min(c.off+time*(c.rate||1)/this.fps,Math.max(0,this.durationOf(c)-1/this.fps));
    Object.assign(q,{id:CutBoard.id(),name:'定格 · '+c.name,start:at,len,off,still:true,freeze:true,rate:1,enabled:true,fi:0,fo:0});
    if(mode==='insert')this.requireOpen(this.items.filter(x=>this.end(x)>at));
    else if(mode!=='overwrite'||at+len>this.end(c))throw Error('替换画面时不能超过当前片段的结尾');
    this.place([q],at,mode);return q
  }
  gap(f,track){
    let rows=this.items.filter(c=>!this.track(c.track).lock&&(!track||c.track===track));
    if(rows.some(c=>c.start<=f&&this.end(c)>f))throw Error('这里没有空隙');
    let a=Math.max(0,...rows.filter(c=>c.start<=f).map(c=>this.end(c)));
    let b=Math.min(...rows.filter(c=>c.start>f).map(c=>c.start));
    if(!isFinite(b)||a>=b)throw Error('这个位置后面没有片段');
    this.erase(a,b,true,track?new Set([track]):null);return a
  }
  snap(f,ignore=[],threshold=0,extra=[]){
    let best=f,d=threshold+1;
    for(let s of [0,...extra,...this.markers.map(m=>m.f),...this.items.filter(c=>!ignore.includes(c.id)).flatMap(c=>[c.start,this.end(c)])]){
      if(Math.abs(f-s)<d){best=s;d=Math.abs(f-s)}
    }
    return d<=threshold?best:f
  }
  range(start,end){
    return this.items.filter(c=>!this.track(c.track).lock&&this.end(c)>start&&c.start<end)
      .map(c=>this.piece(c,Math.max(start,c.start),Math.min(this.end(c),end)))
  }
  place(items,at,mode='over'){
    if(!items.length)throw Error('没有可加入的片段');
    this.requireOpen(items);
    let a=Math.min(...items.map(c=>c.start)),b=Math.max(...items.map(c=>this.end(c)));
    if(mode==='append')at=this.duration;
    at=Math.max(0,Math.round(at));
    if(mode==='insert')this.space(at,b-a);
    for(let c of items){
      c.start+=at-a;
      if(mode==='overwrite')this.erase(c.start,this.end(c),false,new Set([c.track]))
    }
    this.doc.items.push(...items);return items.map(c=>c.id)
  }
  move(items,df,target=null,anchor=null){
    this.requireOpen(items);df=Math.max(df,-Math.min(...items.map(c=>c.start)));
    if(target&&anchor&&target.id!==anchor.track){
      if(target.lock||target.kind!==this.kind(anchor))throw Error('无法移入该轨道');
      let family=this.lanes(target.kind),delta=family.indexOf(target)-family.indexOf(this.track(anchor.track));
      for(let c of items)if(this.kind(c)===target.kind){
        let t=family[family.indexOf(this.track(c.track))+delta];
        if(!t||t.lock)throw Error('轨道不足或已锁定');
        c.track=t.id
      }
    }
    for(let c of items)c.start+=df;
    return df
  }
  slip(items,df){
    this.requireOpen(items);
    const src=items.filter(c=>c.asset&&!c.still);
    if(!src.length)throw Error('图片和文字没有可滑移的源时间');
    let lo=Math.max(...src.map(c=>-Math.floor(c.off*this.fps/c.rate+.001)));
    let hi=Math.min(...src.map(c=>this.maxLength(c)-c.len));
    df=CutBoard.clamp(df,lo,Math.max(lo,hi));
    for(let c of src)c.off=Math.max(0,c.off+df*c.rate/this.fps);
    return df
  }
  slide(c,df,linked=this.links){
    const picked=this.items.filter(q=>q===c||linked&&c.link&&q.link===c.link&&q.start===c.start&&q.len===c.len);
    this.requireOpen(picked);
    const a=c.start,z=this.end(c);
    const rows=picked.map(q=>{
      const lane=this.sorted(q.track);
      const left=lane.find(x=>this.end(x)===a),right=lane.find(x=>x.start===z);
      if(!left||!right||lane.some(x=>x!==q&&x.start<z&&this.end(x)>a))throw Error('滑动需要前后都紧贴其他片段，可以按 Alt 单独选中视频');
      const margin=right.asset&&!right.still?Math.floor(right.off*this.fps/right.rate+.001):Infinity;
      df=CutBoard.clamp(df,Math.max(1-left.len,-margin),Math.min(right.len-1,Math.max(0,this.maxLength(left)-left.len)));
      return [left,q,right]
    });
    if(!df)return 0;
    for(let [left,q,right] of rows){
      this.trim([left],'right',df);
      this.trim([right],'left',df);
      q.start+=df
    }
    if(picked.some(q=>q.track==='v1'))for(let m of this.markers)if(m.f===a||m.f===z)m.f+=df;
    return df
  }
  drift(c){
    if(!c?.link||!c.asset||c.still||c.loop)return null;
    const base=id=>id?.startsWith('@a:')?'@main':id?.startsWith('@t:')?id.split(':')[1]:id;
    const q=this.items.find(q=>q.link===c.link&&q!==c&&base(c.asset)===base(q.asset)&&this.kind(q)!==this.kind(c)&&!q.still&&!q.loop&&q.rate===c.rate);
    if(!q)return null;
    const delta=c.start-q.start-Math.round((c.off-q.off)*this.fps/c.rate);
    return delta?{mate:q,delta}:null
  }
  syncToMate(c,slip=false){
    this.requireOpen([c]);
    const state=this.drift(c);if(!state)return;
    if(slip){
      if(this.slip([c],state.delta)!==state.delta)throw Error('原素材余量不够，请尝试移动片段恢复同步')
    }else{
      if(c.start-state.delta<0)throw Error('片段会移到开头之前，请尝试滑移同步');
      this.move([c],-state.delta)
    }
  }
  trim(items,side,df,roll=false,ripple=false){
    this.requireOpen(items);if(!items.length)return 0;
    const left=side==='left',tip=left?items[0].start:this.end(items[0]);
    const pairs=items.filter(c=>(left?c.start:this.end(c))===tip).map(c=>[c,left]);
    if(roll){
      for(let [c] of [...pairs]){
        let q=this.sorted(c.track).find(x=>x!==c&&(left?this.end(x):x.start)===tip);
        if(!q)throw Error('卷动修剪需要两个相邻片段');
        pairs.push([q,!left])
      }
    }
    for(let [c,head] of pairs){
      if(head){
        let handle=c.asset&&!c.still?Math.floor((c.off||0)*this.fps/(c.rate||1)+.001):Infinity;
        df=CutBoard.clamp(df,-Math.min(ripple&&!roll?Infinity:c.start||0,handle),c.len-1);
      }else df=CutBoard.clamp(df,1-c.len,this.maxLength(c)-c.len)
    }
    if(!df)return 0;
    for(let [c,head] of pairs){
      const edge=head?'fi':'fo',fade=c[edge]||0;
      let q=this.piece(c,c.start+(head?df:0),this.end(c)+(head?0:df),true);
      CutBoard.fade(q,edge,fade);delete c[edge+'N'];delete c[edge+'S'];
      for(let k of ['fiN','fiS','foN','foS'])if(!(k in q))delete c[k];
      Object.assign(c,this.fades(q))
    }
    if(!roll&&ripple){
      const delta=left?-df:df;
      for(let c of this.items)if(!this.track(c.track).lock&&c.start>=tip&&!pairs.some(([q])=>q===c))c.start=Math.max(0,c.start+delta);
      if(left)for(let [c] of pairs)c.start-=df;
      this.shiftMarkers(tip,tip,delta)
    }
    return df
  }
  rate(items,v,ripple=false){
    this.requireOpen(items);
    const source=items.filter(c=>c.asset&&!c.still);
    if(!source.length)throw Error('请选择视频或音频素材');
    if(!Number.isFinite(v)||v<.25||v>4)throw Error('速度范围为 25%～400%');
    let oldEnd=Math.max(...source.map(c=>this.end(c)));
    for(let c of source){
      const ratio=(c.rate||1)/v;
      c.rate=v;c.len=Math.min(this.maxLength(c),Math.max(1,Math.round(c.len*ratio)));
      c.fi=Math.round(c.fi*ratio);c.fo=Math.round(c.fo*ratio);
      for(let k of ['fiN','fiS','foN','foS'])if(k in c)c[k]=Math.round(c[k]*ratio);
      for(let [k,keys] of Object.entries(c.anim||{})){
        let next=new Map();for(let p of keys){let f=Math.min(c.len-1,Math.round(p.f*ratio));next.set(f,{f,v:p.v})}
        c.anim[k]=[...next.values()]
      }
      this.fades(c)
    }
    if(ripple){
      let delta=Math.max(...source.map(c=>this.end(c)))-oldEnd;
      for(let c of this.items)if(!source.includes(c)&&c.start>=oldEnd&&!this.track(c.track).lock)c.start+=delta;
      this.shiftMarkers(oldEnd,oldEnd,delta)
    }
  }
  stitch(items,frame){
    this.requireOpen(items);
    if(!items.length)throw Error('选中同一段素材的相邻切口后再合并');
    let keep=[],drop=new Set(),jobs=[];
    for(let id of new Set(items.map(c=>c.track))){
      let rows=this.sorted(id),a=rows.filter(c=>items.includes(c));
      if(a.length===1){
        let c=a[0],i=rows.indexOf(c),preferLeft=Math.abs(frame-c.start)<=Math.abs(frame-this.end(c));
        let left=rows[i-1],right=rows[i+1];
        if(left&&this.end(left)===c.start&&(preferLeft||!right||this.end(c)!==right.start))a.unshift(left);
        else if(right&&this.end(c)===right.start)a.push(right)
      }
      if(a.length<2)throw Error('请选中同轨相邻的两个片段，或用「合成为新素材」');
      const first=a[0];
      for(let i=1;i<a.length;i++){
        let prev=a[i-1],q=a[i];
        let match=this.end(prev)===q.start&&first.asset===q.asset&&first.rate===q.rate&&first.name===q.name&&first.effect===q.effect;
        if(first.asset&&!first.still)match=match&&Math.abs(first.off+(q.start-first.start)*first.rate/this.fps-q.off)<.0002;
        if(first.freeze)match=match&&first.off===q.off;
        let identical=c=>JSON.stringify(Object.fromEntries(Object.entries(c).filter(([k])=>!['id','start','off','len','fi','fo','fiN','fiS','foN','foS','link','group','anim'].includes(k)).sort()));
        let smoothIn=!q.fi||prev.fiN&&prev.fiN===q.fiN&&prev.fiS+prev.len===q.fiS;
        let smoothOut=!prev.fo||q.foN&&prev.foN===q.foN&&q.foS+q.len===prev.foS;
        if(!match||identical(first)!==identical(q)||!smoothIn||!smoothOut)throw Error('素材、入点或效果不连续，保留各段效果请用「合成为新素材」')
      }
      jobs.push(a)
    }
    for(let list of jobs){
      let c=list[0],last=list.at(-1),points={};
      for(let q of list){
        if(q!==c)drop.add(q);
        for(let [k,keys] of Object.entries(q.anim||{})){
          const dest=points[k]??=[];
          for(let p of keys)dest.push({v:p.v,f:q.start-c.start+p.f})
        }
      }
      c.len=this.end(last)-c.start;
      CutBoard.fade(c,'fi',list.reduce((s,q)=>s+q.fi,0),c.fiN||c.fi,c.fiS||0);
      CutBoard.fade(c,'fo',list.reduce((s,q)=>s+q.fo,0),last.foN||last.fo,last.foS||0);
      if(Object.keys(points).length){
        for(let [k,ps] of Object.entries(points)){
          let out=[];
          for(let z of ps){
            while(out.length>1){
              const a=out.at(-2),m=out.at(-1);
              if(Math.abs(m.v-(a.v+(z.v-a.v)*(m.f-a.f)/(z.f-a.f)))>1e-7)break;
              out.pop()
            }
            out.push(z)
          }
          points[k]=out
        }
        c.anim=points
      }
      keep.push(c.id)
    }
    this.doc.items=this.items.filter(c=>!drop.has(c));this.fixLinks();return keep
  }
  crossfade(first,frames){
    const lane=this.sorted(first.track);
    let right=lane[lane.indexOf(first)+1],left=first;
    if(!right||right.start!==this.end(left)){
      right=first;left=lane[lane.indexOf(first)-1]
    }
    if(!left||!right||right.start!==this.end(left))throw Error('请先让两个待叠化片段首尾相接');
    const partners=x=>this.items.filter(c=>x===c||x.link&&c.link===x.link);
    const a=partners(left),b=partners(right);this.requireOpen([...a,...b]);
    const n=Math.min(Math.round(frames),...a.map(c=>c.len-1-c.fi),...b.map(c=>c.len-1-c.fo));
    if(n<1)throw Error('可用于叠化的时长不足');
    let join=right.start;
    for(let c of a)CutBoard.fade(c,'fo',this.kind(c)==='audio'?n:0);
    for(let c of b)CutBoard.fade(c,'fi',n);
    for(let c of this.items)if(!this.track(c.track).lock&&c.start>=join&&!a.includes(c))c.start-=n;
    for(let m of this.markers)if(m.f>=join)m.f-=n;
    return n
  }
  link(items,k='link',on=true){
    this.requireOpen(items);
    if(on&&items.length<2)throw Error('按住 Ctrl 多选至少两个片段');
    let id=CutBoard.id();
    for(let c of items)if(on)c[k]=id;else delete c[k];
    this.fixLinks()
  }
  validate(){
    const ids=new Set();
    if(![30,60].includes(this.fps))throw Error('不支持的时间线帧率');
    if(this.duration>this.fps*3600*4)throw Error('单条时间线最多 4 小时，可拆成多条');
    if(this.items.length>6000)throw Error('单条时间线最多 6000 个片段');
    if(this.markers.length>2500)throw Error('时间线标记不能超过 2500 个');
    for(let c of this.items){
      if(!this.track(c.track)||ids.has(c.id)||!(Number.isSafeInteger(c.start)&&Number.isSafeInteger(c.len)&&c.start>=0&&c.len>=1))throw Error('剪点位置无效，已取消这次修改');
      for(let points of Object.values(c.anim||{})){
        if(points.length>80)throw Error('合并后有参数超过 80 个关键帧，可使用「合成为新素材」');
        if(points.some((p,i)=>!Number.isSafeInteger(p.f)||p.f<0||p.f>=c.len||!Number.isFinite(p.v)||i&&p.f<=points[i-1].f))throw Error('请检查关键帧位置')
      }
      ids.add(c.id)
    }
  }
}
if(typeof module!=='undefined')module.exports=CutBoard;
