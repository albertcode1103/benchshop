"""Authenticated backup archive checks using synthetic data only."""
import os
import hashlib
import json
import subprocess
import sys
from pathlib import Path
import tempfile
import unittest
from contextlib import nullcontext
from unittest.mock import patch

from deploy.ops import encrypted_archive


class EncryptedArchiveTests(unittest.TestCase):
    def test_round_trip_and_wrong_key_or_tampering_fail_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source"
            encrypted = root / "archive"
            restored = root / "restored"
            source.write_bytes(os.urandom(2 * 1024 * 1024 + 17))
            key = os.urandom(32)
            encrypted_archive.encrypt_file(source, encrypted, key)
            self.assertNotEqual(source.read_bytes(), encrypted.read_bytes())
            encrypted_archive.decrypt_file(encrypted, restored, key)
            self.assertEqual(source.read_bytes(), restored.read_bytes())
            restored.unlink()
            with self.assertRaises(Exception):
                encrypted_archive.decrypt_file(encrypted, restored, os.urandom(32))
            self.assertFalse(restored.exists())
            payload = bytearray(encrypted.read_bytes())
            payload[len(payload) // 2] ^= 1
            encrypted.write_bytes(payload)
            with self.assertRaises(Exception):
                encrypted_archive.decrypt_file(encrypted, restored, key)
            self.assertFalse(restored.exists())

    def test_truncated_ciphertext_and_existing_output_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, encrypted, restored = (root / name for name in ("source", "encrypted", "restored"))
            source.write_bytes(b"synthetic content")
            key = os.urandom(32)
            encrypted_archive.encrypt_file(source, encrypted, key)
            restored.write_bytes(b"existing")
            with self.assertRaises(FileExistsError):
                encrypted_archive.decrypt_file(encrypted, restored, key)
            self.assertEqual(restored.read_bytes(), b"existing")
            restored.unlink()
            encrypted.write_bytes(encrypted.read_bytes()[:-8])
            with self.assertRaises(Exception):
                encrypted_archive.decrypt_file(encrypted, restored, key)
            self.assertFalse(restored.exists())

    @unittest.skipUnless(os.name == "posix", "POSIX directory fsync")
    def test_publish_checks_source_hash_and_preserves_existing_destination(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source"
            target = root / "destination"
            work = root / "private"
            target.mkdir()
            work.mkdir()
            source.write_bytes(os.urandom(1033))
            key = os.urandom(32)
            digest = hashlib.sha256(source.read_bytes()).hexdigest()
            with self.assertRaises(ValueError):
                encrypted_archive.publish_verified(source, target / "backup.enc", key, work, "0" * 64)
            self.assertEqual(list(target.iterdir()), [])
            encrypted_archive.publish_verified(source, target / "backup.enc", key, work, digest)
            previous = (target / "backup.enc").read_bytes()
            with self.assertRaises(FileExistsError):
                encrypted_archive.publish_verified(source, target / "backup.enc", key, work, digest)
            self.assertEqual((target / "backup.enc").read_bytes(), previous)
            self.assertEqual(list(work.iterdir()), [])

    @unittest.skipUnless(os.name == "posix", "POSIX directory fsync")
    def test_publish_rejects_target_replaced_during_publication(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, target, private = root / "source", root / "target", root / "private"
            target.mkdir()
            private.mkdir()
            source.write_bytes(b"synthetic")
            destination = target / "archive.enc"
            original_link = os.link
            def replace_after_link(*args, **kwargs):
                original_link(*args, **kwargs)
                destination.unlink()
                destination.write_bytes(b"forged")
            with patch.object(encrypted_archive.os, "link", side_effect=replace_after_link):
                with self.assertRaises(Exception):
                    encrypted_archive.publish_verified(source, destination, os.urandom(32), private, hashlib.sha256(source.read_bytes()).hexdigest())

    def test_volume_identity_is_required_before_publishing(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            volume = root / "volume"
            target = volume / "backups"
            target.mkdir(parents=True)
            output = json.dumps({"filesystems": [{"target": str(volume), "uuid": "ABC123"}]}).encode()
            with patch.object(encrypted_archive.subprocess, "check_output", return_value=output):
                encrypted_archive.verify_target(target, volume, "ABC123")
                with self.assertRaises(ValueError):
                    encrypted_archive.verify_target(target, volume, "OTHER")
                with self.assertRaises(ValueError):
                    encrypted_archive.verify_target(root, volume, "ABC123")

    @unittest.skipUnless(os.name == "posix", "POSIX ownership and mode checks")
    def test_recovery_command_decrypts_with_key_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, cipher, key_path, restored = (root / name for name in ("source", "cipher", "key", "restored"))
            source.write_bytes(b"synthetic archive")
            key = os.urandom(32)
            key_path.write_bytes(key)
            encrypted_archive.encrypt_file(source, cipher, key)
            subprocess.run([sys.executable, "-m", "deploy.ops.encrypted_archive", "decrypt", str(cipher), str(restored), "--key-file", str(key_path)], check=True)
            self.assertEqual(restored.read_bytes(), source.read_bytes())

    def test_failed_encrypted_publish_does_not_advance_backup_or_acknowledge(self):
        from deploy.ops import nas
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            previous = {"time": "old", "sha256": "old-hash"}
            (root / "last-success.json").write_text(json.dumps(previous))
            (root / "config.json").write_text(json.dumps({"encrypted_backup": {"enabled": True}}))
            def receive(_root, path):
                path.write_bytes(b"synthetic")
                return {"id": "20261109T111507239606Z", "snapshot_at": "stamp", "sha256": "digest", "bytes": 9}, 1
            manifest = {"snapshot_at": "stamp", "revision": "test", "files": [], "referenced_uploads": 0}
            with patch.object(nas.c, "lock_file", return_value=nullcontext()), \
                 patch.object(nas.c, "space_ok", return_value=True), \
                 patch.object(nas, "receive", side_effect=receive), \
                 patch.object(nas.c, "extract_safe"), \
                 patch.object(nas.c, "verify_restore", return_value=manifest), \
                 patch.object(nas, "publish_encrypted_backup", side_effect=OSError("disk unavailable"), create=True), \
                 patch.object(nas, "acknowledge") as ack:
                with self.assertRaises(OSError):
                    nas.backup(root, force=True)
            self.assertEqual(json.loads((root / "last-success.json").read_text()), previous)
            ack.assert_not_called()

    @unittest.skipUnless(os.name == "posix", "POSIX ownership and mode checks")
    def test_successful_backup_publishes_encrypted_copy_before_acknowledgement(self):
        from deploy.ops import nas
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            target = root / "target"
            target.mkdir()
            key = os.urandom(32)
            (root / "backup-recovery.key").write_bytes(key)
            os.chmod(root / "backup-recovery.key", 0o600)
            cfg = {"enabled": True, "target": str(target), "mountpoint": str(root), "uuid": "test"}
            (root / "config.json").write_text(json.dumps({"encrypted_backup": cfg}))
            payload = b"synthetic backup"
            digest = hashlib.sha256(payload).hexdigest()
            def receive(_root, path):
                path.write_bytes(payload)
                return {"id": "20261109T111507239606Z", "snapshot_at": "stamp", "sha256": digest, "bytes": len(payload)}, 1
            manifest = {"snapshot_at": "stamp", "revision": "test", "files": [], "referenced_uploads": 0}
            def ack(_root, result):
                self.assertTrue(Path(result["encrypted_archive"]).is_file())
                result["acknowledged"] = True
                nas.c.atomic_json(root / "last-success.json", result)
                return True
            with patch.object(nas.c, "lock_file", return_value=nullcontext()), \
                 patch.object(nas.c, "space_ok", return_value=True), \
                 patch.object(nas, "receive", side_effect=receive), \
                 patch.object(nas.c, "extract_safe"), \
                 patch.object(nas.c, "verify_restore", return_value=manifest), \
                 patch.object(encrypted_archive, "verify_target"), \
                 patch.object(nas, "acknowledge", side_effect=ack):
                result = nas.backup(root, force=True)
            self.assertEqual(json.loads((root / "last-success.json").read_text())["encrypted_archive"], result["encrypted_archive"])
            encrypted_archive.decrypt_file(result["encrypted_archive"], root / "restored", key)
            self.assertEqual((root / "restored").read_bytes(), payload)

    def test_retention_keeps_local_backup_if_encrypted_volume_is_unavailable(self):
        from deploy.ops import nas
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "archives").mkdir()
            target = root / "target"
            target.mkdir()
            stamp = "20261109T111507239606Z"
            archive = root / "archives" / (stamp + ".tar.gz")
            proof = root / "archives" / (stamp + ".verified.json")
            archive.write_bytes(b"old")
            proof.write_text(json.dumps({"encrypted_archive": str(target / (stamp + ".tar.gz.aesgcm"))}))
            (root / "config.json").write_text(json.dumps({"encrypted_backup": {"enabled": True, "target": str(target), "mountpoint": str(root), "uuid": "test"}}))
            item = {"id": stamp, "archive": str(archive), "proof": str(proof), "restore": str(root / "absent")}
            with patch.object(nas.c, "lock_file", return_value=nullcontext()), \
                 patch.object(nas.c, "retention_preview", return_value={"delete": [item], "unknown": []}), \
                 patch.object(encrypted_archive, "verify_target", side_effect=ValueError("volume missing")):
                with self.assertRaises(ValueError):
                    nas.cleanup(root, apply=True)
            self.assertTrue(archive.exists())
            self.assertTrue(proof.exists())

    def test_retention_requires_authentic_latest_copy_before_removing_expired_pair(self):
        from deploy.ops import nas
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "archives").mkdir()
            target = root / "target"
            target.mkdir()
            old, current = "20261001T111507239606Z", "20261109T111507239606Z"
            archive = root / "archives" / (old + ".tar.gz")
            proof = root / "archives" / (old + ".verified.json")
            cipher = target / (old + ".tar.gz.aesgcm")
            newest = target / (current + ".tar.gz.aesgcm")
            key = os.urandom(32)
            (root / "backup-recovery.key").write_bytes(key)
            source = root / "source"
            source.write_bytes(b"latest synthetic data")
            encrypted_archive.encrypt_file(source, newest, key)
            valid = newest.read_bytes()
            newest.write_bytes(valid[:-1] + bytes([valid[-1] ^ 1]))
            cipher.write_bytes(b"expired ciphertext")
            archive.write_bytes(b"expired")
            proof.write_text(json.dumps({"encrypted_archive": str(cipher)}))
            (root / "last-success.json").write_text(json.dumps({"time": current, "encrypted_archive": str(newest), "sha256": hashlib.sha256(source.read_bytes()).hexdigest()}))
            (root / "config.json").write_text(json.dumps({"encrypted_backup": {"enabled": True, "target": str(target), "mountpoint": str(root), "uuid": "test"}}))
            item = {"id": old, "archive": str(archive), "proof": str(proof), "restore": str(root / "absent")}
            with patch.object(nas.c, "lock_file", return_value=nullcontext()), \
                 patch.object(nas.c, "retention_preview", return_value={"delete": [item], "unknown": []}), \
                 patch.object(encrypted_archive, "verify_target"):
                with self.assertRaises(Exception):
                    nas.cleanup(root, apply=True)
                self.assertTrue(archive.exists())
                self.assertTrue(cipher.exists())
                newest.write_bytes(valid)
                nas.cleanup(root, apply=True)
            self.assertFalse(archive.exists())
            self.assertFalse(cipher.exists())
            self.assertTrue(newest.exists())

    def test_monthly_drill_reads_encrypted_archive_when_configured(self):
        from deploy.ops import drill
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("archives", "monthly-drills", "drill-reports", "logs", "target"):
                (root / name).mkdir()
            stamp = "20261109T111507239606Z"
            data = b"synthetic encrypted drill"
            plain = root / "source"
            plain.write_bytes(data)
            key = os.urandom(32)
            (root / "backup-recovery.key").write_bytes(key)
            cipher = root / "target" / (stamp + ".tar.gz.aesgcm")
            encrypted_archive.encrypt_file(plain, cipher, key)
            record = {"time": stamp, "verified": True, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data), "expanded_bytes": 100,
                      "archive": str(root / "archives" / (stamp + ".tar.gz")), "encrypted_archive": str(cipher)}
            (root / "last-success.json").write_text(json.dumps(record))
            cfg = {"enabled": True, "target": str(root / "target"), "mountpoint": str(root), "uuid": "test"}
            (root / "config.json").write_text(json.dumps({"encrypted_backup": cfg}))
            class Extracted(Exception):
                pass
            def extract(path, _directory):
                self.assertEqual(Path(path).read_bytes(), data)
                raise Extracted()
            with patch.object(drill.c, "lock_file", return_value=nullcontext()), \
                 patch.object(drill.c, "space_ok", return_value=True), \
                 patch.object(drill.c, "extract_safe", side_effect=extract), \
                 patch.object(encrypted_archive, "verify_target"):
                with self.assertRaises(Extracted):
                    drill._run(root, force=True, directory=root / "monthly-drills" / "test")

    def test_monthly_drill_removes_plaintext_when_digest_mismatches(self):
        from deploy.ops import drill
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("archives", "monthly-drills", "drill-reports", "logs", "target"):
                (root / name).mkdir()
            stamp = "20261109T111507239606Z"
            source = root / "source"
            source.write_bytes(b"synthetic")
            key = os.urandom(32)
            (root / "backup-recovery.key").write_bytes(key)
            cipher = root / "target" / (stamp + ".tar.gz.aesgcm")
            encrypted_archive.encrypt_file(source, cipher, key)
            (root / "last-success.json").write_text(json.dumps({"time": stamp, "verified": True, "sha256": "0" * 64, "encrypted_archive": str(cipher)}))
            (root / "config.json").write_text(json.dumps({"encrypted_backup": {"enabled": True, "target": str(root / "target")}}))
            with patch.object(drill.c, "lock_file", return_value=nullcontext()):
                with self.assertRaises(ValueError):
                    drill._run(root, force=True, directory=root / "monthly-drills" / "test")
            assert not list(root.glob("drill-*.tar.gz"))

    def test_monthly_drill_does_not_fallback_when_encryption_is_required(self):
        from deploy.ops import drill
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "require-encrypted-backup").write_text("enabled")
            (root / "last-success.json").write_text(json.dumps({"verified": True, "archive": str(root / "absent")}))
            with patch.object(drill.c, "lock_file", return_value=nullcontext()):
                with self.assertRaisesRegex(ValueError, "encrypted"):
                    drill._run(root, force=True, directory=root / "unused")


if __name__ == "__main__":
    unittest.main()
