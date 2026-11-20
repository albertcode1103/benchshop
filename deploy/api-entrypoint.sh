#!/bin/sh
set -eu

python -m backend.database_upgrade --require-existing
mkdir -p "$BOTEN_UPLOAD_DIR"
exec uvicorn backend.main:app --host 0.0.0.0 --port 8001 --proxy-headers --forwarded-allow-ips="*"
