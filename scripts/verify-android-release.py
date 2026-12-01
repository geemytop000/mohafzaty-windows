#!/usr/bin/env python3
"""Validate the Android download against its metadata and the previous manifest."""
import hashlib
import json
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

CERT = "10e6501aa0a56d2b67c2c15d6cb8d4efff8c6ef0e72a1b6a0239121e7d8e9993"
URL = "https://mohafzatypro.com/app/"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify_metadata(current, previous, directory):
    code = current.get("versionCode")
    require(current.get("schema") == 1, "expected manifest schema 1")
    require(type(code) is int and type(previous.get("versionCode")) is int and
            0 < previous["versionCode"] < code, "manifest versionCode must increase over the base")
    version = current.get("versionName")
    require(isinstance(version, str) and re.fullmatch(r"[0-9][0-9A-Za-z.-]{0,39}", version), "invalid versionName")
    name = "mohafzaty-pro-" + version + ".apk"
    require(current.get("apkUrl") == URL + name, "APK URL must match the official versioned path")
    apk = directory / name
    require(apk.is_file() and not apk.is_symlink(), "missing regular APK file")
    require(type(current.get("sizeBytes")) is int and current["sizeBytes"] == apk.stat().st_size > 0,
            "APK size does not match metadata")
    require(hashlib.sha256(apk.read_bytes()).hexdigest() == current.get("sha256"), "APK hash does not match metadata")
    minimum = current.get("minSupportedVersionCode")
    require(type(minimum) is int and 0 <= minimum <= code, "invalid minimum versionCode")
    date = datetime.fromisoformat(current.get("publishedAt", ""))
    require(date.tzinfo is not None, "publishedAt must include a timezone")
    notes = current.get("notes", {}).get(str(code), {})
    require(isinstance(notes.get("ar"), str) and notes["ar"].strip(), "missing Arabic release notes")
    return apk, code, version


def verify_binary(apk, code, version, tools):
    output = subprocess.check_output([tools / "aapt", "dump", "badging", apk], text=True)
    identity = re.search(r"^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'", output, re.M)
    require(identity and identity.groups() == ("com.mohafzatypro.app", str(code), version),
            "embedded APK package/versionCode/versionName do not match release metadata")
    output = subprocess.check_output([tools / "apksigner", "verify", "--print-certs", apk], text=True)
    signers = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([0-9a-fA-F]+)$", output, re.M)
    require([x.lower() for x in signers] == [CERT], "APK is not signed with the official certificate")


if __name__ == "__main__":
    try:
        before, current, tools = map(Path, sys.argv[1:])
        verify_binary(*verify_metadata(json.loads(current.read_text()), json.loads(before.read_text()), current.parent), tools)
    except (ValueError, TypeError, OSError, AttributeError, subprocess.CalledProcessError) as error:
        sys.exit("Release validation failed: " + str(error))
    print("Official Android update verified.")
