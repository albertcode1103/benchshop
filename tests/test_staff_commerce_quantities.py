import json

from backend.commerce_repository import get_any_share, search_all_shares
from backend.database import get_connection
from backend.inquiry_repository import get_staff_inquiry, list_staff_inquiries
from backend.seed import seed


def test_staff_lists_and_snapshots_use_the_same_valid_items():
    seed()
    entries = [
        ("device_config", "HiddenZero", 0), ("device_config", "ShownDevice", 1),
        ("tool", "ShownTool", 2), ("tool", "HiddenFraction", 1.5),
        ("accessory", "HiddenText", "invalid"), ("standalone_kit", "ShownKitModel", 3),
        ("standalone_kit", "HiddenKitModel", -1),
    ]
    with get_connection() as db:
        db.execute("INSERT INTO users(id,role,email) VALUES ('quantity-fixture','customer','quantity@example.invalid')")
        db.execute("""INSERT INTO commerce_shares(id,code,created_by,expires_at,item_count,product_summary)
                      VALUES ('qty-share','900421','quantity-fixture','2099-01-01',7,'HiddenZero, ShownDevice, ShownKitModel, HiddenKitModel')""")
        db.execute("""INSERT INTO customer_inquiries(id,inquiry_number,created_by,source_type,item_count,idempotency_key)
                      VALUES ('qty-inquiry','BTI-QUANTITY','quantity-fixture','cart',7,'qty')""")
        # Only this disposable connection admits historical zero/negative rows.
        db.execute("PRAGMA ignore_check_constraints=ON")
        for index, (kind, name, quantity) in enumerate(entries):
            snapshot = {"product": {"name":name}, "product_model":name, "name":name}
            values = (name, kind, index, quantity, name, json.dumps({"zh":snapshot}))
            db.execute("""INSERT INTO commerce_share_items(id,share_id,item_type,sort_order,quantity,display_name,snapshot_json)
                          VALUES (?,'qty-share',?,?,?,?,?)""", values)
            db.execute("""INSERT INTO customer_inquiry_items(id,inquiry_id,item_type,sort_order,quantity,display_name,snapshot_json)
                          VALUES (?,'qty-inquiry',?,?,?,?,?)""", values)

    share = search_all_shares(query="900421")["items"][0]
    assert (share["item_count"], share["device_count"], share["kit_quantity"],
            share["tool_quantity"], share["accessory_quantity"]) == (3, 1, 3, 2, 0)
    assert [s.strip() for s in share["product_summary"].split(",")] == ["ShownDevice", "ShownKitModel"]
    assert not search_all_shares(product_id="HiddenZero")["items"]
    assert get_any_share("900421", increment_view=False)["product_summary"] == share["product_summary"]
    inquiry = list_staff_inquiries("staff", "admin", query="BTI-QUANTITY")["items"][0]
    assert (inquiry["item_count"], inquiry["manual_item_count"]) == (3, 3)
    assert inquiry["product_models"] == ["ShownDevice", "ShownKitModel"]
    assert {s["item_type"]:(s["item_count"], s["quantity"]) for s in inquiry["item_summary"]} == {
        "device_config":(1, 1), "standalone_kit":(1, 3), "tool":(1, 2),
    }
    for detail in (get_any_share("900421", increment_view=False), get_staff_inquiry("qty-inquiry", "staff", "admin")):
        assert detail["item_count"] == 3
        assert [row["display_name"] for row in detail["items"]] == ["ShownDevice", "ShownTool", "ShownKitModel"]

    with get_connection() as db:
        db.execute("PRAGMA ignore_check_constraints=ON")
        db.execute("UPDATE commerce_share_items SET quantity=0 WHERE share_id='qty-share'")
        db.execute("UPDATE customer_inquiry_items SET quantity=0 WHERE inquiry_id='qty-inquiry'")
    share = search_all_shares(query="900421")["items"][0]
    inquiry = list_staff_inquiries("staff", "admin", query="BTI-QUANTITY")["items"][0]
    assert not share["product_summary"] and share["item_count"] == 0
    assert not inquiry["item_summary"] and inquiry["item_count"] == 0
    assert get_any_share("900421", increment_view=False)["items"] == []
    assert get_staff_inquiry("qty-inquiry", "staff", "admin")["items"] == []
