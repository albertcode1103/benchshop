"""Transactional quotation receipts and persistent sensitive-operation attempts."""
from alembic import op

revision = '20261018_0034'
down_revision = '20261012_0033'
branch_labels = None
depends_on = None


def upgrade():
    op.execute('''CREATE TABLE IF NOT EXISTS quote_save_requests (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        request_key TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        quote_id TEXT NOT NULL,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(user_id,request_key)
    )''')
    op.execute('''CREATE TABLE IF NOT EXISTS sensitive_reauth (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        failures INTEGER NOT NULL DEFAULT 0 CHECK(failures >= 0),
        locked_until TEXT
    )''')


def downgrade():
    op.drop_table('sensitive_reauth')
    op.drop_table('quote_save_requests')
