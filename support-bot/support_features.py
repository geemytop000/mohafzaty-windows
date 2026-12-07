"""Privacy-minimizing helpers for the Mohafzaty Pro support bot."""
from __future__ import annotations

import json
import re
import urllib.request
from datetime import datetime
from typing import Any, Callable
from zoneinfo import ZoneInfo

LATEST_URL = "https://mohafzatypro.com/app/latest.json"
SITE_ROOT = "https://mohafzatypro.com/"
GUIDE_URL = "https://mohafzatypro.com/install-guide"
CAIRO = ZoneInfo("Africa/Cairo")
HOLDING = "شكرًا إنك كلمتنا. هنراجع الموضوع ونرد عليك في أقرب وقت."
ISSUE_LABELS = {
    "install": "تثبيت التطبيق",
    "linking": "ربط الموبايل بالمحل",
    "missing_transactions": "التحويلات مش ظاهرة",
    "version": "سؤال عن التحديث",
    "other": "استفسار خارج الأسئلة المعتمدة",
    "media": "مرفق محتاج مراجعة",
}


def blank_state() -> dict[str, Any]:
    return {"sent": {}, "troubleshooting": {}, "issue_counts": {}, "faq_counts": {},
            "last_digest_date": None, "pending_announcement": None, "last_version": None,
            "update_optins": []}


def normalize_command(text: str) -> str:
    token = (text or "").strip().split(maxsplit=1)[0].lower() if (text or "").strip() else ""
    return re.sub(r"@mohafzatypro_bot$", "", token)


def classify_question(text: str) -> str:
    s = (text or "").casefold()
    if any(x in s for x in ("مش بتظهر", "مش بيظهر", "مش ظاهرة", "مش ظاهر", "مش بيستقبل", "مش بيوصل", "مش بتوصل", "التحويلات", "المعاملات")):
        return "missing_transactions"
    if any(x in s for x in ("اربط", "ربط", "كود الربط", "اقتران")):
        return "linking"
    if any(x in s for x in ("تثبيت", "انزل التطبيق", "تحميل", "install")):
        return "install"
    if any(x in s for x in ("تحديث", "نسخة جديدة", "version", "/version")):
        return "version"
    return "other"


def record_issue(state: dict[str, Any], key: str) -> None:
    if key not in ISSUE_LABELS:
        key = "other"
    counts = state.setdefault("issue_counts", {})
    counts[key] = int(counts.get(key, 0)) + 1
    if key in ("install", "linking", "missing_transactions", "version"):
        faq = state.setdefault("faq_counts", {})
        faq[key] = int(faq.get(key, 0)) + 1


def daily_digest(state: dict[str, Any], now: datetime | None = None) -> str | None:
    """Stage a count-only digest when due; do not clear counters before explicit sent marking."""
    local = (now or datetime.now(CAIRO)).astimezone(CAIRO)
    day = local.date().isoformat()
    if local.hour < 23 or state.get("last_digest_date") == day:
        return None
    pending = state.get("pending_digest")
    if pending and pending.get("day") == day and pending.get("text"):
        return pending["text"]
    counts = state.get("issue_counts", {})
    lines = [f"- {ISSUE_LABELS.get(k, ISSUE_LABELS['other'])}: {int(v)}"
             for k, v in sorted(counts.items()) if int(v) > 0]
    if not lines:
        return None
    text = "ملخص دعم محفظتي برو اليومي، أعداد فقط:\n" + "\n".join(lines)
    state["pending_digest"] = {"day": day, "text": text}
    return text


def mark_digest_sent(state: dict[str, Any], day: str) -> None:
    state["last_digest_date"] = day
    state["issue_counts"] = {}
    if state.get("pending_digest", {}).get("day") == day:
        state.pop("pending_digest", None)


def suggestions(state: dict[str, Any], threshold: int = 5) -> list[str]:
    """Return grouped topic/count suggestions only. Never produce or save answer text."""
    result = []
    for key, count in sorted(state.get("faq_counts", {}).items()):
        if int(count) >= threshold and key in ISSUE_LABELS:
            result.append(f"اقتراح سؤال جديد للمراجعة: {ISSUE_LABELS[key]}، تكرر {int(count)} مرة.")
    return result


def yes_no(text: str) -> bool | None:
    s = (text or "").strip().casefold()
    if s in {"اه", "أه", "أيوه", "ايوه", "نعم", "تمام", "yes", "y", "1", "مفعل", "مفعلة", "شغال", "شغالة"}:
        return True
    if s in {"لا", "لأ", "لأه", "مش", "no", "n", "0", "مش مفعل", "مش مفعلة", "مقفول", "مقفولة"}:
        return False
    return None


def guided_reply(state: dict[str, Any], chat_id: str, text: str) -> tuple[str | None, str | None]:
    flows = state.setdefault("troubleshooting", {})
    key = str(chat_id)
    flow = flows.get(key)
    s = (text or "").strip()
    command = normalize_command(s)
    if command in ("/help", "/troubleshoot") or (flow is None and classify_question(s) == "missing_transactions"):
        flows[key] = "linked"
        return "هنمشيها خطوة خطوة. الموبايل مربوط بالمحل؟ رد بنعم أو لا.", None
    if flow is None:
        return None, None
    answer = yes_no(s)
    if answer is None:
        return "مش واضحلي. رد بنعم أو لا بس، من غير أكواد أو بيانات بنكية.", None
    if flow == "linked":
        if not answer:
            flows.pop(key, None)
            return f"طريقة الربط خطوة بخطوة: {GUIDE_URL}. ما تبعتش باسورد أو كود تحقق.", None
        flows[key] = "permissions"
        return "تمام. إذن الرسائل و«الوصول للإشعارات» متفعّلين؟", None
    if flow == "permissions":
        if not answer:
            flows.pop(key, None)
            return "فعّل إذن الرسائل والوصول للإشعارات من إعدادات التطبيق، وبعدها جرّب مزامنة الآن.", None
        flows[key] = "battery"
        return "البطارية مضبوطة على «غير مقيّد» للتطبيق؟", None
    if flow == "battery":
        if not answer:
            flows.pop(key, None)
            return "خلّي البطارية «غير مقيّد» من إعدادات التطبيق، وبعدها جرّب مزامنة الآن.", None
        flows[key] = "sync"
        return "دوس مزامنة الآن. ظهر إن السجل اتبعت؟ رد بنعم لو وصل، أو لا لو فيه مشكلة.", None
    if flow == "sync":
        flows.pop(key, None)
        if answer:
            return "تمام، كده السجل وصل. لو لسه مش ظاهر، راجع صندوق وارد المحل.", None
        return "اكتب سبب المزامنة الظاهر بس، من غير اسم أو رقم أو كود. هصعّد الحالة للمراجعة.", "missing_transactions"
    flows.pop(key, None)
    return None, "other"


def get_latest_version(timeout: int = 10, opener: Callable = urllib.request.urlopen) -> dict[str, Any]:
    request = urllib.request.Request(LATEST_URL, headers={"User-Agent": "MohafzatyPro-SupportBot/1.0"})
    with opener(request, timeout=timeout) as response:
        if getattr(response, "status", 200) != 200:
            raise ValueError("latest version source unavailable")
        data = json.loads(response.read().decode("utf-8"))
    version = str(data.get("versionName", "")).strip()
    url = str(data.get("apkUrl", "")).strip()
    if not version or not re.fullmatch(r"[0-9]+(?:\.[0-9]+){1,3}", version):
        raise ValueError("invalid latest version")
    if not url.startswith(SITE_ROOT + "app/") or not url.lower().endswith(".apk") or any(c in url for c in "\r\n"):
        raise ValueError("invalid download URL")
    notes_obj = data.get("notes", {})
    notes = notes_obj.get(str(data.get("versionCode", "")), {}).get("ar", "") if isinstance(notes_obj, dict) else ""
    return {"versionName": version, "versionCode": data.get("versionCode"), "apkUrl": url, "notes": str(notes)}


def version_reply(latest: dict[str, Any]) -> str:
    return f"أحدث نسخة متاحة: {latest['versionName']}\nرابط التحميل الرسمي: {latest['apkUrl']}\nشرح التثبيت: {GUIDE_URL}"


def update_changed(state: dict[str, Any], latest: dict[str, Any]) -> bool:
    version = str(latest.get("versionName", ""))
    old = state.get("last_version")
    state["last_version"] = version
    return bool(old and version and old != version)


def announcement(latest: dict[str, Any]) -> str:
    notes = re.sub(r"[\r\x00-\x08\x0b-\x1f]", "", str(latest.get("notes", ""))).strip()
    parts = [f"نزل تحديث جديد لمحفظتي برو، الإصدار {latest['versionName']}."]
    if notes:
        parts.append("الجديد:\n" + notes[:1200])
    parts.append(f"حمّل التحديث من الرابط الرسمي: {latest['apkUrl']}\nشرح التثبيت: {GUIDE_URL}")
    return "\n\n".join(parts)


def photo_metadata(message: dict[str, Any]) -> dict[str, Any]:
    """Keep only safe attachment metadata, never captions, filenames, or media bytes."""
    sizes = message.get("photo") or []
    return {"kind": "media", "photo_count": 1 if sizes else 0, "has_attachment": bool(sizes)}


def route_message(chat_id: str, kind: str, text: str, state: dict[str, Any], latest_loader: Callable = get_latest_version) -> dict[str, Any]:
    if kind != "text":
        record_issue(state, "media")
        return {"reply": HOLDING, "issue": "media", "escalate": True,
                "photo": photo_metadata({"photo": [1]} if kind == "photo" else {}), "count_key": "media"}
    command = normalize_command(text)
    category = classify_question(text)
    if command == "/version":
        try:
            latest = latest_loader()
            return {"reply": version_reply(latest), "issue": "version", "escalate": False, "count_key": "version"}
        except Exception:
            return {"reply": f"مش قادر أجيب بيانات النسخة دلوقتي. جرّب رابط التحميل الرسمي: {SITE_ROOT}download.html", "issue": "version", "escalate": False, "count_key": "version"}
    guided, issue = guided_reply(state, chat_id, text)
    if guided is not None:
        if issue:
            record_issue(state, issue)
        return {"reply": guided, "issue": issue, "escalate": issue is not None, "count_key": issue}
    if command in ("/start", "/install"):
        return {"reply": f"اكتبلي سؤالك عن تثبيت التطبيق أو الربط أو ظهور التحويلات. شرح التثبيت: {GUIDE_URL}", "issue": None, "escalate": False, "count_key": None}
    record_issue(state, category)
    return {"reply": HOLDING, "issue": category, "escalate": True, "count_key": category}


def announcement_preview(state: dict[str, Any], latest_loader: Callable = get_latest_version) -> dict[str, Any]:
    latest = latest_loader()
    text = announcement(latest)
    recipients = list(state.get("update_optins", []))
    state["pending_announcement"] = {"versionName": latest["versionName"], "text": text, "recipients": recipients}
    return {"versionName": latest["versionName"], "exact_text_for_owner_review": text, "sent": False,
            "recipient_count": len(recipients)}
