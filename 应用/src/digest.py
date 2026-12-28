"""Write a shareable UTF-8 text file. Folder permission is checked by the native host."""
from pathlib import Path
import math
def stamp(v):
    t=max(0,int(float(v)))
    return f'{t//3600:02d}:{(t//60)%60:02d}:{t%60:02d}'
def text(s,n=240):
    return ' '.join(str(s or '').split())[:n]
def export_text(d,project):
    rows=d.get('rows')
    markers={m['id']:m for m in project['markers']}
    if not isinstance(rows,list) or not 0<len(rows)<=len(markers):raise ValueError('没有可导出的提要。')
    folder=Path(d.get('folder',''))
    if not folder.is_absolute() or not folder.is_dir():raise ValueError('请先选择导出位置。')
    summary=['点灯  /  全场提要',text(project['meta'].get('name','回放')),
        '原片时长 '+stamp(project['meta']['duration'])+f'    本次导出 {len(rows)} 处    全场候选 {len(markers)} 处','']
    seen=set()
    for j,x in enumerate(rows):
        m=markers.get(x.get('id'))
        if not m or m['id'] in seen:raise ValueError('请重新打开全场提要。')
        seen.add(m['id'])
        when=float(x['when'])
        if not math.isfinite(when) or not 0<=when<=m['t']+.01:raise ValueError('请重新定位原片。')
        title=text(x['title'])
        summary.extend([f"{j+1:02d}    {stamp(m['t'])}    {text(x['why'],32)}",title])
        if text(x.get('reply')):summary.append('「'+text(x['reply'])+'」')
        summary.append('从 '+stamp(when)+' 开始回看    标记范围 '+stamp(m['a'])+' – '+stamp(m['b']))
        if m.get('signals'):summary.append('原始线索    '+'、'.join(text(q,48) for q in m['signals'][:8]))
        summary.append('')
    summary.append('时间码对应完整回放。提要依据本机字幕与看点标记整理，转写请以原声为准。' if project.get('lines') else '时间码对应完整回放。本次仅依据声画标记整理。')
    if any(x.get('corrected') for x in rows):summary.append('本次提要包含已校对的字幕。')
    for i in range(1,1000):
        f=folder/('全场提要'+(f' ({i})' if i>1 else '')+'.txt')
        try:
            with f.open('x',encoding='utf-8-sig',newline='\r\n') as dest:dest.write('\n'.join(summary)+'\n')
        except FileExistsError:continue
        return dict(name=f.name,path=str(f))
    raise ValueError('请换一个文件夹再试。')
