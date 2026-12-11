"""Offline synthetic tests for the support-bot feature helpers and relay."""
import json
import os
import tempfile
import unittest
from datetime import datetime
from unittest.mock import patch
from zoneinfo import ZoneInfo

import relay
import support_features as sf

LATEST = {"versionName": "1.5.2", "versionCode": 42,
          "apkUrl": "https://mohafzatypro.com/app/mohafzaty-pro-1.5.2.apk",
          "notes": "تحسينات"}


class FeaturesTest(unittest.TestCase):
    def test_digest_not_due_and_empty(self):
        state = sf.blank_state()
        early = datetime(2026, 12, 2, 18, 0, tzinfo=ZoneInfo("Africa/Cairo"))
        sf.record_issue(state, "install")
        self.assertIsNone(sf.daily_digest(state, early))
        self.assertEqual(state["issue_counts"]["install"], 1)
        self.assertIsNone(sf.daily_digest(sf.blank_state(), early.replace(hour=23)))

    def test_digest_is_count_only_non_consuming_then_marked(self):
        state = sf.blank_state()
        sf.record_issue(state, "missing_transactions")
        sf.record_issue(state, "other")
        at = datetime(2026, 12, 2, 23, 56, tzinfo=ZoneInfo("Africa/Cairo"))
        text = sf.daily_digest(state, at)
        self.assertIn("التحويلات مش ظاهرة: 1", text)
        self.assertIn("استفسار خارج الأسئلة المعتمدة: 1", text)
        self.assertNotIn("604309512", text)
        self.assertEqual(state["issue_counts"]["other"], 1)
        self.assertEqual(sf.daily_digest(state, at), text)
        sf.mark_digest_sent(state, "2026-12-02")
        self.assertEqual(state["issue_counts"], {})
        self.assertIsNone(sf.daily_digest(state, at.replace(minute=57)))


    def test_suggestions_are_aggregate_review_only(self):
        state = sf.blank_state()
        for _ in range(5):
            sf.record_issue(state, "linking")
        rows = sf.suggestions(state)
        self.assertEqual(len(rows), 1)
        self.assertIn("تكرر 5 مرة", rows[0])
        self.assertNotIn("linking", rows[0])
        self.assertNotIn("إجابة نهائية", rows[0])
        self.assertIn("اقتراح سؤال جديد للمراجعة", rows[0])
        self.assertNotIn("احفظ", rows[0])

    def test_guided_flow_and_escalation(self):
        state = sf.blank_state()
        chat = "synthetic-chat"
        reply, issue = sf.guided_reply(state, chat, "التحويلات مش بتظهر")
        self.assertIn("الموبايل مربوط", reply)
        self.assertIsNone(issue)
        reply, issue = sf.guided_reply(state, chat, "نعم")
        self.assertIn("الوصول للإشعارات", reply)
        reply, issue = sf.guided_reply(state, chat, "أيوه")
        self.assertIn("غير مقيّد", reply)
        reply, issue = sf.guided_reply(state, chat, "نعم")
        self.assertIn("مزامنة الآن", reply)
        reply, issue = sf.guided_reply(state, chat, "لا")
        self.assertEqual(issue, "missing_transactions")
        self.assertIn("من غير اسم أو رقم", reply)

    def test_faq_routes_only_approved_categories_and_unknown_holds(self):
        state = sf.blank_state()
        start = sf.route_message("c", "text", "/start", state)
        self.assertIn("شرح التثبيت", start["reply"])
        other = sf.route_message("c", "text", "Synthetic unrelated", state)
        self.assertEqual(other["reply"], sf.HOLDING)
        self.assertTrue(other["escalate"])

    def test_unknown_answer_does_not_advance(self):
        state = sf.blank_state()
        sf.guided_reply(state, "c", "/troubleshoot")
        before = state["troubleshooting"]["c"]
        reply, issue = sf.guided_reply(state, "c", "maybe")
        self.assertIn("نعم أو لا", reply)
        self.assertEqual(state["troubleshooting"]["c"], before)
        self.assertIsNone(issue)

    def test_latest_metadata_and_fixed_announcement_copy(self):
        class Response:
            status = 200
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self):
                return json.dumps({**LATEST, "notes": {"42": {"ar": "تحسينات"}}}).encode()
        latest = sf.get_latest_version(opener=lambda *a, **kw: Response())
        self.assertEqual(latest["versionName"], "1.5.2")
        self.assertIn("1.5.2.apk", sf.version_reply(latest))
        self.assertIn("الجديد", sf.announcement(latest))
        state = sf.blank_state()
        self.assertFalse(sf.update_changed(state, latest))
        self.assertTrue(sf.update_changed(state, dict(latest, versionName="1.5.3")))
        self.assertEqual(state["update_optins"], [])
        with tempfile.TemporaryDirectory() as tmp, patch.object(relay, "STATE", os.path.join(tmp, "state.json")):
            state["last_version"] = "1.5.2"
            relay.save_state(state)
            changed = relay.check_version_change(latest_loader=lambda: dict(LATEST, versionName="1.5.3"))
            self.assertTrue(changed["changed"])
            self.assertFalse(changed["announcement"]["sent"])
            self.assertTrue(relay.load_state()["pending_announcement"]["text"])
        for raw in (b'{"versionName":"1.5.2","apkUrl":"https://evil.example/a.apk"}',
                    b'{"versionName":"x","apkUrl":"https://mohafzatypro.com/app/a.apk"}'):
            class BadResponse:
                status = 200
                def __enter__(self): return self
                def __exit__(self, *args): pass
                def read(self): return raw
            with self.assertRaises(ValueError): sf.get_latest_version(opener=lambda *a, **kw: BadResponse())

    def test_route_handles_version_lookup_failure_safely(self):
        def fail(): raise OSError("offline")
        result = sf.route_message("c", "text", "/version", sf.blank_state(), fail)
        self.assertIn("مش قادر أجيب بيانات النسخة", result["reply"])

    def test_photo_requests_receive_safe_hold_and_escalation(self):
        state = sf.blank_state()
        result = sf.route_message("synthetic", "photo", "/share_photo", state)
        self.assertEqual(result["reply"], sf.HOLDING)
        self.assertTrue(result["escalate"])
        self.assertEqual(result["issue"], "media")
        self.assertNotIn("caption", result["photo"])

    def test_photo_update_gets_safe_hold_and_escalation(self):
        state = sf.blank_state()
        result = sf.route_message("synthetic", "photo", "", state)
        self.assertEqual(result["reply"], sf.HOLDING)
        self.assertTrue(result["escalate"])
        self.assertEqual(result["issue"], "media")
        self.assertNotIn("caption", result["photo"])
        self.assertNotIn("file_id", result["photo"])

    def test_announcement_preview_is_draft_only_and_not_recipient_broadcast(self):
        state = sf.blank_state()
        state["update_optins"] = ["synthetic-recipient"]
        result = sf.announcement_preview(state, latest_loader=lambda: LATEST)
        self.assertEqual(result["exact_text_for_owner_review"], sf.announcement(LATEST))
        self.assertFalse(result["sent"])
        self.assertEqual(state["pending_announcement"]["recipients"], ["synthetic-recipient"])

    def test_normalize_commands_and_clean_preserve_actual_newline(self):
        self.assertEqual(sf.normalize_command("/guide@mohafzatypro_bot"), "/guide")
        self.assertEqual(relay.clean("line\nnext\x00"), "line\nnext")

    def test_cycle_denies_by_default_and_records_without_reply(self):
        state = sf.blank_state()
        state["processed"] = {}
        state["ack_offset"] = 0
        updates = [{"update_id": 11, "message": {"chat": {"id": 789}, "text": "Private customer message"}}]
        calls = []
        def fake_api(method, params=None, timeout=70):
            calls.append(method)
            return {"ok": True, "result": updates} if method == "getUpdates" else {"ok": True, "result": {}}
        with tempfile.TemporaryDirectory() as tmp, patch.object(relay, "STATE", os.path.join(tmp, "state.json")), \
             patch.object(relay, "INBOX", os.path.join(tmp, "inbox")), patch.object(relay, "api", side_effect=fake_api), \
             patch.dict(os.environ, {"SUPPORT_BOT_ALLOWED_CHAT_IDS": ""}):
            relay.save_state(state)
            result = relay.cycle_once()
            self.assertEqual(result["handled"], [])
            self.assertEqual(calls, ["getUpdates"])
            saved = relay.load_state()
            self.assertEqual(saved["ack_offset"], 11)
            self.assertEqual(saved["processed"]["11"], "not_allowlisted")
            with open(os.path.join(tmp, "inbox", "handled.jsonl"), encoding="utf-8") as stream:
                journal = stream.read()
            self.assertIn("not_allowlisted", journal)
            self.assertNotIn("Private customer message", journal)

    def test_cycle_once_uses_single_poll_replies_logs_without_text_and_acks_after_send(self):
        state = sf.blank_state()
        state["processed"] = {}
        state["ack_offset"] = 0
        updates = [{"update_id": 12, "message": {"chat": {"id": 789}, "text": "Synthetic unrelated"}}]
        calls = []
        def fake_api(method, params=None, timeout=70):
            calls.append((method, params))
            if method == "getUpdates": return {"ok": True, "result": updates}
            if method == "sendMessage": return {"ok": True, "result": {"message_id": 1}}
            raise AssertionError(method)
        with tempfile.TemporaryDirectory() as tmp, patch.object(relay, "STATE", os.path.join(tmp, "state.json")), \
             patch.object(relay, "INBOX", os.path.join(tmp, "inbox")), patch.object(relay, "api", side_effect=fake_api), \
             patch.dict(os.environ, {"SUPPORT_BOT_ALLOWED_CHAT_IDS": "789"}):
            relay.save_state(state)
            result = relay.cycle_once()
            self.assertEqual(result["status"], "ok")
            self.assertEqual(sum(1 for c in calls if c[0] == "getUpdates"), 1)
            self.assertEqual(calls[-1][0], "sendMessage")
            saved = relay.load_state()
            self.assertEqual(saved["pending_escalations"][0]["category"], "other")
            self.assertNotIn("text", saved["pending_escalations"][0])
            self.assertEqual(saved["ack_offset"], 12)

    def test_cycle_one_poll_and_local_offset_after_journal(self):
        state = sf.blank_state()
        state["processed"] = {}
        state["ack_offset"] = 0
        updates = [{"update_id": 2, "message": {"chat": {"id": 5}, "text": "/start"}}]
        calls = []
        def fake_api(method, params=None, timeout=70):
            calls.append(method)
            return {"ok": True, "result": updates} if method == "getUpdates" else {"ok": True, "result": {"message_id": 9}}
        with tempfile.TemporaryDirectory() as tmp, patch.object(relay, "STATE", os.path.join(tmp, "state.json")), \
             patch.object(relay, "INBOX", os.path.join(tmp, "inbox")), patch.object(relay, "api", side_effect=fake_api):
            relay.save_state(state)
            result = relay.cycle_once()
            self.assertEqual(result["status"], "ok")
            self.assertEqual(calls.count("getUpdates"), 1)
            self.assertEqual(relay.load_state()["ack_offset"], 2)

    def test_other_text_is_private_and_reportable_and_owner_reply_resolves_stored_chat(self):
        state = sf.blank_state()
        state["processed"] = {}
        state["ack_offset"] = 0
        with tempfile.TemporaryDirectory() as tmp, patch.object(relay, "STATE", os.path.join(tmp, "state.json")), \
             patch.object(relay, "INBOX", os.path.join(tmp, "inbox")), patch.object(relay, "api") as api, \
             patch.dict(os.environ, {"SUPPORT_BOT_ALLOWED_CHAT_IDS": "987"}):
            api.side_effect = [
                {"ok": True, "result": [{"update_id": 31, "message": {"chat": {"id": 987}, "text": "Synthetic out-of-FAQ question?"}}]},
                {"ok": True, "result": {"message_id": 3}},
            ]
            relay.save_state(state)
            relay.cycle_once()
            saved = relay.load_state()
            self.assertEqual(saved["pending_escalations"][0]["chat_id"], "987")
            self.assertNotIn("text", saved["pending_escalations"][0])
            self.assertTrue(relay.pending_escalations()["escalations"])


if __name__ == "__main__":
    unittest.main()
