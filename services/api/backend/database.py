import sqlite3
from contextlib import contextmanager
from typing import Iterator

from .config import DATABASE_PATH


SCHEMA = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_en TEXT NOT NULL DEFAULT '',
    title_name TEXT NOT NULL,
    title_name_en TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    description_en TEXT NOT NULL DEFAULT '',
    base_price INTEGER NOT NULL DEFAULT 0,
    price_usd INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    translation_status TEXT NOT NULL DEFAULT 'reviewed',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS product_colors (
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    label TEXT NOT NULL,
    label_en TEXT NOT NULL DEFAULT '',
    image_path TEXT,
    display_color TEXT NOT NULL DEFAULT '#374151',
    image_width INTEGER,
    image_height INTEGER,
    is_default INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    version INTEGER NOT NULL DEFAULT 1,
    translation_status TEXT NOT NULL DEFAULT 'reviewed',
    PRIMARY KEY (product_id, code)
);

CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_en TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    description_en TEXT NOT NULL DEFAULT '',
    multiple INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    parent_id TEXT,
    catalog_type TEXT NOT NULL DEFAULT 'optional',
    enabled INTEGER NOT NULL DEFAULT 1,
    version INTEGER NOT NULL DEFAULT 1,
    translation_status TEXT NOT NULL DEFAULT 'reviewed'
);

CREATE TABLE IF NOT EXISTS options (
    id TEXT PRIMARY KEY,
    category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    name_en TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    description_en TEXT NOT NULL DEFAULT '',
    image_path TEXT,
    image_width INTEGER,
    image_height INTEGER,
    notes TEXT NOT NULL DEFAULT '',
    note_en TEXT NOT NULL DEFAULT '',
    price INTEGER NOT NULL DEFAULT 0,
    price_usd INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    translation_status TEXT NOT NULL DEFAULT 'reviewed'
);

CREATE TABLE IF NOT EXISTS product_options (
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    option_id TEXT NOT NULL REFERENCES options(id) ON DELETE CASCADE,
    mapping_id TEXT NOT NULL UNIQUE,
    description_override TEXT,
    description_override_en TEXT,
    image_override TEXT,
    price_override INTEGER,
    enabled INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (product_id, option_id)
);

CREATE INDEX IF NOT EXISTS idx_options_category ON options(category_id);
CREATE INDEX IF NOT EXISTS idx_product_options_product ON product_options(product_id);

CREATE TABLE IF NOT EXISTS product_motor_prices (
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    motor_option_id TEXT NOT NULL REFERENCES options(id) ON DELETE CASCADE,
    base_price_cny INTEGER NOT NULL DEFAULT 0,
    base_price_usd INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (product_id, motor_option_id)
);

CREATE INDEX IF NOT EXISTS idx_product_motor_prices_product ON product_motor_prices(product_id);

CREATE TABLE IF NOT EXISTS product_base_option_groups (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    option_type TEXT NOT NULL CHECK (option_type IN ('motor', 'power', 'channel')),
    required INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0, 1)),
    single_select INTEGER NOT NULL DEFAULT 1 CHECK (single_select = 1),
    sort_order INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(product_id, option_type)
);

CREATE TABLE IF NOT EXISTS product_base_options (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES product_base_option_groups(id) ON DELETE CASCADE,
    name_zh TEXT NOT NULL,
    name_en TEXT NOT NULL DEFAULT '',
    price_cny_minor INTEGER NOT NULL DEFAULT 0 CHECK (price_cny_minor >= 0),
    price_usd_minor INTEGER NOT NULL DEFAULT 0 CHECK (price_usd_minor >= 0),
    price_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (price_confirmed IN (0, 1)),
    is_free INTEGER NOT NULL DEFAULT 0 CHECK (is_free IN (0, 1)),
    sort_order INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    version INTEGER NOT NULL DEFAULT 1,
    translation_status TEXT NOT NULL DEFAULT 'machine_draft',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (is_free = 0 OR (price_cny_minor = 0 AND price_usd_minor = 0))
);

CREATE TABLE IF NOT EXISTS product_price_variants (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    motor_option_id TEXT REFERENCES product_base_options(id) ON DELETE RESTRICT,
    channel_option_id TEXT REFERENCES product_base_options(id) ON DELETE RESTRICT,
    price_cny_minor INTEGER NOT NULL DEFAULT 0 CHECK (price_cny_minor >= 0),
    price_usd_minor INTEGER NOT NULL DEFAULT 0 CHECK (price_usd_minor >= 0),
    price_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (price_confirmed IN (0, 1)),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (motor_option_id IS NOT NULL OR channel_option_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_product_price_variants_combo
ON product_price_variants(product_id, COALESCE(motor_option_id, ''), COALESCE(channel_option_id, ''));
CREATE INDEX IF NOT EXISTS idx_base_option_groups_product ON product_base_option_groups(product_id, option_type);
CREATE INDEX IF NOT EXISTS idx_base_options_group ON product_base_options(group_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_price_variants_product ON product_price_variants(product_id);

CREATE TABLE IF NOT EXISTS product_specifications (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    label TEXT NOT NULL DEFAULT '',
    label_en TEXT NOT NULL DEFAULT '',
    value TEXT NOT NULL DEFAULT '',
    value_en TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_product_specifications_product ON product_specifications(product_id, sort_order);

CREATE TABLE IF NOT EXISTS product_images (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    image_path TEXT NOT NULL,
    image_width INTEGER,
    image_height INTEGER,
    alt_zh TEXT NOT NULL DEFAULT '',
    alt_en TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images(product_id, sort_order);

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE,
    phone TEXT UNIQUE,
    phone_country TEXT,
    password_hash TEXT,
    role TEXT NOT NULL CHECK (role IN ('guest', 'customer', 'sales', 'admin')),
    display_name TEXT NOT NULL DEFAULT '',
    gender TEXT NOT NULL DEFAULT '' CHECK (gender IN ('', 'male', 'female', 'other')),
    birth_date TEXT,
    signature TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    deleted_by TEXT,
    delete_reason TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (role = 'guest' OR email IS NOT NULL OR phone IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS saved_configs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    product_id TEXT NOT NULL REFERENCES products(id),
    snapshot_json TEXT NOT NULL,
    source_trace_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'shared', 'quoted', 'closed')),
    version INTEGER NOT NULL DEFAULT 1,
    archived_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS config_shares (
    id TEXT PRIMARY KEY,
    config_id TEXT NOT NULL REFERENCES saved_configs(id) ON DELETE CASCADE,
    code TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL REFERENCES users(id),
    expires_at TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'zh',
    customer_name TEXT NOT NULL DEFAULT '',
    customer_email TEXT NOT NULL DEFAULT '',
    customer_phone TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    item_count INTEGER NOT NULL DEFAULT 1,
    view_count INTEGER NOT NULL DEFAULT 0,
    last_viewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_saved_configs_user ON saved_configs(user_id);
CREATE INDEX IF NOT EXISTS idx_config_shares_config ON config_shares(config_id);
CREATE INDEX IF NOT EXISTS idx_config_shares_expiry ON config_shares(expires_at);

CREATE TABLE IF NOT EXISTS config_share_items (
    id TEXT PRIMARY KEY,
    share_id TEXT NOT NULL REFERENCES config_shares(id) ON DELETE CASCADE,
    config_id TEXT REFERENCES saved_configs(id) ON DELETE SET NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    item_type TEXT NOT NULL DEFAULT 'device_config',
    source_id TEXT,
    display_name TEXT NOT NULL DEFAULT '',
    snapshot_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_config_share_items_share ON config_share_items(share_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_saved_configs_active_user ON saved_configs(user_id, archived_at, updated_at);

CREATE TABLE IF NOT EXISTS saved_catalog_items (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    option_id TEXT REFERENCES options(id) ON DELETE SET NULL,
    catalog_type TEXT NOT NULL CHECK (catalog_type IN ('tools', 'accessories')),
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
    snapshot_json TEXT NOT NULL,
    source_trace_json TEXT NOT NULL DEFAULT '[]',
    version INTEGER NOT NULL DEFAULT 1,
    archived_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_saved_catalog_items_user ON saved_catalog_items(user_id, archived_at, updated_at);

CREATE TABLE IF NOT EXISTS commerce_shares (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL REFERENCES users(id),
    expires_at TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'zh',
    customer_name TEXT NOT NULL DEFAULT '',
    customer_email TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    item_count INTEGER NOT NULL DEFAULT 1,
    product_summary TEXT NOT NULL DEFAULT '',
    primary_config_id TEXT REFERENCES saved_configs(id) ON DELETE SET NULL,
    view_count INTEGER NOT NULL DEFAULT 0,
    last_viewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS commerce_share_items (
    id TEXT PRIMARY KEY,
    share_id TEXT NOT NULL REFERENCES commerce_shares(id) ON DELETE CASCADE,
    item_type TEXT NOT NULL CHECK (item_type IN ('device_config', 'tool', 'accessory')),
    source_id TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
    display_name TEXT NOT NULL DEFAULT '',
    snapshot_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS commerce_quotes (
    id TEXT PRIMARY KEY,
    config_id TEXT REFERENCES saved_configs(id) ON DELETE SET NULL,
    source_share_id TEXT REFERENCES commerce_shares(id) ON DELETE SET NULL,
    source_inquiry_id TEXT REFERENCES customer_inquiries(id) ON DELETE SET NULL,
    source_type TEXT NOT NULL DEFAULT 'direct',
    source_document_version INTEGER,
    source_document_id TEXT,
    source_code TEXT NOT NULL DEFAULT '',
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '配置报价单',
    customer_name TEXT NOT NULL DEFAULT '',
    customer_email TEXT NOT NULL DEFAULT '',
    customer_phone TEXT NOT NULL DEFAULT '',
    customer_address TEXT NOT NULL DEFAULT '',
    customer_profile_id TEXT REFERENCES customer_profiles(id) ON DELETE SET NULL,
    recipient_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    language TEXT NOT NULL DEFAULT 'zh',
    items_json TEXT NOT NULL,
    total_price REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'CNY',
    quote_number TEXT UNIQUE,
    lifecycle_status TEXT NOT NULL DEFAULT 'draft',
    version INTEGER NOT NULL DEFAULT 1,
    valid_until TEXT,
    payment_terms TEXT NOT NULL DEFAULT '',
    delivery_terms TEXT NOT NULL DEFAULT '',
    tax_note TEXT NOT NULL DEFAULT '',
    freight_note TEXT NOT NULL DEFAULT '',
    sales_contact TEXT NOT NULL DEFAULT '',
    quote_note TEXT NOT NULL DEFAULT '',
    sent_at TEXT,
    archived_at TEXT,
    archived_by TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_commerce_shares_expiry ON commerce_shares(active, expires_at);
CREATE INDEX IF NOT EXISTS idx_commerce_share_items_share ON commerce_share_items(share_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_commerce_quotes_user ON commerce_quotes(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_commerce_quotes_lifecycle ON commerce_quotes(lifecycle_status, updated_at);
CREATE INDEX IF NOT EXISTS idx_commerce_quotes_customer_profile ON commerce_quotes(customer_profile_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_commerce_quotes_recipient ON commerce_quotes(recipient_user_id, updated_at);

CREATE TABLE IF NOT EXISTS customer_profiles (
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
);
CREATE INDEX IF NOT EXISTS idx_customer_profiles_lookup ON customer_profiles(display_name, email, phone, updated_at);

CREATE TABLE IF NOT EXISTS customer_profile_revisions (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES customer_profiles(id) ON DELETE CASCADE,
    revision_number INTEGER NOT NULL,
    snapshot_json TEXT NOT NULL,
    changed_by TEXT NOT NULL REFERENCES users(id),
    event TEXT NOT NULL CHECK (event IN ('created', 'updated')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(profile_id, revision_number)
);
CREATE INDEX IF NOT EXISTS idx_customer_profile_revisions_profile ON customer_profile_revisions(profile_id, revision_number DESC);
CREATE TABLE IF NOT EXISTS quote_revisions (
    id TEXT PRIMARY KEY,
    quote_id TEXT NOT NULL REFERENCES commerce_quotes(id) ON DELETE CASCADE,
    revision_number INTEGER NOT NULL CHECK (revision_number > 0),
    snapshot_json TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(quote_id, revision_number)
);
CREATE INDEX IF NOT EXISTS idx_quote_revisions_quote ON quote_revisions(quote_id, revision_number DESC);

CREATE TABLE IF NOT EXISTS quote_deliveries (
    id TEXT PRIMARY KEY,
    quote_id TEXT NOT NULL,
    document_version INTEGER NOT NULL DEFAULT 2 CHECK (document_version IN (1, 2)),
    recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_share_id TEXT,
    delivered_by TEXT NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'delivered' CHECK (status IN ('delivered', 'withdrawn')),
    delivered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    viewed_at TEXT,
    withdrawn_at TEXT,
    revision_id TEXT,
    last_viewed_revision_id TEXT,
    notification_state TEXT NOT NULL DEFAULT 'unread',
    idempotency_key TEXT,
    UNIQUE(quote_id, recipient_user_id)
);
CREATE INDEX IF NOT EXISTS idx_quote_deliveries_recipient ON quote_deliveries(recipient_user_id, status, delivered_at);
CREATE INDEX IF NOT EXISTS idx_quote_deliveries_quote ON quote_deliveries(quote_id, status);
CREATE INDEX IF NOT EXISTS idx_quote_deliveries_revision ON quote_deliveries(revision_id, status);

CREATE TABLE IF NOT EXISTS customer_inquiries (
    id TEXT PRIMARY KEY,
    inquiry_number TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL REFERENCES users(id),
    source_type TEXT NOT NULL CHECK (source_type IN ('current_device', 'cart')),
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'assigned', 'contacted', 'quoted', 'closed', 'cancelled')),
    language TEXT NOT NULL DEFAULT 'zh',
    customer_name_snapshot TEXT NOT NULL DEFAULT '',
    customer_email_snapshot TEXT NOT NULL DEFAULT '',
    customer_phone_snapshot TEXT NOT NULL DEFAULT '',
    customer_country_snapshot TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    item_count INTEGER NOT NULL DEFAULT 0 CHECK (item_count > 0),
    assigned_to TEXT REFERENCES users(id) ON DELETE SET NULL,
    converted_quote_id TEXT REFERENCES commerce_quotes(id) ON DELETE SET NULL,
    idempotency_key TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    assigned_at TEXT,
    contacted_at TEXT,
    quoted_at TEXT,
    first_quoted_at TEXT,
    latest_quoted_at TEXT,
    closed_at TEXT,
    UNIQUE(created_by, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_customer_inquiries_customer ON customer_inquiries(created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_inquiries_status ON customer_inquiries(status, assigned_to, updated_at DESC);

CREATE TABLE IF NOT EXISTS customer_inquiry_items (
    id TEXT PRIMARY KEY,
    inquiry_id TEXT NOT NULL REFERENCES customer_inquiries(id) ON DELETE CASCADE,
    item_type TEXT NOT NULL CHECK (item_type IN ('device_config', 'tool', 'accessory')),
    source_id TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
    display_name TEXT NOT NULL DEFAULT '',
    snapshot_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_customer_inquiry_items_inquiry ON customer_inquiry_items(inquiry_id, sort_order);

CREATE TABLE IF NOT EXISTS customer_inquiry_sources (
    id TEXT PRIMARY KEY,
    inquiry_id TEXT NOT NULL REFERENCES customer_inquiries(id) ON DELETE CASCADE,
    source_key TEXT NOT NULL,
    source_share_id TEXT,
    source_share_code TEXT NOT NULL DEFAULT '',
    source_document_version INTEGER NOT NULL DEFAULT 1,
    item_count INTEGER NOT NULL DEFAULT 0 CHECK (item_count >= 0),
    quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(inquiry_id, source_key)
);
CREATE INDEX IF NOT EXISTS idx_customer_inquiry_sources_inquiry ON customer_inquiry_sources(inquiry_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_customer_inquiry_sources_share ON customer_inquiry_sources(source_share_id, source_share_code);

CREATE TABLE IF NOT EXISTS share_imports (
    id TEXT PRIMARY KEY,
    share_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_share_imports_user ON share_imports(user_id, created_at);

CREATE TABLE IF NOT EXISTS quotes (
    id TEXT PRIMARY KEY,
    config_id TEXT NOT NULL REFERENCES saved_configs(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '配置报价单',
    items_json TEXT NOT NULL,
    total_price INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'CNY',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_quotes_user ON quotes(user_id);

CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL DEFAULT '',
    details_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);

CREATE TABLE IF NOT EXISTS quote_save_requests (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    request_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    quote_id TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(user_id, request_key)
);
CREATE TABLE IF NOT EXISTS sensitive_reauth (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    failures INTEGER NOT NULL DEFAULT 0 CHECK(failures >= 0),
    locked_until TEXT
);
"""


def connect() -> sqlite3.Connection:
    connection = sqlite3.connect(str(DATABASE_PATH), timeout=5.0)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 5000")
    return connection


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    connection = connect()
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def initialize_database() -> None:
    from .database_upgrade import upgrade_database
    upgrade_database()
