"""Collection must never inherit developer data paths or change them mid-import."""
import os
from pathlib import Path
import subprocess
import sys


def test_pytest_bootstrap_overrides_data_paths_before_backend_import(tmp_path):
    sentinel = tmp_path / "developer.db"
    sentinel.write_bytes(b"do not modify")
    script = """
import os, runpy
from pathlib import Path
bootstrap = runpy.run_path('conftest.py')
from backend import config
assert config.DATABASE_PATH != Path(os.environ['TEST_SENTINEL'])
assert config.UPLOAD_DIR != Path(os.environ['TEST_UPLOAD_SENTINEL'])
from tests import test_backend
assert test_backend.TEST_DATABASE == config.DATABASE_PATH
assert test_backend.TEST_UPLOADS == config.UPLOAD_DIR
assert Path(os.environ['BOTEN_DATABASE_PATH']) == config.DATABASE_PATH
assert not config.DATABASE_PATH.exists()
"""
    result = subprocess.run([sys.executable, "-c", script], cwd=Path(__file__).resolve().parents[1],
                            env=dict(os.environ, BOTEN_DATABASE_PATH=str(sentinel), BOTEN_UPLOAD_DIR=str(tmp_path / "uploads"),
                                     TEST_SENTINEL=str(sentinel), TEST_UPLOAD_SENTINEL=str(tmp_path / "uploads")),
                            capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr
    assert sentinel.read_bytes() == b"do not modify"
    assert not (tmp_path / "uploads").exists()
