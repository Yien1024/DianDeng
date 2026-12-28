'use strict';
const mbRatioSelect=(id,ratio)=>'<select id="'+id+'">'+['16:9','4:3','1:1','2.35:1','9:16'].map(x=>'<option '+(x===ratio?'selected':'')+'>'+x+'</option>').join('')+'</select>';
const mbToDb=n=>round(clamp(mbLevel((n??100)/100),-60,18));
const mbStock=[
  {id:'@bed:bounce',name:'轻快 · 拍拍手',kind:'audio',audio:true},
  {id:'@bed:mystery',name:'悬念 · 踮脚走',kind:'audio',audio:true},
  {id:'fx-punch',effect:'punch',name:'画面推近',kind:'fx',desc:'在高光处推近画面',duration:1.5}
];
Object.assign(BoardDesk.prototype,{
  async picker(){
    this.pause();pauseMedia();if(reviewActive)pauseReel();hideMenus();
    const rows=await request('boardList'),here=!!clip&&!$('studio').hidden&&(!this.active||this.hasOwner);
    const n=here?state.clips.filter(x=>x.starred).length:0;
    const canReview=here&&reviewActive&&compactRows.length;
    const count=canReview?compactRows.length:0;
    const pick=(id,icon,title,sub)=>'<button data-new="'+id+'" class="mbNewChoice">'+ic(icon)+'<div><b>'+safe(title)+'</b><small>'+safe(sub)+'</small></div>'+ic('right')+'</button>';
    let choices=[];
    if(here&&reviewActive&&!count)choices.push('<p class="subtle">初剪列表还没有勾选章节。先返回勾选，再点「串到多轨」。</p>');
    if(canReview)choices.push(pick('chapters','cutPage',FullSpan.active()?'从连续选段新建':'串接已勾选章节',count+' 段 · '+clock(chapterLength,true)+' · 保留原段长度'));
    if(here)choices.push(pick('clip','editPage','从当前精切新建',clip.title||'当前片段'));
    if(n)choices.push(pick('stars','star','串接收藏片段',n+' 段 · 按原片时间排列，保留精切修改'));
    choices.push(pick('blank','plus','空白时间线',here?'关联当前回放，可随时加入高光':'导入视频、音频、图片或特效'));
    if(this.active)choices.push(pick('copy','duplicate','复制当前时间线',this.d.name));
    const html=rows.map(row=>'<section class="mbRecent '+(this.active&&row.id===this.d.id?'active':'')+'"><button data-project="'+row.id+'">'+ic('multi')+
      '<div><b>'+safe(row.name)+'</b><small>'+mbFmt(row.frames,row.fps)+'　'+safe(row.ratio)+'　'+row.fps+' fps　·　'+row.count+' 个片段</small></div></button><button data-prior="'+row.id+'" title="把上次备份恢复成新时间线">'+ic('reset')+'</button></section>').join('');
    modal(titleBar('多轨剪辑','multi')+'<div class="mbPicker"><div><h4>新建时间线</h4>'+choices.join('')+'<div class="mbNewOpts"><label>画幅 '+mbRatioSelect('mbNewAspect','16:9')+'</label><label>帧率 <select id="mbNewFps"><option>30</option><option>60</option></select></label></div></div>'+
      '<div><h4>继续剪辑 <span>'+rows.length+'</span></h4><div class="mbRecords">'+(html||'<p class="empty">保存后，时间线会出现在这里。</p>')+'</div></div></div>'+
      '<div class="actions"><span class="subtle">原回放和精切记录都会保留，时间线单独保存。</span><div class="grow"></div><button class="secondary" data-close>返回</button></div>','mbProjectDialog');
    $('modal').querySelector('.mbPicker').onclick=async e=>{
      let btn=e.target.closest('button');if(!btn)return;
      const {project:uid,prior,new:kind}=btn.dataset;
      let fps=+$('mbNewFps').value,ratio=$('mbNewAspect').value;
      hideModal();
      try{
        if(uid||prior){
          if(this.active&&uid===this.d.id)return;
          let d=await request('boardOpen',{id:uid||prior,previous:!!prior});
          if(prior){d.id=CutBoard.id();d.name+=' · 恢复';delete d.revision}
          await this.open(d,!!prior)
        }else if(kind==='copy')await this.copyBoard();
        else{
          let owner=here?currentKey():this.active?this.owner:'';
          let name=kind==='clip'?clip.title:kind==='stars'?'收藏合辑':kind==='chapters'?(FullSpan.active()?reelSelected.title:scopeTitle(currentScope)+' · 串剪'):'时间线 '+pad(rows.length+1);
          let clips=kind==='stars'?state.clips.filter(c=>c.starred).sort((a,b)=>a.a-b.a):kind==='chapters'?compactRows.map(c=>this.raw(c)):kind==='clip'?[clip]:[];
          await this.createBoard(owner,name,fps,ratio,clips)
        }
      }catch(err){showError(err)}
    }
  },
  async copyBoard(){
    const doc=copy(this.d);doc.id=CutBoard.id();doc.name=doc.name+' · 副本';delete doc.revision;
    if(this.saving)await this.saving.catch(()=>{});
    await this.open(doc,true,true);toast('已另存为独立时间线')
  },
  raw(c){
    if(c.continuous)return {...FullSpan.outgoing(c),highlight:[],cuts:[],splits:[],removed:[],settings:{...defaults,trim:false,accent:false}};
    return {id:c.id,title:c.title,t:c.t,a:c.a,b:c.b,settings:{...defaults,trim:false},highlight:[],cuts:[],splits:[],extra:[],removed:[],edits:{},timing:{}}
  },
  async createBoard(owner,name,fps,ratio,clips=[]){
    let d=CutBoard.fresh(owner,name||'我的剪辑',fps,ratio);
    if(clips.length){
      let temp=new CutBoard(d);
      let plans=await request('boardPlans',{owner,clips});
      this.fromPlans(temp,clips,plans,project.meta);
      temp.validate()
    }
    await this.open(d,true)
  },
  fromPlans(b,clips,plans,meta){
    const f=s=>Math.round(s*b.fps);
    const lanes=new Map();
    const kinds={st1:'title',fx1:'fx',a1:'audio',a2:'audio',a3:'audio',v1:'video',v2:'video',v3:'video',back:'video'};
    const track=id=>{
      if(lanes.has(id))return lanes.get(id);
      let kind=kinds[id],t=b.track(id)||b.tracks.find(x=>x.role===id);
      if(!t){
        const last=id==='back'?b.lanes('video').at(-1)?.id:'';
        t=b.addTrack(kind,id==='back'?'背景':id==='v3'?'上层':'',last);t.role=id
      }
      b.requireOpen([{track:t.id}]);lanes.set(id,t.id);return t.id
    };
    let cursor=b.duration;
    for(let [i,c] of clips.entries()){
      const cfg={...defaults,...c.settings},p=plans[i],start=cursor,total=f(p.duration);
      if(!total)continue;
      let title=c.title||meta.name;
      b.markers.push({f:start,name:title,color:'#ffcb61',anchor:p.marker,sourceMark:c.id,strength:c.pts||5,treatment:c.treatment||project?.markers?.find(m=>m.id===c.id)?.treatment,chapterOnly:!!(c.continuous&&p.lamps?.length),note:'原片 '+clock(c.a,true,true)+' — '+clock(c.b,true,true)});
      if(c.continuous)for(const m of p.lamps||[]){
        const at=start+clamp(f(m.t-c.a),0,total-1);
        if(at===start)continue;
        b.markers.push({f:at,name:m.title,color:'#ffcb61',anchor:m.t-c.a,point:true,strength:m.pts||5,treatment:m.treatment,sourceMark:m.id,note:'原片 '+FullSpan.exact(m.t)})
      }
      let used=0;
      for(let [a,z] of p.ranges){
        let at=start+f(used);used+=z-a;
        let n=Math.min(total+start,start+f(used))-at;if(n<=0)continue;
        const link=meta.tracks?.length?CutBoard.id():undefined;
        const v=CutBoard.item(track('v1'),at,n,'@main',title,{off:a,link,...copy(c.visual||{})});
        if(cfg.crop)Object.assign(v,{left:3.6,right:3.6,bottom:7.2});
        if(c.grade)v.grade=copy(c.grade);
        if(c.key)v.key=copy(c.key);
        b.items.push(v);
        if(link)b.items.push(CutBoard.item(track('a1'),at,n,'@main',title,{off:a,link,db:mbToDb(cfg.voice)}))
      }
      const add=(lane,t,z,asset,name,data)=>{
        const a=clamp(f(t),0,total),n=clamp(f(z),0,total)-a;
        if(n<=0)return;
        const q=CutBoard.item(track(lane),start+a,n,asset,name,data);
        b.items.push(b.fades(q));return q
      };
      if(cfg.captions)for(let [a,z,text,id] of p.lines){
        const hot=c.highlight?.map(String).includes(String(id))||cfg.accent&&a-.075<=p.marker&&p.marker<z-.075;
        add('st1',a,z,'',text.slice(0,32),c.continuous?{text,...LiveCC.config(undefined,hot)}:{text,color:hot||cfg.style==='sun'?'#ffda53':'#ffffff',box:cfg.style==='card',size:round(cfg.size*(hot?.079:.073)),y:cfg.position==='top'?-32:cfg.position==='low'?39:32})
      }
      if(cfg.punch&&p.duration>1.2)add('fx1',p.marker-.11,p.marker+3.13,'','画面推近',{effect:'punch',amount:24.53,focus:cfg.focus,primaryOnly:true});
      if(cfg.music!=='off'&&cfg.music!=='local'){
        let uid='@bed:'+cfg.music,name=mbStock.find(v=>v.id===uid)?.name||c.musicInfo?.name||'配乐';
        let t=b.track(track('a2'));if(cfg.duck)t.duck=true;
        add('a2',0,p.duration,uid,name,{loop:true,db:mbToDb(cfg.volume),fi:f(.23),fo:f(.55)})
      }
      for(let l of c.layers||[]){
        const m=Library.get(l.asset),audio=l.track==='a3',fx=l.track==='fx',id=fx?'fx1':l.track;
        if(!kinds[id])continue;
        const props={enabled:l.enabled!==false,off:l.offset||0,fi:f(l.fadeIn||0),fo:f(l.fadeOut||0)};
        let q=add(id,l.start,l.start+l.length,l.asset||'',l.name||m?.name||'外部素材',props);if(!q)continue;
        if(fx){q.effect=l.effect;q.amount=l.amount??100;continue}
        if(audio)q.db=mbToDb(l.volume);
        else{
          if(m?.kind==='image')q.still=true;
          for(let k of ['x','y','scale','fit','rotate','opacity','key','grade'])if(l[k]!=null)q[k]=copy(l[k]);
          if(l.sound&&m?.audio){
            q.link=CutBoard.id();
            add('a3',l.start,l.start+l.length,l.asset,q.name,{...props,link:q.link,db:mbToDb(l.volume)})
          }
        }
      }
      cursor=start+total
    }
    return cursor
  },
  source(id){
    if(!id)return null;
    if(id.startsWith('@t:')){
      let [,base,index]=id.split(':'),m=Library.get(base),t=m?.tracks?.[+index];
      if(!m||!t)return null;
      return {...m,id,hash:m.hash+':'+index,kind:'audio',name:m.name+' · '+t.name,ai:t.stream,codec:t.codec,audio:true,alpha:false,proxy:'',seconds:0}
    }
    if(id==='@main'||id.startsWith('@a:')){
      let m=this.ctx.meta;if(!m)return null;
      const main=id==='@main';
      return {...m,id,name:main?m.name:'回放音轨 '+(+id.slice(3)+1),hash:m.id+id,kind:main?'video':'audio',audio:!!m.tracks?.length,offline:!this.ctx.exists}
    }
    if(id.startsWith('@bed:'))return this.audioBeds[id]||mbStock.find(m=>m.id===id)||{id,name:'回放配乐',kind:'audio',audio:true};
    return Library.get(id)||mbStock.find(v=>v.id===id)
  },
  async beds(){
    let b=this.board,refs=new Set([...mbStock.slice(0,2).map(m=>m.id),...b.items.filter(c=>c.asset?.startsWith('@bed:')).map(c=>c.asset)]);
    for(let id of refs){
      try{
        let r=await request('boardWindow',{owner:b.doc.owner,asset:id,at:0});
        if(b!==this.board||!this.active)return;
        this.audioBeds[id]={...this.source(id),hash:id,duration:r.seconds};this.player.request();this.rail.visible()
      }catch{if(this.active&&b===this.board)this.audioBeds[id]={...this.source(id),offline:true}}
    }
  },
  async addShot(id,at){
    try{
      if(!this.hasOwner)throw Error('请先在关联回放的初剪或精切页选择片段');
      const c=clipById(id);if(!c)throw Error('找不到这段高光');
      let b=this.board,rows=await request('boardPlans',{owner:this.owner,clips:[c]});
      if(this.board!==b||!this.active)return;
      this.pause();
      const start=Math.max(0,at??b.duration);
      this.change(()=>{
        const tmp=new CutBoard({...copy(this.d),items:[],markers:[]});
        const duration=this.fromPlans(tmp,[c],rows,this.ctx.meta);
        b.doc.tracks=tmp.tracks;
        b.space(start,duration);b.items.push(...tmp.items.map(q=>({...q,start:q.start+start})));
        b.markers.push(...tmp.markers.map(m=>({...m,f:m.f+start})));
        const first=tmp.items[0];if(first)this.choose([first.id],first.id);
        this.pos=start
      });
      this.rail.reveal(this.pos);this.beds()
    }catch(e){showError(e)}
  },
  bindShelf(){
    let el=$('mShelf');
    el.onclick=e=>{
      const q=e.target.closest('button');if(!q)return;
      const {idx,shot,item,jump,append,shelf,editmark}=q.dataset;
      if(shot)this.addShot(shot);
      if(item)this.insert(item);
      if(idx){
        const c=this.board.at(idx);if(!c)return;
        this.select([idx],idx);this.seek(c.start,true);this.rail.ensureTrack(c.track)
      }
      if(q.dataset.chapter!=null)this.chaptersAt(+q.dataset.chapter,q);
      if(editmark!=null)this.marker(this.d.markers[+editmark]);
      if(jump!=null)this.seek(+jump,true);
      if(append&&this.hasOwner)this.addShot(append,this.pos);
      if(shelf==='main')this.cue(this.source('@main'));
      if(shelf==='current'&&this.hasOwner)this.addShot(clip.id);
      if(shelf==='caption'||shelf==='graphic')this.newTitle(shelf==='graphic');
      if(shelf==='list'){this.showMarks=!this.showMarks;this.drawShelf()}
      if(shelf==='owner')this.exit('goCut').catch(showError)
    };
    el.oninput=e=>{
      if(e.target.id==='mShelfFind'){
        this[this.binSide==='index'?'indexFilter':'hotFilter']=e.target.value;this.drawShelf(true)
      }
    };
    el.ondragstart=e=>{
      let q=e.target.closest('[data-shot],[data-item]');if(!q)return;
      e.dataTransfer.setData(q.dataset.shot?'application/x-cutrow':'application/x-diandeng',q.dataset.shot||q.dataset.item);
      e.dataTransfer.effectAllowed='copy'
    }
  },
  drawShelf(keep=false){
    if(!this.active||!this.binSide||this.binSide==='assets')return;
    const b=this.board,side=this.binSide,hot=side==='shots',isIndex=side==='index',stock=side==='stock';
    const query=String(hot?this.hotFilter:this.indexFilter||'').toLowerCase();
    const match=s=>String(s||'').toLowerCase().includes(query);
    const m=$('mShelf');let title=hot?'直播高光':stock?'标题与效果':'时间线索引';
    const btn=(id,text,icon='plus')=>'<button data-shelf="'+id+'" class="mbMini">'+ic(icon)+text+'</button>';
    const find='<div class="mbFind">'+ic('search')+'<input type="text" id="mShelfFind" placeholder="'+(hot?'搜索高光片段':'查找片段、标记和字幕')+'" value="'+safe(query)+'"></div>';
    const head='<div class="mbHeader mbRow"><b>'+title+'</b><div class="grow"></div>'+
      (hot&&this.hasOwner?btn('current','追加当前精切'):isIndex?btn('list',this.showMarks?'所有片段':'标记','marker'):'')+'</div>';
    if(!keep)m.innerHTML=head+(stock?'':find)+'<div id="mShelfBody"></div>';
    let body=$('mShelfBody'),scroll=body.scrollTop,s='';
    if(hot){
      if(this.ctx.meta)s+='<div class="mbShelfButtons">'+btn('main','原回放　·　选取入点和出点','movie')+'</div>';
      if(this.hasOwner){
        let rows=[...state.clips].filter(c=>match(c.title)).sort((a,b)=>Number(!!b.starred)-Number(!!a.starred)||a.rank-b.rank);
        s+='<div class="mbTip">单击追加到片尾，拖到时间线插入。</div>'+rows.map(c=>'<section class="mbShot"><button data-shot="'+safe(c.id)+'" draggable="true">'+
          (c.image?'<img draggable="false" src="'+media(c.image)+'">':ic('lamp'))+'<div><b>'+safe(c.title)+'</b><small>'+(c.starred?'★　':'')+clock(c.a,true)+'　·　'+clock(c.b-c.a)+'</small></div></button>'+
          '<button data-append="'+safe(c.id)+'" title="插入到播放头">'+ic('plus')+'</button></section>').join('')
      }else s+='<div class="mbTip">'+(this.owner?'先回到这场回放的精切页，就能加载高光。'+btn('owner','打开精切','editPage'):'这是一条独立时间线。要使用直播高光，可从初剪或精切页新建。')+'</div>'
    }else if(stock){
      const option=x=>'<button class="mbStock" data-item="'+x.id+'" draggable="true"><span class="'+(x.kind==='fx'?'sampleFx fx-'+x.effect:'')+'">'+(x.kind==='fx'&&x.effect!=='punch'?'':ic(x.kind==='audio'?'wave':'expandView'))+'</span><div><b>'+safe(x.name)+'</b><small>'+safe(x.desc||'内置配乐')+'</small></div>'+ic('plus')+'</button>';
      s+='<h4>文字</h4><div class="mbShelfButtons">'+btn('caption','新建字幕','text')+btn('graphic','图文标题','font')+'</div>'+
       '<h4>画面特效</h4>'+[mbStock[2],...Library.effects].map(option).join('')+'<h4>配乐</h4>'+mbStock.slice(0,2).map(option).join('')
    }else{
      if(this.showMarks)s+=b.markers.map((q,i)=>({...q,i})).filter(q=>match(q.name)||match(q.note)).sort((x,y)=>x.f-y.f).map(q=>
        '<section class="mbMarkRow"><button data-jump="'+q.f+'">'+ic('marker')+'<div><b>'+safe(q.name)+'</b><small>'+mbFmt(q.f,b.fps)+'　'+safe(q.note)+'</small></div></button><button data-editmark="'+q.i+'" title="编辑标记">'+ic('edit')+'</button><button data-chapter="'+q.f+'" title="本章范围、循环、移动或删除">'+ic('more')+'</button></section>').join('');
      else s+=b.items.filter(c=>match(c.text)||match(c.name)||match(b.track(c.track).name)).sort((a,c)=>a.start-c.start).map(c=>'<button data-idx="'+c.id+'" class="mbIdx '+(this.selected.has(c.id)?'on':'')+'"><strong style="background:'+this.rail.color(b.track(c.track))+'">'+b.num(b.track(c.track))+'</strong><div><b>'+safe(c.text||c.name)+'</b><small>'+mbFmt(c.start,b.fps)+'　·　'+mbFmt(c.len,b.fps)+'</small></div></button>').join('');
      s||='<div class="mbTip">没有匹配的'+(this.showMarks?'标记。按 M 添加标记。':'片段。')+'</div>'
    }
    body.innerHTML=s;body.scrollTop=scroll
  },
  assetMenu(m){
    let id=m.id;
    if(['lut','preset','fx'].includes(m.kind))return [['应用到所选画面',()=>this.insert(id),m.offline]];
    let acts=[];
    if(['video','audio'].includes(m.kind))acts.push(['打开素材 · 设置入点和出点…',()=>this.cue(m),m.offline]);
    acts.push(['加入空闲轨道',()=>this.insert(id),m.offline],['插入到播放头　　 F9',()=>this.insert(id,null,null,false,'insert'),m.offline],
      ['覆盖目标轨道　　 F10',()=>this.insert(id,null,null,false,'overwrite'),m.offline],['追加到片尾　　 Shift+F12',()=>this.insert(id,null,null,false,'append'),m.offline]);
    if(this.primary?.asset&&['image','video','audio'].includes(m.kind))acts.push(['替换所选片段 · 保留剪点…',()=>this.swapSource(m),m.offline]);
    if(['video','image'].includes(m.kind))acts.push(['作为绿幕素材加入',()=>this.insert(id,null,null,true),m.offline]);
    if(m.audio&&m.kind==='video')acts.push(['只使用画面',()=>this.insert(id,null,null,false,'over','video'),m.offline],['只使用声音',()=>this.insert(id,null,null,false,'over','audio'),m.offline]);
    return acts
  },
  insert(id,at=null,track=null,green=false,mode='over',flavor='both'){
    let m=this.source(id);
    if(!m){toast('请先在素材库选中一项素材');return}
    if(m.offline){toast('素材离线，请先重新链接',true);return}
    this.pause();const b=this.board;
    if(m.kind==='lut'||m.kind==='preset'){
      let items=this.items.filter(q=>b.kind(q)==='video');
      if(!items.length){toast('请先在时间线上选中视频或图片');return}
      this.change(()=>{
        b.requireOpen(items);
        for(let q of items)if(m.kind==='lut')q.grade={...q.grade,lut:id,mix:100};else {q.grade=copy(m.grade||{});q.key=copy(m.key||{})}
        this.focus=items[0].id;this.controls.colorOpen=true
      });this.right('inspector',true);return
    }
    const dest=b.track(track),audio=m.kind==='audio',fx=m.kind==='fx',image=m.kind==='image';
    if(dest?.kind==='audio'&&m.kind==='video')flavor='audio';
    if(flavor==='audio'&&!m.audio){toast('这项素材没有声音');return}
    let target=mode==='append'?b.duration:at??this.pos;
    let source=this.sourceRange[id]||{},start=source.a||0,finish=source.b??(m.duration||5);
    const range=this.range(true);
    if((image||fx)&&range&&at==null&&mode!=='append'){
      target=range[0];start=0;finish=(range[1]-range[0])/b.fps
    }
    const length=Math.max(1,Math.round((finish-start)*b.fps)),videoOnly=flavor==='video';
    if(dest&&(fx?dest.kind!=='fx':audio?dest.kind!=='audio':image?dest.kind!=='video':!['video','audio'].includes(dest.kind))){
      toast('请拖到相应类型的轨道上');return
    }
    let choices=[];
    const aim=(kind,preferred)=>{
      let wanted=preferred||track||(mode==='over'?'':this.trackId);
      if(!track&&mode==='over'&&b.track(this.trackId)?.kind===kind){
        const t=b.track(this.trackId);
        if(!t.lock&&!b.sorted(t.id).some(c=>c.start<target+length&&b.end(c)>target))wanted=t.id
      }
      return b.choose(kind,wanted,target,length,mode==='over')
    };
    let ok=this.change(()=>{
      if(fx){
        let t=aim('fx');
        choices.push(CutBoard.item(t.id,target,length,'',m.name,{effect:m.effect,amount:m.effect==='punch'?24:m.effect==='black'?74:m.effect==='flash'?80:100}))
      }else{
        let video=!audio&&flavor!=='audio',useAudio=audio||m.audio&&!videoOnly;
        const link=video&&useAudio?CutBoard.id():undefined;
        let vt;
        if(video){
          vt=aim('video');
          let sticker=(image||m.alpha||m.effect)&&b.items.some(q=>b.kind(q)==='video'&&q.start<target+length&&b.end(q)>target);
          let q=CutBoard.item(vt.id,target,length,id,m.name,{off:start,link,scale:sticker&&!green?46:100,still:image,fit:'contain'});
          if(green)q.key={enabled:true,color:'#00ff00',similarity:28,softness:12,spill:52};
          choices.push(q)
        }
        if(useAudio){
          let idx=vt?[...b.lanes('video')].reverse().indexOf(vt):-1;
          let pref=idx>=0&&mode!=='over'?b.lanes('audio')[idx]?.id:'';
          let t=aim('audio',pref);choices.push(CutBoard.item(t.id,target,length,id,m.name,{off:start,link}))
        }
      }
      let ids=b.place(choices,target,mode);this.choose(ids,ids[0],false);
      this.pos=target;this.controls.colorOpen=green;
      this.controls.direct=!!(image||m.alpha)&&!green
    });
    if(ok){this.rail.reveal(target);this.rail.ensureTrack(this.trackId);if(green)this.right('inspector',true);this.status('已加入 '+this.board.num(this.board.track(this.trackId))+'　'+m.name)}
  },
  async cue(m,selection=null){
    if(!m||m.offline||!m.duration){toast('无法预览此素材');return}
    const dur=m.duration,range=selection||this.sourceRange[m.id]||{a:0,b:dur};
    modal(titleBar('源素材 · '+m.name,m.kind==='audio'?'audio':'movie')+
      '<div class="mbSourceView '+(m.kind==='audio'?'audio':'')+(m.alpha?' double':'')+'"><video id="mbSource" playsinline preload="auto"></video><span id="mbCueMsg">准备素材…</span></div>'+
      '<div class="mbRow mbScrub"><button class="iconbtn" id="mbCuePlay">'+ic('play')+'</button><b id="mbCueTime"></b><input type="range" min="0" max="'+dur+'" step=".01" id="mbCueSlider" value="'+range.a+'"><span>'+clock(dur,true,true)+'</span></div>'+
      '<div class="mbRow mbSourceTrim"><button id="mbCueIn" class="secondary">设入点 I</button><input id="mbCueA" type="number" min="0" step=".01" max="'+dur+'" value="'+round(range.a)+'"><button id="mbCueOut" class="secondary">设出点 O</button><input id="mbCueB" type="number" min="0" max="'+dur+'" step=".01" value="'+round(range.b)+'"><span>秒</span><div class="grow"></div><b id="mbCueLen"></b></div>'+
      '<div class="actions"><button id="mbCueAll" class="flat">清除入出点</button><div class="grow"></div><button data-put="save" class="secondary">记住范围</button><button data-put="append" class="secondary">追加片尾</button><button data-put="overwrite" class="secondary">覆盖</button><button data-put="insert" class="primary">插入时间线</button></div>','mbCueDlg');
    const player=$('mbSource'),a=$('mbCueA'),b=$('mbCueB'),at=$('mbCueSlider'),label=$('mbCueMsg');
    let base=0,end=0,serial=0,pos=range.a,pending=false,compat=false;
    const display=()=>{
      $('mbCueTime').textContent=clock(pos,true,true);at.value=pos;
      $('mbCueLen').textContent=clock(Math.max(0,+b.value- +a.value),true,true)
    };
    const jump=async (t,play=false,force=false)=>{
      t=clamp(t,0,Math.max(0,dur-.01));
      const key=++serial;pos=t;display();player.pause();pending=true;
      try{
        if(t<base||t>=end-.01||force){
          label.hidden=false;label.textContent='准备素材…';
          let res=await this.player.resource({asset:m.id},m,t,compat);
          if(!player.isConnected||serial!==key)return;
          base=res.base;end=res.base+res.seconds;
          player.src=res.url;player.load()
        }
        player.currentTime=Math.max(0,t-base);label.hidden=true;
        if(play)await player.play()
      }catch(e){if(player.isConnected&&serial===key){label.hidden=false;label.textContent=e.message}}
      finally{if(serial===key)pending=false}
    };
    player.onerror=()=>{if(!player.isConnected)return;if(!compat){compat=true;jump(pos,false,true)}else{label.textContent='预览失败，仍可设置入点和出点';label.hidden=false}};
    player.onended=()=>{if(player.isConnected&&end<dur-.04)jump(end,true)};
    player.ontimeupdate=()=>{if(player.isConnected&&!pending){pos=player.currentTime+base;display()}};
    player.onplay=player.onpause=()=>{if(player.isConnected)$('mbCuePlay').innerHTML=ic(player.paused?'play':'pause')};
    $('mbCuePlay').onclick=player.onclick=()=>player.paused?player.play().catch(()=>{}):player.pause();
    at.oninput=()=>{player.pause();pos=+at.value;display()};at.onchange=()=>jump(+at.value);
    a.onchange=()=>jump(+a.value);b.onchange=()=>jump(+b.value);
    $('mbCueIn').onclick=()=>{a.value=round(pos);display()};
    $('mbCueOut').onclick=()=>{b.value=round(Math.min(pos+1/this.board.fps,dur));display()};
    $('mbCueAll').onclick=()=>{a.value=0;b.value=dur;display()};
    $('modal').onkeydown=e=>{
      if(!player.isConnected||e.target.tagName==='INPUT')return;
      let k=e.key.toLowerCase(),id={i:'mbCueIn',o:'mbCueOut',' ':'mbCuePlay'}[k];if(id){e.preventDefault();$(id).click()}
    };
    for(let el of list('[data-put]'))el.onclick=()=>{
      const x=clamp(+a.value,0,dur),y=clamp(+b.value,0,dur);
      if(!(y>x)){toast('出点应当晚于入点',true);return}
      this.sourceRange[m.id]={a:x,b:y};hideModal();
      if(el.dataset.put!=='save')this.insert(m.id,null,null,false,el.dataset.put);else toast('已记住这项素材的入点和出点')
    };
    await jump(range.at??range.a)
  }
});
