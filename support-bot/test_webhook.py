import io
import json
from pathlib import Path
import tempfile
import unittest
from webhook import approved_reply, create_app, deliver_one, open_queue


class WebhookTest(unittest.TestCase):
    def test_secret_dedup_and_data_minimization(self):
        secret = "synthetic-test-secret-123456789000"
        with tempfile.TemporaryDirectory() as directory:
            db = Path(directory) / "queue.sqlite"
            app = create_app(db, secret)
            payload = {"update_id": 42, "message": {"chat": {"id": 123, "type": "private"},
                       "text": "OTP synthetic 12345", "from": {"first_name": "Synthetic Person"}}}
            def request(token, update):
                body = json.dumps(update).encode()
                seen = []
                app({"PATH_INFO": "/telegram/webhook", "REQUEST_METHOD": "POST",
                     "HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN": token, "CONTENT_LENGTH": str(len(body)),
                     "wsgi.input": io.BytesIO(body)}, lambda status, headers: seen.append(status))
                return seen[0]
            self.assertEqual(request("bad", payload), "403 Forbidden")
            self.assertFalse(db.exists())
            self.assertEqual(request(secret, payload), "200 OK")
            self.assertEqual(request(secret, payload), "200 OK")
            self.assertNotIn(b"Synthetic Person", db.read_bytes())
            self.assertNotIn(b"OTP synthetic", db.read_bytes())
            with open_queue(db) as queue:
                self.assertEqual(queue.execute("SELECT kind FROM updates").fetchall(), [("human",)])
            replies = []
            self.assertEqual(deliver_one(db, lambda *args: replies.append(args) or True), "escalated")
            self.assertIsNone(deliver_one(db, lambda *args: self.fail("duplicate send")))
            self.assertEqual(replies, [(123, approved_reply("human"))])
            payload["update_id"] = 43
            payload["message"]["text"] = "/install"
            self.assertEqual(request(secret, payload), "200 OK")
            self.assertEqual(deliver_one(db, lambda *args: False), "unknown")
            self.assertIsNone(deliver_one(db, lambda *args: self.fail("ambiguous outcome resent")))
            self.assertIn("mohafzatypro.com", approved_reply("install"))


if __name__ == "__main__":
    unittest.main()
