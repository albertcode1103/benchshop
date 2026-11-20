#!/usr/bin/env python3
"""Monthly offline restore drill; never touches a formal or NAS debug volume."""
import argparse
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import selectors
try:
    from . import common as c
except ImportError:
    import common as c


def ensure_image(root, image):
    c.guard_directories(root, ("image-cache", "logs"))
    if subprocess.run(["docker", "image", "inspect", image], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
        return image
    try:
        from .nas import ssh
    except ImportError:
        from nas import ssh
    with c.lock_file(root / "image.lock"):
        directory = root / "image-cache"
        directory.mkdir(mode=0o700, exist_ok=True)
        partial = directory / (image.split(":")[1] + ".partial")
        final = directory / (image.split(":")[1] + ".tar.gz")
        if not final.exists():
            process = subprocess.Popen(ssh(root, "ops-backup-key", "api-image " + image), stdin=subprocess.DEVNULL,
                                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=0)
            selector = selectors.DefaultSelector()
            selector.register(process.stdout, selectors.EVENT_READ)
            start = progress = time.monotonic()
            count = 0
            try:
                with partial.open("wb") as out:
                    os.chmod(partial, 0o600)
                    while selector.get_map():
                        if c.transfer_expired(time.monotonic(), start, progress):
                            raise TimeoutError("Image transfer stalled")
                        for key, _ in selector.select(1):
                            chunk = os.read(key.fileobj.fileno(), 65536)
                            if not chunk:
                                selector.unregister(key.fileobj)
                                continue
                            if shutil.disk_usage(root).free < 5 * 1024**3:
                                raise OSError("Image space reserve")
                            out.write(chunk)
                            count += len(chunk)
                            progress = time.monotonic()
                    if process.wait(timeout=10):
                        raise ValueError("Image export rejected")
                partial.rename(final)
                c.append_log(root, "restore", {"image_downloaded": image, "bytes": count, "seconds": time.monotonic() - start})
            finally:
                selector.close()
                if process.poll() is None:
                    process.kill()
                process.wait()
                process.stdout.close()
        runtime_id = c.image_config_id(final, image)
        if subprocess.run(["docker", "image", "inspect", runtime_id], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
            c.atomic_json(final.with_suffix(".verified.json"), {"image": image, "runtime_image": runtime_id, "sha256": c.sha256(final), "at": c.iso(), "identity": "OCI descriptor/config hash chain"})
            return runtime_id
        import gzip
        loader = subprocess.Popen(["docker", "load"], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            with gzip.open(final, "rb") as source:
                shutil.copyfileobj(source, loader.stdin)
            loader.stdin.close()
            if loader.wait(timeout=120):
                raise ValueError("Image load failed")
        finally:
            if loader.poll() is None:
                loader.kill()
                loader.wait()
        subprocess.run(["docker", "image", "inspect", runtime_id], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
        c.atomic_json(final.with_suffix(".verified.json"), {"image": image, "runtime_image": runtime_id, "sha256": c.sha256(final), "at": c.iso(), "identity": "OCI descriptor/config hash chain"})
        return runtime_id


def _run(root, force=False, directory=None):
    with c.lock_file(root / "drill.lock"):
        month = c.utcnow().astimezone(c.CST).strftime("%Y-%m")
        report = root / "drill-reports" / (month + ".json")
        if report.exists() and c.read_json(report).get("status") == "passed" and not force:
            return {"status": "already_passed", "month": month}
        last = c.read_json(root / "last-success.json")
        if not last or not last.get("verified"):
            raise ValueError("Verified current backup required")
        encrypted_path = last.get("encrypted_archive")
        config = c.read_json(root / "config.json") if (root / "config.json").is_file() else {}
        encrypted_cfg = config.get("encrypted_backup") or {}
        if (root / "require-encrypted-backup").exists() and (not encrypted_cfg.get("enabled") or not encrypted_path):
            raise ValueError("Required encrypted backup configuration or archive missing")
        decrypted = None
        if encrypted_path and encrypted_cfg.get("enabled", True):
            archive = Path(encrypted_path)
            target = Path(encrypted_cfg.get("target") or "")
            if archive.is_symlink() or not archive.is_file() or (target and archive.parent != target):
                raise ValueError("Encrypted backup proof mismatch")
            try:
                from . import encrypted_archive as encrypted
            except ImportError:
                import encrypted_archive as encrypted
            mountpoint, expected_uuid = encrypted_cfg.get("mountpoint"), encrypted_cfg.get("uuid")
            if mountpoint and expected_uuid:
                encrypted.verify_target(target, mountpoint, expected_uuid)
            key_path = root / "backup-recovery.key"
            if not key_path.is_file():
                raise ValueError("Encrypted backup key missing")
            fd, temp_name = tempfile.mkstemp(prefix="drill-", suffix=".tar.gz", dir=str(root))
            os.close(fd)
            os.unlink(temp_name)
            decrypted = Path(temp_name)
            try:
                encrypted.decrypt_file(archive, decrypted, key_path.read_bytes())
                if c.sha256(decrypted) != last["sha256"]:
                    raise ValueError("Encrypted backup proof mismatch")
            except Exception:
                decrypted.unlink(missing_ok=True)
                raise
            archive = decrypted
        else:
            archive = Path(last["archive"])
            if archive.parent != root / "archives" or archive.is_symlink() or c.sha256(archive) != last["sha256"]:
                raise ValueError("Backup proof mismatch")
        start = time.monotonic()
        try:
            if not c.space_ok(shutil.disk_usage(root).free, archive.stat().st_size, last["expanded_bytes"]):
                raise OSError("Insufficient drill space")
            c.extract_safe(archive, directory)
        finally:
            if decrypted is not None:
                decrypted.unlink(missing_ok=True)
        c.verify_restore(directory)
        recovery = c.read_json(directory / "recovery.json")
        api = next(x["image"] for x in recovery["containers"] if x["name"] == "benchshop-production-api-1")
        source_image = api
        api = ensure_image(root, api)
        with sqlite3.connect(directory / "boten.db") as db:
            db.execute("delete from sessions")
            db.commit()
        container = "benchshop-restore-drill-" + str(os.getpid())
        script = '''
import subprocess,time,urllib.request,json,pathlib
from backend.pdf_service import quote_pdf
from urllib.parse import quote
pdf=quote_pdf({'items':[],'quote_number':'BTQ-20261010-9999','customer_name':'RESTORE DRILL','language':'zh','currency':'CNY'})
assert pdf.startswith(b'%PDF-') and len(pdf)>1000
pathlib.Path('/data/restore-test.pdf').write_bytes(pdf)
process=subprocess.Popen(['uvicorn','backend.main:app','--host','127.0.0.1','--port','8001'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    for i in range(45):
        try:
            with urllib.request.urlopen('http://127.0.0.1:8001/api/v1/ready',timeout=2) as r:
                assert json.load(r)['status']=='ready'
            break
        except Exception: time.sleep(1)
    else: raise RuntimeError('Restore ready timeout')
    media=next((p for p in pathlib.Path('/data/uploads/catalog').rglob('*') if p.is_file()),None)
    assert media is not None
    with urllib.request.urlopen('http://127.0.0.1:8001/api/v1/media/'+quote(str(media.relative_to('/data/uploads/catalog'))),timeout=10) as r:
        assert r.status==200 and len(r.read())>0
    print(json.dumps({'ready':True,'media':True,'pdf':True,'pdf_bytes':len(pdf)}))
finally:
    process.terminate(); process.wait(timeout=10)
'''
        try:
            output = subprocess.check_output(["docker", "run", "--rm", "--name", container, "--network", "none",
                                              "--pids-limit", "128", "--memory", "1g", "--cap-drop", "ALL",
                                              "--user", str(os.getuid()) + ":" + str(os.getgid()),
                                              "--security-opt", "no-new-privileges", "--entrypoint", "python",
                                              "-v", str(directory) + ":/data", "-e", "BOTEN_DATABASE_PATH=/data/boten.db",
                                              "-e", "BOTEN_UPLOAD_DIR=/data/uploads/catalog", "-e", "BOTEN_ENV=development",
                                              api, "-c", script], timeout=150, stderr=subprocess.DEVNULL)
            checks = json.loads(output.decode().splitlines()[-1])
            result = {"at": c.iso(), "status": "passed", "backup_id": last["time"], "image": api, "source_image": source_image,
                      "network": "none", "sessions_removed": True, "checks": checks,
                      "duration_seconds": time.monotonic() - start}
            c.atomic_json(report, result)
            c.append_log(root, "restore", result)
            return result
        except Exception as error:
            c.atomic_json(report, {"at": c.iso(), "status": "failed", "error": type(error).__name__, "backup_id": last["time"]})
            c.append_log(root, "restore", {"status": "failed", "error": type(error).__name__})
            raise
        finally:
            subprocess.run(["docker", "rm", "-f", container], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            # Temporary writable drill data is separate from verified archive/restoration evidence.
            if directory.parent == root / "monthly-drills" and not directory.is_symlink():
                shutil.rmtree(directory)


def run(root, force=False):
    c.guard_directories(root, ("monthly-drills", "drill-reports", "image-cache", "archives", "logs"))
    month = c.utcnow().astimezone(c.CST).strftime("%Y-%m")
    directory = root / "monthly-drills" / (month + "-" + c.utcnow().strftime("%Y%m%dT%H%M%S%fZ"))
    try:
        return _run(root, force, directory)
    except BlockingIOError:
        raise
    except Exception as error:
        c.atomic_json(root / "drill-reports" / (month + ".json"), {
            "at": c.iso(), "status": "failed", "error": type(error).__name__})
        c.append_log(root, "restore", {"status": "failed", "error": type(error).__name__})
        raise
    finally:
        if directory.exists() and not directory.is_symlink():
            shutil.rmtree(directory)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", default="/vol1/1000/Docker/benchshop-ecs-backup")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--prepare-image")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        if args.prepare_image:
            ensure_image(Path(args.root).resolve(), args.prepare_image)
            print(json.dumps({"status": "image_ready", "image": args.prepare_image}))
        else:
            print(json.dumps(run(Path(args.root).resolve(), args.force)))
    except BlockingIOError:
        print(json.dumps({"status": "already_running"}))
    except Exception as error:
        print(json.dumps({"status": "failed", "error": type(error).__name__}), file=sys.stderr)
        sys.exit(1)
