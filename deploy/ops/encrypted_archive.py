"""Streaming authenticated encryption for NAS backup archives."""
import os
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

MAGIC = b"BENCHSHOP-AES256GCM-1\n"
NONCE_BYTES = 12
TAG_BYTES = 16
CHUNK_BYTES = 1024 * 1024


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as source:
        for chunk in iter(lambda: source.read(CHUNK_BYTES), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_target(target, mountpoint, expected_uuid):
    target, mountpoint = Path(target), Path(mountpoint)
    if not target.is_absolute() or not mountpoint.is_absolute() or target.is_symlink():
        raise ValueError("Invalid backup target")
    if target.resolve(strict=True).parent != mountpoint.resolve(strict=True):
        raise ValueError("Backup directory is outside expected volume")
    output = subprocess.check_output(["findmnt", "--json", "--target", str(target), "--output", "TARGET,UUID"], timeout=10)
    rows = json.loads(output)["filesystems"]
    if len(rows) != 1 or rows[0].get("uuid") != expected_uuid or rows[0].get("target") != str(mountpoint):
        raise ValueError("Backup volume identity mismatch")


def _exclusive(path):
    return os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb")


def encrypt_file(source, destination, key):
    if len(key) != 32:
        raise ValueError("AES-256 key required")
    destination = Path(destination)
    nonce = os.urandom(NONCE_BYTES)
    header = MAGIC + nonce
    encryptor = Cipher(algorithms.AES(key), modes.GCM(nonce)).encryptor()
    encryptor.authenticate_additional_data(header)
    created = False
    try:
        with open(source, "rb") as src, _exclusive(destination) as dst:
            created = True
            dst.write(header)
            for chunk in iter(lambda: src.read(CHUNK_BYTES), b""):
                dst.write(encryptor.update(chunk))
            dst.write(encryptor.finalize())
            dst.write(encryptor.tag)
            dst.flush()
            os.fsync(dst.fileno())
    except Exception:
        if created:
            destination.unlink(missing_ok=True)
        raise


def decrypt_file(source, destination, key):
    if len(key) != 32:
        raise ValueError("AES-256 key required")
    destination = Path(destination)
    created = False
    try:
        with open(source, "rb") as src:
            header = src.read(len(MAGIC) + NONCE_BYTES)
            if len(header) != len(MAGIC) + NONCE_BYTES or not header.startswith(MAGIC):
                raise ValueError("Invalid encrypted archive header")
            src.seek(0, os.SEEK_END)
            length = src.tell() - len(header) - TAG_BYTES
            if length < 0:
                raise ValueError("Truncated encrypted archive")
            src.seek(-TAG_BYTES, os.SEEK_END)
            tag = src.read(TAG_BYTES)
            src.seek(len(header))
            decryptor = Cipher(algorithms.AES(key), modes.GCM(header[-NONCE_BYTES:], tag)).decryptor()
            decryptor.authenticate_additional_data(header)
            with _exclusive(destination) as dst:
                created = True
                while length:
                    chunk = src.read(min(length, CHUNK_BYTES))
                    if not chunk:
                        raise ValueError("Truncated encrypted archive")
                    dst.write(decryptor.update(chunk))
                    length -= len(chunk)
                dst.write(decryptor.finalize())
                dst.flush()
                os.fsync(dst.fileno())
    except Exception:
        if created:
            destination.unlink(missing_ok=True)
        raise


def publish_verified(source, destination, key, private_work, expected_sha256):
    destination = Path(destination)
    if sha256(source) != expected_sha256:
        raise ValueError("Source archive hash mismatch")
    with tempfile.TemporaryDirectory(prefix=".encrypted-", dir=destination.parent) as target_tmp:
        candidate = Path(target_tmp) / "archive"
        encrypt_file(source, candidate, key)
        with tempfile.TemporaryDirectory(prefix="decrypt-check-", dir=private_work) as work_tmp:
            restored = Path(work_tmp) / "archive"
            decrypt_file(candidate, restored, key)
            if sha256(restored) != expected_sha256:
                raise ValueError("Encrypted restore hash mismatch")
            identity = candidate.stat()
            encrypted_sha256 = sha256(candidate)
            # A hard link creates the final name atomically without replacing an existing backup.
            os.link(candidate, destination, follow_symlinks=False)
            linked = destination.lstat()
            if destination.is_symlink() or (linked.st_dev, linked.st_ino) != (identity.st_dev, identity.st_ino):
                raise ValueError("Published archive was replaced")
            restored.unlink()
            decrypt_file(destination, restored, key)
            after = destination.lstat()
            if ((after.st_dev, after.st_ino) != (identity.st_dev, identity.st_ino)
                    or sha256(destination) != encrypted_sha256 or sha256(restored) != expected_sha256):
                raise ValueError("Published archive failed verification")
            fd = os.open(destination.parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
            try:
                os.fsync(fd)
            finally:
                os.close(fd)


def main():
    parser = argparse.ArgumentParser(description="Restore an authenticated encrypted BenchShop archive")
    parser.add_argument("action", choices=("decrypt",))
    parser.add_argument("source")
    parser.add_argument("destination")
    parser.add_argument("--key-file", required=True)
    args = parser.parse_args()
    destination = Path(args.destination)
    parent = destination.parent
    info = parent.lstat()
    if parent.is_symlink() or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Restore directory must be private and owned by the current user")
    decrypt_file(args.source, destination, Path(args.key_file).read_bytes())


if __name__ == "__main__":
    main()
