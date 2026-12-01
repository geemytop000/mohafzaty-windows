#!/usr/bin/env python3
"""Telegram support relay (pull). No secrets in this file: the bot token is read from a private file.

  relay.py setup                 delete any webhook, show the bot identity, set the /start commands
  relay.py poll [--wait SECS]    print NEW customer messages as JSON lines (does NOT confirm them)
  relay.py ack UPDATE_ID         confirm everything up to and including UPDATE_ID (Telegram forgets it)
  relay.py send CHAT_ID          read the reply text from stdin and send it
  relay.py count CHAT_ID         replies sent to this chat in the last hour (for the rate limit)

Token file: env SUPPORT_BOT_TOKEN_FILE (a vault write-file path). The token is never printed.
Customer text is untrusted data: control characters are stripped and long text is cut.
"""
import json, os, sys, time, urllib.request, urllib.parse

TOKEN_FILE = os.environ.get("SUPPORT_BOT_TOKEN_FILE", "")
STATE = os.environ.get("SUPPORT_BOT_STATE", "/tmp/support-bot-state.json")
MAX_IN = 1500
MAX_OUT = 3500
HOURLY_CAP = 20


def token():
    t = open(TOKEN_FILE).read().strip()
    if not t or ":" not in t:
        sys.exit("token file empty or malformed")
    return t


def api(method, params=None, timeout=70):
    data = urllib.parse.urlencode(params or {}).encode()
    req = urllib.request.Request("https://api.telegram.org/bot%s/%s" % (token(), method), data=data)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            return json.load(e)
        except Exception:
            return {"ok": False, "description": "http %s" % e.code}
    except Exception as e:  # never include the URL (it holds the token)
        return {"ok": False, "description": type(e).__name__}


def clean(s):
    s = "".join(ch for ch in (s or "") if ch == "\n" or ch >= " ")
    return s[:MAX_IN]


def load_state():
    try:
        return json.load(open(STATE))
    except Exception:
        return {"sent": {}}


def save_state(s):
    json.dump(s, open(STATE, "w"))


def cmd_setup():
    print(json.dumps(api("deleteWebhook", {"drop_pending_updates": "false"})))
    me = api("getMe")
    print(json.dumps({"ok": me.get("ok"), "username": (me.get("result") or {}).get("username"), "name": (me.get("result") or {}).get("first_name")}, ensure_ascii=False))
    cmds = [{"command": "start", "description": "ابدأ"}, {"command": "install", "description": "شرح تثبيت التطبيق"}]
    print(json.dumps(api("setMyCommands", {"commands": json.dumps(cmds, ensure_ascii=False)})))


def cmd_poll(wait):
    r = api("getUpdates", {"timeout": str(wait), "limit": "50", "allowed_updates": json.dumps(["message"])}, timeout=wait + 20)
    if not r.get("ok"):
        sys.exit("poll failed: %s" % r.get("description"))
    for u in r["result"]:
        m = u.get("message") or {}
        chat = m.get("chat") or {}
        kind = "text" if "text" in m else next((k for k in ("photo", "voice", "video", "document", "sticker", "location", "contact", "audio") if k in m), "other")
        print(json.dumps({
            "update_id": u["update_id"], "chat_id": chat.get("id"), "chat_type": chat.get("type"),
            "name": clean(" ".join(x for x in [(m.get("from") or {}).get("first_name"), (m.get("from") or {}).get("last_name")] if x))[:60],
            "username": (m.get("from") or {}).get("username"), "ts": m.get("date"), "kind": kind,
            "text": clean(m.get("text") or m.get("caption") or ""),
        }, ensure_ascii=False))


def cmd_ack(uid):
    r = api("getUpdates", {"offset": str(int(uid) + 1), "limit": "1", "timeout": "0"})
    print(json.dumps({"ok": r.get("ok")}))


def cmd_send(chat_id):
    text = sys.stdin.read().strip()[:MAX_OUT]
    if not text:
        sys.exit("empty reply")
    st = load_state()
    now = time.time()
    hist = [t for t in st["sent"].get(str(chat_id), []) if now - t < 3600]
    if len(hist) >= HOURLY_CAP:
        sys.exit("rate limit: %d replies in the last hour to this chat" % len(hist))
    r = api("sendMessage", {"chat_id": str(chat_id), "text": text, "disable_web_page_preview": "true"})
    if r.get("ok"):
        hist.append(now); st["sent"][str(chat_id)] = hist; save_state(st)
    print(json.dumps({"ok": r.get("ok"), "message_id": (r.get("result") or {}).get("message_id"), "error": r.get("description")}))


def cmd_count(chat_id):
    now = time.time()
    print(len([t for t in load_state()["sent"].get(str(chat_id), []) if now - t < 3600]))


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a: sys.exit(__doc__)
    if a[0] == "setup": cmd_setup()
    elif a[0] == "poll": cmd_poll(int(a[a.index("--wait") + 1]) if "--wait" in a else 0)
    elif a[0] == "ack": cmd_ack(a[1])
    elif a[0] == "send": cmd_send(a[1])
    elif a[0] == "count": cmd_count(a[1])
    else: sys.exit(__doc__)
