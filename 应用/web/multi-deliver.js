'use strict';
Object.assign(BoardDesk.prototype,{
  extent(which='all'){
    let b=this.board;
    if(which==='cursor')return [Math.max(0,Math.min(this.pos,b.duration-1)),Math.min(this.pos+1,b.duration)];
    if(which==='range')return this.range(true);
    if(which==='clips'){
      let q=this.items;if(!q.length)return null;
      return [Math.min(...q.map(x=>x.start)),Math.max(...q.map(x=>b.end(x)))]
    }
    return [0,b.duration]
  },
  delivery(mode='movie'){
    const b=this.board,d=this.d;
    if(!b.duration){toast('先在时间线上放入片段');return}
    const modes=[
      ['movie','movie','视频','H.264  ·  MP4','导出可见画面和混音。取消压字幕并保留 SRT 时，MP4 也会附带可切换字幕。'],
      ['xml','multi','剪辑工程','XML  ·  媒体包','每段画面、分轨音频和剪点一起交接。调色和变换已渲染进各段画面，全画面特效放在上层。字幕以 SRT 交接。'],
      ['sound','wave','总混音','WAV  ·  48 kHz','将所有已启用音轨混成一条立体声 WAV，包含总线效果。'],
      ['stems','mixer','分轨音频','各轨 WAV  +  总混音','每条有声音的启用轨导出一个等长文件，按时间线对齐，另附总混音。'],
      ['frame','image','当前帧','PNG','保存播放头所在的完整画面，包括可见标题与字幕。'],
      ['sub','text','字幕文件','SRT','导出字幕文字与时码。图文标题单独留在画面上。'],
      ['csv','table','剪点清单','CSV','列出片段、原素材入点、轨道、变速和时间线标记。']
    ];
    let hasSolo=b.lanes('audio').some(t=>t.solo),hasRange=!!this.range(true);
    const rangeRow=[['all','整条时间线'],['range','入出点或选区'],['clips','所选片段覆盖的时间范围']].map(([k,v])=>{
      let r=this.extent(k);if(!r)return '';
      return '<option value="'+k+'" '+(hasRange&&k==='range'?'selected':'')+'>'+v+'　·　'+mbFmt(r[1]-r[0],b.fps)+'</option>'
    }).join('');
    modal(titleBar('交付 · '+d.name,'rocket')+'<div class="mbDelivery"><section>'+
      modes.map(([k,icon,name,desc])=>'<button data-export="'+k+'">'+ic(icon)+'<div><b>'+name+'</b><small>'+desc+'</small></div></button>').join('')+
      '<button id="exchangeBoard">'+ic('send')+'<div><b>跨软件接剪</b><small>PR  ·  达芬奇  ·  剪映  ·  必剪</small></div></button></section><section><h3 id="mbExpTitle"></h3><p id="mbExpNote"></p>'+
      '<label class="mbLine" id="mbExpSection"><span>范围</span><select id="mbExpRange">'+rangeRow+'</select></label>'+
      '<div id="mbExpSize"><label class="mbLine"><span>短边</span><select id="mbHeight">'+[720,1080,1440,2160].map(n=>'<option value="'+n+'" '+(n===1080?'selected':'')+'>'+n+' p　·　'+d.ratio+'　·　'+d.fps+' fps</option>').join('')+'</select></label>'+
      '<label class="mbLine" id="mbExpQuality"><span>质量</span><select id="mbQuality"><option value="16">高画质　CRF 16</option><option value="19" selected>常规　CRF 19</option><option value="23">小体积　CRF 23</option></select></label></div>'+
      '<div id="mbExpMovie"><div id="mbExpUse" role="group" aria-label="视频用途"><button id="mbBili" aria-pressed="true">B 站成片</button><button id="mbTeacher" aria-pressed="false">交给切片老师</button></div>'+
      '<label><input type="checkbox" id="mbBurn" checked>字幕压入视频</label><label><input type="checkbox" id="mbSub" checked>另存可编辑 SRT</label><label><input type="checkbox" id="mbChapters" checked>把标记写成章节</label></div>'+
      '<div id="mbExpSolo"><label><input type="checkbox" id="mbSoloOnly">仅导出独奏轨</label></div><p id="mbSummary" class="mbInfo"></p></section></div>'+
      '<div class="actions"><span class="subtle">每次导出都会创建新文件夹。</span><div class="grow"></div><button class="secondary" data-close>取消</button><button class="primary" id="mbRunExport">'+ic('export')+'选择文件夹并导出</button></div>','mbDeliverDialog');
    $('exchangeBoard').onclick=()=>Exchange.open({scope:$('mbExpRange').value,height:$('mbHeight').value});
    const range=()=>this.extent(mode==='frame'?'cursor':$('mbExpRange').value);
    const update=()=>{
      let opt=modes.find(x=>x[0]===mode),r=range();
      for(let el of list('[data-export]'))el.classList.toggle('chosen',el.dataset.export===mode);
      $('mbExpTitle').textContent=opt[2];$('mbExpNote').textContent=opt[4];
      $('mbExpSection').hidden=mode==='frame';
      $('mbExpSize').hidden=!['movie','xml','frame'].includes(mode);
      $('mbExpQuality').hidden=mode==='frame';
      $('mbExpMovie').hidden=mode!=='movie';
      if(mode==='movie'){
        const burn=$('mbBurn').checked,sub=$('mbSub').checked,chapters=$('mbChapters').checked;
        const n=new Set(d.markers.filter(m=>m.f>=r[0]&&m.f<r[1]).map(m=>m.f));
        if(n.size)n.add(r[0]);
        const hasSubs=d.items.some(c=>c.enabled!==false&&b.track(c.track).kind==='title'&&!b.track(c.track).mute&&!c.graphic&&c.text?.trim()&&c.start<r[1]&&b.end(c)>r[0]);
        $('mbBili').setAttribute('aria-pressed',String(burn&&sub&&chapters));
        $('mbTeacher').setAttribute('aria-pressed',String(!burn&&sub&&chapters));
        $('mbExpNote').textContent=(hasSubs?burn?'字幕直接显示在画面上。':sub?'MP4 内含可开关字幕，另存 SRT。图文标题保留在画面上。':'不导出普通字幕，保留图文标题。':'范围内没有启用的普通字幕。')+
          (chapters?n.size?'写入 '+n.size+' 个章节。':'按 M 添加标记后可导出章节。':'不写入章节。');
      }
      $('mbExpSolo').hidden=!hasSolo||['csv','sub','frame'].includes(mode);
      $('mbSummary').textContent=(mode==='frame'?mbFmt(r[0],b.fps):mbFmt(r[0],b.fps)+' 至 '+mbFmt(r[1],b.fps))+'　·　'+(r[1]-r[0])+' 帧'+(mode!=='frame'?'。导出范围内所有启用的轨道，静音和隐藏会生效。':'')
    };
    for(let el of list('[data-export]'))el.onclick=()=>{mode=el.dataset.export;update()};
    for(let id of ['mbBili','mbTeacher'])$(id).onclick=()=>{
      $('mbBurn').checked=id==='mbBili';$('mbSub').checked=true;$('mbChapters').checked=true;update()
    };
    for(let id of ['mbBurn','mbSub','mbChapters'])$(id).onchange=update;
    $('mbExpRange').onchange=update;update();
    $('mbRunExport').onclick=async()=>{
      try{
        let [start,end]=range(),height=+$('mbHeight').value,crf=+$('mbQuality').value;
        let burn=mode!=='movie'||$('mbBurn').checked,chapters=$('mbChapters').checked,srt=$('mbSub').checked,solo=!$('mbExpSolo').hidden&&$('mbSoloOnly').checked;
        let folder=await request('folder');if(!folder)return;
        await this.save();
        let result=await perform('boardExport',{doc:d,folder,mode,start,end,height,crf,burn,chapters,srt,solo},'正在导出'+modes.find(x=>x[0]===mode)[2],d.name,'正在本机合成，原始素材与时间线保留。');
        let receipt='';
        if(mode==='movie'){
          const guide=result.review?'可在点灯中打开 MP4，按 '+result.review+' 个章节继续细切。':
            result.chapters?'播放器可跳转 '+result.chapters+' 个章节。部分章节无法对应原片，点灯可按普通视频重新分析。':'';
          const cc=result.soft?'MP4 已内嵌可切换字幕。':'';
          if(guide||cc)receipt='<p id="mbReceipt">'+cc+guide+'</p>';
        }
        modal(titleBar('导出完成','check')+'<p>'+safe(result.folder)+'</p><p class="subtle">'+result.files.length+' 个文件　·　'+result.frames+' 帧　·　'+clock(result.seconds,true,true)+'</p>'+receipt+
          '<div class="actions"><button data-close class="secondary">继续剪辑</button><button id="mbReveal" class="primary">'+ic('folder')+'打开文件夹</button></div>');
        $('mbReveal').onclick=()=>request('reveal',{path:result.folder})
      }catch(e){showError(e)}
    }
  },
  async preview(){
    if(!this.board.duration)return;
    let fps=this.board.fps,span=this.range(true);
    let start=span?.[0]??Math.min(this.pos,Math.max(0,this.board.duration-fps*3));
    let end=span?.[1]??Math.min(this.board.duration,start+fps*12);
    let r=await perform('boardPreview',{doc:this.d,start,end,solo:true},'正在生成成片预览',this.d.name,'用导出引擎检查合成效果，遵循当前静音和独奏。');
    modal(titleBar('成片预览 · '+mbFmt(start,fps)+' — '+mbFmt(end,fps),'film')+'<video id="mbPreview" autoplay controls src="'+media(r.file)+'"></video><div class="actions"><span class="subtle">540p 预览　·　'+r.frames+' 帧</span><div class="grow"></div><button class="secondary" data-close>返回剪辑</button></div>','mbCueDlg')
  },
  async compound(reverse=false){
    let b=this.board,selected=this.items;
    if(!selected.length)throw Error('请先选择要合成的片段');
    b.requireOpen(selected);
    if(selected.some(q=>!q.enabled||b.track(q.track).mute))throw Error('所选内容含有已关闭的片段或轨道，请先启用，或取消选择这些片段。');
    let pic=selected.filter(c=>['video','title'].includes(b.kind(c)));
    let sound=selected.filter(c=>b.kind(c)==='audio');
    if(!pic.length&&!sound.length)throw Error('需要一起选中画面或音频');
    const [start,end]=this.extent('clips');
    let audioTracks=[...new Set(sound.map(c=>c.track))];
    modal(titleBar(reverse?'倒放并生成为新素材':'合成为新素材','join')+(reverse?'<p class="subtle">选中的画面和声音一起倒放。只想倒放画面时，用 Alt 单选视频。</p>':'')+'<p>将 '+selected.length+' 个片段合为一段 '+mbFmt(end-start,b.fps)+' 的'+(pic.length?'视频':'音频')+'。只有选中的内容会进入合成，未选中的轨道保持原样。</p>'+
      (pic.length?'<p class="subtle">画面合成为不透明视频，空白和透明部分使用时间线底色。保留透明叠加请使用编组。</p>':'')+
      '<p class="subtle">'+(audioTracks.length>1?'多条音轨先按各自效果混合，再放入一条新的音频轨。':'同轨合成保留原轨推子与效果。')+'原始素材会保留，可用 Ctrl+Z 撤销时间线上的替换。</p>'+
      '<label class="mbLine"><span>名称</span><input type="text" id="mbJoinName" maxlength="48" value="'+safe((reverse?'倒放 ':'合成 ')+pad(this.d.items.filter(c=>c.compound).length+1))+'"></label>'+
      '<label class="mbCheck"><input id="mbJoinReplace" type="checkbox" checked>合成后替换选中的片段</label>'+
      '<div class="actions"><button class="secondary" data-close>取消</button><button id="mbJoinNow" class="primary">开始合成</button></div>');
    $('mbJoinNow').onclick=async()=>{
      try{
        let name=$('mbJoinName').value.trim()||'合成片段',replace=$('mbJoinReplace').checked;
        const doc=copy(this.d);doc.items=copy(selected);doc.master={...CutBoard.bus(),limit:false};
        if(audioTracks.length===1)Object.assign(doc.tracks.find(t=>t.id===audioTracks[0]),CutBoard.bus());
        let r=await perform('boardCompound',{doc,start,end,name,height:1080,crf:15,burn:true,reverse},reverse?'正在倒放所选片段':'合成所选片段',name);
        Library.assign(r);let id=r.added[0];if(!id)throw Error('没有生成新素材');
        if(replace){
          let ok=this.change(()=>{
            b.remove(selected);
            let link=sound.length&&pic.length?CutBoard.id():undefined,joined=[];
            if(pic.length){
              let t=pic.find(c=>b.kind(c)==='video')?.track||b.choose('video','',start,end-start,true).id;
              joined.push(CutBoard.item(t,start,end-start,id,name,{link,compound:true}))
            }
            if(sound.length){
              let t=audioTracks.length===1?audioTracks[0]:b.addTrack('audio','合成混音').id;
              joined.push(CutBoard.item(t,start,end-start,id,name,{link,compound:true}))
            }
            b.items.push(...joined);this.pos=start;this.choose(joined.map(c=>c.id),joined[0].id,false)
          });if(!ok)return
        }
        this.bin('assets',true);Library.setGroup('all');Library.highlight(id);toast('已合成为新素材'+(replace?'，Ctrl+Z 可以撤销替换':''))
      }catch(e){showError(e)}
    }
  },
  async loudness(){
    let c=this.primary,b=this.board;
    if(!c||b.kind(c)!=='audio')throw Error('先选中一段音频');
    b.requireOpen([c]);
    let m=this.source(c.asset);
    let result=await perform('boardLoudness',{owner:this.owner,asset:c.asset,off:c.loop&&m.duration?c.off%m.duration:c.off,seconds:c.len*c.rate/b.fps},'测量片段响度',c.name,'测量源素材片段，不含推子、变速和其他效果。循环音频测量第一个播放区间。');
    modal(titleBar('响度标准化','levels')+'<p>源片段综合响度 '+result.lufs+' LUFS，真峰值 '+result.peak+' dBTP。</p>'+
      '<label class="mbLine"><span>目标响度 LUFS</span><input id="mbLU" type="number" value="-16" min="-36" max="-8" step=".5"></label>'+
      '<label class="mbCheck"><input id="mbCap" type="checkbox" checked>限制源片段峰值至 −1 dBTP</label><p class="mbInfo" id="mbGain"></p>'+
      '<div class="actions"><button data-close class="secondary">取消</button><button class="primary" id="mbGainSet">应用到片段</button></div>');
    let next=0;
    const show=()=>{
      let gain=clamp(+$('mbLU').value||-16,-36,-8)-result.lufs;
      if($('mbCap').checked)gain=Math.min(gain,-1-result.peak);
      next=clamp(Math.round(gain*10)/10,-60,18);
      $('mbGain').textContent='设置片段增益 '+mbDbTag(next)+' dB，估计响度 '+(result.lufs+next).toFixed(1)+' LUFS。'+(c.anim?.db?.length?'会替换此片段的音量关键帧。':'')
    };
    $('mbLU').oninput=$('mbCap').onchange=show;show();
    $('mbGainSet').onclick=()=>{hideModal();this.change(()=>{c.db=next;if(c.anim)delete c.anim.db})}
  },
  saveLook(lut=false){
    const c=this.primary;if(!c||this.board.kind(c)!=='video')throw Error('请在时间线上选中一段画面');
    Library.promptName(lut?'导出调色 LUT':'保存调色与抠像预设',lut?'我的调色':'我的特效',async name=>{
      const folder=await request('folder');if(!folder)return;
      const r=await perform('savePreset',{folder,name,type:lut?'lut':'preset',grade:c.grade||{},key:c.key||{}},'保存预设',name);
      if(r.errors?.length)throw Error(r.errors[0].message);
      Library.assign(r);this.bin('assets',true);Library.setGroup(lut?'lut':'effect');Library.highlight(r.added[0]);toast('已保存，并加入素材库')
    },'选择文件夹')
  }
});
