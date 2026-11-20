"""Bind an inquiry receipt to the request that created it."""
from alembic import op
from sqlalchemy import inspect


revision = "20261118_0039"
down_revision = "20261115_0038"
branch_labels = None
depends_on = None


def upgrade():
    columns = {column["name"] for column in inspect(op.get_bind()).get_columns("customer_inquiries")}
    if "request_sha256" not in columns:
        op.execute("ALTER TABLE customer_inquiries ADD COLUMN request_sha256 TEXT")


def downgrade():
    op.execute("ALTER TABLE customer_inquiries DROP COLUMN request_sha256")
