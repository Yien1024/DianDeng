"""Offline speech stems. All processing is bounded by an audio block, never a whole show."""
import base64
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import threading
import hashlib
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import uuid
import wave
import numpy as np
import board
import media
import pool

HZ = 48000
RATE = 2 * HZ * 2  # Stereo 16-bit per stem
BLOCK = 5 * HZ
HISTORY = round(.72 * HZ)
OVERLAP = round(.12 * HZ)
LOOKAHEAD = round(.16 * HZ)
MODEL = 'dpdfnet2_48khz_hr.onnx'
SHA = '0b399f8a58dc4d70d8cd97541f5c39869406145193b957d00a03b66070944928'
VERSION = 'dialogue-v1'
LABELS = ('人声', '背景')


def available():
    path = media.ASSETS / MODEL
    return path.is_file() and not path.is_symlink() and path.stat().st_size == 10596848


def processor():
    if not available():
        raise ValueError('缺少 48 kHz 人声模型。请完整解压点灯标准版或安装配套升级包。')
    model = media.ASSETS / MODEL
    with model.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != SHA:
            raise ValueError('人声模型校验失败。请从标准版恢复原始模型。')
    try:
        import sherpa_onnx as so
        config = so.OfflineSpeechDenoiserConfig()
        config.model.dpdfnet.model = str(model)
        config.model.num_threads = 1
        net = so.OfflineSpeechDenoiser(config)
    except (ImportError, AttributeError, RuntimeError) as e:
        raise ValueError('语音引擎无法加载，请使用完整的标准版。') from e
    if net.sample_rate != HZ:
        raise ValueError('请使用点灯配套的 48 kHz 人声模型。')

    def run(a):
        if not np.any(a):
            return np.zeros_like(a)
        # DPDFNet emits complete 10 ms hops. Pad the final partial hop, then
        # trim the estimate, never the original 30/60 fps frame boundary.
        padding = (-len(a)) % (HZ // 100)
        padded = np.pad(a, (0, padding)) if padding else a
        out = net.run(np.ascontiguousarray(padded, np.float32), HZ)
        data = np.asarray(out.samples, dtype=np.float32)
        if data.shape != padded.shape or out.sample_rate != HZ or not np.isfinite(data).all():
            raise ValueError('人声模型没有返回等长的音频，已停止写入。')
        return data[:len(a)]
    return run


class Engine:
    """One session per lane. A worker never shares its recurrent state with another."""
    def __init__(self, lanes):
        self.lanes = lanes
        self.local = threading.local()
        self.pool = ThreadPoolExecutor(max_workers=lanes) if lanes>1 else None

    def __call__(self, signal):
        if not hasattr(self.local, 'net'):
            self.local.net = processor()
        return self.local.net(signal)

    def close(self):
        if self.pool:
            self.pool.shutdown(wait=True, cancel_futures=True)


def predict(job, net, x, stereo):
    """Keep centre dialogue mono-compatible. Isolate each channel if the mic is panned."""
    job.check()
    if stereo:
        a = net(x[:, 0])
        job.check()
        b = net(x[:, 1])
        result = np.column_stack((a, b))
    else:
        result = np.repeat(net(x.mean(axis=1))[:, None], 2, axis=1)
    job.check()
    return result


def quantize(mix, speech):
    """Use an integer complement so 0 dB + 0 dB restores the exact PCM mix."""
    total = np.clip(np.rint(mix * 32768), -32768, 32767).astype(np.int32)
    value = np.clip(np.rint(speech * 32768), -32768, 32767).astype(np.int32)
    # Both stems must fit even for out-of-phase material near full scale.
    dialogue = np.clip(value, total - 32767, total + 32768)
    return dialogue.astype('<i2'), (total - dialogue).astype('<i2')


def separate(job, net, read, count, stereo=False):
    """Run overlapping windows with pre-roll, then crossfade only the speech estimate."""
    start = 0
    audio = np.empty((0, 2), np.float32)
    pending = None
    cursor = 0
    queue = deque()
    executor = getattr(net, 'pool', None)
    lanes = getattr(net, 'lanes', 1)
    while cursor < count or queue:
        if len(queue) >= lanes or cursor >= count:
            future, dry, i, size, nframes = queue.popleft()
            job.check()
            result = future.result() if executor else future
            speech = result[i:i+size]
            if pending is not None:
                n = len(pending)
                f = .5 - .5 * np.cos(np.linspace(0., np.pi, n, dtype=np.float32))
                speech[:n] = pending * (1. - f[:, None]) + speech[:n] * f[:, None]
            pending = speech[nframes:].copy()
            yield quantize(dry, speech[:nframes])
            continue
        job.check()
        end = min(cursor + BLOCK, count)
        right = min(end + OVERLAP, count)
        read_to = min(right + LOOKAHEAD, count)
        wanted = read_to - start - len(audio)
        if wanted > 0:
            extra = read(wanted)
            if extra.shape != (wanted, 2) or not np.isfinite(extra).all():
                raise ValueError('没有读到足够的音频，请检查音轨和片段范围。')
            audio = np.concatenate((audio, extra))
        # Provide zeros past the end to flush the last phoneme and short clips.
        tail = right + LOOKAHEAD - read_to
        feed = np.pad(audio, ((0, tail), (0, 0))) if tail else audio
        future = (executor.submit(predict, job, net, feed, stereo) if executor
                  else predict(job, net, feed, stereo))
        i = cursor - start
        queue.append((future, audio[i:end-start], i, right-cursor, end-cursor))
        shift = max(start, end - HISTORY)
        audio = audio[shift-start:].copy()
        start, cursor = shift, end


def decode(job, net, spec, write, progress):
    """Use one FFmpeg decoder per range so tile boundaries cannot seek or drift."""
    m = spec['media']
    count = spec['count']
    args = pool.inargs(m)
    if spec['start']:
        args[-2:-2] = ['-ss', f"{spec['start'] / HZ:.8f}"]
    ops = f'aresample={HZ},aformat=sample_fmts=flt:channel_layouts=stereo,atrim=end_sample={count}'
    args += ['-map', '0:' + str(m['ai']), '-vn', '-dn', '-sn', '-af', ops,
             '-c:a', 'pcm_f32le', '-f', 'f32le', 'pipe:1']
    if not media.FFMPEG:
        raise ValueError('缺少音视频处理组件。请完整解压标准版。')
    job.check()
    with tempfile.TemporaryFile() as log:
        child = subprocess.Popen([str(s) for s in [media.FFMPEG, *media.BASE, *args]],
                                 stdout=subprocess.PIPE, stderr=log, stdin=subprocess.DEVNULL,
                                 creationflags=media.NO_WIN)
        with job.lock:
            job.procs.add(child)
        try:
            used = 0

            def read(n):
                job.check()
                buf = child.stdout.read(n * 8)
                job.check()
                if len(buf) < n * 8:
                    # Widen only a frame-sized container/decoder discrepancy.
                    if not buf or n * 8 - len(buf) > 8 * round(.08 * HZ):
                        raise ValueError('音频不足所选长度。请核对所选录音轨，或稍微收短片尾。')
                    buf = buf.ljust(n * 8, b'\0')
                return np.frombuffer(buf, '<f4').reshape(n, 2)

            for pair in separate(job, net, read, count, spec['stereo']):
                write(pair)
                used += len(pair[0])
                progress(used / count)
            child.stdout.read(1)
            if child.wait(timeout=25) or used != count:
                raise ValueError('该片段音频未能完整解码，请检查原片。')
            job.check()
        finally:
            if child.poll() is None:
                child.kill()
            child.wait()
            child.stdout.close()
            with job.lock:
                job.procs.discard(child)


def sources(job, store, data, preview=False):
    rows = data.get('clips')
    if not isinstance(rows, list) or not 1 <= len(rows) <= (1 if preview else 100):
        raise ValueError('请选择 1～100 段原始录音。')
    db = pool.catalog(store.base)
    stereo = data.get('stereo') is True
    found, results, unique = {}, [], {}
    for row in rows:
        job.check()
        key = str(row.get('asset', ''))
        if key not in found:
            found[key] = board.source(job, store, data.get('owner'), key, db)
        m = found[key]
        if not m.get('audio') or m.get('ai') is None:
            raise ValueError('所选片段没有录音，请另选带声音的视频或音频。')
        off = float(row.get('off', 0))
        length = float(row.get('seconds', 0))
        if not 0 <= off < m['duration'] or not 0 < length <= (12.001 if preview else 14400):
            raise ValueError('人声分离范围无效。单次最长 4 小时，试听最长 12 秒。')
        if off + length > m['duration'] + .079:
            raise ValueError('范围超过源文件，请调整出点或先合成循环片段。')
        start, count = round(off * HZ), round(length * HZ)
        if count < round(HZ * .02):
            raise ValueError('请至少选择 0.02 秒的录音。')
        tag = hashlib.sha256(f"{VERSION}/{m['hash']}/{m['ai']}/{start}/{count}/{stereo}".encode()).hexdigest()[:32]
        spec = dict(media=m, start=start, count=count, stereo=stereo, tag=tag,
                    name=media.safe_name(row.get('name') or m['name'], 32))
        unique[tag] = spec
        results.append(tag)
    if sum(s['count'] for s in unique.values()) > 14400 * HZ:
        raise ValueError('单次总长最多 4 小时，建议只处理准备精剪的几段。')
    return results, unique, db


def preview(job, store, data):
    tags, specs, _ = sources(job, store, data, True)
    spec = specs[tags[0]]
    job.report(0, '正在准备 48 kHz 试听', spec['name'])
    net = processor()
    streams = [bytearray(), bytearray()]

    def collect(pair):
        for buf, pcm in zip(streams, pair):
            buf.extend(pcm.tobytes())

    decode(job, net, spec, collect, lambda v: job.report(.05 + .93*v, '正在分离这段人声', spec['name']))
    job.check()
    # The preview never writes private audio into a persistent browser cache.
    return dict(rate=HZ, frames=spec['count'], off=spec['start'] / HZ,
                pcm=[base64.b64encode(buf).decode('ascii') for buf in streams])


def write_wav(job, net, spec, paths, progress):
    with wave.open(str(paths[0]), 'wb') as a, wave.open(str(paths[1]), 'wb') as b:
        for handle in (a, b):
            handle.setparams((2, 2, HZ, spec['count'], 'NONE', 'not compressed'))

        def emit(pair):
            for handle, pcm in zip((a, b), pair):
                handle.writeframesraw(pcm.tobytes())
        decode(job, net, spec, emit, progress)
    for p in paths:
        with wave.open(str(p), 'rb') as f:
            if (f.getnframes(), f.getframerate(), f.getnchannels()) != (spec['count'], HZ, 2):
                raise ValueError('导出的两轨未能对齐，请检查磁盘空间。')



def cached(db, specs):
    hits = {}
    for item in db['items'].values():
        tag = item.get('dialogue')
        stem = item.get('stem')
        if tag not in specs or stem not in LABELS:
            continue
        try:
            source = pool.resolve(db, item['id'], ('audio',))
            if abs(source['duration'] - specs[tag]['count'] / HZ) < 1 / HZ:
                hits.setdefault(tag, {})[stem] = source['id']
        except (KeyError, ValueError, OSError):
            continue
    return {tag: [pair[n] for n in LABELS] for tag, pair in hits.items() if len(pair) == 2}


def ensure_space(destination, base, specs):
    seconds = sum(s['count'] / HZ for s in specs)
    proxies = sum((s['count']/HZ if s['count']/HZ <= pool.PREVIEW else 24) for s in specs)
    reserved = int(proxies * 56000) + 8_000_000
    raw = math.ceil(seconds * RATE * 2) + len(specs) * 4096
    if destination.stat().st_dev == base.stat().st_dev:
        raw += reserved
    if shutil.disk_usage(destination).free < raw + 28_000_000:
        raise ValueError(f'两条 WAV 约需 {math.ceil(seconds*RATE*2/1e6)} MB，请选择空间充足的保存位置，或缩短范围。')
    if shutil.disk_usage(base).free < reserved + 16_000_000:
        raise ValueError('素材库没有足够的预览空间，请先清理预览缓存。')


def deliver(job, store, data):
    tags, specs, db = sources(job, store, data)
    custom = data.get('folder')
    if custom:
        dest = Path(custom)
        if not dest.is_absolute() or str(dest).startswith(('\\\\', '//')) or not dest.is_dir():
            raise ValueError('请选择可写的本地文件夹。')
        dest = dest.resolve()
    else:
        dest = pool.root(store.base) / '人声分离'
        dest.mkdir(parents=True, exist_ok=True)
    # Reuse only in the local library. A user-requested export always makes new files.
    pairs = {} if custom else cached(db, specs)
    reuse = len(pairs)
    todo = [s for t, s in specs.items() if t not in pairs]
    if not todo:
        job.check()
        return dict(**pool.snapshot(store.base), pairs=[pairs[t] for t in tags], reused=reuse,
                    added=[], folder='', seconds=0)
    if len(db['items']) + len(todo)*2 > pool.MAX_ASSETS:
        raise ValueError('素材库已满。每个片段要增加人声、背景两项素材。')
    ensure_space(dest, store.base, todo)
    job.report(.005, '载入离线人声模型', '原始混音会保留')
    identifier = time.strftime('%Y%m%d_%H%M%S') + '_' + uuid.uuid4().hex[:6]
    folder = dest / ('点灯分轨_' + identifier)
    total = sum(s['count'] for s in todo)
    lanes = min(3, max(1, (os.cpu_count() or 2)//3)) if max(s["count"] for s in todo) > 2*BLOCK else 1
    net = Engine(lanes)
    completed = 0
    added, prepared, staged = [], [], []
    moved, created, saved = [], False, False
    try:
        # Do not replace an existing file or register half a pair after cancellation.
        with tempfile.TemporaryDirectory(dir=dest, prefix='.dd-stems-') as tmp:
            for i, spec in enumerate(todo):
                job.check()
                label = f"分离人声与背景　{i+1} / {len(todo)}"
                def report(v):
                    n = completed + spec['count'] * v
                    job.report(.02 + .89 * n/total, label,
                               f"{spec['name']}　·　{n/HZ:.0f} / {total/HZ:.0f} 秒")
                stems = [f"{i+1:02d}_{spec['name']}_{label}.wav" for label in LABELS]
                report(0)
                write_wav(job, net, spec, [Path(tmp)/p for p in stems], report)
                staged.append((spec, stems))
                completed += spec['count']
            job.check()
            folder.mkdir()
            created = True
            for i, (spec, files) in enumerate(staged):
                pair = []
                for j, name in enumerate(files):
                    job.check()
                    p = folder/name
                    (Path(tmp)/name).rename(p)
                    moved.append(p)
                    item = pool.inspect(job, p)
                    item.update(name=LABELS[j] + ' · ' + spec['name'], dialogue=spec['tag'], stem=LABELS[j])
                    prepared.append(item)
                    pool.prepare(job, store.base, item,
                                 lambda v: job.report(.91 + .08 * (i*2+j+v)/(2*len(staged)),
                                                      '准备独立音轨', item['name']))
                    pair.append(item['id'])
                    added.append(item['id'])
                pairs[spec['tag']] = pair
        job.check()
        with pool.MUTEX:
            fresh = pool.catalog(store.base)
            if len(fresh['items']) + len(prepared) > pool.MAX_ASSETS:
                raise ValueError('素材库空间不足，请先移除不再使用的项目。')
            for tag in set(tags) - {s['tag'] for s in todo}:
                for uid in pairs[tag]:
                    pool.resolve(fresh, uid, ('audio',))
            group = next((k for k, v in fresh['bins'].items() if v == '人声分离'), '')
            if not group and len(fresh['bins']) < 120:
                group = uuid.uuid4().hex[:16]
                fresh['bins'][group] = '人声分离'
            for item in prepared:
                item['bin'] = group
                fresh['items'][item['id']] = item
            job.check()
            pool.commit(store.base, fresh)
            saved = True
    except OSError as ex:
        if getattr(ex, 'winerror', None) in (39, 112) or ex.errno == 28:
            raise ValueError('保存分轨时磁盘已满。请更换保存位置或减少选段。') from ex
        raise
    finally:
        net.close()
        if not saved:
            for item in prepared:
                for name in [item.get('proxy'), item.get('thumb')]:
                    if name and name.startswith(item['hash']) and pool._preview_name.fullmatch(name):
                        try:(pool.root(store.base)/'预览'/name).unlink(missing_ok=True)
                        except OSError:pass
            for p in moved:
                try:p.unlink(missing_ok=True)
                except OSError:pass
            if created:
                try:folder.rmdir()
                except OSError:pass
    job.report(1, '人声和背景已加入素材库')
    return dict(**pool.snapshot(store.base), pairs=[pairs[t] for t in tags], added=added,
                folder=str(folder), reused=reuse, seconds=total/HZ)
