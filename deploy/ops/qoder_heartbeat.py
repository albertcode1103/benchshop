"""Export a local receipt with 'export'. Check a private copy with 'check FILE'."""
import argparse
import json
import os
import sqlite3
import time
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

TASK = "62784ae1-af73-4760-ac6b-2639511f744a"
SHANGHAI = timezone(timedelta(hours=8))
HOUR = 3600000


def receipt(db, output):
    rows = db.execute(
        """SELECT run_log_id, status, started_at, finished_at, duration_ms
           FROM scheduled_task_run_logs WHERE task_id = ?
           AND trigger IN ('scheduled', 'missed-recovery')
           AND status IN ('completed', 'failed')
           ORDER BY started_at DESC LIMIT 30""", (TASK,)
    )
    result = dict(task=TASK, success_ms=None, failures=0)
    for run, status, start, end, duration in rows:
        if "latest" not in result:
            result.update(latest=run, status=status, duration_ms=duration)
        if status == "failed":
            result["failures"] += 1
            continue
        day = datetime.fromtimestamp(start / 1000, SHANGHAI).strftime("%Y%m%d")
        file = output / f"ops-0040-{day}" / f"daily-inspection-{day}.md"
        try:
            report = file.read_text(encoding="utf-8-sig")
        except FileNotFoundError:
            continue
        if end and end >= start and TASK in report and run in report and "## 回执" in report:
            result.update(success_ms=end, success_run=run)
            break
    return result


def level(data, now):
    if not isinstance(data, dict) or data.get("task") != TASK:
        return "P1"
    end = data.get("success_ms")
    if type(end) is not int or not 0 < end <= now:
        return "P1"
    if now - end > 50 * HOUR:
        return "P0"
    if (now - end > 26 * HOUR or not data.get("success_run")
            or type(data.get("failures")) is not int or data["failures"] >= 2):
        return "P1"
    if data.get("status") == "failed" and data["failures"] == 1:
        return "WARN"
    if (data.get("status") != "completed" or data.get("latest") != data["success_run"]
            or data["failures"] != 0):
        return "P1"
    return "OK"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("export")
    commands.add_parser("check").add_argument("file", type=Path)
    args = parser.parse_args()
    if args.action == "export":
        path = Path(os.environ["APPDATA"]) / "com.qodercn.app.stable/main.sqlite"
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            print(json.dumps(receipt(db, Path(__file__).resolve().parents[2] / "output")))
        return 0
    try:
        data = json.loads(args.file.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        data = None
    state = level(data, int(time.time() * 1000))
    print(state)
    return {"OK": 0, "WARN": 3, "P1": 1, "P0": 2}[state]


if __name__ == "__main__":
    raise SystemExit(main())
