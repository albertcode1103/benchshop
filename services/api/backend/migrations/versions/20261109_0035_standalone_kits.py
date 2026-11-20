"""Persist independently purchased device-specific kits."""
from alembic import op
from sqlalchemy import inspect

revision = '20261109_0035'
down_revision = '20261018_0034'
branch_labels = None
depends_on = None


def _replace_item_constraints(include_kits):
    kinds = "'device_config', 'tool', 'accessory'"
    if include_kits:
        kinds += ", 'standalone_kit'"
    for table in ('commerce_share_items', 'customer_inquiry_items'):
        existing = {item['name'] for item in inspect(op.get_bind()).get_check_constraints(table)}
        parent, column = ('commerce_shares', 'share_id') if table == 'commerce_share_items' else ('customer_inquiries', 'inquiry_id')
        fk_name = 'fk_' + table + '_' + column + '_' + parent
        with op.batch_alter_table(table, recreate='always', naming_convention={'fk': 'fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s'}) as batch:
            batch.drop_constraint(fk_name, type_='foreignkey')
            batch.create_foreign_key(fk_name, parent, [column], ['id'], ondelete='CASCADE')
            for old in ('ck_' + table + '_type_old', 'ck_' + table + '_type'):
                if old in existing:
                    batch.drop_constraint(old, type_='check')
            if 'ck_' + table + '_quantity' in existing:
                batch.drop_constraint('ck_' + table + '_quantity', type_='check')
            batch.create_check_constraint('ck_' + table + '_type', 'item_type IN (' + kinds + ')')
            batch.create_check_constraint('ck_' + table + '_quantity', 'quantity > 0')


def upgrade():
    _replace_item_constraints(True)
    op.execute('''CREATE TABLE IF NOT EXISTS saved_kit_items (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
        option_id TEXT REFERENCES options(id) ON DELETE SET NULL,
        quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 999),
        snapshot_json TEXT NOT NULL,
        source_trace_json TEXT NOT NULL DEFAULT '[]',
        version INTEGER NOT NULL DEFAULT 1,
        archived_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )''')
    op.execute('CREATE INDEX IF NOT EXISTS idx_saved_kit_items_user ON saved_kit_items(user_id, archived_at, updated_at)')
    op.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_saved_kit_items_active ON saved_kit_items(user_id, product_id, option_id) WHERE archived_at IS NULL')


def downgrade():
    # Refuse destructive rollback once standalone items exist.
    connection = op.get_bind()
    if connection.exec_driver_sql('SELECT 1 FROM saved_kit_items LIMIT 1').first():
        raise RuntimeError('Standalone kit data exists; restore a verified backup instead')
    for table in ('commerce_share_items', 'customer_inquiry_items'):
        if connection.exec_driver_sql("SELECT 1 FROM " + table + " WHERE item_type='standalone_kit' LIMIT 1").first():
            raise RuntimeError('Standalone kit data exists; restore a verified backup instead')
    op.drop_table('saved_kit_items')
    for table in ('commerce_share_items', 'customer_inquiry_items'):
        with op.batch_alter_table(table, recreate='always') as batch:
            batch.drop_constraint('ck_' + table + '_type', type_='check')
            batch.create_check_constraint('ck_' + table + '_type_old', "item_type IN ('device_config', 'tool', 'accessory')")
