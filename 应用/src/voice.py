"""Local, restartable speech detection and recognition for spotlight projects."""
import os
import sys
import time
import json
from pathlib import Path
import numpy as np

HZ = 16000
BLOCK = 512


def segments(signal, root, progress, stop):
    import sherpa_onnx as so
    conf = so.VadModelConfig()
    cfg = conf.silero_vad
    cfg.model = str(root / 'silero_vad.onnx')
    cfg.threshold = 0.39
    cfg.min_silence_duration = .39
    cfg.min_speech_duration = .14
    cfg.max_speech_duration = 10.0
    conf.num_threads = 1
    detector = so.VoiceActivityDetector(conf, buffer_size_in_seconds=45)
    current = []
    for frame in range(0, len(signal), 512*750):
        stop()
        chunk = signal[frame:frame+512*750].astype(np.float32) * (1.0 / 32768.0)
        for start in range(0, len(chunk), BLOCK):
            detector.accept_waveform(chunk[start:start+BLOCK])
        if frame+len(chunk) >= len(signal):
            detector.flush()
        while not detector.empty():
            speech = detector.front
            a, b = speech.start, speech.start + len(speech.samples)
            detector.pop()
            if b - a < .135*HZ:
                continue
            if current and (a - current[-1][1] < .76*HZ and b-current[-1][0] < 10.8*HZ):
                current[-1][1] = b
            else:
                current.append([a,b])
        progress((frame+len(chunk))/len(signal), len(current))
    intervals = []
    for i,(a,b) in enumerate(current):
        a = max(0, a-min(int(.12*HZ), (a-current[i-1][1])//2 if i else a))
        b = min(len(signal), b+min(int(.21*HZ), (current[i+1][0]-b)//2 if i+1<len(current) else len(signal)-b))
        if b > a:
            intervals.append((a, b))
    return intervals


def clean_tag(s):
    return s.replace('<|','').replace('|>','').lower().strip()


def transcribe(signal, intervals, root, dest, progress, stop, language='zh'):
    if not intervals:
        return []
    import sherpa_onnx as so
    dest = Path(dest)
    result = []
    if dest.exists():
        with dest.open('r',encoding='utf8') as f:
            for line in f:
                try:
                    r = json.loads(line)
                    a,b = intervals[len(result)]
                    if abs(a/HZ-r['a'])>.001 or abs(b/HZ-r['b'])>.001:
                        break
                    result.append(r)
                except (ValueError,IndexError,KeyError):
                    break
    if len(result) == len(intervals):
        progress(1, len(result), len(intervals))
        return result
    model = so.OfflineRecognizer.from_sense_voice(
        str(root/'model.int8.onnx'), str(root/'tokens.txt'),
        language=language if language in ('zh','ja','ko','en','yue') else '',
        num_threads=min(4,max(1,(os.cpu_count() or 4)//2)),use_itn=True)
    if result or dest.exists():
        temp = dest.with_suffix('.resume')
        with temp.open('w',encoding='utf8') as f:
            for row in result:
                f.write(json.dumps(row,ensure_ascii=False)+'\n')
        temp.replace(dest)
    with dest.open('a',encoding='utf8') as f:
        for i in range(len(result),len(intervals)):
            stop()
            a,b = intervals[i]
            wave = signal[a:b].astype(np.float32) * (1.0/32768)
            s = model.create_stream()
            s.accept_waveform(HZ,wave)
            model.decode_stream(s)
            r = s.result
            row = dict(a=round(a/HZ,3),b=round(b/HZ,3),text=r.text.strip(),
                       tokens=list(r.tokens), ts=[round(a/HZ+t,3) for t in r.timestamps],
                       mood=clean_tag(r.emotion),event=clean_tag(r.event))
            result.append(row)
            f.write(json.dumps(row,ensure_ascii=False,separators=(',',':'))+'\n')
            f.flush()
            if i%4==0 or i+1==len(intervals):
                progress(b/len(signal), i+1, len(intervals))
    return result
