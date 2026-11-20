"""Add a stable document code to saved device configurations."""
from alembic import op
from sqlalchemy import inspect

revision = '20261109_0036'
down_revision = '20261109_0035'
branch_labels = None
depends_on = None


def upgrade():
    columns = {column['name'] for column in inspect(op.get_bind()).get_columns('saved_configs')}
    if 'document_code' not in columns:
        op.execute('ALTER TABLE saved_configs ADD COLUMN document_code TEXT')


def downgrade():
    columns = {column['name'] for column in inspect(op.get_bind()).get_columns('saved_configs')}
    if 'document_code' in columns:
        op.execute('ALTER TABLE saved_configs DROP COLUMN document_code')
