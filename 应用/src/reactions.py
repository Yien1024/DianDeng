"""Built-in VUP overlays. Only allowlisted file names from the shipped manifests."""
from functools import lru_cache
from pathlib import Path
import re,json
import pool

WEB=Path(__file__).resolve().parents[1]/'web'


def table(path,const):
    raw=(WEB/path).read_text('utf-8-sig').strip()
    head="'use strict';\nconst "+const+'='
    if not raw.startswith(head) or not raw.endswith(';'):
        raise ValueError('内置素材清单异常，请恢复标准版。')
    return json.loads(raw[len(head):-1])


@lru_cache(maxsize=1)
def stock():
    pictures={m['id']:m for m in table('reactions/catalog.js','ClipPack') if re.fullmatch(r'[a-z]{1,20}',m['id'])}
    cues={m['name']:m for m in table('catalog.js','LocalCues') if re.fullmatch(r'[\u3400-\u9fff]{1,20}',m['name'])}
    return pictures,cues


def local(folder,name):
    root=WEB/folder
    p=root/name
    if not p.is_file() or p.is_symlink() or p.resolve().parent!=root:
        raise ValueError('内置素材不完整，请重新解压软件。')
    return str(p)


def take(job,store,d,cue_only=False):
    pictures,cues=stock()
    key=d.get('key') if not cue_only else ''
    cue=d.get('cue')
    paths=[]
    info={}
    if key:
        if key not in pictures:raise ValueError('未知的切片动效。')
        m=pictures[key]
        name=local('reactions',key+'.webm')
        paths.append(name)
        info[name]=dict(name=m['title'],effect=True,pack=key)
    if cue:
        if cue not in cues:raise ValueError('未知的切片音效。')
        name=local('sfx',cue+'.wav')
        paths.append(name)
        info[name]=dict(name=cue,pack='cue:'+cue)
    if not paths:raise ValueError('请选择一项切片素材。')
    return pool.import_many(job,store.base,{'paths':paths},builtins=info)
