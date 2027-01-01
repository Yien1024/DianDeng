'use strict';
// A local index of the *whole* source. A hit has no effect on the reel or the
// rough cut. Only a deliberate decision records its source time in the project.
const ScanFind=(()=>{
  const ms=t=>Math.round(t*1000);
  const norm=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/[\s，,。！？!?.、·：:“”‘’'"~…]+/gu,'');
  const level=n=>Number.isFinite(n)?Math.min(100,Math.max(0,n)):0;
  const ordered=(x,y)=>x.t-y.t;
  // Keep character offsets in the unedited subtitle, including punctuation,
  // full-width letters, emoji and spaces that were ignored while matching.
  function fragments(s,term){
    let text='',offset=0;const positions=[];
    for(const char of s){
      const key=norm(char);text+=key;
      for(let j=0;j<key.length;j++)positions.push([offset,offset+char.length]);
      offset+=char.length
    }
    const i=text.indexOf(term);
    if(i<0||!term)return [s,'',''];
    const a=positions[i][0],b=positions[i+term.length-1][1];
    return [s.slice(0,a),s.slice(a,b),s.slice(b)]
  }
  function timecode(s){
    const m=/^(?:(\d{1,3}):)?(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?$/.exec(String(s).normalize('NFKC').trim());
    if(!m||m[1]!=null&&+m[2]>59)return null;
    return (Number(m[1]||0)*60+Number(m[2]))*60+Number(m[3])+Number('0.'+(m[4]||0))
  }
  function activity(source){
    const duration=Number(source.meta.duration),n=Math.ceil(duration);
    const audio=new Uint8Array(n),motion=new Uint8Array(n),chat=new Uint32Array(n),reaction=new Uint32Array(n);
    const wave=source.wave||[],energy=source.picture?.energy||[];
    let messages=0,hasAudio=false,hasMotion=false;
    for(let i=0;i<n;i++){
      // 10 Hz waveform. A short sustained level is more legible than one
      // sampled click. Image analysis already provides one observation/s.
      let top=0,sum=0;
      for(let j=i*10;j<(i+1)*10;j++){
        const v=level(wave[j]);top=Math.max(top,v);sum+=v
      }
      audio[i]=Math.round(.42*top+.058*sum);motion[i]=level(energy[i]);
      if(audio[i])hasAudio=true;if(motion[i])hasMotion=true
    }
    for(const row of source.chatBins||[]){
      if(!Array.isArray(row))continue;
      const [i,c,r]=row;
      if(!Number.isInteger(i)||i<0||i>=n||!Number.isInteger(c)||c<=0||c>1e8)continue;
      chat[i]=c;reaction[i]=Number.isInteger(r)?Math.min(c,Math.max(0,r)):0
    }
    // Dynamic range is scaled independently. Never display voice levels as
    // audience reactions, or assume a message describes a specific event.
    let peak=0;
    for(const value of chat){peak=Math.max(peak,value);messages+=value}
    const tracks=[];
    if(messages)tracks.push({id:'chat',name:'弹幕',series:chat,scale:peak});
    if(hasAudio)tracks.push({id:'audio',name:'音量',series:audio,scale:100});
    if(hasMotion)tracks.push({id:'motion',name:'画面',series:motion,scale:100});
    function sample(t,seconds=1){
      const a=Math.max(0,Math.min(n-1,Math.floor(t))),b=Math.min(n,Math.ceil(t+seconds));
      let volume=0,change=0,count=0,words=0,sum=0;
      for(let i=a;i<b;i++){
        volume=Math.max(volume,audio[i]);sum+=audio[i];change=Math.max(change,motion[i]);
        count+=chat[i];words+=reaction[i]
      }
      return {volume,change,count,words,average:Math.round(sum/Math.max(1,b-a))}
    }
    function bins(k){
      const size=Math.min(n,Math.max(1,Math.floor(k)));
      return Array.from({length:size},(_,i)=>{
        const a=Math.floor(n*i/size),b=Math.floor(n*(i+1)/size);
        let best=a,score=-1;
        for(let j=a;j<b;j++){
          const value=chat[j]*2+reaction[j]+(audio[j]+motion[j])/220;
          if(value>score){best=j;score=value}
        }
        return {a,b:Math.min(b,duration),t:best,...sample(a,b-a)}
      })
    }
    return {sample,bins,tracks,messages,seconds:n}
  }
  function index(source,deck){
    const duration=source.meta.duration,end=ms(duration);
    const lines=deck.lines,words=lines.map(c=>norm(c.s)),graph=activity(source);
    const windows=deck.rows.slice().sort((a,b)=>a.a-b.a);
    const inside=t=>windows.find(x=>x.a<=t&&t<x.b);
    const range=(a,b)=>{
      let l=0,h=lines.length;
      while(l<h){const m=(l+h)>>1;if(lines[m].a<b)l=m+1;else h=m}
      const hits=[];
      for(let i=l-1;i>=0&&lastEnd[i]>a;i--)if(lines[i].b>a)hits.push(lines[i]);
      return hits.reverse()
    };
    const lastEnd=[];let last=-Infinity;
    for(const c of lines){last=Math.max(last,c.b);lastEnd.push(last)}
    function hit(t){
      if(!Number.isFinite(t)||t<0||t>=duration||end<500)return null;
      const p=Math.min(end-1,ms(t));t=p/1000;
      const own=inside(t);if(own)return own;
      const a=Math.min(Math.max(0,p-12000),Math.max(0,end-27000)),b=Math.min(end,a+27000);
      const captions=range(a,b);
      const near=captions.slice().sort((x,y)=>Math.max(0,x.a-p,p-x.b)-Math.max(0,y.a-p,p-y.b)||x.a-y.a)[0];
      const title=near?.s.slice(0,60)||'手动补看';
      const sample=graph.sample(Math.max(0,t-2),6),signals=[];
      if(sample.count)signals.push('附近 '+sample.count+' 条弹幕');
      if(sample.change)signals.push('画面变化 '+sample.change+'/100');
      if(sample.volume)signals.push('音量 '+sample.volume+'/100');
      const id='find-'+p;
      return {id,a:a/1000,b:b/1000,t,origin:a/1000,members:[id],title,why:'补看',kind:'补看',found:true,
        value:0,planned:false,signals,hasText:!!near,reply:'',captions}
    }
    function recover(stamps){
      if(!Array.isArray(stamps))return [];
      const found=new Map();
      for(const p of stamps.slice(0,850)){
        if(!Number.isSafeInteger(p))continue;
        const x=hit(p/1000);
        if(x?.found)found.set(x.id,x)
      }
      return [...found.values()].sort(ordered)
    }
    function search(q,rows,onlyOutside=false){
      const stamp=timecode(q),result=[],seen=new Set(),saved=rows.filter(x=>x.found);
      let last=-Infinity;
      function offer(t,quote,reason='台词',around={}){
        if(!Number.isFinite(t)||t<0||t>=duration)return;
        const original=inside(t);
        if(onlyOutside&&original?.planned)return;
        if(!original&&reason==='台词'&&t-last<8)return;
        const row=original||saved.find(x=>Math.abs(x.t-t)<.001)||hit(t);
        if(!row||seen.has(row.id))return;
        seen.add(row.id);last=t;
        result.push({row,t,quote:quote||row.title,reason,...around})
      }
      if(stamp!=null){offer(stamp,'','时间码');return result}
      // Alternatives are literal text. A phrase can span adjacent subtitle
      // cues, but never reaches across a long pause to invent a match.
      const terms=String(q).split(/[|｜]/u).map(norm).filter(Boolean);
      if(!terms.length)return result;
      const width=Math.max(...terms.map(s=>s.length));
      for(let i=0;i<lines.length;i++){
        const c=lines[i];if(!words[i]||c.a<0||c.a>=end||c.b<=c.a)continue;
        let text=words[i],j=i;
        while(j+1<lines.length&&j-i<5&&text.length<words[i].length+width-1&&lines[j+1].a-lines[j].b<=1500&&lines[j+1].a-c.a<10000)text+=words[++j];
        const term=terms.find(s=>{const p=text.indexOf(s);return p>=0&&p<words[i].length});
        if(!term)continue;
        const matchEnd=text.indexOf(term)+term.length;
        let quote=c.s,length=words[i].length,k=i;
        while(k<j&&length<matchEnd){k++;quote+=' '+lines[k].s;length+=words[k].length}
        const before=lines[i-1],after=lines[k+1];
        offer(Math.min(c.b-1,c.a+180)/1000,quote,'台词',{
          parts:fragments(quote,term),
          prev:before&&c.a-before.b<=4000?before.s:'',
          next:after&&after.a-lines[k].b<=4000?after.s:''
        })
      }
      return result
    }
    // Surface a few *uncovered* moments. Sound/image scores are local changes,
    // not absolute loudness or claims about what viewers found interesting.
    function overlooked(rows,limit=12){
      const picks=[],ranked=[];
      let baselineA=0,baselineM=0;
      const top=graph.tracks.find(x=>x.id==='chat')?.scale||1;
      for(let i=0;i<graph.seconds;i++){
        const {volume:a,change:m,count:c,words:r}=graph.sample(i);
        if(i===0){baselineA=a;baselineM=m}
        const voice=Math.max(0,a-baselineA),motion=Math.max(0,m-baselineM);
        baselineA+=(a-baselineA)/14;baselineM+=(m-baselineM)/14;
        if(!c&&voice<27&&motion<30)continue;
        const score=voice*.42+motion*.45+Math.min(voice,motion)*.37+(c?35*Math.log1p(c+r)/Math.log1p(top):0)+(r?28:0);
        if(!r&&c<2&&score<24)continue;
        const why=c?'弹幕增加':motion>voice?'画面变化':'音量升高';
        ranked.push({t:i,value:score,why})
      }
      ranked.sort((x,y)=>y.value-x.value||x.t-y.t);
      const best=[],others=[],bands=new Set();
      for(const p of ranked){
        if(rows.some(x=>p.t>=x.a-4&&p.t<=x.b+4))continue;
        const band=Math.floor(p.t*limit/duration);
        if(bands.has(band))others.push(p);
        else{bands.add(band);best.push(p)}
      }
      for(const p of best.concat(others)){
        if(picks.length>=limit)break;
        if(picks.some(x=>Math.abs(x.t-p.t)<40))continue;
        const row=hit(p.t);if(!row?.found)continue;
        const nearby=graph.sample(Math.max(0,p.t-2),6);
        const detail=nearby.count?'附近 '+nearby.count+' 条弹幕':p.why;
        picks.push({row,t:p.t,quote:row.hasText?row.title:detail,reason:detail})
      }
      return picks.sort(ordered)
    }
    return {graph,hit,search,recover,overlooked}
  }
  return {index,timecode,activity}
})();
if(typeof module!=='undefined')module.exports=ScanFind;
