#!/usr/bin/env python3
"""Telegram support relay. Feature cycle is synthetic-testable; no customer data in state."""
import json, os, sys, time, urllib.request, urllib.parse
import support_features as sf

TOKEN_FILE = os.environ.get("SUPPORT_BOT_TOKEN_FILE", "")
STATE = os.environ.get("SUPPORT_BOT_STATE", "/tmp/support-bot-state.json")
INBOX = os.environ.get("SUPPORT_BOT_INBOX", "/tmp/support-bot-inbox")
MAX_IN, MAX_OUT, HOURLY_CAP = 1500, 3500, 20


def token():
    value = open(TOKEN_FILE, encoding="utf-8").read().strip()
    if not value or ":" not in value:
        raise RuntimeError("support bot token unavailable")
    return value


def api(method, params=None, timeout=70):
    data = urllib.parse.urlencode(params or {}).encode()
    request = urllib.request.Request("https://api.telegram.org/bot%s/%s" % (token(), method), data=data)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        try:
            return json.load(error)
        except Exception:
            return {"ok": False, "description": "http %s" % error.code}
    except Exception as error:
        return {"ok": False, "description": type(error).__name__}


def clean(text):
    return "".join(ch for ch in (text or "") if ch == "\n" or ch >= " ")[:MAX_IN]


def blank_state():
    state = sf.blank_state()
    state.update({"processed": {}, "ack_offset": 0})
    return state


def load_state():
    try:
        with open(STATE, encoding="utf-8") as stream:
            state = json.load(stream)
    except FileNotFoundError:
        state = blank_state()
    state.setdefault("sent", {})
    state.setdefault("processed", {})
    state.setdefault("ack_offset", 0)
    for name, value in sf.blank_state().items():
        state.setdefault(name, value)
    return state


def save_state(state):
    parent = os.path.dirname(STATE)
    if parent:
        os.makedirs(parent, mode=0o700, exist_ok=True)
    temp = STATE + ".tmp"
    with open(temp, "w", encoding="utf-8") as stream:
        json.dump(state, stream, ensure_ascii=False)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temp, STATE)
    os.chmod(STATE, 0o600)


def count_recent(state, chat_id, now=None):
    now = now or time.time()
    history = [ts for ts in state["sent"].get(str(chat_id), []) if now - ts < 3600]
    state["sent"][str(chat_id)] = history
    return len(history)


def route_message(chat_id, kind, text, state, latest_loader=sf.get_latest_version):
    return sf.route_message(chat_id, kind, text, state, latest_loader)


def _append_journal(update_id, chat_id, category):
    os.makedirs(INBOX, mode=0o700, exist_ok=True)
    os.chmod(INBOX, 0o700)
    path = os.path.join(INBOX, "handled.jsonl")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    with os.fdopen(fd, "a", encoding="utf-8") as stream:
        stream.write(json.dumps({"update_id": int(update_id), "chat_id": str(chat_id), "category": category}) + "\n")


def allowed_chat_ids():
    """Comma-separated chat IDs allowed to receive automated replies; empty means deny all."""
    return {part.strip() for part in os.environ.get("SUPPORT_BOT_ALLOWED_CHAT_IDS", "").split(",") if part.strip()}


def cycle_once(latest_loader=sf.get_latest_version):
    state = load_state()
    result = api("getUpdates", {"timeout": "0", "limit": "50", "offset": str(int(state.get("ack_offset", 0)) + 1), "allowed_updates": json.dumps(["message"])})
    if not result.get("ok"):
        raise RuntimeError("support poll failed: " + str(result.get("description", "unknown error")))
    updates = sorted(result.get("result", []), key=lambda u: int(u.get("update_id", 0)))
    handled, last_id = [], None
    for update in updates:
        update_id = int(update["update_id"])
        if update_id <= int(state.get("ack_offset", 0)) or str(update_id) in state["processed"]:
            continue
        message = update.get("message") or {}
        chat_id = str((message.get("chat") or {}).get("id", ""))
        if not chat_id:
            continue
        if chat_id not in allowed_chat_ids():
            # Record the skipped update without retaining customer content, and advance
            # the cursor so it will not be fetched forever. No response is sent.
            _append_journal(update_id, chat_id, "not_allowlisted")
            state["processed"][str(update_id)] = "not_allowlisted"
            state["ack_offset"] = update_id
            save_state(state)
            continue
        kind = "text" if "text" in message else next((k for k in ("photo", "voice", "video", "document", "sticker", "location", "contact", "audio") if k in message), "other")
        text = clean(message.get("text", ""))
        response = route_message(chat_id, kind, text, state, latest_loader)
        escalation = None
        if response.get("escalate"):
            escalation = {"update_id": update_id, "chat_id": chat_id, "category": response.get("issue", "other")}
            state.setdefault("pending_escalations", []).append(escalation)
        now = time.time()
        if count_recent(state, chat_id, now) >= HOURLY_CAP:
            raise RuntimeError("reply rate limit reached; update left pending")
        sent = api("sendMessage", {"chat_id": chat_id, "text": response["reply"][:MAX_OUT], "disable_web_page_preview": "true"})
        if not sent.get("ok"):
            raise RuntimeError("support reply failed: " + str(sent.get("description", "unknown error")))
        state["sent"].setdefault(chat_id, []).append(now)
        state["processed"][str(update_id)] = response.get("issue") or "handled"
        state["ack_offset"] = update_id
        _append_journal(update_id, chat_id, response.get("issue") or "handled")
        save_state(state)
        handled.append({"update_id": update_id, "category": response.get("issue") or "handled", "escalation": escalation})
        last_id = update_id
    return {"status": "ok", "handled": handled, "last_update_id": last_id}


def pending_escalations():
    return {"escalations": load_state().get("pending_escalations", [])}


def announcement_preview(latest_loader=sf.get_latest_version):
    state = load_state()
    result = sf.announcement_preview(state, latest_loader)
    save_state(state)
    return result


def check_version_change(latest_loader=sf.get_latest_version):
    state = load_state()
    latest = latest_loader()
    changed = sf.update_changed(state, latest)
    preview = sf.announcement_preview(state, lambda: latest) if changed else None
    save_state(state)
    return {"changed": changed, "versionName": latest["versionName"], "announcement": preview}


def digest(now=None):
    state = load_state()
    text = sf.daily_digest(state, now)
    if text is None:
        return None
    today = (now or sf.now_cairo()).astimezone(sf.CAIRO).date().isoformat()
    save_state(state)
    return {"text": text, "day": today}


def mark_digest_sent(day):
    state = load_state()
    sf.mark_digest_sent(state, day)
    save_state(state)


def cmd_setup():
    webhook = api("deleteWebhook", {"drop_pending_updates": "false"})
    me = api("getMe")
    commands = [{"command": "start", "description": "ابدأ"},
                {"command": "install", "description": "شرح تثبيت التطبيق"}]
    menu = api("setMyCommands", {"commands": json.dumps(commands, ensure_ascii=False)})
    print(json.dumps({"webhook": bool(webhook.get("ok")), "username": (me.get("result") or {}).get("username"), "menu": bool(menu.get("ok"))}, ensure_ascii=False))


def cmd_poll(wait):
    response = api("getUpdates", {"timeout": str(wait), "limit": "50", "allowed_updates": json.dumps(["message"])}, timeout=wait + 20)
    if not response.get("ok"):
        raise RuntimeError("support poll failed: " + str(response.get("description", "unknown error")))
    for update in response.get("result", []):
        message = update.get("message") or {}
        chat = message.get("chat") or {}
        kind = "text" if "text" in message else next((k for k in ("photo", "voice", "video", "document", "sticker", "location", "contact", "audio") if k in message), "other")
        print(json.dumps({"update_id": update["update_id"], "chat_id": chat.get("id"), "kind": kind,
                          "text": clean(message.get("text", ""))}, ensure_ascii=False))


def cmd_ack(uid):
    state = load_state()
    state["ack_offset"] = max(int(state.get("ack_offset", 0)), int(uid))
    save_state(state)
    print(json.dumps({"ok": True, "ack_offset": state["ack_offset"]}))


def cmd_send(chat_id):
    text = sys.stdin.read().strip()[:MAX_OUT]
    if not text:
        raise RuntimeError("empty reply")
    state = load_state()
    now = time.time()
    if count_recent(state, chat_id, now) >= HOURLY_CAP:
        raise RuntimeError("reply rate limit reached")
    response = api("sendMessage", {"chat_id": str(chat_id), "text": text, "disable_web_page_preview": "true"})
    if not response.get("ok"):
        raise RuntimeError("support reply failed: " + str(response.get("description", "unknown error")))
    state["sent"].setdefault(str(chat_id), []).append(now)
    save_state(state)
    print(json.dumps({"ok": True, "message_id": (response.get("result") or {}).get("message_id")}))


def cmd_count(chat_id):
    print(count_recent(load_state(), chat_id))


if __name__ == "__main__":
    args = sys.argv[1:]
    if not args:
        raise SystemExit(__doc__)
    try:
        if args[0] == "setup": cmd_setup()
        elif args[0] == "poll": cmd_poll(int(args[args.index("--wait") + 1]) if "--wait" in args else 0)
        elif args[0] == "ack": cmd_ack(args[1])
        elif args[0] == "send": cmd_send(args[1])
        elif args[0] == "count": cmd_count(args[1])
        elif args[0] == "cycle": print(json.dumps(cycle_once(), ensure_ascii=False))
        elif args[0] == "suggestions": print(json.dumps({"suggestions": sf.suggestions(load_state())}, ensure_ascii=False))
        elif args[0] == "announce-preview": print(json.dumps(announcement_preview(), ensure_ascii=False))
        elif args[0] == "version-check": print(json.dumps(check_version_change(), ensure_ascii=False))
        elif args[0] == "digest": print(json.dumps(digest(), ensure_ascii=False))
        elif args[0] == "digest-mark": mark_digest_sent(args[1])
        else: raise SystemExit(__doc__)
    except Exception as error:
        raise SystemExit(str(error))
