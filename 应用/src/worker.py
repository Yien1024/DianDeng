"""Single-machine desktop bridge. One JSON object per line over standard I/O."""
import sys
import os
import time
import threading
import queue
import json
import traceback
import hashlib
import shutil
import re
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
sys.dont_write_bytecode=True
sys.path.insert(0,str(Path(__file__).resolve().parent))
from media import *
from cut import plan,encode,export_batch
from project import Store,standby_spot,check_tag,make_key

WRITE_LOCK=threading.RLock()
JOBS={}
JOB_LOCK=threading.RLock()
TRANSFORM_LOCK=threading.Lock()
POOL=ThreadPoolExecutor(max_workers=5)
STATE_POOL=ThreadPoolExecutor(max_workers=1)
STORE=None


def emit(msg):
    with WRITE_LOCK:
        sys.stdout.write(json.dumps(msg,ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n')
        sys.stdout.flush()


def log_fail():
    try:
        file=STORE.base/'错误记录.txt'
        if file.exists() and file.stat().st_size>900000:file.replace(STORE.base/'上次错误记录.txt')
        with file.open('a',encoding='utf8') as f:
            print(time.strftime('%Y-%m-%d %H:%M:%S'),file=f)
            traceback.print_exc(file=f,limit=7)
    except Exception: pass


def handle(job,cmd,d):
    if cmd in ('exchange','exchangePlan','exchangeLocate'):
        import exchange
        if cmd=='exchangePlan':return exchange.preview(job,STORE,d)
        if cmd=='exchangeLocate':return exchange.fmt.rebuild(job,d['path'])
        return exchange.deliver(job,STORE,d)
    if cmd.startswith('plugins'):
        import plugins
        return plugins.dispatch(STORE,cmd,d)
    if cmd.startswith('board'):
        import board
        return board.dispatch(job,STORE,cmd,d)
    if cmd.startswith('asset') or cmd in ('grade','savePreset'):
        import pool
        if cmd=='assetList':return pool.snapshot(STORE.base)
        if cmd=='assetCue':
            name=d.get('cue')
            if name not in ('轻按', '拨动开关', '键帽回弹', '标记落点', '切换视图', '轻低音'):raise ValueError('请选择内置音效。')
            folder=Path(__file__).resolve().parents[1]/'web'/'sfx'
            path=folder/(name+'.wav')
            if not path.is_file() or path.is_symlink() or path.resolve().parent!=folder:raise ValueError('内置音效不可用。')
            return pool.import_many(job,STORE.base,{'paths':[str(path)]})
        if cmd=='assetImport':return pool.import_many(job,STORE.base,d)
        if cmd=='assetEdit':return pool.edit(STORE.base,d)
        if cmd=='assetWindow':return pool.window(job,STORE.base,d)
        if cmd=='grade':return pool.make_table(STORE.base,d)
        if cmd=='savePreset':return pool.save_preset(job,STORE.base,d)
    if cmd=='digestExport':
        from digest import export_text
        return export_text(d,STORE.load(d['key']))
    if cmd=='hello':
        import board
        return dict(**STORE.info(),board=board.recent(STORE))
    if cmd=='inspect':
        info=probe(job,d['path'])
        info['cover']='cover_'+path_id(info['path'])+'.jpg'
        try: thumbnail(job,info,min(info['duration']*.27,80),STORE.cache/info['cover'],664)
        except (RuntimeError,OSError,subprocess.TimeoutExpired):info['cover']=''
        return info
    if cmd=='analyze':
        return STORE.analyze(job,d['path'],d.get('options',{}))
    if cmd=='open':
        return STORE.open(d['key'])
    if cmd in ('insideSpan','rankSpan','spanEvidence'):
        import fullspan
        data=STORE.load(d['key'])
        if data.get('options',{}).get('mode')=='chapters':raise ValueError('请先打开完整回放。')
        taste=d.get('taste','balanced')
        fullspan.attach(data)
        if cmd=='rankSpan':
            return fullspan.select(data,d['profile'],taste=taste)
        if cmd=='spanEvidence':
            a=max(0.,float(d['a']));b=min(float(d['b']),data['meta']['duration'])
            if not 0<b-a<=1800.001:raise ValueError('请先选一段回放。')
            return fullspan.describe(data,a,b,taste=taste)['why']
        return fullspan.select(data,'inside10',d['a'],d['b'],taste=taste)
    if cmd=='narrow':
        from profiles import refine_profile
        return refine_profile(STORE.load(d['key']),d.get('items',[])[:150])
    if cmd=='forget':
        return STORE.forget(check_tag(d['key']))
    if cmd=='save':
        return STORE.save(d['key'],d['state'],int(d.get('rev',0)))
    if cmd=='music':
        return normalize_custom_music(job,d['path'],STORE.cache)
    if cmd=='clean':
        import pool
        trim_cache(STORE.cache,'',0)
        pool.preview_cache(STORE.base,clear=True)
        return STORE.info()
    if cmd=='cache':
        return STORE.info()
    if cmd=='posters':
        project=STORE.load(d['key'])
        clips=d.get('clips',[])[:120]
        items=[]
        for c in clips:
            t=clamp_time(c.get('t',0),project['meta']['duration'])
            items.append(dict(id=str(c['id'])[:40],t=t))
        STORE.prepare_covers(project['meta'],items,job)
        return items
    if cmd=='read':
        project=STORE.load(d['key'])
        return proxy(job,project['meta'],d['a'],d['b'],STORE.cache,d.get('compatible',False))
    if cmd=='strip':
        project=STORE.load(d['key'])
        return strip_preview(job,project['meta'],STORE.cache,d['source'])
    if cmd=='waveform':
        return music_peaks(job,STORE.cache,d['music'])
    if cmd in ('preview','plan'):
        project=STORE.load(d['key'])
        s=d.get('settings',{})
        clip=d['clip']
        data=plan(project['meta'],clip,project['lines'],s,project['quiet'])
        if cmd=='plan':return data
        import pool
        params=(d['key'],clip,s,6,pool.stamp(STORE.base,clip))
        code=hashlib.sha256(json.dumps(params,sort_keys=True,ensure_ascii=False).encode()).hexdigest()[:24]
        name='preview_'+code+'.mp4'
        out=STORE.cache/name
        if out.is_file() and out.stat().st_size>1024:
            os.utime(out,None)
            return {'file':name,'timing':data}
        encode(job,project['meta'],clip,project['lines'],project['quiet'],s,STORE.cache,out,True)
        trim_cache(STORE.cache,name)
        return {'file':name,'timing':data}
    if cmd=='export':
        project=STORE.load(d['key'])
        return export_batch(job,project,d.get('clips',[]),d.get('settings',{}),STORE.cache,d['folder'],d.get('mode','videos'))
    raise ValueError('无法识别此操作。')


def execute(msg,job):
    rid=msg['id']
    cmd=msg['cmd']
    blocked=cmd in ('preview','analyze','export','exchange','exchangeLocate','music','boardPreview','boardExport','boardCompound','boardCaptions','boardSilence')
    have=False
    try:
        if blocked:
            have=TRANSFORM_LOCK.acquire(blocking=False)
            if not have:raise ValueError('上一项任务还在处理，请完成或取消后再开始。')
        job.check()
        result=handle(job,cmd,msg.get('data',{}))
        emit({'id':rid,'ok':True,'result':result})
    except Stopped:
        emit({'id':rid,'ok':False,'cancel':True,'error':'已取消'})
    except Exception as e:
        log_fail()
        if isinstance(e,subprocess.TimeoutExpired): text='视频读取超时，请检查媒体文件是否完整。'
        elif isinstance(e,PermissionError):text='无法访问该位置。请换到可以读写的本机文件夹。'
        else:text=str(e)[:750] or '处理失败，请换个片段再试。'
        emit({'id':rid,'ok':False,'error':text})
    finally:
        if have:TRANSFORM_LOCK.release()
        with JOB_LOCK:JOBS.pop(rid,None)


def dispatch(msg):
    rid=msg['id']
    cmd=msg['cmd']
    if cmd=='cancel':
        with JOB_LOCK:
            job=JOBS.get(msg.get('data',{}).get('target'))
            if job: job.abort()
        emit({'id':rid,'ok':True,'result':True})
        return
    stamp=[0.,-1.]
    def report(value,label='',detail=''):
        now=time.monotonic()
        if now-stamp[0]<.135 and abs(value-stamp[1])<.02 and value<1:return
        stamp[:]=[now,value]
        emit({'id':rid,'progress':round(float(value),5),'label':label,'detail':detail})
    job=Job(report)
    with JOB_LOCK:JOBS[rid]=job
    (STATE_POOL if cmd in ('save','boardSave','boardFocus') else POOL).submit(execute,msg,job)


def main(directory):
    global STORE
    sys.stdin.reconfigure(encoding='utf-8-sig',errors='strict')
    sys.stdout.reconfigure(encoding='utf-8',errors='replace')
    STORE=Store(directory)
    for raw in sys.stdin:
        try:
            msg=json.loads(raw)
            if msg.get('cmd')=='end': break
            dispatch(msg)
        except Exception:
            log_fail()
    with JOB_LOCK:
        for job in JOBS.values():job.abort()
    STATE_POOL.shutdown(wait=True)
    POOL.shutdown(wait=True,cancel_futures=True)


if __name__=='__main__':
    main(sys.argv[1])
