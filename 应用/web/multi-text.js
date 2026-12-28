'use strict';
// A transcript is a collection of editable items with the same timebase as the project.
Object.assign(BoardDesk.prototype,{
  attachText(rows,start,name,hidePrior=false){
    if(!rows?.length)throw Error('这段范围里没有可用的字幕');
    let b=this.board,track;
    this.change(()=>{
      if(hidePrior)for(let t of b.lanes('title')){
        if(!t.lock&&!b.sorted(t.id).some(q=>q.graphic))t.mute=true
      }
      track=b.lanes('title').find(t=>!t.lock&&!t.mute&&!b.sorted(t.id).length)||b.addTrack('title',name);
      track.name=name;
      let last=-1,ids=[];
      for(let [from,to,txt] of rows){
        const a=Math.max(last,start+Math.round(from*b.fps)),end=start+Math.round(to*b.fps);
        if(end<=a||a<0||!String(txt).trim())continue;
        let c=CutBoard.item(track.id,a,end-a,'',txt.slice(0,32),{text:txt,y:38,bold:true,size:7.2});
        b.items.push(c);ids.push(c.id);last=end
      }
      if(!ids.length)throw Error('这些台词不在可用范围内');
      this.choose([ids[0]],ids[0],false);this.pos=b.at(ids[0]).start
    });
    if(this.primary&&this.primary.track===track?.id){
      this.rail.reveal();this.rail.ensureTrack(track.id);
      this.right('inspector',true);
      toast('已添加 '+b.sorted(track.id).length+' 条字幕，双击可改字')
    }
  },
  priorCheck(){
    return this.board.lanes('title').some(t=>!t.lock&&!t.mute&&this.board.sorted(t.id).some(q=>!q.graphic))?
      '<label class="mbCheck"><input type="checkbox" id="mbHideOthers" checked>暂时隐藏其他未锁的纯字幕轨，原字幕保留</label>':''
  },
  async loadSub(file=''){
    this.pause();
    if(!file)file=await request('choose',{kind:'subtitle'});
    if(!file)return;
    const b=this.board;
    let rows=await request('boardCaptions',{file}),label=file.split(/[\\/]/).pop();
    let visuals=b.lanes('video').filter(t=>b.sorted(t.id).some(q=>!q.still&&q.enabled!==false)).reverse();
    modal(titleBar('导入字幕','text')+
      '<p>'+safe(label)+'　·　'+rows.length+' 条<br><span class="subtle">读取文本与时间码，使用可编辑的时间线样式。</span></p>'+
      '<label class="mbLine"><span>时间参照</span><select id="mbTextStart"><option value="head">时间线起点</option><option value="cursor">当前播放头　'+mbFmt(this.pos,b.fps)+'</option>'+
      visuals.map(t=>'<option value="'+t.id+'">'+b.num(t)+' · '+safe(t.name)+' 的素材入点与剪点</option>').join('')+'</select></label>'+
      '<p class="subtle">整场回放的原字幕可按视频轨剪点匹配，已剪掉的部分会跳过。该选项适合同一源文件的片段。</p>'+
      '<label class="mbLine"><span>补偿 / 秒</span><input id="mbTextOffset" type="number" value="0" min="-14400" max="14400" step=".01"></label>'+this.priorCheck()+
      '<div class="actions"><button data-close class="secondary">取消</button><button class="primary" id="mbTextAccept">添加字幕轨</button></div>');
    $('mbTextAccept').onclick=()=>{
      try{
        let k=$('mbTextStart').value,delay=clamp(+$('mbTextOffset').value||0,-14400,14400);
        const hide=$('mbHideOthers')?.checked;
        let out=[];
        if(k==='cursor'||k==='head'){
          const base=k==='cursor'?this.pos/b.fps:0;
          for(let [a,z,t] of rows)out.push([Math.max(0,a+base+delay),z+base+delay,t])
        }else{
          for(let c of b.sorted(k)){
            if(c.enabled===false||c.still||c.freeze)continue;
            const lo=c.off,hi=lo+c.len*c.rate/b.fps;
            for(let [a,z,t] of rows){
              a+=delay;z+=delay;if(z<=lo||a>=hi)continue;
              let x=(Math.max(lo,a)-lo)/c.rate,y=(Math.min(hi,z)-lo)/c.rate;
              if(c.reverse)[x,y]=[c.len/b.fps-y,c.len/b.fps-x];
              if(y-x>=.045)out.push([c.start/b.fps+x,c.start/b.fps+y,t]);
              if(out.length>6000)throw Error('字幕过多，可分段导入')
            }
          }
          out.sort((x,y)=>x[0]-y[0])
        }
        hideModal();this.attachText(out,0,label.replace(/\.[^.]+$/,'').slice(0,34),hide)
      }catch(e){showError(e)}
    }
  },
  listen(){
    if(!bootInfo.voice){toast('此版本可导入 SRT、VTT、ASS 或 LRC 字幕');return}
    let b=this.board;
    const channels=b.lanes('audio').filter(t=>!t.mute&&b.sorted(t.id).some(c=>c.enabled!==false));
    if(!channels.length)throw Error('请先添加或启用音频片段');
    let current=channels.find(t=>t.id===this.trackId)||channels.find(t=>t.id===(this.d.trigger||'a1'))||channels[0];
    const choices=['range','all','clips'].map(k=>{
      let r=this.extent(k);if(!r)return '';
      return '<option value="'+k+'">'+({range:'入出点或选区',all:'整条时间线',clips:'所选片段覆盖的时间范围'})[k]+'　·　'+mbFmt(r[1]-r[0],b.fps)+'</option>'
    }).join('');
    modal(titleBar('本机听写生成字幕','transcript')+
      '<p>建议选原声音轨。按剪点和变速后的声音识别，视频和语音留在本机。</p>'+
      '<label class="mbLine"><span>音频来源</span><select id="mbTextChannel">'+channels.map(t=>'<option value="'+t.id+'" '+(current===t?'selected':'')+'>'+b.num(t)+'　'+safe(t.name)+'</option>').join('')+'<option value="">总混音</option></select></label>'+
      '<label class="mbLine"><span>范围</span><select id="mbTextExtent">'+choices+'</select></label>'+
      '<label class="mbLine"><span>语言</span><select id="mbTextLang"><option value="zh">普通话</option><option value="yue">粤语</option><option value="ja">日语</option><option value="en">英语</option><option value="ko">韩语</option><option value="">自动检测</option></select></label>'+this.priorCheck()+
      '<div class="actions"><button class="secondary" data-close>取消</button><button class="primary" id="mbListenNow">开始听写</button></div>');
    $('mbListenNow').onclick=async()=>{
      try{
        const [start,end]=this.extent($('mbTextExtent').value);
        let channel=$('mbTextChannel').value,lang=$('mbTextLang').value,hide=$('mbHideOthers')?.checked;
        const rows=await perform('boardCaptions',{doc:this.d,start,end,channel,lang},'离线生成字幕',this.d.name,'模型在本机运行，完成后请校对专有名词和断句。');
        this.attachText(rows,start,'听写 · '+(b.track(channel)?.name||'总混音'),hide)
      }catch(e){showError(e)}
    }
  },
  styleLane(){
    const b=this.board,c=this.primary;if(!c||b.kind(c)!=='title')return;
    const items=b.sorted(c.track).filter(q=>!!q.graphic===!!c.graphic&&q!==c);
    if(!items.length){toast('本轨没有其他同类文字');return}
    modal(titleBar('整轨应用文字样式','font')+'<p>同步到本轨其他 '+items.length+' 条'+(c.graphic?'图文标题':'字幕')+'。文字和时间不变。</p>'+
      '<label class="mbCheck"><input id="mbKeepColors" type="checkbox" checked>保留单独设置的重点字颜色</label>'+
      '<div class="actions"><button class="secondary" data-close>取消</button><button class="primary" id="mbStyleSet">应用样式</button></div>');
    $('mbStyleSet').onclick=()=>{
      const keep=$('mbKeepColors').checked;hideModal();
      this.change(()=>{
        b.requireOpen(items);
        for(let q of items)for(let k of ['x','y','color','bold','shadow','stroke','edge','size','box']){
          if(keep&&k==='color'&&q.color&&q.color!=='#ffffff')continue;
          if(c[k]==null)delete q[k];else q[k]=c[k]
        }
      })
    }
  },
  textList(){
    const b=this.board,tracks=b.lanes('title').filter(t=>b.sorted(t.id).length);
    if(!tracks.length)throw Error('请先添加或导入字幕');
    const track=tracks.find(t=>t.id===this.trackId)||tracks.find(t=>!t.mute)||tracks[0];
    let page=0,pageSize=65;
    modal(titleBar('批量校对字幕','transcript')+
      '<div class="mbRow mbCorrectTools"><select id="mbProofTrack">'+tracks.map(t=>'<option value="'+t.id+'" '+(track===t?'selected':'')+'>'+b.num(t)+'　'+safe(t.name)+'</option>').join('')+'</select><input type="text" placeholder="查找" id="mbProofFind"><input type="text" placeholder="替换为" id="mbProofWith"><button class="secondary" id="mbProofReplace">全部替换</button></div>'+
      '<div id="mbProofList"></div><div class="actions"><span id="mbProofInfo" class="subtle"></span><div class="grow"></div><button id="mbProofPrev" class="flat">上一页</button><button id="mbProofNext" class="flat">下一页</button><button class="primary" data-close>完成</button></div>','mbProjectDialog');
    const lane=()=>b.track($('mbProofTrack').value);
    const matching=()=>b.sorted(lane().id).filter(q=>(q.text||'').includes($('mbProofFind').value));
    const list=()=>{
      let rows=matching(),locked=lane().lock;
      page=clamp(page,0,Math.max(0,Math.ceil(rows.length/pageSize)-1));
      $('mbProofInfo').textContent=(locked?'已锁定　·　':'')+rows.length+' 条　·　点时间码定位，修改自动保存';
      $('mbProofPrev').disabled=page<=0;$('mbProofNext').disabled=(page+1)*pageSize>=rows.length;
      $('mbProofReplace').disabled=locked||!$('mbProofFind').value||!rows.length;
      $('mbProofList').innerHTML=rows.slice(page*pageSize,(page+1)*pageSize).map(q=>'<div class="mbRow" data-proof="'+q.id+'"><button title="在时间线上查看">'+mbFmt(q.start,b.fps)+ic('right')+'</button><textarea rows="1" maxlength="800" '+(locked?'readonly':'')+'>'+safe(q.text)+'</textarea></div>').join('')||'<p>没有匹配的台词</p>';
      $('mbProofList').scrollTop=0
    };
    $('mbProofTrack').onchange=$('mbProofFind').oninput=()=>{page=0;list()};
    $('mbProofNext').onclick=()=>{page++;list()};$('mbProofPrev').onclick=()=>{page--;list()};
    $('mbProofList').onclick=e=>{
      const id=e.target.closest('button')?.closest('[data-proof]')?.dataset.proof;if(!id)return;
      const c=b.at(id);hideModal();this.select([id],id,false);this.seek(c.start,true);this.rail.ensureTrack(c.track);this.right('inspector',true)
    };
    const write=(q,v)=>{q.text=v.slice(0,800);q.name=q.text.slice(0,32)||'字幕'};
    $('mbProofList').oninput=e=>{
      const id=e.target.closest('[data-proof]')?.dataset.proof;if(!id||lane().lock)return;
      this.change(()=>write(b.at(id),e.target.value),'text:'+id,true)
    };
    $('mbProofReplace').onclick=()=>{
      let from=$('mbProofFind').value,to=$('mbProofWith').value,rows=matching();
      if(!from||!rows.length||lane().lock)return;
      this.change(()=>{for(let q of rows)write(q,q.text.split(from).join(to))});
      $('mbProofFind').value='';list();toast('已替换 '+rows.length+' 条字幕，可撤销')
    };
    list()
  }
});
