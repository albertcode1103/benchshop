"""Track staff assignments without rewriting document creators."""
from alembic import op
from sqlalchemy import inspect

revision = "20261115_0037"
down_revision = "20261109_0036"
branch_labels = None
depends_on = None


def upgrade():
    inspector = inspect(op.get_bind())
    if "assigned_to" not in {column["name"] for column in inspector.get_columns("commerce_quotes")}:
        op.execute("ALTER TABLE commerce_quotes ADD COLUMN assigned_to TEXT REFERENCES users(id) ON DELETE SET NULL")
        op.execute("UPDATE commerce_quotes SET assigned_to=user_id")
    op.execute("CREATE INDEX IF NOT EXISTS idx_commerce_quotes_assignee ON commerce_quotes(assigned_to, updated_at)")
    if "archived_at" not in {column["name"] for column in inspector.get_columns("customer_profiles")}:
        op.execute("ALTER TABLE customer_profiles ADD COLUMN archived_at TEXT")
        op.execute("DROP INDEX idx_customer_profiles_owner_account")
        op.execute("""CREATE UNIQUE INDEX idx_customer_profiles_owner_account ON customer_profiles(owner_id, linked_user_id)
            WHERE linked_user_id IS NOT NULL AND archived_at IS NULL""")
    op.execute("""CREATE TABLE IF NOT EXISTS customer_claims (
        customer_user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        owner_id TEXT NOT NULL REFERENCES users(id),
        profile_id TEXT NOT NULL UNIQUE REFERENCES customer_profiles(id),
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_customer_claims_owner ON customer_claims(owner_id)")
    op.execute("""CREATE TABLE IF NOT EXISTS quote_handoffs (
        quote_id TEXT NOT NULL REFERENCES commerce_quotes(id) ON DELETE CASCADE,
        former_assignee TEXT NOT NULL REFERENCES users(id),
        through_revision INTEGER NOT NULL,
        PRIMARY KEY (quote_id, former_assignee)
    )""")


def downgrade():
    raise RuntimeError("Customer ownership cannot be downgraded without losing handoffs")
