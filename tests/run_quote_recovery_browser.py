"""Run real Edge quote-recovery tests against disposable loopback-only services.

Usage: python tests/run_quote_recovery_browser.py --output output/quote-browser-run
Add --suite customer for customer selection, private profiles and password lock hints.
Add --suite journey for the synthetic cart-to-delivered-quote flow and PDF checks.
Add --suite matrix for Chinese/English mobile views and mixed multi-page PDFs.
Requires Node, Playwright (via normal resolution or NODE_PATH), and Edge.
"""
import argparse
from contextlib import ExitStack
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parents[1]


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_ready(url, process):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError("Isolated server exited; inspect server logs")
        try:
            with urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except OSError:
            pass
        time.sleep(0.1)
    raise TimeoutError(url)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--suite", choices=("quote", "customer", "customer-history", "journey", "delivery", "matrix", "compat", "catalog", "workbench", "kit", "kit-recovery", "seed-catalog", "direct-quote", "source-removal", "session"), default="quote")
    parser.add_argument("--legacy-web", type=Path, help="Verified 0033 web files, required for compat")
    args = parser.parse_args()
    if args.suite == 'compat' and not args.legacy_web:
        parser.error('--legacy-web is required for compat; never substitute current files')
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    processes = []
    result = 1
    with tempfile.TemporaryDirectory(prefix="benchshop-browser-", ignore_cleanup_errors=True) as temporary, ExitStack() as stack:
        data = Path(temporary)
        # Override inherited shell settings before the first backend import.
        os.environ["BOTEN_DATABASE_PATH"] = str(data / "test.db")
        os.environ["BOTEN_UPLOAD_DIR"] = str(data / "uploads")
        os.environ["BOTEN_ENV"] = "development"
        sys.path.insert(0, str(ROOT / "services/api"))
        from backend.database_upgrade import upgrade_database
        from backend.quote_repository import save_quote
        from backend.user_repository import create_user
        upgrade_database()
        if args.suite == "seed-catalog":
            from backend.seed import seed
            seed()
        password = "IsolatedBrowser123"
        users = {name: create_user(f"browser-{name}@example.invalid", None, password, "sales", "Browser " + name)
                 for name in ("a", "b")}
        if args.suite in ("customer", "journey", "delivery", "matrix", "compat", "catalog", "workbench", "kit", "direct-quote", "source-removal", "session"):
            users["customer"] = create_user("registered@example.invalid", None, password, "customer", "Registered Customer")
        if args.suite in ("direct-quote", "source-removal"):
            from browser_direct_quote_fixtures import seed_direct_catalog
            seed_direct_catalog()
        if args.suite in ("journey", "compat", "catalog", "workbench", "kit"):
            from backend.database import get_connection
            from backend.catalog_cart_repository import save_catalog_item
            users["admin"] = create_user("admin@example.invalid", None, password, "admin", "Synthetic Admin")
            with get_connection() as db:
                db.execute("INSERT INTO categories(id,name,catalog_type) VALUES ('journey-tools','Journey tools','tools')")
                db.execute("INSERT INTO options(id,category_id,code,name,name_en,price) VALUES ('journey-tool','journey-tools','JOURNEY','Journey tool','Journey tool',20)")
                if args.suite in ("catalog", "workbench"):
                    db.execute("INSERT INTO options(id,category_id,code,name,name_en,price) VALUES ('journey-tool-2','journey-tools','JOURNEY-2','Second tool','Second tool',20)")
                    db.execute("INSERT INTO categories(id,name,catalog_type) VALUES ('journey-accessories','Journey accessories','accessories')")
                    db.execute("INSERT INTO options(id,category_id,code,name,name_en,price) VALUES ('journey-accessory','journey-accessories','ACC-1','Accessory','Accessory',20)")
            if args.suite not in ("catalog", "workbench", "kit"):
                save_catalog_item(users["customer"]["id"], "journey-tool", 2)
        if args.suite in ("catalog", "workbench", "kit"):
            from backend.catalog_refactor_repository import save_product_editor
            with get_connection() as db:
                db.execute("INSERT INTO products(id,name,name_en,title_name,title_name_en,enabled,version,translation_status) VALUES ('catalog-device','TEST','TEST','合成设备','Synthetic Device',1,1,'reviewed')")
            save_product_editor('catalog-device', version=1, model='CATALOG TEST', product_name_zh='合成设备', product_name_en='Synthetic Device', overview_zh='测试', overview_en='Test', enabled=True,
                colors=[dict(id='green',name_zh='绿色',name_en='Green',display_color='#147d3f',is_default=True,enabled=True)],
                groups=[dict(id='catalog-motor',option_type='motor',options=[dict(id='catalog-motor-1',name_zh='电机',name_en='Motor',enabled=True)]),dict(id='catalog-power',option_type='power',options=[dict(id='catalog-power-1',name_zh='电源',name_en='Power',price_cny_minor=0,price_usd_minor=0,price_confirmed=True,is_free=True,enabled=True)])],
                variants=[dict(id='catalog-price',motor_option_id='catalog-motor-1',channel_option_id=None,price_cny_minor=100000,price_usd_minor=20000,price_confirmed=True,enabled=True)],optional_config_ids=[])
            if args.suite == 'kit':
                with get_connection() as db:
                    db.execute("INSERT INTO categories(id,name,name_en,catalog_type,enabled) VALUES ('kit-category','测试套件','Test kits','optional',1)")
                    db.execute("INSERT INTO options(id,category_id,code,name,name_en,price,price_usd,enabled) VALUES ('kit-option','kit-category','KIT-1','合成套件','Synthetic kit',125,20,1)")
                    db.execute("INSERT INTO product_options(product_id,option_id,mapping_id,enabled,description_override,description_override_en) VALUES ('catalog-device','kit-option','kit-mapping',1,'必选配件 <必需>','Requires accessory <required>')")
                    db.execute("INSERT INTO options(id,category_id,code,name,name_en,price,price_usd,enabled) VALUES ('kit-pending','kit-category','KIT-PENDING','待定套件','Pending kit',0,0,1)")
                    db.execute("INSERT INTO product_options(product_id,option_id,mapping_id,enabled) VALUES ('catalog-device','kit-pending','kit-pending-mapping',1)")
                    db.execute("INSERT INTO categories(id,name,name_en,catalog_type,enabled) VALUES ('kit-second-category','其他套件','Other kits','optional',1)")
                    db.execute("INSERT INTO options(id,category_id,code,name,name_en,price,price_usd,enabled) VALUES ('kit-second','kit-second-category','KIT-2','其他套件','Other kit',50,8,1)")
                    db.execute("INSERT INTO product_options(product_id,option_id,mapping_id,enabled) VALUES ('catalog-device','kit-second','kit-second-mapping',1)")
        quotes = {}
        seed_names = () if args.suite in ("matrix", "direct-quote", "source-removal") else ("conflict", "committed", "uncommitted", "edited", "inflight", "account")
        if args.suite == "workbench":
            from backend.audit_repository import write_audit
            seed_names = tuple(f"Sample {i}" for i in range(45))
            with get_connection() as db:
                db.execute("UPDATE categories SET parent_id='catalog-tools' WHERE id='journey-tools'")
                db.execute("UPDATE categories SET parent_id='catalog-accessories' WHERE id='journey-accessories'")
                db.execute("UPDATE options SET name='合成工具' WHERE id='journey-tool-2'")
                db.execute("INSERT INTO categories(id,parent_id,name,catalog_type) VALUES ('extras','catalog-optional','选配','optional')")
                db.execute("INSERT INTO options(id,category_id,code,name,name_en) VALUES ('extra','extras','OPTION-1','选配一','Option one')")
                for i in range(41):
                    key = f"workbench-{i:02}"
                    db.execute("INSERT INTO users(id,role,display_name,email) VALUES (?,'customer',?,?)",
                               (key, key, 'long-contact-' * 5 + key + '@example.invalid'))
                    db.execute("""INSERT INTO commerce_shares(id,code,created_by,expires_at,active,created_at)
                                  VALUES (?,?,?,'2099-01-01',1,'2026-01-01')""", (key, str(700000 + i), key))
                    db.execute("""INSERT INTO customer_inquiries(id,inquiry_number,created_by,source_type,status,
                                  idempotency_key,item_count,created_at,updated_at)
                                  VALUES (?,?,?,'cart','new',?,1,'2026-01-01','2026-01-01')""",
                               (key, 'BTI-' + key, key, key))
                for i in range(205):
                    write_audit(users["admin"]["id"], "update", "product", str(i),
                                {"path": f"/api/v1/admin/products/example-long-product-id-{i}/editor", "status": 200}, db=db)
        for name in seed_names:
            seed_item = {"kind": "standalone_kit", "line_id": "test-kit", "source_id": "synthetic-kit", "device_key": "synthetic-device", "device_label": "Synthetic Device", "category_id": "synthetic-category", "category_name": "Synthetic kits", "code": "TEST-KIT", "name": "Synthetic kit", "quantity": 2, "price": 20} if args.suite == 'kit-recovery' else {"kind": "tool", "line_id": "test-tool", "code": "TEST", "name": "Synthetic tool", "quantity": 2, "price": 20}
            quotes[name] = save_quote(None, users["admin" if args.suite == "workbench" else "a"]["id"], "Browser " + name,
                [seed_item],
                40, customer_name="Synthetic customer", customer_email="synthetic@example.invalid", customer_mode="manual")
        if args.suite == "matrix":
            from browser_mixed_fixtures import seed_mixed_quotes
            quotes = seed_mixed_quotes(users, data / "uploads")
        fixture = {"users": users, "quotes": quotes, "password": password, "kit_recovery": args.suite == 'kit-recovery'}
        if args.suite == "source-removal":
            from browser_direct_quote_fixtures import seed_removal_sources
            fixture["sources"], check_sources = seed_removal_sources(users["customer"]["id"])
        if args.suite == "delivery":
            fixture["delivery_only"] = True
        if args.suite == "customer-history":
            from customer_history_fixtures import seed_history
            fixture["history_profile_id"] = seed_history(password)
        fixture_path = data / "fixture.json"
        fixture_path.write_text(json.dumps(fixture), encoding="utf-8")
        api_port, site_port = free_port(), free_port()
        while site_port == api_port:
            site_port = free_port()
        python_path = os.pathsep.join(filter(None, (str(ROOT / "services/api"), os.environ.get("PYTHONPATH"))))
        env = dict(os.environ, PYTHONPATH=python_path,
                   BOTEN_CORS_ORIGINS=f"http://127.0.0.1:{site_port}", BOTEN_E2E_SITE_ORIGIN=f"http://127.0.0.1:{site_port}",
                   BOTEN_E2E_FIXTURE=str(fixture_path), BOTEN_E2E_OUTPUT=str(output),
                   BOTEN_WECHAT_WEB_ENABLED="0", BOTEN_E2E_PYTHON=sys.executable)
        if args.legacy_web:
            env['BOTEN_E2E_LEGACY_WEB'] = str(args.legacy_web.resolve())
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        try:
            for name, command in [
                ("api", [sys.executable, "-m", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", str(api_port)]),
                ("web", [sys.executable, "-m", "deploy.local_dev_server", "--mode", "isolated", "--bind", "127.0.0.1", "--port", str(site_port), "--api-port", str(api_port)]),
            ]:
                log = stack.enter_context((output / (name + ".log")).open("w", encoding="utf-8"))
                processes.append(subprocess.Popen(command, cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT, creationflags=flags))
            wait_ready(f"http://127.0.0.1:{api_port}/api/v1/ready", processes[0])
            wait_ready(f"http://127.0.0.1:{site_port}/admin/", processes[1])
            with (output / "browser.log").open("w", encoding="utf-8") as log:
                script = {"quote": "browser_quote_recovery_real.cjs", "kit-recovery": "browser_quote_recovery_real.cjs", "customer": "browser_customer_security_real.cjs", "customer-history": "browser_customer_history_real.cjs", "journey": "browser_commerce_journey_real.cjs", "delivery": "browser_commerce_journey_real.cjs", "matrix": "browser_mobile_mixed_real.cjs", "compat": "browser_legacy_transition_real.cjs", "catalog": "browser_catalog_real.cjs", "workbench": "browser_workbench_real.cjs", "kit": "browser_standalone_kit_real.cjs", "seed-catalog": "browser_seed_catalog_real.cjs", "source-removal": "browser_source_removal.cjs", "direct-quote": "browser_direct_quote_real.cjs", "session": "browser_session_real.cjs"}[args.suite]
                run = subprocess.run(["node", "tests/" + script], cwd=ROOT, env=env,
                                     stdout=log, stderr=subprocess.STDOUT, timeout=480 if args.suite == "matrix" else 240, creationflags=flags)
            result = run.returncode
            if result == 0 and args.suite == "source-removal":
                result = 1
                check_sources()
                result = 0
            if result == 0 and args.suite == "direct-quote":
                from browser_direct_quote_fixtures import verify_customer_pdfs
                result = 1
                verify_customer_pdfs(output)
                result = 0
            if result == 0 and args.suite == "journey":
                from pypdf import PdfReader
                pdf = PdfReader(output / "customer-delivered-quote.pdf")
                pdf_text = "\n".join(page.extract_text() for page in pdf.pages)
                expected = ["Journey inquiry contact", "registered@example.invalid", "JOURNEY", "125.00", "250.00", "创建时间", "PDF导出时间"]
                result = 1  # A failed PDF assertion must not leave a successful environment report.
                assert len(pdf.pages) == 1
                assert all(value in pdf_text for value in expected), pdf_text
                (output / "pdf-checks.json").write_text(json.dumps({"pages": len(pdf.pages), "expected_text": expected, "passed": True}, ensure_ascii=False, indent=2), encoding="utf-8")
                result = 0
            if result == 0 and args.suite == "matrix":
                from browser_mixed_fixtures import verify_mixed_pdfs
                result = 1
                verify_mixed_pdfs(output, quotes)
                result = 0
        finally:
            for process in reversed(processes):
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=10)
            # Keep only synthetic data for reproducibility, never real account/session data.
            shutil.copy2(data / "test.db", output / "isolated-test.db")
            (output / "environment.json").write_text(json.dumps({
                "isolated": True, "bind": "127.0.0.1", "api_port": api_port, "site_port": site_port,
                "suite": args.suite, "synthetic_users": len(users), "seed_quotes": len(quotes), "services_stopped": all(p.poll() is not None for p in processes),
                "browser_exit_code": result,
            }, indent=2), encoding="utf-8")
        print((output / "browser.log").read_text(encoding="utf-8") if (output / "browser.log").exists() else "Browser did not start")
        print("Evidence:", output)
    return result


if __name__ == "__main__":
    raise SystemExit(main())
