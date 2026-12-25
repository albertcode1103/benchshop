import pytest

from backend.database import get_connection, initialize_database
from backend.user_repository import create_user
from backend.quote_repository import deliver_quote, get_quote, quote_history, save_quote, staff_quote_revision_for
from backend.customer_ownership import claim_customer, transfer_preview, transfer_customer
from backend.customer_profile_repository import create_customer_profile
from backend.staff_customer_routes import customers
from backend.account_errors import AccountError


def test_customer_sources_filter_before_pagination_and_respect_ownership():
    initialize_database()
    owner = create_user("source-owner@example.invalid", None, "a-strong-password", role="sales")
    other = create_user("source-other@example.invalid", None, "a-strong-password", role="sales")
    registered = create_user("source-registered@example.invalid", None, "a-strong-password", display_name="Source registered")
    first = create_customer_profile(created_by=owner["id"], display_name="Source first")
    second = create_customer_profile(created_by=owner["id"], display_name="Source second")
    claimed = create_customer_profile(created_by=owner["id"], display_name="Source then claimed")
    claim_customer(registered["id"], owner["id"], claimed["id"])
    create_customer_profile(created_by=other["id"], display_name="Source private")

    def results(scope, ownership="all", *, viewer=owner, page=1):
        return customers(scope=scope, query="Source", ownership=ownership, page=page, page_size=1, user=viewer)

    page_one = results("created", "unclaimed")
    page_two = results("created", "unclaimed", page=2)
    assert page_one["total"] == page_two["total"] == 2
    assert {page_one["items"][0]["id"], page_two["items"][0]["id"]} == {first["id"], second["id"]}
    assert results("claimed", "claimed")["items"][0]["id"] == claimed["id"]
    assert results("claimed", "unclaimed")["total"] == 0
    assert results("claimed", viewer=other)["total"] == 0
    assert results("all", "claimed")["items"][0]["id"] == registered["id"]
    assert results("all", "unclaimed")["total"] == 0
    assert results("mine")["total"] == 3


def test_transfer_requires_fresh_preview_and_changes_assignee_without_rewriting_creator():
    initialize_database()
    admin = create_user("owner-admin@example.com", None, "a-strong-password", role="admin")["id"]
    first = create_user("owner-first@example.com", None, "a-strong-password", role="sales")["id"]
    second = create_user("owner-second@example.com", None, "a-strong-password", role="sales")["id"]
    customer = create_user("ownership-customer@example.com", None, "a-strong-password", display_name="Customer")["id"]
    claimed = claim_customer(customer, first)
    with pytest.raises(AccountError):
        claim_customer(customer, second)
    stale = transfer_preview(customer, second)
    quote = save_quote(None, first, "Transfer test", [{"name": "A", "price": 1}], 1,
                       customer_profile_id=claimed["profile_id"], recipient_user_id=customer)
    with pytest.raises(AccountError):
        transfer_customer(customer, second, admin, stale["token"])
    preview = transfer_preview(customer, second)
    transfer_customer(customer, second, admin, preview["token"])
    assert get_quote(quote["id"], first) is None
    updated = get_quote(quote["id"], second)
    assert updated["user_id"] == first
    assert updated["assigned_to"] == second
    history = quote_history(quote["id"], first)
    assert history["read_only"] is True
    snapshot_id = history["revisions"][0]["id"]
    assert staff_quote_revision_for(quote["id"], snapshot_id, first)["title"] == "Transfer test"
    later = save_quote(None, second, "Private working draft", [{"name": "B", "price": 1}], 1,
                       quote_id=quote["id"], expected_version=updated["version"],
                       customer_profile_id=updated["customer_profile_id"], recipient_user_id=customer)
    newest = quote_history(later["id"], second)["revisions"][0]["id"]
    assert staff_quote_revision_for(quote["id"], newest, first) is None
    with get_connection() as db:
        assert db.execute("SELECT owner_id FROM customer_claims WHERE customer_user_id=?", (customer,)).fetchone()[0] == second


def test_handoff_does_not_take_quote_explicitly_addressed_to_another_customer():
    initialize_database()
    first = create_user("affiliation-first@example.com", None, "a-strong-password", role="sales")["id"]
    second = create_user("affiliation-second@example.com", None, "a-strong-password", role="sales")["id"]
    source = create_user("affiliation-source@example.com", None, "a-strong-password", display_name="Source")["id"]
    recipient = create_user("affiliation-recipient@example.com", None, "a-strong-password", display_name="Recipient")["id"]
    with get_connection() as db:
        db.execute("""INSERT INTO customer_inquiries (id,inquiry_number,created_by,source_type,item_count,idempotency_key)
            VALUES ('affiliation-inquiry','BTI-20261115-9999',?,'cart',1,'affiliation-key')""", (source,))
    quote = save_quote(None, first, "Different recipient", [{"name": "A", "price": 1}], 1,
                       source_type="inquiry", source_inquiry_id="affiliation-inquiry", recipient_user_id=recipient)
    preview = transfer_preview(source, second)
    assert len(preview["inquiries"]) == 1
    assert preview["quotes"] == []
    assert transfer_preview(recipient, second)["quotes"][0]["id"] == quote["id"]
    with pytest.raises(ValueError, match="Quote recipient/profile mismatch"):
        deliver_quote(quote["id"], first, source, expected_version=quote["version"])
    with get_connection() as db:
        assert db.execute("SELECT COUNT(*) FROM quote_deliveries WHERE quote_id=?", (quote["id"],)).fetchone()[0] == 0


def test_legacy_quote_visible_to_transferred_customer_cannot_be_edited_by_former_owner(tmp_path, monkeypatch):
    from backend import database, database_upgrade

    # This legacy fixture inserts a non-catalog product. Keep it out of shared seed counts.
    monkeypatch.setattr(database, "DATABASE_PATH", tmp_path / "handoff.db")
    monkeypatch.setattr(database_upgrade, "DATABASE_PATH", tmp_path / "handoff.db")
    initialize_database()
    admin = create_user("legacy-handoff-admin@example.com", None, "a-strong-password", role="admin")["id"]
    first = create_user("legacy-handoff-first@example.com", None, "a-strong-password", role="sales")["id"]
    second = create_user("legacy-handoff-second@example.com", None, "a-strong-password", role="sales")["id"]
    customer = create_user("legacy-handoff-customer@example.com", None, "a-strong-password")["id"]
    claim_customer(customer, first)
    with get_connection() as db:
        db.execute("INSERT INTO products (id,name,title_name) VALUES ('legacy-handoff-product','Legacy','Legacy')")
        db.execute("INSERT INTO saved_configs (id,user_id,name,product_id,snapshot_json) VALUES ('legacy-handoff-config',?,'Legacy','legacy-handoff-product','{}')", (first,))
        db.execute("INSERT INTO quotes (id,user_id,config_id,title,items_json) VALUES ('legacy-handoff-quote',?,'legacy-handoff-config','Original','[]')", (first,))
        db.execute("INSERT INTO quote_deliveries (id,quote_id,document_version,recipient_user_id,delivered_by) VALUES ('legacy-handoff-delivery','legacy-handoff-quote',1,?,?)", (customer, first))
    preview = transfer_preview(customer, second)
    transfer_customer(customer, second, admin, preview["token"])
    with pytest.raises(ValueError, match="Quote access denied"):
        save_quote("legacy-handoff-config", first, "Changed legacy quote", [{"name": "New", "price": 1}],
                   1, quote_id="legacy-handoff-quote")
    assert get_quote("legacy-handoff-quote")["title"] == "Original"
