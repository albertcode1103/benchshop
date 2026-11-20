"""Add shared sales customer profiles and durable quote recipient links."""

from alembic import op


revision = "20260921_0032"
down_revision = "20260920_0031"
branch_labels = None
depends_on = None


def _columns(connection, table):
    return {row[1] for row in connection.exec_driver_sql("PRAGMA table_info({})".format(table)).fetchall()}


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS customer_profiles (
        id TEXT PRIMARY KEY,
        linked_user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
        display_name TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL REFERENCES users(id),
        updated_by TEXT NOT NULL REFERENCES users(id),
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_customer_profiles_lookup ON customer_profiles(display_name, email, phone, updated_at)")
    op.execute("""CREATE TABLE IF NOT EXISTS customer_profile_revisions (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL REFERENCES customer_profiles(id) ON DELETE CASCADE,
        revision_number INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL,
        changed_by TEXT NOT NULL REFERENCES users(id),
        event TEXT NOT NULL CHECK (event IN ('created', 'updated')),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(profile_id, revision_number)
    )""")
    op.execute("CREATE INDEX IF NOT EXISTS idx_customer_profile_revisions_profile ON customer_profile_revisions(profile_id, revision_number DESC)")
    connection = op.get_bind()
    quote_columns = _columns(connection, "commerce_quotes")
    if "customer_profile_id" not in quote_columns:
        op.execute("ALTER TABLE commerce_quotes ADD COLUMN customer_profile_id TEXT REFERENCES customer_profiles(id) ON DELETE SET NULL")
    if "recipient_user_id" not in quote_columns:
        op.execute("ALTER TABLE commerce_quotes ADD COLUMN recipient_user_id TEXT REFERENCES users(id) ON DELETE SET NULL")
    op.execute("CREATE INDEX IF NOT EXISTS idx_commerce_quotes_customer_profile ON commerce_quotes(customer_profile_id, updated_at)")
    op.execute("CREATE INDEX IF NOT EXISTS idx_commerce_quotes_recipient ON commerce_quotes(recipient_user_id, updated_at)")


def downgrade():
    # Contact snapshots and recipient bindings are business history; retain them on downgrade.
    pass
