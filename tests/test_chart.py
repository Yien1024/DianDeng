"""Only anonymous per-second aggregates should reach the project or timeline."""
from pathlib import Path
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'应用/src'))
import project
import spots


class ChartTests(unittest.TestCase):
    def setUp(self):
        ctx=tempfile.TemporaryDirectory()
        self.addCleanup(ctx.cleanup)
        self.media=Path(ctx.name)/'demo.mp4'
        self.media.write_bytes(b'placeholder')
        self.chat=Path(ctx.name)/'reactions.xml'
        self.chat.write_text('<i><d p="3.2,1,7,0,0,0,privateA,42">笑死</d>'
            '<d p="3.7,1,3,0,0,0,privateB,77">捧场</d><d p="17.27">哈哈哈哈</d></i>',encoding='utf8')
        meta=dict(path=str(self.media),duration=18.,tracks=[{}])
        key,options=project.make_key(meta,{'mode':'signal','chat':str(self.chat)})
        meta['id']=key
        self.doc=dict(meta=meta,options=options,chatcount=3)

    def test_compact_no_text(self):
        bins=project.reaction_bins(spots.read_comments(self.chat,18))
        self.assertEqual(bins,[[3,2,1],[17,1,1]])
        self.assertNotIn('private',json.dumps(bins))
        self.assertEqual(project.reaction_bins(spots.read_comments(None,20)),[])

    def test_restore_matching_old_project_once(self):
        project.restore_chat(self.doc)
        self.chat.unlink()
        project.restore_chat(self.doc)
        self.assertEqual(self.doc['chatBins'],[[3,2,1],[17,1,1]])

    def test_missing_or_replaced_log(self):
        st=self.chat.stat()
        os.utime(self.chat,ns=(st.st_atime_ns,st.st_mtime_ns+10000000000))
        project.restore_chat(self.doc)
        self.assertEqual(self.doc.pop('chatBins'),[])
        self.chat.unlink()
        project.restore_chat(self.doc)
        self.assertEqual(self.doc['chatBins'],[])

    def test_ass_and_truncation(self):
        file=self.chat.with_suffix('.ass')
        file.write_text('Dialogue: 0,0:00:03.11,0:00:05.22,Normal,,0,0,0,,{\\an8}哈哈\n'
                        'Dialogue: 0,0:00:18.00,0:00:19.00,Normal,,0,0,0,,越界\n',encoding='utf8')
        self.assertEqual(project.reaction_bins(spots.read_comments(file,18)),[[3,1,1]])


if __name__=='__main__':
    unittest.main()
