"""Offline, optional companion to the selected screening MP4.
No original path or transcript outside the exported ranges is serialized.
"""
from pathlib import Path
import base64
import hashlib
import json
import math
import re

WEB = Path(__file__).resolve().parents[1] / 'web'
PROTOCOL = 'DD-SCAN-1'


def reference(owner):
    # For matching the exact local analysis, never used for authentication.
    return hashlib.sha256(('review/' + str(owner)).encode('utf8')).hexdigest()[:24]


def render(owner, filename, clips, rows, lines, fps):
    if not re.fullmatch(r'点灯_全场速看_[1-9]\d{0,2}章\.mp4', filename):
        raise ValueError('审片页只支持全场速看的章节视频。')
    if len(rows) != len(clips) or not 1 <= len(rows) <= 150:
        raise ValueError('审片章节不完整。')
    chapters, seen = [], set()
    ordered = sorted(clips, key=lambda c: (float(c['a']), str(c.get('id', ''))))
    for c, item in zip(ordered, rows):
        peak = math.floor(float(c['t'])*1000+.5)
        if peak in seen or peak < 0 or peak > 999999999:
            raise ValueError('审片页的看点时间重复或无效，请改用普通章节视频。')
        seen.add(peak)
        info = item['meta']
        chapters.append(dict(at=item['offset']/fps, end=(item['offset']+item['n'])/fps,
                             origin=info[1]/1000, lamp=info[2]/1000, id=peak,
                             label=item['title'], kind=info[6]))
    data = dict(version=PROTOCOL, ref=reference(owner), video=filename, chapters=chapters,
                lines=[[a,b,str(s)] for a,b,s in lines])
    # Insert untrusted titles/subtitles as inert base64. Render with textContent only.
    raw = json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
    script = (WEB/'review-page.js').read_text('utf8')
    style = (WEB/'review-page.css').read_text('utf8')
    doc = (WEB/'review-page.html').read_text('utf8')
    stamp = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode('ascii')
    return (doc.replace('%%HASH%%', stamp).replace('%%DATA%%', base64.b64encode(raw).decode('ascii'))
            .replace('%%STYLE%%', style).replace('%%SCRIPT%%', script))
