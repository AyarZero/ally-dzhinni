"""Run a command without a shell and keep its complete diagnostic log locally."""

import argparse
from collections import deque
from pathlib import Path
from tempfile import gettempdir
import os
import re
import subprocess
import sys
from uuid import uuid4


LOG_DIR = Path(os.environ.get("ALLY_COMMAND_LOG_DIR") or Path(gettempdir()) / "ally-command-output")
CHECK = re.compile(r"(?i)^(?:[#ℹ] (?:tests|suites|pass|fail|cancelled|skipped|todo)\b|Ran \d+ tests?\b|OK$|APK:|SHA256:|package: .*versionName|Verified using v[23] scheme.+true|=+ .*\b(?:passed|failed|errors?|skipped|deselected|warnings?)\b.* in \d.* =+$)")
ISSUE = re.compile(r"(?i)(\b(?:error|failed|failure|warning|traceback|exception)\b|^(?:not ok\b|✖|\s*FAIL\b)|ошибк)")
TEST_FAILURE = re.compile(r"^(?:_{3,} .+ _{3,}|E {2,}\S|(?:FAILED|ERROR) \S+|\s*(?:actual:|expected:|\w+(?:Error|Exception):))")


def log_summary(path, status):
    checks, diagnostics, tail = deque(maxlen=18), deque(maxlen=16), deque(maxlen=12)
    test_details = deque(maxlen=18)
    count = 0
    with path.open(encoding="utf-8", errors="replace") as log:
        for count, line in enumerate(log, 1):
            line = line.rstrip()
            entry = (count, line[:1200])
            tail.append(entry)
            if CHECK.search(line):
                checks.append(entry)
            if not line.startswith(("✔ ", "ok ")) and ISSUE.search(line):
                diagnostics.append(entry)
            if status and TEST_FAILURE.match(line):
                test_details.append(entry)
    main = checks if status == 0 and len(checks) else tail
    rows = {number: line for number, line in [*main, *diagnostics, *test_details]}
    return count, [f"{number}: {rows[number]}" for number in sorted(rows)]


def find_in_logs(identifiers, needle):
    limit = 20 if len(identifiers) == 1 else 5
    found = False
    for identifier in identifiers:
        with (LOG_DIR / (identifier + ".log")).open(encoding="utf-8", errors="replace") as log:
            matches = 0
            for number, line in enumerate(log, 1):
                hit = needle.search(line)
                if not hit:
                    continue
                if matches == limit:
                    print(f"Совпадений больше {limit}. Уточни запрос или выбери журнал отдельно.")
                    break
                if matches == 0 and len(identifiers) > 1:
                    print(f"Журнал {identifier}")
                start = max(0, hit.start() - 120)
                end = start + 320
                excerpt = line[start:end].rstrip()
                print(f"{number}: {'…' if start else ''}{excerpt}{'…' if end < len(line.rstrip()) else ''}")
                matches += 1
                found = True
    if not found:
        print("Совпадений нет.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--read", metavar="ID", action="append")
    parser.add_argument("--lines", nargs=2, type=int, metavar=("FROM", "TO"))
    parser.add_argument("--find", metavar="TEXT", help="буквальный поиск по журналам, указанным через --read")
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    if args.read:
        identifiers = list(dict.fromkeys(args.read))
        if args.command or len(identifiers) > 8 or any(not re.fullmatch(r"[a-f0-9]{32}", item) for item in identifiers):
            parser.error("нужно от 1 до 8 корректных ID вывода")
        first, last = args.lines or (1, 100)
        if first < 1 or last < first or last - first >= 500:
            parser.error("выбери диапазон до 500 строк")
        for identifier in identifiers:
            if not (LOG_DIR / (identifier + ".log")).is_file():
                parser.error(f"журнал {identifier} не найден")
        if args.find is not None:
            if not args.find.strip() or len(args.find) > 160 or args.lines:
                parser.error("--find требует текст до 160 знаков и используется без --lines")
            find_in_logs(identifiers, re.compile(re.escape(args.find), re.IGNORECASE))
            return 0
        if len(identifiers) != 1:
            parser.error("чтение диапазона доступно для одного журнала")
        path = LOG_DIR / (identifiers[0] + ".log")
        with path.open(encoding="utf-8", errors="replace") as log:
            for number, line in enumerate(log, 1):
                if number > last:
                    break
                if number >= first:
                    print(f"{number}: {line.rstrip()}")
        return 0
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not command or args.lines or args.find is not None:
        parser.error("укажи команду после --")
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    identifier = uuid4().hex
    path = LOG_DIR / (identifier + ".log")
    with path.open("xb") as log:
        try:
            status = subprocess.run(command, stdout=log, stderr=subprocess.STDOUT,
                                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).returncode
        except OSError as error:
            log.write(str(error).encode("utf-8"))
            status = 127
    count, rows = log_summary(path, status)
    print(f"Код завершения {status}. Показано {len(rows)} из {count} строк.")
    for row in rows:
        print(row)
    print(f"Оригинал: python act/scripts/komanda_kratko.py --read {identifier} --lines 1 100")
    return status


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    raise SystemExit(main())
