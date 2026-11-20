"""Assign customer profiles to their creator and scope account links per owner."""

from alembic import op


revision = "20261012_0033"
down_revision = "20260921_0032"
branch_labels = None
depends_on = None


def _columns(connection, table):
    return {row[1] for row in connection.exec_driver_sql("PRAGMA table_info({})".format(table))}


def _check_private_schema(connection):
    indexes = connection.exec_driver_sql("PRAGMA index_list(customer_profiles)").fetchall()
    scoped = next((row for row in indexes if row[1] == "idx_customer_profiles_owner_account"), None)
    columns = [row[2] for row in connection.exec_driver_sql("PRAGMA index_info(idx_customer_profiles_owner_account)")]
    definition = connection.exec_driver_sql(
        "SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_customer_profiles_owner_account'"
    ).fetchone()
    predicates = ["wherelinked_user_idisnotnull"]
    if "archived_at" in _columns(connection, "customer_profiles"):
        predicates.append("wherelinked_user_idisnotnullandarchived_atisnull")
    predicate_ok = bool(definition and "".join(definition[0].lower().split()).endswith(tuple(predicates)))
    if not scoped or not scoped[2] or not scoped[4] or columns != ["owner_id", "linked_user_id"] or not predicate_ok:
        raise RuntimeError("Unrecognized private customer profile schema")
    for index in indexes:
        if index[2]:
            name = index[1].replace("'", "''")
            keys = [row[2] for row in connection.exec_driver_sql("PRAGMA index_info('{}')".format(name))]
            if keys == ["linked_user_id"]:
                raise RuntimeError("Unrecognized private customer profile schema")


def _assign_profile_owners():
    # SQLite cannot drop the old inline UNIQUE(linked_user_id) constraint.
    # Keep all IDs so quote and revision foreign keys continue to reference
    # the same logical profiles after the table swap.
    with op.get_context().autocommit_block():
        op.execute("PRAGMA foreign_keys = OFF")
    op.execute("""CREATE TABLE customer_profiles_private (
        id TEXT PRIMARY KEY,
        linked_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        display_name TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL REFERENCES users(id),
        updated_by TEXT NOT NULL REFERENCES users(id),
        owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""")
    op.execute("""INSERT INTO customer_profiles_private
        (id,linked_user_id,display_name,email,phone,address,created_by,updated_by,owner_id,version,created_at,updated_at)
        SELECT p.id,p.linked_user_id,p.display_name,p.email,p.phone,p.address,
               p.created_by,p.updated_by,
               (SELECT u.id FROM users u WHERE u.id=p.created_by AND u.deleted_at IS NULL
                  AND u.role IN ('sales','admin')),
               p.version,p.created_at,p.updated_at FROM customer_profiles p""")
    op.execute("DROP TABLE customer_profiles")
    op.execute("ALTER TABLE customer_profiles_private RENAME TO customer_profiles")
    op.execute("CREATE INDEX idx_customer_profiles_lookup ON customer_profiles(display_name,email,phone,updated_at)")
    op.execute("CREATE INDEX idx_customer_profiles_owner ON customer_profiles(owner_id,updated_at)")
    op.execute("CREATE UNIQUE INDEX idx_customer_profiles_owner_account ON customer_profiles(owner_id,linked_user_id) WHERE linked_user_id IS NOT NULL")


def upgrade():
    connection = op.get_bind()
    if "owner_id" in _columns(connection, "customer_profiles"):
        # Old initializers can leave a current schema with an older version row.
        # Never rebuild it or overwrite ownership already assigned after upgrade.
        _check_private_schema(connection)
    else:
        _assign_profile_owners()
    if "customer_mode" not in _columns(connection, "commerce_quotes"):
        op.execute("ALTER TABLE commerce_quotes ADD COLUMN customer_mode TEXT")
    invalid = connection.exec_driver_sql("PRAGMA foreign_key_check").fetchall()
    if invalid:
        raise RuntimeError("Customer profile migration left invalid foreign keys")
    with op.get_context().autocommit_block():
        op.execute("PRAGMA foreign_keys = ON")


def downgrade():
    # A backup is required to undo ownership migration without losing links.
    pass
