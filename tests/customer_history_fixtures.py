"""Mixed legacy, sent, archived and transferred records for isolated customer history tests."""
import json

from backend import database
from backend.customer_profile_repository import create_customer_profile
from backend.security import hash_password


def seed_history(password=None):
    password_hash = hash_password(password) if password else None
    with database.get_connection() as db:
        for identity, role in (("owner", "sales"), ("former", "sales"), ("admin", "admin"),
                               ("customer", "customer"), ("other", "customer")):
            db.execute("INSERT INTO users(id,role,email,display_name,password_hash) VALUES (?,?,?,?,?)",
                       (identity, role, identity+"@example.invalid", identity, password_hash))
        profile = create_customer_profile(created_by="owner", display_name="Private customer", _db=db)
        db.execute("INSERT INTO products(id,name,title_name) VALUES ('p','Test','Test')")
        db.execute("INSERT INTO saved_configs(id,user_id,product_id,name,snapshot_json) VALUES ('cfg','customer','p','Legacy share','{}')")
        for index in range(55):
            key = f"{index:02}"
            customer = "other" if index == 54 else "customer"
            assignee = "former" if index == 54 else "owner"
            # All timestamps tie so the identifier is needed for a repeatable page boundary.
            db.execute("""INSERT INTO commerce_quotes(id,user_id,assigned_to,customer_profile_id,title,items_json,
                          updated_at,lifecycle_status,quote_number) VALUES (?,'former',?,?,'Private working draft','[]',
                          '2026-11-01',?,?)""",
                       (key, assignee, profile["id"], "archived" if index == 21 else "sent", "Q"+key))
            quote = {"id":key, "title":"Sent "+key, "quote_number":"Q"+key, "history_event":"sent",
                     "items":[{"kind":"tool","name":"Synthetic","price":7,"quantity":2}], "currency":"CNY"}
            db.execute("""INSERT INTO quote_revisions(id,quote_id,revision_number,snapshot_json,created_by,created_at)
                          VALUES (?,?,1,?,'former','2026-11-01')""", ("rev"+key,key,json.dumps({"quote":quote})))
            db.execute("INSERT INTO quote_handoffs VALUES (?,'former',1)", (key,))
            revision = {"22":None, "23":"rev24"}.get(key, "rev"+key)
            db.execute("""INSERT INTO quote_deliveries(id,quote_id,document_version,recipient_user_id,delivered_by,
                          revision_id,delivered_at) VALUES (?,?,?,?,'former',?,'2026-11-01')""",
                       (key, key, 1 if index == 22 else 2, customer, revision))
            if index <= 30 or index == 54:
                db.execute("""INSERT INTO customer_inquiries(id,inquiry_number,created_by,source_type,item_count,
                              idempotency_key,created_at) VALUES (?,?,?,'cart',1,?,'2026-11-01')""",
                           (key,"I"+key,customer,key))
                if index == 30:
                    db.execute("""INSERT INTO config_shares(id,code,created_by,config_id,created_at,expires_at)
                                  VALUES (?,'C30',?,'cfg','2026-11-01','2030-01-01')""", (key,customer))
                else:
                    db.execute("""INSERT INTO commerce_shares(id,code,created_by,created_at,expires_at)
                                  VALUES (?,?,?,'2026-11-01','2030-01-01')""", (key,"C"+key,customer))
    return profile["id"]
