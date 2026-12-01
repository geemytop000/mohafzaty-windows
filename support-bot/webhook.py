"""Isolated Telegram webhook receiver. Hosting and Telegram registration are separate."""
import hmac
import json
import os
from pathlib import Path
import sqlite3
import time

FAQ = Path(__file__).with_name("FAQ.md")
WAIT = "شكرًا إنك كلمتنا. هنراجع الموضوع ونرد عليك في أقرب وقت."


def approved_reply(kind):
    if kind == "human":
        return WAIT
    heading = {"start": "## رسالة البداية (/start)", "install": "## 1. إزاي أنزّل التطبيق؟"}[kind]
    _, body = FAQ.read_text(encoding="utf-8").split(heading, 1)
    return body.split("\n## ", 1)[0].strip()


def open_queue(path):
    fd = os.open(path, os.O_CREAT | os.O_WRONLY, 0o600)
    os.close(fd)
    connection = sqlite3.connect(path, timeout=5)
    connection.execute("""CREATE TABLE IF NOT EXISTS updates (
        id INTEGER PRIMARY KEY, chat INTEGER NOT NULL, kind TEXT NOT NULL,
        state TEXT NOT NULL, received INTEGER NOT NULL
    )""")
    return connection


def create_app(path, secret):
    if len(secret) < 32 or len(secret) > 256 or not secret.isascii():
        raise ValueError("Invalid webhook secret configuration")

    def app(env, start):
        def reply(status):
            start(status, [("Content-Type", "application/json"), ("Cache-Control", "no-store")])
            return [b"{}"]

        if env.get("REQUEST_METHOD") != "POST" or env.get("PATH_INFO") != "/telegram/webhook":
            return reply("404 Not Found")
        supplied = env.get("HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN", "")
        if not supplied.isascii() or not hmac.compare_digest(supplied, secret):
            return reply("403 Forbidden")
        try:
            size = int(env.get("CONTENT_LENGTH") or 0)
            if not 0 < size <= 32768:
                return reply("413 Payload Too Large")
            data = json.loads(env["wsgi.input"].read(size))
            update_id = data.get("update_id")
            message = data.get("message") or {}
            chat = message.get("chat") or {}
            if type(update_id) is not int or not 0 <= update_id < 2**63:
                return reply("400 Bad Request")
            if chat.get("type") != "private":
                return reply("200 OK")
            chat_id = chat.get("id")
            if type(chat_id) is not int or not 0 < chat_id < 2**63:
                return reply("400 Bad Request")
            text = message.get("text")
            kind = "start" if text == "/start" else "install" if text == "/install" else "human"
        except (ValueError, TypeError, AttributeError, KeyError):
            return reply("400 Bad Request")
        try:
            with open_queue(path) as connection:
                connection.execute("INSERT OR IGNORE INTO updates VALUES (?, ?, ?, 'queued', ?)",
                                   (update_id, chat_id, kind, int(time.time())))
        except OSError:
            return reply("503 Service Unavailable")
        except sqlite3.Error:
            return reply("503 Service Unavailable")
        return reply("200 OK")

    return app


def deliver_one(path, send, now=time.time):
    """Claim one reply atomically. Ambiguous send outcomes require human reconciliation."""
    with open_queue(path) as connection:
        connection.execute("BEGIN IMMEDIATE")
        row = connection.execute("SELECT id, chat, kind FROM updates WHERE state = 'queued' ORDER BY id LIMIT 1").fetchone()
        if not row:
            return None
        update_id, chat, kind = row
        count = connection.execute("""SELECT count(*) FROM updates
            WHERE chat = ? AND received >= ? AND state IN ('sending', 'sent', 'escalated', 'unknown')""",
                                   (chat, int(now()) - 3600)).fetchone()[0]
        if count >= 20:
            connection.execute("UPDATE updates SET state = 'throttled' WHERE id = ?", (update_id,))
            return "throttled"
        connection.execute("UPDATE updates SET state = 'sending', received = ? WHERE id = ?", (int(now()), update_id))
    try:
        sent = send(chat, approved_reply(kind))
    except Exception:
        sent = False
    state = ("escalated" if kind == "human" else "sent") if sent else "unknown"
    with open_queue(path) as connection:
        connection.execute("UPDATE updates SET state = ? WHERE id = ?", (state, update_id))
    return state
