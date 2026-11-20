"""The demonstration catalog must use the public base-option model."""
import json
import os
from pathlib import Path
import subprocess
import sys


def test_seed_builds_single_select_base_groups_in_isolated_database(tmp_path):
    root = Path(__file__).resolve().parents[1]
    env = dict(os.environ, BOTEN_DATABASE_PATH=str(tmp_path / "seed.db"), BOTEN_UPLOAD_DIR=str(tmp_path / "uploads"))
    env["PYTHONPATH"] = str(root / "services" / "api")
    code = """
import json
from backend.seed import seed
from backend.repository import get_public_product_snapshot
seed()
from backend.database import get_connection
with get_connection() as connection:
    connection.execute("UPDATE product_motor_prices SET base_price_cny=1234.56, base_price_usd=234.56 WHERE product_id='cr1016'")
    connection.execute("UPDATE options SET price=77.77, price_usd=11.11 WHERE category_id='voltage'")
    connection.execute("DELETE FROM product_base_options WHERE group_id=(SELECT id FROM product_base_option_groups WHERE product_id='cr1016' AND option_type='power')")
    connection.execute("DELETE FROM product_price_variants WHERE product_id='cr1016'")
    connection.execute("DELETE FROM product_base_options WHERE group_id=(SELECT id FROM product_base_option_groups WHERE product_id='cr1016' AND option_type='motor')")
    connection.execute("UPDATE product_base_option_groups SET id='existing-cr1016-motor' WHERE product_id='cr1016' AND option_type='motor'")
seed()
with get_connection() as connection:
    connection.execute("DELETE FROM product_price_variants WHERE product_id='cr1016'")
seed()
product = get_public_product_snapshot('cr1016', 'zh')
print(json.dumps(product))
"""
    result = subprocess.run([sys.executable, "-c", code], cwd=root, env=env, capture_output=True, text=True, encoding="utf-8")
    assert result.returncode == 0, result.stderr
    product = json.loads(result.stdout.splitlines()[-1])
    groups = {g["type"]: g for g in product["base_option_groups"]}
    assert {"motor", "power"} <= groups.keys()
    assert all(groups[name]["single_select"] and groups[name]["options"] for name in ("motor", "power"))
    assert all(float(o["price_cny"]) == 77.77 and float(o["price_usd"]) == 11.11 for o in groups["power"]["options"])
    assert not {"motor", "voltage"} & {c["id"] for c in product["optional_categories"]}
    assert product["price_variants"]
    assert all(float(v["price_cny"]) == 1234.56 and float(v["price_usd"]) == 234.56 for v in product["price_variants"])
