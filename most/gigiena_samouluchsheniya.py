# -*- coding: utf-8 -*-
"""
gigiena_samouluchsheniya.py — гигиена контура самообучения и аудит хуков без LLM.

  python act/scripts/gigiena_samouluchsheniya.py --report
  python act/scripts/gigiena_samouluchsheniya.py --write-json
  python act/scripts/gigiena_samouluchsheniya.py --audit-hooks
  python act/scripts/gigiena_samouluchsheniya.py --week-from 2026-11-28 --week-until 2026-12-05
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from collections import Counter
from datetime import date, datetime, timedelta
from pathlib import Path

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

ROOT = Path(__file__).resolve().parents[2]
UROKI_FILE = ROOT / "memory" / "_meta" / "УРОКИ.md"
OCENKI_DIR = ROOT / "coordination" / "ocenki"
HYGIENE_JSON = OCENKI_DIR / "gigiena-latest.json"

CLAUDE_SETTINGS = ROOT / ".claude" / "settings.json"
CODEX_GLOBAL_HOOKS = Path.home() / ".codex" / "hooks.json"
CODEX_PROJECT_HOOKS = ROOT / ".codex" / "hooks.json"

NO_CHANGE = {
    "нет", "ничего", "ничего не менять", "ничего не меняем", "без изменений",
    "распределение без изменений", "изменений не требуется", "не было, ничего", "ничего менять не требуется",
}
NO_CHANGE_EXPLANATION = re.compile(r"ничего менять не требуется [—–] фикс уже готов.*")
WEEK_CHECKS = {
    "Лишние подсказки о другой области": (r"подсказ|урок", r"нерелевант|бесполез|чуж[а-я]+ тем|не по теме|видеопоздрав"),
    "Гонка при перезапуске моста": (r"перезапуск[а-я]* моста", r"гонк|завис|принудительн|busy"),
    "Повтор ответа в чате": (r"дубл|дважды|повтор", r"ответ[а-я]*|реплик[а-я]*", r"чат|result|перенос|antigravity"),
    "Клавиатура перекрывает чат": (r"клавиатур", r"перекры|закрыва|последн[а-я]* (?:строк|сообщен)|низ чат"),
}


def parse_uroki(path: Path = UROKI_FILE) -> dict:
    """Разобрать memory/_meta/УРОКИ.md: счётчики типов, слабые уроки и возможные дубли."""
    if not path.is_file():
        return {"total": 0, "byType": {}, "weakCount": 0, "weakBySkill": [], "oldestWeak": [], "duplicates": [],
                "principlesCount": 0, "nonStandardTypes": {}}
    rows = []
    seen = {}
    duplicates = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if not re.match(r"^\| \d{4}-", line):
            continue
        cols = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cols) < 6:
            continue
        day, agent, sboy, strazh, tip, gde = cols[:6]
        row = {"date": day, "agent": agent, "sboy": sboy, "strazh": strazh, "tip": tip, "gde": gde}
        rows.append(row)
        sig = (agent.lower(), re.sub(r"\W+", " ", sboy.lower()).strip()[:60])
        if sig[1]:
            if sig in seen:
                duplicates.append({"firstDate": seen[sig], "dupDate": day, "agent": agent, "sboy": sboy[:90]})
            else:
                seen[sig] = day
    by_type = Counter(r["tip"] for r in rows)
    weak = [r for r in rows if r["tip"] == "текст"]
    weak_skills = Counter(r["agent"] for r in weak).most_common(6)
    return {
        "total": len(rows),
        "byType": dict(by_type),
        "principlesCount": by_type.get('принцип', 0),
        "nonStandardTypes": {k: v for k, v in by_type.items() if k not in {'код', 'хук', 'принцип', 'текст'}},
        "weakCount": len(weak),
        "weakBySkill": [{"agent": k, "count": v} for k, v in weak_skills],
        "oldestWeak": [{"date": r["date"], "agent": r["agent"], "sboy": r["sboy"][:120]} for r in weak[:5]],
        "duplicates": duplicates[:10],
    }


VERBS = r"(?:пиши|добавляй|заканчивай|завершай|говори|показывай|предлагай|сверяй|проверяй|используй|сохраняй|спрашивай|уточняй|отвечай|сообщай|указывай|начинай|делай|называй|убирай|убери|исключай|исключи|выводи|прикладывай|фиксируй|держи|выкладывай)"
BOUNDARY = r"(?=$|[\s,!.:])"
DURATION_CUE = re.compile(r"(?:^|[.!?]\s+)((?:(?:и|но)\s+)?(?:(?:запомни|правило)\s*[:,]\s*)?(?:всегда|никогда|впредь|отныне|в дальнейшем|с этого момента|на будущее|по умолчанию|(?:в конце |в )каждого ответа|каждый раз))" + BOUNDARY, re.I)
DIRECTIVE_VERB = re.compile(r"^[\s,!:]*(?:(?:слышишь[,\s]+)?никогда[!,:]?\s+)?(?:не\s+)?" + VERBS + BOUNDARY, re.I)
VERB_START = re.compile(r"(?:^|[.!?]\s+)((?:не\s+)?" + VERBS + BOUNDARY + ")", re.I)
SENTENCE_BODY = r"(?:(?![.!?](?:\s|$))[^\n])"
REVERSE_CUE = re.compile(r"^" + SENTENCE_BODY + r"{0,80}?(?:^|[\s,!:«\"'(])(?:в следующий раз|всегда|никогда|впредь|на будущее|по умолчанию|каждый раз|отныне|в дальнейшем|больше не)" + BOUNDARY, re.I)
RULE_COMMAND = re.compile(r"(?:^|[.!?]\s+)((?:хватит|перестань)\s+(?:каждое\s+(?:своё\s+)?)?(?:сообщение|ответ|раз)\s+" + SENTENCE_BODY + r"+|(?:убери|добавь|запиши|запомни|закрепи)\s+(?:это\s+)?правило(?=$|[^а-яё\w])" + SENTENCE_BODY + r"*)", re.I)


def extract_user_instructions(text):
    fence = None
    lines = []
    for raw in re.split(r"\r?\n", text):
        line = raw.strip()
        delimiter = re.match(r"^(`{3,}|~{3,})", line)
        if delimiter:
            marker = delimiter[0]
            if not fence:
                fence = marker
            elif line == marker and marker[0] == fence[0] and len(marker) >= len(fence):
                fence = None
            continue
        lines.append("" if fence or line.startswith((">", "Ответ на твой вопрос «")) else line)
    source = "\n".join(lines)
    masked = re.sub(r'«[^»]*»|“[^”]*”|"[^"]*"|```[\s\S]*?```|``[\s\S]*?``|`[^`]*`',
                    lambda m: re.sub(r"[^\n]", " ", m[0]), source)
    candidates = []
    for i, line in enumerate(masked.split("\n")):
        def add(start, action_end):
            end = re.search(r"[.!?](?=\s|$)", line[action_end:])
            candidate = " ".join(lines[i][start:action_end + end.start() + 1 if end else None].split())
            if not candidate or candidate.endswith("?"):
                return
            candidates.append((i, start, candidate))
        for match in DURATION_CUE.finditer(line):
            action = DIRECTIVE_VERB.match(line[match.end():])
            if action:
                add(match.start(1), match.end() + action.end())
        for match in VERB_START.finditer(line):
            if REVERSE_CUE.match(line[match.end():]):
                add(match.start(1), match.end())
        for match in RULE_COMMAND.finditer(line):
            add(match.start(1), match.start(1))
    found = {}
    for _, _, text in sorted(candidates):
        found.setdefault(" ".join(text.lower().split()), text)
    return list(found.values())[:3]


def unescape_razbor_text(s):
    return re.sub(r"\\([\\`*\[\]_<>&])", r"\1", s)


def instruction_id(text):
    normalized = " ".join(text.lower().split())
    return hashlib.sha256(("instruction:" + normalized).encode("utf-8")).hexdigest()[:16]


def add_instruction(actionable, seen, clean_text, msg_id, event_id, at, day):
    iid = instruction_id(clean_text)
    occurrence = (iid, msg_id)
    if occurrence in seen:
        return
    seen.add(occurrence)
    previous = actionable.get(iid)
    item = {
        "id": iid, "kind": "instruction", "executor": "пользователь", "taskId": msg_id,
        "at": at, "day": day,
        "note": f"Указание пользователя: «{clean_text[:240]}» → сверить и закрепить в правилах или коде",
        "chronicleSources": {"user": event_id}, "count": (previous["count"] if previous else 0) + 1,
    }
    if previous and datetime.fromisoformat(previous["at"].replace("Z", "+00:00")) > datetime.fromisoformat(at.replace("Z", "+00:00")):
        item = {**previous, "count": item["count"]}
    actionable[iid] = item


def valid_instruction_at(at):
    try:
        return isinstance(at, str) and datetime.fromisoformat(at.replace("Z", "+00:00")).utcoffset() is not None
    except ValueError:
        return False


def scan_chronicle_instructions(events_dir: Path, today_str: str, lookback_days: int = 7):
    actionable, seen = {}, set()
    today = date.fromisoformat(today_str)
    for offset in range(lookback_days - 1, -1, -1):
        day = (today - timedelta(days=offset)).isoformat()
        path = events_dir / f"{day}.jsonl"
        if not path.is_file():
            continue
        for line in path.read_text(encoding="utf-8-sig", errors="replace").splitlines():
            try:
                row = json.loads(line)
            except ValueError:
                continue
            if not isinstance(row, dict) or row.get("role") != "user" or row.get("source") != "dzhinni-chat" or row.get("event_type") != "message.stored":
                continue
            msg_id, event_id, at = row.get("message_id"), row.get("event_id"), row.get("occurred_at")
            if not isinstance(msg_id, str) or not re.fullmatch(r"msg_[a-f0-9]{32}", msg_id) or not isinstance(event_id, str) or not re.fullmatch(r"[a-f0-9]{64}", event_id) or not valid_instruction_at(at) or not isinstance(row.get("text"), str):
                continue
            for text in extract_user_instructions(row["text"]):
                add_instruction(actionable, seen, text, msg_id, event_id, at, datetime.fromisoformat(at.replace("Z", "+00:00")).astimezone().date().isoformat())
    return {"actionableItems": list(actionable.values()), "instructionCount": len(actionable), "_instructionOccurrences": sorted(seen)}


def scan_ocenki(ocenki_dir: Path = OCENKI_DIR, today_str: str | None = None,
                since: str | None = None, until: str | None = None) -> dict:
    """Собрать сводку по razbor-*.md и незакрытым дням *.jsonl."""
    if today_str is None:
        today_str = date.today().isoformat()
    if not ocenki_dir.is_dir():
        return {"latestRazborDay": None, "actionableCount": 0, "instructionCount": 0, "actionableItems": [], "missingRazborDays": [], "razborCount": 0, "_instructionOccurrences": []}
    names = sorted(
        p.name for p in ocenki_dir.iterdir()
        if p.is_file() and (since is None or p.stem.removeprefix("razbor-") >= since)
        and (until is None or p.stem.removeprefix("razbor-") < until)
    )
    razbors = [n[7:17] for n in names if re.match(r"^razbor-\d{4}-\d{2}-\d{2}\.md$", n)]
    jsonls = [n[:10] for n in names if re.match(r"^\d{4}-\d{2}-\d{2}\.jsonl$", n)]
    razbor_set = set(razbors)
    missing = [d for d in jsonls if d < today_str and d not in razbor_set]
    latest_day = razbors[-1] if razbors else None
    actionable = {}
    seen_occurrences = set()
    instruction_occurrences = set()
    for report_day in razbors:
        text = (ocenki_dir / f"razbor-{report_day}.md").read_text(encoding="utf-8", errors="replace")
        section = None
        for line in text.splitlines():
            if line.startswith("## "):
                section = line
                continue
            if section == "## Указания пользователя для сверки":
                match = re.fullmatch(r"- (.+) · `(msg_[a-f0-9]{32})` · запись `([a-f0-9]{64})` · «(.+)»", line)
                if match and valid_instruction_at(match[1]):
                    add_instruction(actionable, instruction_occurrences, unescape_razbor_text(match[4]), match[2], match[3], match[1], report_day)
                continue
            if section not in (None, "## Наблюдения для сверки ведущей"):
                continue
            if not line.startswith("- ") or " · " not in line or "→" not in line:
                continue
            parts = line[2:].split(" · ", 3)
            if len(parts) == 4:
                at, executor, task_id, note = parts
                action = " ".join(note.rsplit("→", 1)[-1].strip().rstrip(".!…").casefold().split())
                if not action or action in NO_CHANGE or NO_CHANGE_EXPLANATION.fullmatch(action):
                    continue
                if not at.startswith(report_day) and not re.match(r"^\d{4}-\d{2}-\d{2}T", at):
                    continue
                key = hashlib.sha256(" ".join(note.lower().split()).encode("utf-8")).hexdigest()[:16]
                occurrence = (key, at, task_id)
                if occurrence in seen_occurrences:
                    continue
                seen_occurrences.add(occurrence)
                previous = actionable.get(key)
                actionable[key] = {
                    "id": key, "executor": executor, "note": note[:350], "taskId": task_id, "at": at,
                    "day": report_day, "count": (previous["count"] if previous else 0) + 1,
                }
    return {
        "latestRazborDay": latest_day,
        "razborCount": len(razbors),
        "missingRazborDays": missing,
        "actionableCount": len(actionable),
        "instructionCount": sum(item.get("kind") == "instruction" for item in actionable.values()),
        "_instructionOccurrences": sorted(instruction_occurrences),
        "actionableItems": sorted(actionable.values(), key=lambda x: (x["day"], x["at"]), reverse=True),
    }


def scan_period(since: str, until: str, ocenki_dir: Path = OCENKI_DIR) -> dict:
    """Показы и заявленное применение за даты [since, until)."""
    hints_by_id = {}
    policy_counts = Counter()
    turns = 0
    for path in sorted(ocenki_dir.glob("????-??-??.jsonl")):
        if not since <= path.stem < until:
            continue
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                continue
            hints = row.get("hints") if isinstance(row, dict) else None
            if not isinstance(hints, dict) or not hints:
                continue
            if isinstance(hints.get("policy"), str):
                policy_counts[hints["policy"]] += 1
            if not (hints.get("lessons") or hints.get("observations")):
                continue
            turns += 1
            reported = hints.get("reported")
            used = {item["id"]: item["deystvie"] for item in (reported or [])}
            for kind in ("lessons", "observations"):
                for hint_id in set(hints.get(kind) or []):
                    item = hints_by_id.setdefault(hint_id, {
                        "id": hint_id, "kind": kind, "shown": 0, "applied": 0,
                        "notReported": 0, "reportedUnused": 0, "evidence": [],
                    })
                    item["shown"] += 1
                    if hint_id in used:
                        item["applied"] += 1
                        item["evidence"].append({
                            "attemptId": row.get("attemptId"), "action": used[hint_id],
                        })
                    elif reported is None:
                        item["notReported"] += 1
                    else:
                        item["reportedUnused"] += 1
    report = scan_ocenki(ocenki_dir, today_str=until, since=since, until=until)
    earlier = {item["id"] for item in scan_ocenki(ocenki_dir, today_str=since, until=since)["actionableItems"]}
    week_candidates = {
        name: [
            item["id"] for item in report["actionableItems"]
            if all(re.search(pattern, item["note"].split("→", 1)[0], re.IGNORECASE) for pattern in patterns)
        ]
        for name, patterns in WEEK_CHECKS.items()
    }
    return {
        "since": since, "until": until, "turnsWithHints": turns,
        "evaluatedByPolicy": dict(policy_counts),
        "hints": sorted(hints_by_id.values(), key=lambda item: (-item["applied"], item["id"])),
        "observations": report["actionableItems"],
        "repeatedObservations": [
            item["id"] for item in report["actionableItems"] if item["count"] > 1 or item["id"] in earlier
        ],
        "recurrenceCandidates": week_candidates,
        "missingRazborDays": report["missingRazborDays"],
    }


def scan_daily(ocenki_dir: Path = OCENKI_DIR, today: date | None = None) -> dict:
    end = today or date.today()
    day = (end - timedelta(days=1)).isoformat()
    log_exists = (ocenki_dir / f"{day}.jsonl").is_file()
    reviewed = (ocenki_dir / f"razbor-{day}.md").is_file()
    report = scan_period(day, end.isoformat(), ocenki_dir)
    repeated = set(report["repeatedObservations"])
    report["observations"].sort(key=lambda item: item["id"] not in repeated)
    report["status"] = "reviewed" if reviewed else "pending" if log_exists else "no-log"
    return report


def _extract_hook_entries(hooks_map: dict, source_name: str) -> list[dict]:
    entries = []
    if not isinstance(hooks_map, dict):
        return entries
    for event, blocks in hooks_map.items():
        if not isinstance(blocks, list):
            continue
        for block in blocks:
            matcher = block.get("matcher", "") if isinstance(block, dict) else ""
            for h in (block.get("hooks") or []) if isinstance(block, dict) else []:
                cmd = (h.get("command") or "").strip() if isinstance(h, dict) else ""
                if not cmd:
                    continue
                sig = _normalize_command(cmd)
                entries.append({"source": source_name, "event": event, "matcher": matcher, "signature": sig, "command": cmd})
    return entries


def _normalize_command(cmd: str) -> str:
    m = re.search(r"([A-Za-z0-9_.-]+\.py)\b[\"']?(?:\s+([a-z0-9_-]+(?:\s+--[a-z0-9_-]+)?))?", cmd.replace("\\", "/"), re.I)
    if not m:
        return cmd.lower()
    script = m.group(1).lower()
    sub = (m.group(2) or "").strip().lower()
    return f"{script} {sub}".strip()


def audit_hooks() -> dict:
    """Проверить дубли в конфигах Claude/Codex и изоляцию ALLY_BRIDGE_HOOKS=1 / DZHINNI_TURN=1."""
    issues = []
    all_entries = []
    for label, path in (
        ("claude", CLAUDE_SETTINGS),
        ("codex_global", CODEX_GLOBAL_HOOKS),
        ("codex_project", CODEX_PROJECT_HOOKS),
    ):
        if not path.is_file():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8-sig"))
        except Exception as exc:
            issues.append(f"Не удалось прочитать {path}: {exc}")
            continue
        all_entries.extend(_extract_hook_entries(data.get("hooks") or {}, label))

    # Проверка дублей внутри Claude и между ~/.codex и .codex
    for group_name, sources in (("claude", {"claude"}), ("codex", {"codex_global", "codex_project"})):
        seen = {}
        for item in all_entries:
            if item["source"] not in sources:
                continue
            key = (item["event"], item["matcher"], item["signature"])
            if key in seen:
                issues.append(f"Дубль хука в {group_name}: {key[0]} -> {key[2]} ({seen[key]} и {item['source']})")
            else:
                seen[key] = item["source"]

    # Проверка parity bridge-owned скриптов под ALLY_BRIDGE_HOOKS=1 & DZHINNI_TURN=1
    smoke_targets = [
        ("act/scripts/claude_hooks.py", ["session-start"], {"session_id": "audit-codex", "model": "gpt-6.1-sol"}),
        ("act/scripts/claude_hooks.py", ["agent-hint"], {"prompt": "ошибка ALLY тест", "session_id": "audit-codex"}),
        ("act/scripts/claude_hooks.py", ["urok-check"], {"prompt": "ALLY вопрос?", "last_assistant_message": "ALLY?", "model": "gpt-6.1-sol"}),
        ("act/scripts/claude_hooks.py", ["vhodyashie-check"], {"model": "gpt-6.1-sol"}),
        ("act/scripts/pamyat_hooks.py", ["hvost"], {"session_id": "audit-codex"}),
        ("act/scripts/pamyat_hooks.py", ["tema"], {"prompt": "видео сведение ALLY", "session_id": "audit-codex"}),
        ("act/scripts/napominaniya.py", ["hook"], {"prompt": "проверка"}),
        ("act/scripts/letopisec.py", ["user-prompt"], {"prompt": "тест"}),
        ("act/scripts/letopisec.py", ["stop"], {"model": "gpt-6.1-sol", "last_assistant_message": "ок"}),
        ("act/scripts/letopisec.py", ["pending", "--nudge"], {}),
    ]
    env = {**os.environ, "ALLY_BRIDGE_HOOKS": "1", "DZHINNI_TURN": "1", "PYTHONUTF8": "1"}
    smoke_results = []
    for rel, args, payload in smoke_targets:
        script = ROOT / rel
        if not script.is_file():
            issues.append(f"Отсутствует скрипт хука: {rel}")
            continue
        try:
            proc = subprocess.run(
                [sys.executable, str(script), *args],
                input=json.dumps(payload, ensure_ascii=False),
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=10,
                env=env,
            )
            out = (proc.stdout or "").strip()
            leaked = bool(out and out != "{}")
            if proc.returncode != 0 or leaked:
                issues.append(f"Утечка/сбой под ALLY_BRIDGE_HOOKS=1: {rel} {' '.join(args)} (rc={proc.returncode}, out={out[:120]})")
            smoke_results.append({"cmd": f"{Path(rel).name} {' '.join(args)}", "rc": proc.returncode, "out": out, "clean": not leaked and proc.returncode == 0})
        except Exception as exc:
            issues.append(f"Таймаут/ошибка запуска {rel} {' '.join(args)}: {exc}")

    return {
        "ok": len(issues) == 0,
        "issues": issues,
        "codexHookCount": sum(1 for e in all_entries if e["source"].startswith("codex")),
        "claudeHookCount": sum(1 for e in all_entries if e["source"] == "claude"),
        "smokeChecks": len(smoke_results),
        "smokeClean": sum(1 for s in smoke_results if s["clean"]),
    }


def attach_chronicle_sources(items, events_dir):
    by_day = {}
    for item in items:
        if item.get("kind") == "instruction":
            continue
        by_day.setdefault(item["day"], {}).setdefault(item["taskId"], []).append(item)
    for day, tasks in by_day.items():
        path = events_dir / (day + ".jsonl")
        try:
            with path.open(encoding="utf-8-sig") as stream:
                for line in stream:
                    try:
                        event = json.loads(line)
                    except ValueError:
                        continue
                    if not isinstance(event, dict) or event.get("event_type") not in ("message", "task.finished"):
                        continue
                    event_id = event.get("event_id")
                    if not isinstance(event_id, str) or not re.fullmatch(r"[a-f0-9]{64}", event_id):
                        continue
                    for item in tasks.get(event.get("task_id"), []):
                        sources = item.setdefault("chronicleSources", {})
                        key = event.get("role") if event["event_type"] == "message" else "outcome"
                        if key in ("user", "assistant", "outcome"):
                            sources[key] = event_id
        except OSError:
            continue


def build_snapshot(ocenki_dir: Path = OCENKI_DIR, lessons: Path = UROKI_FILE,
                   events: Path = ROOT / "pamyat/letopis/_events") -> dict:
    reviews = scan_ocenki(ocenki_dir)
    seen = set(map(tuple, reviews.pop("_instructionOccurrences", [])))
    if events is not None and events.is_dir():
        chronicle = scan_chronicle_instructions(events, today_str=date.today().isoformat())
        by_id = {item["id"]: item for item in reviews["actionableItems"]}
        overlaps = Counter(iid for iid, msg in set(map(tuple, chronicle["_instructionOccurrences"])) & seen)
        for item in chronicle["actionableItems"]:
            previous = by_id.get(item["id"])
            if previous:
                count = previous["count"] + item["count"] - overlaps[item["id"]]
                if datetime.fromisoformat(previous["at"].replace("Z", "+00:00")) > datetime.fromisoformat(item["at"].replace("Z", "+00:00")):
                    item = dict(previous)
                item["count"] = count
            by_id[item["id"]] = item
        reviews["actionableItems"] = sorted(by_id.values(), key=lambda x: (x["day"], x["at"]), reverse=True)
        reviews["actionableCount"] = len(by_id)
        reviews["instructionCount"] = sum(item.get("kind") == "instruction" for item in by_id.values())
        attach_chronicle_sources(reviews["actionableItems"], events)
    return {
        "generatedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        "uroki": parse_uroki(lessons),
        "ocenki": reviews,
        "dailyReview": scan_daily(ocenki_dir),
    }


def print_report(snapshot: dict, audit: dict | None = None) -> None:
    u = snapshot["uroki"]
    o = snapshot["ocenki"]
    print(f"Уроков в УРОКИ.md: {u['total']} (типы: {u['byType']}; слабых 'текст': {u['weakCount']}; принципов: {u['principlesCount']})")
    if u['nonStandardTypes']:
        print('⚠ Нестандартные типы: ' + ', '.join(f'{k}={v}' for k, v in u['nonStandardTypes'].items()))
    if u["weakBySkill"]:
        print("Лидеры по слабым урокам:", ", ".join(f"{x['agent']}={x['count']}" for x in u["weakBySkill"]))
    if u["duplicates"]:
        print(f"Потенциальные дубли уроков: {len(u['duplicates'])}")
    print(f"Разборы ocenki: всего {o['razborCount']}, последний={o['latestRazborDay'] or '—'}, "
          f"незакрытых дней={len(o['missingRazborDays'])}, новых предложений={o['actionableCount']}, указаний пользователя={o.get('instructionCount', 0)}")
    daily = snapshot["dailyReview"]
    statuses = {"reviewed": "разобран", "pending": "ждёт разбора", "no-log": "нет журнала"}
    print(f"Самоулучшение за {daily['since']}: {statuses[daily['status']]}, "
          f"ходов с подсказками: {daily['turnsWithHints']}, повторов: {len(daily['repeatedObservations'])}")
    for item in daily["observations"][:5]:
        print(f"  Сверить {item['id']} · {item['note']}")
    if audit is not None:
        print(f"Аудит хуков: ok={audit['ok']} (claude={audit['claudeHookCount']}, codex={audit['codexHookCount']}, "
              f"изоляция={audit['smokeClean']}/{audit['smokeChecks']})")
        for issue in audit["issues"]:
            print("  !", issue)


def main() -> int:
    parser = argparse.ArgumentParser(description="Гигиена самообучения и аудит хуков")
    parser.add_argument("--report", action="store_true", help="Показать краткий отчёт")
    parser.add_argument("--write-json", action="store_true", help="Сохранить coordination/ocenki/gigiena-latest.json")
    parser.add_argument("--audit-hooks", action="store_true", help="Проверить дубли и ALLY_BRIDGE_HOOKS=1")
    parser.add_argument("--week-from", type=date.fromisoformat, help="Первый день контрольного периода")
    parser.add_argument("--week-until", type=date.fromisoformat, help="Конец периода, не включается")
    parser.add_argument("--client-root", type=Path, help="Дом AllY с локальными журналами клиента")
    args = parser.parse_args()
    client = args.client_root.resolve() if args.client_root else None
    ocenki_dir = client / ".ally-data" / "ocenki" if client else OCENKI_DIR
    if client and args.audit_hooks:
        parser.error("Аудит конфигураций хуков поддерживается в рабочем репозитории")

    if args.week_from or args.week_until:
        if not (args.week_from and args.week_until and args.week_from < args.week_until):
            parser.error("Укажи обе даты по возрастанию")
        since, until = args.week_from.isoformat(), args.week_until.isoformat()
        week = scan_period(since, until, ocenki_dir)
        if args.write_json:
            ocenki_dir.mkdir(parents=True, exist_ok=True)
            path = ocenki_dir / f"gigiena-week-{until}.json"
            tmp = path.with_suffix(".tmp")
            tmp.write_text(json.dumps(week, ensure_ascii=False, indent=2), encoding="utf-8")
            tmp.replace(path)
        else:
            print(json.dumps(week, ensure_ascii=False, indent=2))
        return 0

    snapshot = build_snapshot(ocenki_dir, client / "pamyat/uroki.md", client / ".ally-data/chronicle/_events") if client else build_snapshot()
    audit = audit_hooks() if args.audit_hooks else None
    if args.write_json:
        ocenki_dir.mkdir(parents=True, exist_ok=True)
        out_data = {**snapshot, **({"hookAudit": {k: v for k, v in audit.items() if k != "issues"}} if audit else {})}
        target = ocenki_dir / HYGIENE_JSON.name
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps(out_data, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(target)
    if args.report or args.audit_hooks or not args.write_json:
        print_report(snapshot, audit)
    if audit and not audit["ok"]:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
