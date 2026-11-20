"""Request receipts live in the same transaction as their business write."""
import json

from .account_errors import AccountError


def replay(db, user_id, key, operation, payload):
    if not key:
        return None
    row = db.execute("SELECT * FROM cart_requests WHERE user_id=? AND request_key=?", (user_id, key)).fetchone()
    if row is None:
        return None
    if row["operation"] != operation or row["payload"] != json.dumps(payload, sort_keys=True, ensure_ascii=False):
        raise AccountError("CATALOG_CART_VERSION_CONFLICT", field="idempotency_key", status_code=409)
    return json.loads(row["result_json"])


def remember(db, user_id, key, operation, payload, result):
    if key:
        db.execute("INSERT INTO cart_requests(user_id,request_key,operation,payload,result_json) VALUES(?,?,?,?,?)",
                   (user_id, key, operation, json.dumps(payload, sort_keys=True, ensure_ascii=False), json.dumps(result, ensure_ascii=False)))
