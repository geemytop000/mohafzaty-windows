#!/usr/bin/env python3
import hashlib
import runpy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

script = runpy.run_path(str(Path(__file__).with_name('verify-android-release.py')))
metadata = script['verify_metadata']
binary = script['verify_binary']


class ReleaseTest(unittest.TestCase):
    def test_manifest_and_binary_are_checked_independently(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            apk = root / 'mohafzaty-pro-9.1.0.apk'
            apk.write_bytes(b'synthetic APK stand-in')
            current = dict(schema=1, versionCode=100, versionName='9.1.0',
                           apkUrl=script['URL'] + apk.name, sizeBytes=apk.stat().st_size,
                           sha256=hashlib.sha256(apk.read_bytes()).hexdigest(), minSupportedVersionCode=0,
                           publishedAt='2026-12-01T10:00:00Z', notes={'100': {'ar': 'اختبار'}})
            args = metadata(current, {'versionCode':99}, root)
            with self.assertRaisesRegex(ValueError, 'must increase'):
                metadata(current, {'versionCode':100}, root)
            with self.assertRaisesRegex(ValueError, 'hash'):
                metadata(dict(current, sha256='0'*64), {'versionCode':99}, root)
            with self.assertRaisesRegex(ValueError, 'size'):
                metadata(dict(current, sizeBytes=1), {'versionCode':99}, root)
            cert = 'Signer #1 certificate SHA-256 digest: ' + script['CERT']
            package = "package: name='com.mohafzatypro.app' versionCode='100' versionName='9.1.0'"
            with patch('subprocess.check_output', side_effect=[package, cert]):
                binary(*args, root)
            with patch('subprocess.check_output', return_value=package.replace("'100'", "'99'")):
                with self.assertRaisesRegex(ValueError, 'embedded APK'):
                    binary(*args, root)
            with patch('subprocess.check_output', side_effect=[package, cert.replace(script['CERT'], '0'*64)]):
                with self.assertRaisesRegex(ValueError, 'official certificate'):
                    binary(*args, root)


if __name__ == '__main__':
    unittest.main()
