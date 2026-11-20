"""Persist cross-client cart request results atomically with cart writes."""
from alembic import op

revision = "20260920_0031"
down_revision = "20260911_0030"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""CREATE TABLE IF NOT EXISTS cart_requests (
        user_id TEXT NOT NULL REFERENCES users(id),
        request_key TEXT NOT NULL,
        operation TEXT NOT NULL,
        payload TEXT NOT NULL,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(user_id, request_key)
    )""")


def downgrade():
    op.drop_table("cart_requests")
