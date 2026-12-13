"""Add independent homepage images to the catalog roots."""

from alembic import op
import sqlalchemy as sa


revision = "20261122_0040"
down_revision = "20261118_0039"
branch_labels = None
depends_on = None


def upgrade():
    columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("categories")}
    if "home_image_path" not in columns:
        op.add_column("categories", sa.Column("home_image_path", sa.Text(), nullable=True))


def downgrade():
    op.drop_column("categories", "home_image_path")
