#!/usr/bin/env python3
"""Update the stable Android download redirect from the approved APK manifest."""
import argparse
import hashlib
import json
import re
from pathlib import Path

DOWNLOAD_ROUTE = '/app/download-android'
OFFICIAL = re.compile(r'https://mohafzatypro\.com(/app/mohafzaty-pro-([0-9]+(?:\.[0-9]+){1,3})\.apk)')
SHA256 = re.compile(r'[0-9a-f]{64}')


def prepare(site):
    manifest = json.loads((site / 'app' / 'latest.json').read_text(encoding='utf-8'))
    url = manifest.get('apkUrl')
    target = OFFICIAL.fullmatch(url) if isinstance(url, str) else None
    if manifest.get('schema') != 1 or not target or target[2] != manifest.get('versionName'):
        raise ValueError('Expected a versioned APK on the official domain')
    digest = manifest.get('sha256')
    if not isinstance(digest, str) or not SHA256.fullmatch(digest) or digest == '0' * 64:
        raise ValueError('Expected a verified release SHA-256')
    apk = site / target[1].lstrip('/')
    if not apk.is_file() or apk.stat().st_size != manifest.get('sizeBytes'):
        raise ValueError('Missing APK or incorrect size')
    with apk.open('rb') as stream:
        if stream.read(4) != b'PK\x03\x04':
            raise ValueError('APK is not a ZIP archive')
        stream.seek(0)
        if hashlib.file_digest(stream, 'sha256').hexdigest() != digest:
            raise ValueError('APK does not match the release manifest')
    redirects = site / '_redirects'
    lines = redirects.read_text(encoding='utf-8').splitlines()
    positions = [i for i, line in enumerate(lines) if line.split()[:1] == [DOWNLOAD_ROUTE]]
    if len(positions) != 1:
        raise ValueError('Expected exactly one Android download route')
    lines[positions[0]] = f'{DOWNLOAD_ROUTE} {target[1]} 302'
    redirects.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    return target[1]


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('site', type=Path)
    args = parser.parse_args()
    print('Validated official Android download:', prepare(args.site))
