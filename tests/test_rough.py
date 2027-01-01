"""Synthetic offline checks. No replay or recognition model required."""
import csv
import json
import tempfile
from unittest.mock import patch
from pathlib import Path
import random
import sys
import unittest

import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'应用'/'src'))
import board
import cut
import fullspan
import exchange
import handoff
import media
import profiles
import roughcut
import signal_scan
import spots


def light(t,pts=8):
    return dict(id='l'+str(int(t*1000)),a=t-10,b=t+7,t=t,kind='互动',title='提问和回答',
                pts=pts,signals=['有问有答','意外反应'],rank=1,via='字幕')


def doc(times=(),d=600,lines=()):
    return dict(meta=dict(duration=d,tracks=[],width=1280,height=720),markers=[light(t) for t in times],
                options={'mode':'signal'},quiet=[],lines=list(lines),wave=[20]*int(10*d))


def listing(rows,stage='rough20'):
    text=handoff.metadata(rows,stage)
    code=next(t for t in text.splitlines() if t.startswith('dd_review=')).split('=',1)[1]
    return {'format':{'tags':{'dd_review':code}},'chapters':[
        {'start_time':r['offset']/30,'end_time':(r['offset']+r['n'])/30} for r in rows]}


class Rough(unittest.TestCase):
    def test_context(self):
        d=doc([111,151,351],560,[(t,t+2.6,'下一句话') for t in range(0,553,4)])
        d['quiet']=[[120,124]]
        p=profiles.build_profiles(d)
        self.assertEqual(len(p['rough20']['items']),2)
        row=p['rough20']['items'][0]
        self.assertEqual(row['members'],['l111000','l151000'])
        self.assertLess(row['a'],90)
        self.assertGreater(row['b'],180)
        for r in p['rough20']['items']:
            for t in (r['a'],r['b']):
                self.assertFalse(any(a<t<b for a,b,_ in d['lines']))
        self.assertEqual(len(p['tight20']['items']),3)
        take=profiles.refine_profile(d,[row])['items']
        self.assertEqual({r['id'] for r in take},set(row['members']))
        self.assertTrue(all(row['a']<=s['a']<s['b']<=row['b'] for s in take))
        sub=profiles.refine_profile(d,[dict(row,b=140)])['items']
        self.assertEqual([r['id'] for r in sub],['l111000'])

    def test_no_join_across_boundaries(self):
        for boundary in ('privacy','promo','silent','black','frozen'):
            with self.subTest(boundary=boundary):
                d=doc([100,142],260)
                if boundary in ('privacy','promo'):
                    d['lines']=[[116,129,'验证码' if boundary=='privacy' else '感谢你送的礼物']]
                elif boundary=='silent':d['quiet']=[[116,129]]
                else:
                    d['wave']=[]
                    d['picture']={'blank' if boundary=='black' else 'still':[[116,129]]}
                result=roughcut.propose(d,{})
                self.assertEqual(len(result),2)
                first,last=sorted(result,key=lambda x:x['a'])
                self.assertLessEqual(first['b'],116)
                self.assertGreaterEqual(last['a'],129)

    def test_still_voice_and_silent_motion(self):
        d=doc([100,142],260,[[115,131,'继续解释上一个问题']])
        d['picture']={'still':[[111,135]]}
        d['wave']=[]
        self.assertEqual(len(roughcut.propose(d,{})),1)
        d['lines']=[];d['quiet']=[[115,130]];d['picture']={'energy':[55]*260}
        self.assertEqual(len(roughcut.propose(d,{})),1)

    def test_audio_free_footage(self):
        n=90
        f=np.full((n,72,128),85,np.uint8)
        f[10]=240;f[12:16]=0
        h={}
        scene,side=spots.scene_features(f,n,h)
        self.assertFalse(any(scene))
        self.assertEqual(h['blank'],[[12,16]])
        f[40:46,10:59,18:108:2]=196
        f[42:44,10:59,18:108:2]=108
        scene,side=spots.scene_features(f,n,h)
        self.assertTrue(max(scene[40:47])>.8)
        sig=spots.signal_features(None,n)
        fx={k:np.zeros(n) for k in ('rise','burst','reply')}
        events=signal_scan.signal_lights(sig,fx,scene,side,(np.zeros(n),)*3,n,2)
        self.assertTrue(events)
        self.assertTrue(all(39<=m['t']<=47 for m in events))
        self.assertIn('连续动作',events[0]['signals'])

    def test_budget_and_source_integrity(self):
        rng=random.Random(413)
        for trial in range(24):
            d=doc(sorted(rng.sample(range(12,9680,35),45)),9701)
            for m in d['markers']:
                m['pts']=rng.randrange(350,1400)/100.
                m['title']+=str(rng.randrange(100000))
            before=json.dumps(d,ensure_ascii=False)
            p=profiles.build_profiles(d)
            self.assertEqual(json.dumps(d,ensure_ascii=False),before)
            small=p['rough20'];large=p['rough30']
            self.assertTrue(all(r in large['items'] for r in small['items']))
            for r in (small,large):
                rows=sorted(r['items'],key=lambda q:q['a'])
                self.assertTrue(rows)
                self.assertLessEqual(sum(round((x['b']-x['a'])*1000) for x in rows),r['target']*1000)
                self.assertLessEqual(sum(round((x['b']-x['a'])*30) for x in rows),r['target']*30)
                self.assertTrue(all(x['b']<=y['a'] for x,y in zip(rows,rows[1:])))
                self.assertTrue(all(.49<x['b']-x['a']<=360 for x in rows))
                for q in rows:
                    self.assertTrue(all(q['a']<=x['t']<q['b'] for x in d['markers'] if x['id'] in q['members']))
            self.assertLessEqual(p['fine10']['seconds'],600)

    def test_short_and_empty(self):
        self.assertEqual(profiles.build_profiles(doc())['rough30']['items'],[])
        d=doc([4.1],9)
        d['markers'][0].update(a=0,b=9)
        p=profiles.build_profiles(d)
        self.assertEqual((p['rough20']['items'][0]['a'],p['rough20']['items'][0]['b']),(0,9))
        d['lines']=[[2,6,'验证码']]
        self.assertFalse(roughcut.propose(d,{}))

    def test_round_trip(self):
        d=doc([120,155,430],600,[[116,118,'你好'],[150,153,'测试句']])
        first=profiles.build_profiles(d)['rough20']['items']
        self.assertEqual(len(first),2)
        clips=[dict(r,edits={'0':'校对后'}) for r in first]
        rows,lines,n=handoff.outline(d,clips)
        self.assertEqual(lines[0][2],'校对后')
        info=listing(rows)
        received=handoff.restore_listing(info,n/30)
        self.assertEqual(len(received['items']),2)
        self.assertEqual(len(received['lamps']),1)
        recovered=doc(d=n/30)
        recovered.update(markers=received['items']+received['lamps'],options={'mode':'chapters'})
        p=profiles.build_profiles(recovered)
        self.assertEqual(len(p['received']['items']),2)
        self.assertEqual(len(p['fine10']['items']),3)
        self.assertEqual(sorted(round(r['origin']+r['t']-r['a'],2) for r in recovered['markers']),[120,155,430])
        self.assertTrue(all(q['b']-q['a']<=19 for q in p['fine10']['items']))
        rows[0]['lamps'][0][0]=10**7
        self.assertIsNone(handoff.restore_listing(listing(rows),n/30))
        for r in rows:r.pop('lamps',None)
        self.assertEqual(len(handoff.restore_listing(listing(rows),n/30)['items']),2)

    def test_uninterrupted_manual_span(self):
        d=doc([200,630,1120,2800],4600)
        q=dict(a=70,b=1980,t=200,free=True,continuous=True,cuts=[[900,910]],removed=[])
        p=cut.plan(d['meta'],q,[],{'trim':True},[[120,125]],continuous=True)
        self.assertEqual(len(p['ranges']),1)
        self.assertEqual(p['duration'],1910)
        with self.assertRaises(ValueError):
            cut.plan(d['meta'],dict(q,b=2005),[],{},continuous=True)
        rows=handoff.chapter_rows(d,q,p)
        self.assertEqual(sum(r['n'] for r in rows),1910*30)
        self.assertIsNotNone(handoff.restore_listing(listing(rows,'continuous'),1910))

    def test_auto_style_and_marker_export(self):
        d=doc([118,148,442])
        p=profiles.build_profiles(d)
        self.assertIsNone(p['auto']['target'])
        self.assertTrue(all(x['id'] in {uid for q in p['auto']['items'] for uid in q['members']}
                            for x in p['tightAuto']['items']))
        entries={x['id']:x for x in d['markers']}
        clips=[{**entries[q['id']],**q} for q in p['rough20']['items']]
        stub=type('Repo',(),{'load':lambda _,key:d})()
        q=exchange.options(dict(origin='review',key='p',clips=clips))
        result=exchange.project_plan(stub,q)
        self.assertEqual(len(result['parts']),2)
        self.assertEqual(len(result['marks']),3)
        self.assertTrue(result['marks'][2]['at']>=result['parts'][1]['at'])
        with tempfile.TemporaryDirectory() as tmp:
            out=Path(tmp)/'points.csv'
            self.assertTrue(cut.write_review_points(out,d,clips))
            with out.open('r',encoding='utf-8-sig') as f:rows=list(csv.reader(f))
            self.assertEqual(len(rows),4)
            self.assertEqual(rows[1][3],'00:01:58.000')
            self.assertEqual(rows[2][3],'00:02:28.000')

    def test_staging_integrity_cancel_and_no_clobber(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            source=root/'input.dat'
            source.write_bytes(b'frame'*5000)
            dest=root/'out.mp4'
            cancelled=media.Job()
            cancelled.report=lambda *args:cancelled.abort()
            with self.assertRaises(media.Stopped):
                handoff.publish_video(cancelled,source,dest,True)
            self.assertEqual(list(root.iterdir()),[source])
            with patch('handoff.shutil.disk_usage',return_value=type('Size',(),dict(free=2))()):
                with self.assertRaises(OSError):handoff.scratch_for(root,500*1024**2)
                with self.assertRaises(OSError):
                    handoff.publish_video(media.Job(),source,dest,True)
            self.assertFalse(dest.exists())
            handoff.publish_video(media.Job(),source,dest,True)
            self.assertEqual(source.read_bytes(),dest.read_bytes())
            with self.assertRaises(FileExistsError):
                handoff.publish_video(media.Job(),source,dest,True)

    def test_board_keeps_one_picture_for_multiple_lamps(self):
        d=doc([110,143,500],600,[[113,118,'原字']])
        d['quiet']=[[121,126]]
        block=profiles.build_profiles(d)['rough20']['items'][0]
        q=dict(block,t=110,edits={'0':'新字'},settings={'trim':False})
        store=type('Repo',(),{'load':lambda _,key:d})()
        res=board.make_plan(media.Job(),store,dict(owner='p',clips=[q]))[0]
        self.assertEqual(len(res['lamps']),2)
        self.assertEqual(res['lines'][0][2],'新字')
        self.assertEqual(len(res['ranges']),1)

if __name__=='__main__':unittest.main()
