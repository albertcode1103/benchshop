"""Read private NAS telemetry and generate the local human-readable summary."""
import argparse
import datetime as dt
import json
from pathlib import Path
import subprocess
import sys

try:
    from . import common as c
except ImportError:
    import common as c

REPO = Path(__file__).resolve().parents[2]
CURSOR = REPO / "output/ecs-monitoring/notification-cursor.json"
REMOTE_READER = '''
import pathlib,json,datetime
root=pathlib.Path('/vol1/1000/Docker/benchshop-ecs-backup')
state=json.loads((root/'monitor-state.json').read_text())
daily=[json.loads(p.read_text()) for p in sorted((root/'daily').glob('*.json'))[-30:]]
events=[]
for p in sorted((root/'logs').glob('*-events.jsonl'))[-30:]:
    events.extend(json.loads(line) for line in p.read_text().splitlines() if line)
print(json.dumps({'state':state,'daily':daily,'events':events}))
'''


def local_date(value):
    return c.parse_time(value).astimezone(c.CST).strftime('%Y-%m-%d')


def refresh():
    previous = c.read_json(CURSOR, {"event_ids": [], "nas_unreachable": False})
    try:
        result = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "albert-nas", "python3 -"],
                                input=REMOTE_READER.encode(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=45, check=True)
        data = json.loads(result.stdout)
    except (subprocess.SubprocessError, ValueError, OSError):
        notice = [] if previous.get("nas_unreachable") else [{"key": "NAS巡检未完成", "severity": "warning", "cause": "NAS访问失败，ECS状态待确认"}]
        c.atomic_json(CURSOR, {**previous, "nas_unreachable": True})
        path = REPO / "ECS-MONITORING.md"
        existing = path.read_text(encoding="utf-8") if path.exists() else "# ECS运行监控\n"
        prefix = "<!-- inspection-state -->"
        existing = existing.split(prefix)[0]
        path.write_text(existing + "\n" + prefix + "\n最近巡检未完成：" + c.iso() + "。NAS不可达，历史观测不能代表当前健康。\n", encoding="utf-8")
        return {"status": "inspection_incomplete", "notices": notice}
    state, daily, events = data["state"], data["daily"], data["events"]
    age = (c.utcnow() - c.parse_time(state["at"])).total_seconds()
    resource = state.get("latest", {}).get("resources", {})
    resource_age = (c.utcnow() - c.parse_time(resource["at"])).total_seconds() if resource else float("inf")
    stale = age > 300 or resource_age > 300
    seen = set(previous.get("event_ids", []))
    notices = [event for event in events if event["id"] not in seen]
    if previous.get("nas_unreachable"):
        notices.append({"key": "NAS巡检恢复", "severity": "ok"})
    if stale and not previous.get("stale"):
        notices.append({"key": "监控数据过期", "severity": "warning"})
    if not stale and previous.get("stale"):
        notices.append({"key": "监控采集恢复", "severity": "ok"})
    latest = state.get("latest", {})
    backup = latest.get("backup", {})
    public = latest.get("public", {})
    active = {k: v for k, v in state.get("events", {}).items() if v.get("severity") != "ok"}
    def percent(key):
        value = resource.get(key)
        return "缺测" if value is None else str(round(value, 2)) + "%"
    lines = ["# ECS运行监控", "", "生成时间（北京时间）：" + c.utcnow().astimezone(c.CST).strftime("%Y-%m-%d %H:%M:%S"),
             "", "采集时间：" + state["at"] + "；状态：" + ("采集失联，当前状态待核实" if stale else "有新鲜采集") + "。",
             "", "目标：benchshop · cn-hangzhou · https://benchshop.boten-diesel.com", "",
             "| 项目 | 最近观测 |", "|---|---|",
             "| CPU（含I/O等待） | " + percent("cpu_pct_including_iowait") + " |",
             "| 内存 | " + percent("memory_pct") + " |",
             "| ECS磁盘 | " + percent("disk_pct") + " |",
             "| HTTPS最近成功 | " + str(public.get("at", "未采集")) + " |",
             "| 证书到期 | " + str(public.get("certificate_expires_at", "未采集")) + " |",
             "| 最新验证备份 | " + str(backup.get("time", "未采集")) + " |",
             "| 备份年龄 | " + str(round(backup.get("age_hours", 0), 2)) + "小时 |" if backup else "| 备份年龄 | 未采集 |",
             "| 恢复演练 | " + str(latest.get("restore_drill", {}).get("status", "未采集")) + " |", "",
             "## 未恢复异常", ""]
    lines.extend(["- " + key + "：" + value["severity"] + "，自 " + value.get("since", "待核实") for key, value in active.items()] or ["当前记录无未恢复异常。"])
    lines += ["", "## 最近30天日摘要", "", "| 日期 | CPU | 内存 | 磁盘 | 备份 |", "|---|---|---|---|---|"]
    for record in daily:
        sample = record.get("latest", {}).get("resources", {})
        lines.append("| " + local_date(record["at"]) + " | " + " | ".join(str(round(sample[k], 2)) + "%" if sample.get(k) is not None else "缺测" for k in ("cpu_pct_including_iowait", "memory_pct", "disk_pct")) + " | " + str(record.get("latest", {}).get("backup", {}).get("time", "缺测")) + " |")
    lines += ["", "## 近期事件", ""]
    lines.extend("- " + event["at"] + " " + event["key"] + " " + event["transition"] + " " + event["severity"] for event in events[-20:])
    lines += ["", "## 运行安排与边界", "", "NAS每分钟采集、每5分钟服务检查、每小时图片抽测；完整备份每72小时，普通归档及运行日志保留30天。最后一份验证备份始终保护。",
              "每日12点Codex巡检仅提醒新异常、升级或恢复；NAS采集独立运行，提醒依赖本机在线。",
              "原始记录：NAS私有备份目录logs/；本文件为摘要，日摘要是检查时点值，不是全天平均或峰值。",
              "私有配置仅保存恢复清单；正式恢复需人工确认。NAS图片测量不代表手机蜂窝验收。", ""]
    (REPO / "ECS-MONITORING.md").write_text("\n".join(lines), encoding="utf-8")
    c.atomic_json(CURSOR, {"event_ids": [event["id"] for event in events], "nas_unreachable": False, "stale": stale, "at": c.iso()})
    return {"status": "stale" if stale else "refreshed", "notices": notices, "active": active}


if __name__ == "__main__":
    print(json.dumps(refresh(), ensure_ascii=False))
