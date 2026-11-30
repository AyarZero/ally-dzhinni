"""Portable chronicle capture; imported without I/O.

capture_event(root, payload): structured events + existing daily/staging projection.
The _events index is metadata, not a second independent chronicle. A retry after
interruption reuses the canonical event and repairs its Markdown projection.
"""

from contextlib import contextmanager
from datetime import datetime
import hashlib
import json
import math
import os
from pathlib import Path
import re
import time


ENGINES = {"claude": "Claude", "codex": "Codex", "deepseek": "DeepSeek", "antigravity": "Antigravity", "dzhinni": "Джинни"}
DELIVERY_EVENTS = {"message.accepted", "message.cancelled", "message.delivery_unknown"}
EVENT_TYPES = {"message", "message.stored", "task.started", "task.finished", "task.feedback", "provider.switch"} | DELIVERY_EVENTS
USAGE_KEYS = ("input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens")
WRAPPER = ("Ты — исполнитель Джинни в общем репозитории",
           "Продолжение той же беседы Джинни: правила")
REQUEST = re.compile(r"^--- ЗАПРОС ВЛАДЕЛЬЦА ---[ \t]*\r?$", re.M)
FOOTER = re.compile(r"^\[(?:Служебный контекст моста Джинни|Контекст хуков моста Джинни)", re.M)
MISSING_REQUEST = "[Текст запроса в этой записи отсутствует. Сохранилась служебная обвязка.]"


def clean_user(text):
    if not text.lstrip().startswith(WRAPPER):
        return text
    marker = REQUEST.search(text)
    if not marker:
        return MISSING_REQUEST
    clean = FOOTER.split(text[marker.end():], maxsplit=1)[0].strip()
    return clean or MISSING_REQUEST


def redact(text):
    text = re.sub(r"\b\d{8,10}:[A-Za-z0-9_-]{35}\b", "<токен бота скрыт>", text)
    return re.sub(r"\b(sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})",
                  "<ключ скрыт>", text)


def heartbeat_message(text, quiet_only=False):
    """Scheduler envelopes are not human dialogue; keep meaningful notifications."""
    text = text.strip()
    envelope = (text.startswith("<heartbeat>") and text.endswith("</heartbeat>")
                and "<automation_id>" in text)
    return envelope and (not quiet_only or bool(re.search(
        r"<decision>\s*DONT_NOTIFY\s*</decision>", text)))


def user_noise(text):
    p = text.strip()
    prefixes = ("<task-notification>", "<local-command-", "<command-name>",
                "<command-message>", "<system-reminder>", "<agent-message",
                "Another Claude session sent a message")
    own = ("Ты — летописец второго мозга", "=== СЫРЬЁ ===", "type: chronicle-staging",
           "You are a graphify semantic extraction agent")
    return (not p or p.startswith(prefixes) or heartbeat_message(p)
            or any(s in p[:4000] for s in own)
            or p.strip(".!").lower() in ("ok", "ок", "скажи ок", "ping", "пинг"))


def _number(value):
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value < 0:
        raise ValueError("metrics must be finite nonnegative numbers or null")
    return value


def normalize(payload):
    if not isinstance(payload, dict):
        raise ValueError("event must be an object")
    engine = payload.get("engine")
    if engine not in ENGINES:
        raise ValueError("unknown engine")
    identity = {}
    for key in ("session_id", "message_id"):
        value = payload.get(key)
        if not isinstance(value, str) or not value.strip() or len(value) > 1000:
            raise ValueError("required nonblank " + key)
        identity[key] = value
    kind = payload.get("event_type", "message")
    role = payload.get("role")
    if kind not in EVENT_TYPES or (kind == "message" and role not in ("user", "assistant")):
        raise ValueError("invalid event_type/role")
    text = payload.get("text", "")
    if not isinstance(text, str):
        raise ValueError("text must be a string")
    if role == "user" and not payload.get("source"):
        text = clean_user(text)
    text = redact(text.strip())
    if kind in DELIVERY_EVENTS and (text or role is not None):
        raise ValueError("delivery metadata cannot contain text or role")
    chat_input = (kind in ("message", "message.stored") and role == "user" and payload.get("source") == "dzhinni-chat"
                  and re.fullmatch(r"msg_[a-f0-9]{32}", identity["message_id"]))
    history = payload.get("source") == "dzhinni-history"
    limit = 4000 if role == "user" else 12000
    if not (chat_input or history) and len(text) > limit:
        text = text[:limit] + " …(обрезано)"
    model = payload.get("model")
    if model is not None and not isinstance(model, (str, dict)):
        raise ValueError("model must be string, providerID/id object or null")
    if isinstance(model, dict):
        model = {key: model.get(key) for key in ("providerID", "id")}
        if any(v is not None and not isinstance(v, str) for v in model.values()):
            raise ValueError("invalid model identity")
    usage = payload.get("usage") or {}
    if not isinstance(usage, dict):
        raise ValueError("usage must be an object")
    event = dict(engine=engine, **identity, event_type=kind, role=role, text=text, model=model,
                 duration_ms=_number(payload.get("duration_ms")), cost=_number(payload.get("cost")),
                 usage={key: _number(usage.get(key)) for key in USAGE_KEYS})
    for key in ("task_id", "attempt_id", "parent_task_id", "task_type", "task_type_source", "status", "outcome", "error", "cost_currency"):
        value = payload.get(key)
        if value is not None and not isinstance(value, str):
            raise ValueError(key + " must be a string or null")
        event[key] = value
    if event["error"] is not None:
        event["error"] = redact(event["error"])
    for key, choices in (("feedback", (None, "accepted", "rework")),
                         ("verification", (None, "passed", "failed", "unknown"))):
        value = payload.get(key)
        if value not in choices:
            raise ValueError("invalid " + key)
        event[key] = value
    if kind == "task.feedback" and (not event["task_id"] or
            (event["feedback"] is None and event["verification"] in (None, "unknown"))):
        raise ValueError("task.feedback requires task_id and explicit feedback or verification")
    occurred_at = payload.get("occurred_at")
    if occurred_at is not None:
        if not isinstance(occurred_at, str):
            raise ValueError("occurred_at must be an offset-aware ISO timestamp")
        try:
            stamp = datetime.fromisoformat(occurred_at.replace("Z", "+00:00"))
        except ValueError as exc:
            raise ValueError("invalid occurred_at") from exc
        if stamp.tzinfo is None or stamp.utcoffset() is None:
            raise ValueError("occurred_at must include a UTC offset")
        occurred_at = stamp.isoformat()
    event["occurred_at"] = occurred_at
    if chat_input or history:
        event["source"] = payload["source"]
        files = payload.get("attachments")
        if isinstance(files, list):
            event["attachments"] = [redact(name) for name in files if isinstance(name, str) and name.strip()]
        key = json.dumps([event["source"], kind, role, identity["message_id"]], ensure_ascii=False)
    else:
        key = json.dumps([engine, identity["session_id"], kind, role, identity["message_id"]], ensure_ascii=False)
    event["event_id"] = hashlib.sha256(key.encode("utf-8")).hexdigest()
    return event


@contextmanager
def _lock(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as stream:
        if os.name == "nt":
            import msvcrt
            stream.seek(0, 2)
            if stream.tell() == 0:
                stream.write(b"\0")
                stream.flush()
            deadline = time.monotonic() + 10
            while True:
                try:
                    stream.seek(0)
                    msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError:
                    if time.monotonic() > deadline:
                        raise TimeoutError("chronicle capture lock busy")
                    time.sleep(.025)
            try:
                yield
            finally:
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            fcntl.flock(stream, fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(stream, fcntl.LOCK_UN)


def _atomic(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".capture-tmp")
    with temp.open("wb") as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temp, path)


def _existing(path, event_id):
    if not path.exists():
        return None
    with path.open("rb+") as stream:
        while True:
            offset = stream.tell()
            line = stream.readline()
            if not line:
                return None
            if not line.endswith(b"\n"):
                # Only a torn final append is recoverable. Never discard a full bad record.
                stream.truncate(offset)
                return None
            event = json.loads(line)
            if event.get("event_id") == event_id:
                return event


def _same_answer_recent(old, event, window_min=15):
    """16.11.2026: ход Codex писался дважды — родным хуком Codex и мостом Джинни, с разными
    capture-id (12–14.11 до 12% дня). Тот же текст ответа того же движка в пределах 15 минут — дубль.
    Короткие ответы («Готово.») не трогаем: они честно повторяются."""
    text = event["text"]
    if len(text.strip()) < 40:
        return False
    body = f"-->\n{text}\n<!-- capture:".encode("utf-8")
    tag = f"🤖 {ENGINES[event['engine']]} (ход)".encode("utf-8")
    now = int(event["recorded_at"][11:13]) * 60 + int(event["recorded_at"][14:16])
    start = 0
    while (i := old.find(body, start)) >= 0:
        start = i + 1
        head = old.rfind(b"\n## ", 0, i)
        if head < 0 or tag not in old[head:i]:
            continue
        m = re.match(rb"(\d\d):(\d\d)", old[head + 4:head + 9])
        if m and abs(now - (int(m[1]) * 60 + int(m[2]))) <= window_min:
            return True
    return False


def _project(chron, event):
    if event["event_type"] != "message" or event.get("duplicate_of"):
        return False
    if event.get("source") == "dzhinni-history":
        # Historical chat repairs are already available in the durable day view.
        # Reopening completed days would queue old replies for a new model run.
        return False
    day = event["recorded_at"][:10]
    user = event["role"] == "user"
    path = chron / ("" if user else "_staging") / (day + ".md")
    old = path.read_bytes() if path.exists() else b""
    marker = f"<!-- capture:{event['event_id']} -->"
    markers = (marker.encode(), f"<!-- duplicate-capture:{event['event_id']} -->".encode())
    if not user:
        # Distillation moves a captured answer out of staging. Retrying its hook
        # must not resurrect the answer as new work awaiting distillation.
        for archived in (chron / "_staging" / "_distilled").glob(day + ".*.md"):
            raw = archived.read_bytes()
            if any(value in raw for value in markers):
                return False
    if any(value in old for value in markers):
        return False
    if not user and _same_answer_recent(old, event):
        return False
    if not old:
        kind = "chronicle" if user else "chronicle-staging"
        old = f"---\ntype: {kind}\ndate: {day}\n---\n\n".encode()
    author = "👤 Владелец" if user else f"🤖 {ENGINES[event['engine']]} (ход)"
    model = event["model"]
    if isinstance(model, dict):
        model = "/".join(str(model.get(k) or "?") for k in ("providerID", "id"))
    labels = [f"engine={event['engine']}"]
    if model:
        labels.append("model=" + model.replace("\n", " ").replace("\r", " "))
    if event["task_id"]:
        labels.append("task=" + event["task_id"].replace("\n", " ").replace("\r", " "))
    body = event['text']
    if user and event.get('source') == 'dzhinni-chat':
        if len(body) > 4000:
            body = body[:4000] + ' …(полный текст в журнале событий)'
        if event.get('attachments'):
            names = ', '.join(' '.join(name.split()) for name in event['attachments'])
            body = '\n\n'.join(filter(None, (body, f'Вложения: {names}')))
    block = (f"## {event['recorded_at'][11:16]} · {author}\n"
             f"<!-- {'; '.join(labels)} -->\n{body}\n{marker}\n\n")
    _atomic(path, old + block.encode("utf-8"))
    return True


def capture_event(root, payload, *, reconcile=False, chronicle_dir=None):
    event = normalize(payload)
    if event["event_type"] == "message" and (not (event["text"] or event.get("attachments")) or
            (event["role"] == "user" and not event.get("source") and
             (event["text"] == MISSING_REQUEST or user_noise(event["text"]))) or
            (event["role"] == "assistant" and heartbeat_message(event["text"], quiet_only=True))):
        return {"status": "ignored", "event_id": event["event_id"]}
    chron = Path(chronicle_dir) if chronicle_dir is not None else Path(root) / ".ally-data" / "chronicle"
    events = chron / "_events"
    with _lock(events / ".capture.lock"):
        index = events / "_index" / event["event_id"]
        original = datetime.fromisoformat(event["occurred_at"]).astimezone() if reconcile else None
        day = index.read_text(encoding="ascii") if index.exists() else (
            original.date().isoformat() if original else datetime.now().strftime("%Y-%m-%d"))
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
            raise ValueError("invalid capture index")
        path = events / (day + ".jsonl")
        if not index.exists():
            _atomic(index, day.encode("ascii"))
        existing = _existing(path, event["event_id"])
        if existing:
            repaired = _project(chron, existing)
            return {"status": "recovered" if repaired else "duplicate", "event_id": event["event_id"]}
        now = datetime.now().astimezone()
        event["recorded_at"] = (original or now).isoformat()
        if original:
            event["reconciled_at"] = now.isoformat()
        # Reuse the indexed date even after an interrupted capture crosses midnight.
        event["recorded_at"] = day + event["recorded_at"][10:]
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("ab") as stream:
            stream.write((json.dumps(event, ensure_ascii=False) + "\n").encode("utf-8"))
            stream.flush()
            os.fsync(stream.fileno())
        _project(chron, event)
        return {"status": "recorded", "event_id": event["event_id"]}


def transcript_message(path, role, engine):
    """Bounded tail only: Claude JSONL and Codex rollout response_item/event_msg."""
    try:
        with Path(path).open("rb") as stream:
            stream.seek(0, 2)
            size = stream.tell()
            take = min(size, 4 * 1024 * 1024)
            stream.seek(size - take)
            lines = stream.read(take).decode("utf-8", errors="replace").splitlines()
        if take < size:
            lines = lines[1:]
        for line in reversed(lines):
            try:
                obj = json.loads(line)
            except ValueError:
                continue
            if not isinstance(obj, dict):
                continue
            msg = obj.get("message") if engine == "claude" else obj.get("payload")
            msg = msg if isinstance(msg, dict) else {}
            if engine != "claude" and obj.get("type") == "event_msg":
                event_role = {"agent_message": "assistant", "user_message": "user"}.get(msg.get("type"))
                if role == "assistant" and event_role == "user":
                    return "", ""
                if event_role != role or (role == "assistant" and msg.get("phase") not in (None, "final_answer")):
                    continue
                text = msg.get("message", "")
            else:
                expected = role if engine == "claude" else "response_item"
                if role == "assistant" and msg.get("role") == "user":
                    return "", ""
                if obj.get("type") != expected or msg.get("role") != role:
                    continue
                if engine != "claude" and (msg.get("type") != "message" or
                        (role == "assistant" and msg.get("phase") not in (None, "final_answer"))):
                    continue
                content = msg.get("content", [])
                text = content if isinstance(content, str) else "\n".join(
                    block.get("text", "") for block in content if isinstance(block, dict)
                    and block.get("type") in ("text", "input_text", "output_text")
                    and isinstance(block.get("text", ""), str))
            if isinstance(text, str) and text.strip():
                mid = obj.get("uuid") or msg.get("id") or obj.get("id")
                return str(mid or hashlib.sha256(line.encode()).hexdigest()), text.strip()
    except (OSError, ValueError, TypeError):
        pass
    return "", ""


def hook_engine(payload, explicit=None):
    selected = payload.get("engine") or explicit or os.environ.get("ALLY_LETOPISEC_ENGINE")
    if selected:
        return selected
    # Old global/project registrations do not pass an engine. Detect the native
    # Codex hook using its actual model or rollout, rather than labelling it Claude.
    model = payload.get("model")
    if isinstance(model, dict):
        model = model.get("id") or model.get("model")
    transcript = str(payload.get("transcript_path") or "").replace("\\", "/")
    if isinstance(model, str) and re.match(r"^(?:openai/)?(?:gpt-|o[134](?:-|$))", model):
        return "codex"
    if "/rollout-" in transcript or "/.codex/" in transcript:
        return "codex"
    return "claude"


def hook_event(root, payload, role, engine=None):
    """Adapt native hook fields. Explicit engine and stable IDs are preferred.

    Without a native ID/transcript identity, preserve legacy messages but make no
    global/project dedup promise. Repeated identical human prompts must not vanish.
    """
    if not isinstance(payload, dict):
        return {"status": "ignored", "reason": "invalid payload"}
    engine = hook_engine(payload, engine)
    if engine not in ENGINES:
        raise ValueError("unknown engine")
    transcript = payload.get("transcript_path") or ""
    mid, transcript_text = transcript_message(transcript, role, engine) if transcript else ("", "")
    text = (payload.get("prompt") or payload.get("user_prompt") or "") if role == "user" else (
        payload.get("last_assistant_message") or payload.get("assistant_message") or transcript_text)
    if not isinstance(text, str) or not text.strip():
        return {"status": "ignored", "reason": "no message text"}
    if role == "assistant" and text.lstrip().startswith("{") and '"nodes"' in text[:4000]:
        return {"status": "ignored", "reason": "graph extraction"}
    native_id = payload.get("message_id") or payload.get("event_id") or payload.get("turn_id")
    if not native_id and transcript_text == text.strip():
        native_id = mid
    if not native_id and transcript:
        try:
            stat = Path(transcript).stat()
            native_id = hashlib.sha256(f"{stat.st_size}:{stat.st_mtime_ns}:{text}".encode()).hexdigest()
        except OSError:
            pass
    # No stable event identity: retain legacy capture instead of deduping distinct turns.
    native_id = native_id or f"unidentified:{time.time_ns()}"
    session = payload.get("session_id") or payload.get("thread_id") or (
        "legacy:" + hashlib.sha256(str(transcript or payload.get("cwd") or root).encode()).hexdigest())
    event = dict(payload, engine=engine, session_id=str(session), message_id=str(native_id),
                 event_type="message", role=role, text=text)
    return capture_event(root, event)
