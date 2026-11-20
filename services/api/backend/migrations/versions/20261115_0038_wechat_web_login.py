"""Add service-account identity bindings and short-lived OAuth requests."""
from alembic import op
from sqlalchemy import inspect


revision = "20261115_0038"
down_revision = "20261115_0037"
branch_labels = None
depends_on = None


def upgrade():
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("sessions")}
    if "auth_provider" not in columns:
        op.execute("ALTER TABLE sessions ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'password'")
    op.execute("""
        CREATE TABLE IF NOT EXISTS wechat_identities (
            provider TEXT NOT NULL,
            app_id TEXT NOT NULL,
            open_id TEXT NOT NULL,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (provider, app_id, open_id),
            UNIQUE (provider, app_id, user_id)
        )
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS wechat_oauth_flows (
            state_hash TEXT PRIMARY KEY,
            browser_hash TEXT NOT NULL UNIQUE,
            app_id TEXT NOT NULL,
            return_to TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('started', 'exchanging', 'verified')),
            open_id TEXT
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS idx_wechat_oauth_expiry ON wechat_oauth_flows(expires_at)")


def downgrade():
    op.execute("DELETE FROM sessions WHERE auth_provider = 'wechat_web'")
    op.drop_table("wechat_oauth_flows")
    op.drop_table("wechat_identities")
    op.execute("ALTER TABLE sessions DROP COLUMN auth_provider")
