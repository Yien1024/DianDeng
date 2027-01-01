"""Offline tests for crowded streams and sharing a restricted review reel."""
import sys
import json
import re
import base64
import hashlib
from pathlib import Path
import unittest
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'应用'/'src'))
import signal_scan
import spots
import reviewpage


class CoverageTests(unittest.TestCase):
    def test_late_reactions_survive_crowded_opening(self):
        n=10800
        z=np.zeros(n)
        sig={'quiet': np.full(n*10,-54.),'median':-41.,'voice':z.copy()}
        fx={'rise':z.copy(),'burst':z.copy(),'reply':z.copy()}
        chats=[z.copy(),z.copy(),z.copy()]
        for t in range(30,3600,60):
            sig['voice'][t]=1.
            chats[0][t]=1.4
            chats[1][t]=35
            chats[2][t]=10
        for t in (4680,8050,10677):
            fx['rise'][t]=.77
            fx['reply'][t]=.74
            sig['voice'][t]=.55
        z_picture=z.copy()
        z_picture[6100]=1.0
        found=signal_scan.signal_lights(sig,fx,z_picture,z,chats,n,48)
        self.assertEqual(len(found),48)
        self.assertEqual({x['t'] for x in found if x['t']>=3600},{4680,8050,10677})
        self.assertEqual([m['rank'] for m in found],list(range(1,49)))

    def test_signal_only_with_no_story_does_not_get_padded(self):
        z=np.zeros(10800)
        sig={'quiet':np.full(len(z)*10,-64.),'median':-64.,'voice':z}
        fx={'rise':z,'burst':z,'reply':z}
        self.assertEqual(signal_scan.signal_lights(sig,fx,z,z,[z,z,z],len(z),48),[])

    def test_transcript_budget_and_imported_coverage(self):
        def row(t,points):
            return dict(t=t,a=t-8,b=t+7,via='字幕',pts=points,signals=['铺垫后转折','有问有答'])
        primary=[row(i*60,8.) for i in range(1,10)]
        late=row(9600,6.5)
        test=primary+[late,row(6700,4.1)]
        selected=spots.spread_ranked(test,9,10800)
        self.assertEqual(len(selected),9)
        self.assertIn(late,selected)
        self.assertNotIn(test[-1],selected)
        self.assertEqual(selected[0],primary[0])
        self.assertEqual(spots.spread_ranked(test,9,10800,[row(9630,7.)]),primary)
        self.assertEqual(spots.spread_ranked(test,0,10800),[])


class PageTests(unittest.TestCase):
    def test_only_exported_text_is_included(self):
        owner='0f'*10
        path='example-private-folder'
        raw='</script><img src="unsafe" onerror="example"> & 台词'
        clips=[{'t':41.166,'a':40,'b':42,'id':'b','edits':{'13':path}},
               {'t':20.5,'a':20,'b':22,'id':'a','notes':path}]
        rows=[dict(offset=i*60,n=60,meta=[60,ms,500,0,0,600,'互动',raw],title=raw)
              for i,ms in enumerate([20000,40000])]
        html=reviewpage.render(owner,'点灯_全场速看_2章.mp4',clips,rows,[[0.,1.7,raw]],30)
        self.assertNotIn(raw,html)
        self.assertNotIn('%%',html)
        js=re.search(r'<script>([\s\S]*?)</script>',html)[1]
        digest=base64.b64encode(hashlib.sha256(js.encode()).digest()).decode()
        self.assertIn("'sha256-"+digest+"'",html)
        self.assertIn("connect-src 'none'",html)
        encoded=re.search(r'id="data">([A-Za-z0-9+/=]+)</script>',html)[1]
        text=base64.b64decode(encoded).decode()
        self.assertNotIn(path,text)
        self.assertNotIn(owner,text)
        data=json.loads(text)
        self.assertEqual(data['ref'],reviewpage.reference(owner))
        self.assertEqual([x['id'] for x in data['chapters']],[20500,41166])
        self.assertEqual(data['chapters'][1]['end'],4)
        self.assertEqual(data['lines'],[[0,1.7,raw]])

    def test_disallow_paths_and_duplicate_peaks(self):
        for name in ('../点灯_全场速看_1章.mp4','other.mp4','file:///other.mp4'):
            with self.assertRaises(ValueError):
                reviewpage.render('a',name,[],[],[],30)
        entry={'offset':0,'n':60,'meta':[60,200,10,0,0,0,'互动','标题'],'title':'标题'}
        with self.assertRaises(ValueError):
            reviewpage.render('a','点灯_全场速看_2章.mp4',[{'t':4,'a':3}]*2,[entry]*2,[],30)


if __name__=='__main__':
    unittest.main()
