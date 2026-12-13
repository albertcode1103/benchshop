"""Isolated bilingual catalog and independent customer PDF checks for direct quotes."""
import json
import re


def seed_direct_catalog():
    from backend.catalog_refactor_repository import save_product_editor
    from backend.database import get_connection

    with get_connection() as db:
        db.execute("""INSERT INTO products(id,name,name_en,title_name,title_name_en,enabled,version)
                      VALUES ('rq-bench','RQ-24','RQ-24','测试台','Test bench',1,1)""")
        db.executemany("INSERT INTO categories(id,name,name_en,catalog_type) VALUES (?,?,?,?)", [
            ("rq-kits", "喷油套件", "Injector kits", "optional"),
            ("rq-tools", "诊断工具", "Diagnostic tools", "tools"),
            ("rq-accessories", "测试附件", "Test accessories", "accessories"),
        ])
        db.executemany("""INSERT INTO options(id,category_id,code,name,name_en,price,price_usd)
                          VALUES (?,?,?,?,?,?,?)""", [
            ("rq-kit", "rq-kits", "KIT-RQ", "喷油适配器", "Injector adapter", 125, 25),
            ("rq-tool", "rq-tools", "TOOL-RQ", "测试扳手", "Test wrench", 20, 4),
            ("rq-gauge", "rq-tools", "GAUGE-RQ", "测试量规", "Test gauge", 35, 7),
            ("rq-accessory", "rq-accessories", "ACC-RQ", "测试电缆", "Test cable", 15, 3),
        ])
    motor_options = [dict(id=f"rq-motor-{kw}", name_zh=f"{kw} kW", name_en=f"{kw} kW", enabled=True)
                     for kw in (11, 22)]
    save_product_editor(
        "rq-bench", version=1, model="RQ-24", product_name_zh="测试台", product_name_en="Test bench",
        overview_zh="隔离样本", overview_en="Synthetic fixture", enabled=True,
        colors=[dict(id="rq-green", name_zh="绿色", name_en="Green", display_color="#147d3f",
                     is_default=True, enabled=True)],
        groups=[
            dict(id="rq-motors", option_type="motor", options=motor_options),
            dict(id="rq-powers", option_type="power", options=[
                dict(id="rq-power", name_zh="380 V", name_en="380 V", price_cny_minor=3000,
                     price_usd_minor=600, price_confirmed=True, enabled=True)]),
        ],
        variants=[dict(id=f"rq-variant-{kw}", motor_option_id=f"rq-motor-{kw}", channel_option_id=None,
                       price_cny_minor=cny * 100, price_usd_minor=usd * 100, price_confirmed=True, enabled=True)
                  for kw, cny, usd in ((11, 1000, 200), (22, 1600, 320))],
        optional_config_ids=["rq-kit"],
    )


def verify_customer_pdfs(output):
    from pypdf import PdfReader

    report = json.loads((output / "results.json").read_text(encoding="utf-8"))
    checks = []
    for case in report["cases"]:
        for lang in ("zh", "en"):
            filename = f"customer-{case['width']}-{lang}.pdf"
            pages = PdfReader(output / filename).pages
            text = "\n".join(page.extract_text() for page in pages)
            (output / filename.replace(".pdf", ".txt")).write_text(text, encoding="utf-8")
            text = " ".join(text.split())
            device, kits, tools, accessories = {
                "zh": ("设备", "单独选购套件", "维修工具", "设备附件"),
                "en": ("Device", "Test Kits Only", "Service Tools", "Accessories"),
            }[lang]
            headings = [f"{device} 1 - RQ-24", f"{device} 2 - RQ-24", kits, tools, accessories]
            offsets = [text.index(label) for label in headings] + [len(text)]
            assert offsets == sorted(offsets), (filename, headings)
            first, second, independent, tool, accessory = [
                text[start:end] for start, end in zip(offsets, offsets[1:])
            ]
            document_code = case["quoteNumber"].replace("BTQ-", "QUOTA-BOTEN", 1)
            assert document_code in text and "registered@example.invalid" in text, filename
            assert "11 kW" in first and "22 kW" not in first and "22 kW" in second and "11 kW" not in second
            base_name = "设备基础价格" if lang == "zh" else "Device Base Price"
            power_name = "基础供电费用" if lang == "zh" else "Base Power Charge"
            for group, price in ((first, "1,000.00"), (second, "1,600.00")):
                assert f"RQ-24 {base_name} 1 CNY {price} CNY {price}" in group, (filename, group)
                assert f"{power_name} 1 CNY 30.00 CNY 30.00" in group, (filename, group)
            assert "KIT-RQ" not in second and "RQ-24" in independent
            assert text.count("KIT-RQ") == 2
            assert all(text.count(code) == 1 for code in ("TOOL-RQ", "GAUGE-RQ", "ACC-RQ"))
            for section, code, name, qty, unit, amount in [
                (first, "KIT-RQ", ("喷油适配器", "Injector adapter"), 1, 125, 125),
                (independent, "KIT-RQ", ("喷油适配器", "Injector adapter"), 3, 125, 375),
                (tool, "TOOL-RQ", ("测试扳手", "Test wrench"), 2, 20, 40),
                (tool, "GAUGE-RQ", ("测试量规", "Test gauge"), 1, 35, 35),
                (accessory, "ACC-RQ", ("测试电缆", "Test cable"), 1, 15, 15),
            ]:
                pattern = rf"{code}\s+{name[lang == 'en']}\s+{qty}\s+CNY\s+{unit}\.00\s+CNY\s+{amount}\.00"
                assert re.search(pattern, section), (filename, pattern, section)
            assert "CNY 3,250.00" in accessory, (filename, accessory)
            checks.append(dict(file=filename, pages=len(pages), quote=case["quoteNumber"],
                               headings=headings, total_cny=3250, passed=True))
    (output / "pdf-checks.json").write_text(json.dumps(checks, ensure_ascii=False, indent=2), encoding="utf-8")
