"""Model-free regression tests. Synthetic arrays only, no recording or network."""
from pathlib import Path
from unittest.mock import patch
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / '应用' / 'src'))
import media, board, pool, dialogue as voice, reactions


class Echo:
    def __init__(self, workers):
        self.pool = ThreadPoolExecutor(max_workers=workers) if workers > 1 else None
        self.lanes = workers

    def __call__(self, channel):
        return channel.copy()

    def close(self):
        if self.pool:
            self.pool.shutdown(wait=True)


class WaveformTests(unittest.TestCase):
    def test_stereo_transients_offset_and_last_frame(self):
        import wave
        rate = 48000
        values = np.zeros((rate*7+13, 2), dtype='<i2')
        values[4] = [32767, -32768]  # Outside the requested range.
        values[rate+602] = [6200, -6200]  # Must not disappear on downmix.
        values[-1] = [0, -32768]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'分轨.wav'
            with wave.open(str(path), 'wb') as f:
                f.setparams((2, 2, rate, len(values), 'NONE', 'not compressed'))
                f.writeframes(values.tobytes())
            meta = {'ai': 0, 'path': str(path)}
            got = board.pcm_peaks(media.Job(), meta, 1, 7, 1)
            self.assertEqual(len(got), 481)
            self.assertEqual(got[0], 0)
            self.assertEqual(got[1], 6200)
            self.assertEqual(got[-1], 32768)
            self.assertEqual(np.count_nonzero(got), 2)
            joined = board.pcm_peaks(media.Job(), meta, 1, 7, 3)
            self.assertEqual(len(joined), 161)
            self.assertEqual(joined[0], 6200)
            self.assertEqual(joined[-1], 32768)
            cancelled = media.Job()
            cancelled.abort()
            with self.assertRaises(media.Stopped):
                board.pcm_peaks(cancelled, meta, 0, 5, 1)

    def test_unsupported_streams_fall_back_to_media_decoder(self):
        import wave
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'短音.wav'
            with wave.open(str(path), 'wb') as f:
                f.setparams((1, 3, 44100, 11, 'NONE', 'not compressed'))
                f.writeframes(bytes(33))
            self.assertIsNone(board.pcm_peaks(media.Job(), {'path': str(path), 'ai': 0}, 0, 2, 1))
            self.assertIsNone(board.pcm_peaks(media.Job(), {'path': str(path), 'ai': 1}, 0, 2, 1))


class MixTests(unittest.TestCase):
    def test_integer_complement_at_both_limits(self):
        src = np.array([[-32768, 32767], [32767, -32768], [-1, 1], [0, 0]], dtype=np.float32)
        other = -src / 16384
        a, b = voice.quantize(src / 32768, other)
        self.assertEqual(a.dtype, np.dtype('<i2'))
        self.assertEqual(b.dtype, np.dtype('<i2'))
        np.testing.assert_array_equal(a.astype('i4') + b, src)

    def test_streaming_at_awkward_boundaries(self):
        gen = np.random.default_rng(46)
        for stereo, workers in [(False, 1), (True, 3)]:
            net = Echo(workers)
            try:
                for n in (960, 1600, 47241, voice.BLOCK, voice.BLOCK+1,
                          voice.BLOCK*2 + voice.OVERLAP-1, voice.BLOCK*3+1234):
                    pcm = gen.integers(-32768, 32768, (n, 2), dtype=np.int16)
                    frames = pcm.astype('f4')/32768
                    start = 0

                    def read(count):
                        nonlocal start
                        start += count
                        return frames[start-count:start]

                    chunks = list(voice.separate(media.Job(), net, read, n, stereo))
                    a = np.concatenate([x for x, _ in chunks])
                    b = np.concatenate([x for _, x in chunks])
                    self.assertEqual(start, n)
                    self.assertEqual(a.shape, (n, 2))
                    np.testing.assert_array_equal(a.astype('i4') + b, pcm)
                    if stereo:
                        np.testing.assert_array_equal(a, pcm)
                        self.assertFalse(b.any())
                    else:
                        self.assertLessEqual(np.abs(a[:, 0].astype('i4')-a[:, 1]).max(), 1)
            finally:
                net.close()

    def test_invalid_stream_and_cancel(self):
        for incoming in (np.zeros((17, 1)), np.full((17, 2), np.nan)):
            with self.assertRaises(ValueError):
                list(voice.separate(media.Job(), Echo(1), lambda n: incoming, 17))
        job = media.Job()
        job.abort()
        with self.assertRaises(media.Stopped):
            list(voice.separate(job, Echo(1), lambda n: self.fail('read after abort'), 17))

    def test_separation_key_includes_channel_mode_and_offsets(self):
        with tempfile.TemporaryDirectory() as root, patch.object(board, 'source') as lookup:
            store = type('Store', (), dict(base=Path(root)))
            lookup.return_value = dict(audio=True, ai=1, duration=31, hash='f'*20, name='sample')
            clip = dict(asset='@main', off=3, seconds=11.87)
            data = dict(clips=[clip, clip.copy(), dict(clip, off=5)])
            tags, specs, _ = voice.sources(media.Job(), store, data)
            self.assertEqual(tags[0], tags[1])
            self.assertEqual(len(specs), 2)
            self.assertEqual(specs[tags[0]]['count'], round(11.87*48000))
            stereo, _, _ = voice.sources(media.Job(), store, dict(data, stereo=True))
            self.assertNotEqual(tags[0], stereo[0])
            with self.assertRaises(ValueError):
                voice.sources(media.Job(), store, data, preview=True)
            for bad in [dict(clip, off=-1), dict(clip, off=27),
                        dict(clip, seconds=0), dict(clip, seconds=12.1)]:
                with self.assertRaises(ValueError):
                    voice.sources(media.Job(), store, dict(clips=[bad]), preview=True)

    def test_cancel_preserves_user_files(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(board, 'source') as lookup:
            root = Path(temp)
            existing = root / 'my-file.wav'
            existing.write_bytes(b'original')
            store = type('Store', (), dict(base=root))
            lookup.return_value = dict(audio=True, ai=0, duration=9, hash='a'*20, name='test')
            data = dict(clips=[dict(asset='@main', off=1, seconds=4)], folder=str(root))

            def partial(job, net, spec, paths, report):
                paths[0].write_bytes(b'partial')
                job.abort()
                job.check()

            with patch.object(voice, 'write_wav', partial), self.assertRaises(media.Stopped):
                voice.deliver(media.Job(), store, data)
            self.assertEqual(existing.read_bytes(), b'original')
            self.assertEqual(list(root.iterdir()), [existing])
            self.assertFalse(pool.catalog(root)['items'])

    def test_only_shipped_reactions(self):
        images, sounds = reactions.stock()
        self.assertEqual(len(images), 28)
        self.assertEqual(len(sounds), 18)
        self.assertEqual(sum(m['group'] == '转场' for m in images.values()), 4)
        for key, item in images.items():
            self.assertIn(item['sfx'], sounds)
            reactions.local('reactions', key+'.webm')
            reactions.local('reactions', key+'.webp')
        for name in sounds:
            reactions.local('sfx', name+'.wav')
        for value in [{'key': '../x'}, {'cue': '坏.wav'}, {}, {'key': 'aaaa'}]:
            with self.assertRaises(ValueError):
                reactions.take(media.Job(), None, value)


if __name__ == '__main__':
    unittest.main()
