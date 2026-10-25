"""Make the monorepo backend package importable from the repository root."""
import os
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent
API_ROOT = ROOT / "services" / "api"

if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

_existing = os.environ.get("PYTHONPATH", "")
os.environ["PYTHONPATH"] = str(API_ROOT) + (os.pathsep + _existing if _existing else "")
