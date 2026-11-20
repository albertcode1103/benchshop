"""Bootstrap imports and disposable data paths before pytest collects modules."""
import os
import sys
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parent
API_ROOT = ROOT / "services" / "api"

# Config captures these values at import time. Set them before any test can
# import the backend, even when a developer's shell points at a real database.
_TEST_DATA = tempfile.TemporaryDirectory(prefix="benchshop-pytest-", ignore_cleanup_errors=True)
os.environ["BOTEN_TEST_DATA_ROOT"] = _TEST_DATA.name
os.environ["BOTEN_DATABASE_PATH"] = str(Path(_TEST_DATA.name) / "test.db")
os.environ["BOTEN_UPLOAD_DIR"] = str(Path(_TEST_DATA.name) / "uploads")

if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

_existing = os.environ.get("PYTHONPATH", "")
os.environ["PYTHONPATH"] = str(API_ROOT) + (os.pathsep + _existing if _existing else "")
