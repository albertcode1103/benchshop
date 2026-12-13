import sqlite3

from deploy.ops.qoder_heartbeat import HOUR, TASK, level, receipt


def test_limits():
    data = dict(task=TASK, latest="a", success_run="a", success_ms=1,
                failures=0, status="completed")
    assert level(data, 26 * HOUR + 1) == "OK"
    assert level(data, 26 * HOUR + 2) == "P1"
    assert level(data, 50 * HOUR + 1) == "P1"
    assert level(data, 50 * HOUR + 2) == "P0"
    assert level(data, 0) == level(None, 1) == "P1"
    data.update(latest="b", status="failed", failures=1)
    assert level(data, HOUR) == "WARN"
    data.update(failures=2)
    assert level(data, HOUR) == "P1"


def test_completed_requires_matching_report(tmp_path):
    db = sqlite3.connect(":memory:")
    db.execute("""CREATE TABLE scheduled_task_run_logs
               (task_id, trigger, run_log_id, status, started_at, finished_at, duration_ms)""")
    db.execute("INSERT INTO scheduled_task_run_logs VALUES (?, 'scheduled', 'run-123', 'completed', 1, 2, 1)", (TASK,))
    assert level(receipt(db, tmp_path), 3) == "P1"
    report = tmp_path / "ops-0040-19700101/daily-inspection-19700101.md"
    report.parent.mkdir()
    report.write_text(TASK + "\n## 回执\nother", encoding="utf8")
    assert level(receipt(db, tmp_path), 3) == "P1"
    report.write_text(TASK + "\n## 回执\nrun-123", encoding="utf8")
    assert level(receipt(db, tmp_path), 3) == "OK"
    db.close()
