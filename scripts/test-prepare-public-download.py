import hashlib
import json
import runpy
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
prepare = runpy.run_path(str(ROOT / 'scripts/prepare-public-download.py'))['prepare']


class PreparePublicDownload(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.site = Path(self.temp.name)
        (self.site / 'app').mkdir()
        self.redirects = self.site / '_redirects'
        self.redirects.write_text('/register /app/#register 302\n/app/download-android /app/old.apk 302\n')
        self.manifest = {'schema': 1, 'versionName': '1.2.3',
                         'apkUrl': 'https://mohafzatypro.com/app/mohafzaty-pro-1.2.3.apk'}
        payload = b'PK\x03\x04fixture'
        (self.site / 'app/mohafzaty-pro-1.2.3.apk').write_bytes(payload)
        self.manifest.update(sha256=hashlib.sha256(payload).hexdigest(), sizeBytes=len(payload))
        self.latest = self.site / 'app/latest.json'

    def write(self):
        self.latest.write_text(json.dumps(self.manifest))

    def test_retargets_without_changing_signup(self):
        self.write()
        prepare(self.site)
        self.assertEqual(self.redirects.read_text(),
            '/register /app/#register 302\n/app/download-android /app/mohafzaty-pro-1.2.3.apk 302\n')

    def test_refuses_foreign_host_and_invalid_hash_without_rewriting(self):
        before = self.redirects.read_bytes()
        for fields in ({'apkUrl':'https://example.test/app/mohafzaty-pro-1.2.3.apk'},
                       {'sha256':'a'*64},
                       {'sizeBytes':1024},
                       {'versionName':'1.2.4'}):
            original = self.manifest.copy()
            self.manifest.update(fields)
            self.write()
            with self.assertRaises(ValueError):
                prepare(self.site)
            self.assertEqual(self.redirects.read_bytes(), before)
            self.manifest = original


if __name__ == '__main__':
    unittest.main()
