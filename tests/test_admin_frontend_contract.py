import re
import unittest
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]
WEB_ROOT = PROJECT_ROOT / "apps" / "web"
BACKEND_ROOT = PROJECT_ROOT / "services" / "api" / "backend"
ADMIN_JS = (WEB_ROOT / "admin" / "admin.js").read_text(encoding="utf-8")
ADMIN_CATALOG_V2 = (WEB_ROOT / "admin" / "catalog-v2.js").read_text(encoding="utf-8")
ADMIN_HTML = (WEB_ROOT / "admin" / "index.html").read_text(encoding="utf-8")
ADMIN_CSS = (WEB_ROOT / "admin" / "admin.css").read_text(encoding="utf-8")
CUSTOMER_HTML = (WEB_ROOT / "index.html").read_text(encoding="utf-8")
CUSTOMER_RENDERER = (WEB_ROOT / "js" / "renderer.js").read_text(encoding="utf-8")
CUSTOMER_PRICE = (WEB_ROOT / "js" / "price.js").read_text(encoding="utf-8")
CUSTOMER_CART = (WEB_ROOT / "js" / "cart.js").read_text(encoding="utf-8")
CUSTOMER_SCROLL_RESET = (WEB_ROOT / "js" / "scroll-reset.js").read_text(encoding="utf-8")
CUSTOMER_LANGUAGE = (WEB_ROOT / "js" / "language.js").read_text(encoding="utf-8")
CUSTOMER_MARKETPLACE = (WEB_ROOT / "js" / "catalog-marketplace.js").read_text(encoding="utf-8")
CUSTOMER_STANDALONE_KITS = (WEB_ROOT / "js" / "standalone-kits.js").read_text(encoding="utf-8")
CUSTOMER_NAVIGATION_DRAWER = (WEB_ROOT / "js" / "navigation-drawer.js").read_text(encoding="utf-8")
CUSTOMER_SHARE_VIEWER = (WEB_ROOT / "js" / "share-viewer.js").read_text(encoding="utf-8")
CUSTOMER_DATA = (WEB_ROOT / "js" / "data.js").read_text(encoding="utf-8")
CUSTOMER_LAYOUT_CSS = (WEB_ROOT / "css" / "layout.css").read_text(encoding="utf-8")
CUSTOMER_COMPONENTS_CSS = (WEB_ROOT / "css" / "components.css").read_text(encoding="utf-8")
ACCOUNT_HTML = (WEB_ROOT / "account" / "index.html").read_text(encoding="utf-8")
ACCOUNT_JS = (WEB_ROOT / "account" / "account.js").read_text(encoding="utf-8")
ACCOUNT_CSS = (WEB_ROOT / "account" / "account.css").read_text(encoding="utf-8")


class AdminFrontendContractTests(unittest.TestCase):
    def test_quote_list_headers_and_card_cells_follow_one_order(self) -> None:
        table = ADMIN_HTML.split('class="business-table quotes-business-table"', 1)[1].split("</table>", 1)[0]
        self.assertEqual(
            re.findall(r"<th(?:\s[^>]*)?>([^<]+)</th>", table),
            ["报价单", "经办人", "客户", "订单概览", "币种与金额", "状态", "操作"],
        )
        renderer = ADMIN_JS.split("function renderQuotes()", 1)[1].split("function setQuotePage", 1)[0]
        self.assertEqual(re.findall(r'data-label="([^"]+)"', renderer), ["经办人", "客户", "订单概览", "币种与金额", "状态"])
        document_cell = renderer.split("<tr><td>", 1)[1].split("</td>", 1)[0]
        self.assertIn("quote.title", document_cell)
        self.assertNotIn("escapeHtml(number)", document_cell)
        self.assertIn("renderQuoteListSource(quote)", document_cell)
        self.assertIn("formatDateTime(quote.updated_at)", document_cell)

    def test_quote_editor_fullscreen_keeps_metadata_in_header(self) -> None:
        editor = ADMIN_JS.split("async function openQuoteEditor(", 1)[1].split("async function editQuote", 1)[0]
        header = editor.split("<header>", 1)[1].split("</header>", 1)[0]
        for action in ("title", "customer", "currency", "auto"):
            self.assertIn(f'data-quote-setting="{action}"', header)
        self.assertLess(header.index('data-quote-setting="language"'), header.index('quote-fullscreen"'))
        self.assertIn(".quote-editor-dialog.is-fullscreen .quote-editor-meta { display: none; }", ADMIN_CSS)

    def test_catalog_identity_is_separate_and_normalized_across_customer_and_admin_views(self) -> None:
        self.assertIn("window.normalizeCatalogCode", CUSTOMER_DATA)
        self.assertIn('class="option-code"', CUSTOMER_RENDERER)
        self.assertIn("window.catalogDisplayName(item.name, item.code)", CUSTOMER_CART)
        self.assertIn("customerShareItemCode(item)", CUSTOMER_SHARE_VIEWER)
        self.assertIn("function catalogIdentityHtml(", ADMIN_JS)
        self.assertIn('class="catalog-code"', ADMIN_JS)

    def test_product_navigation_uses_a_two_level_accessible_drawer(self) -> None:
        self.assertIn('id="catalog-drawer-toggle"', CUSTOMER_HTML)
        self.assertNotIn('id="catalog-stage-toggle"', CUSTOMER_HTML)
        self.assertIn('id="purchase-mode"', CUSTOMER_HTML)
        self.assertIn('viewCatalog: "目录"', CUSTOMER_LANGUAGE)
        self.assertIn('viewCatalog: "Catalog"', CUSTOMER_LANGUAGE)
        self.assertIn('id="catalog-navigation-drawer"', CUSTOMER_HTML)
        self.assertIn('id="catalog-model-drawer"', CUSTOMER_HTML)
        self.assertIn('id="device-select" hidden', CUSTOMER_HTML)
        self.assertIn('data-catalog-drawer-select="catalog:tools"', CUSTOMER_HTML)
        self.assertIn('data-catalog-drawer-select="catalog:accessories"', CUSTOMER_HTML)
        self.assertIn("function renderModels()", CUSTOMER_NAVIGATION_DRAWER)
        self.assertIn('toggles.forEach((button) => button.addEventListener("click", openDrawer))', CUSTOMER_NAVIGATION_DRAWER)
        self.assertIn('models.filter((model) => model.enabled !== false && model.navigationVisible !== false)', CUSTOMER_NAVIGATION_DRAWER)
        self.assertIn('model.titleName || model.title_name || model.title', CUSTOMER_NAVIGATION_DRAWER)
        self.assertIn('select.dispatchEvent(new Event("change", { bubbles: true }))', CUSTOMER_NAVIGATION_DRAWER)
        self.assertIn('event.key === "Escape"', CUSTOMER_NAVIGATION_DRAWER)
        self.assertIn('.catalog-navigation-drawer', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('.catalog-model-drawer', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('visibility: hidden; pointer-events: none;', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('transform: translateX(-200%);', CUSTOMER_COMPONENTS_CSS)

    def test_standalone_kit_purchase_uses_design_system_controls(self) -> None:
        self.assertIn('class="device-select-control purchase-mode-control"', CUSTOMER_HTML)
        self.assertIn('class="device-select"', CUSTOMER_HTML)
        self.assertIn('id="standalone-kit-summary"', CUSTOMER_HTML)
        self.assertIn('id="standalone-kit-filters"', CUSTOMER_HTML)
        self.assertIn('id="kit-summary-panel"', CUSTOMER_HTML)
        self.assertIn('id="kit-summary-add"', CUSTOMER_HTML)
        self.assertIn('id="kit-summary-announcement" class="sr-only" role="status"', CUSTOMER_HTML)
        self.assertNotIn('id="standalone-kit-hint"', CUSTOMER_HTML)
        self.assertIn('class="kit-sticky-header"', CUSTOMER_HTML)
        self.assertIn('data-kit-step="-1"', CUSTOMER_STANDALONE_KITS)
        self.assertIn('catalog-quantity-control kit-quantity-control', CUSTOMER_STANDALONE_KITS)
        self.assertIn('catalog-product-grid kit-options', CUSTOMER_STANDALONE_KITS)
        self.assertIn('catalog-product-card kit-choice', CUSTOMER_STANDALONE_KITS)
        self.assertIn('data-kit-category', CUSTOMER_STANDALONE_KITS)
        self.assertIn('catalog-summary-row', CUSTOMER_STANDALONE_KITS)
        self.assertIn('aria-busy', CUSTOMER_STANDALONE_KITS)
        self.assertIn('kit-empty', CUSTOMER_STANDALONE_KITS)
        self.assertIn('selectedEntries', CUSTOMER_STANDALONE_KITS)

    def test_product_editor_shell_uses_one_consistent_gutter(self) -> None:
        self.assertIn('.product-dialog #product-form > header {', ADMIN_CSS)
        self.assertIn('.product-dialog #product-form > .editor-tabs {', ADMIN_CSS)
        self.assertIn('padding: 6px var(--editor-gutter);', ADMIN_CSS)
        self.assertIn('.product-dialog #product-form > footer {', ADMIN_CSS)
        self.assertIn('class="color-editor-fields"', ADMIN_CATALOG_V2)
        self.assertIn('class="color-action-rail"', ADMIN_CATALOG_V2)
        self.assertIn('.color-action-rail { display: flex;', ADMIN_CSS)
        self.assertIn('color-remove-button" data-remove-color', ADMIN_CATALOG_V2)
        self.assertIn('> [data-content-lang] { grid-column: 1;', ADMIN_CSS)

    def test_signed_in_account_actions_use_an_accessible_anchored_menu(self) -> None:
        self.assertIn('id="account-menu"', CUSTOMER_HTML)
        self.assertIn('id="account-profile-entry" role="menuitem"', CUSTOMER_HTML)
        self.assertIn('id="account-share-entry" role="menuitem"', CUSTOMER_HTML)
        self.assertIn('id="account-logout" class="account-menu-logout" role="menuitem"', CUSTOMER_HTML)
        self.assertIn('.account-menu-anchor { position: relative; }', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('event.key === "Escape"', (WEB_ROOT / "js" / "auth.js").read_text(encoding="utf-8"))

    def test_profile_is_a_separate_hierarchical_page(self) -> None:
        self.assertIn('data-account-panel="profile"', ACCOUNT_HTML)
        self.assertIn('data-account-panel="account-contact"', ACCOUNT_HTML)
        self.assertIn('data-account-panel="account-security"', ACCOUNT_HTML)
        self.assertIn('/auth/profile/details', ACCOUNT_JS)
        self.assertIn('/auth/profile/contact', ACCOUNT_JS)
        self.assertIn('/auth/change-password', ACCOUNT_JS)
        self.assertIn('window.BOTEN_API_BASE || ""', ACCOUNT_JS)
        self.assertIn('error?.status === 401 || error?.code === "ACCOUNT_SESSION_EXPIRED"', ACCOUNT_JS)
        self.assertIn('id="profile-load-error"', ACCOUNT_HTML)
        self.assertIn('data-account-panel="my-shares"', ACCOUNT_HTML)
        self.assertIn('data-account-panel="my-inquiries"', ACCOUNT_HTML)
        self.assertIn('data-account-panel="my-quotes"', ACCOUNT_HTML)
        self.assertIn('/customer/me/shares?page=', ACCOUNT_JS)
        self.assertIn('function renderProfileDevicePreview(item, index)', ACCOUNT_JS)
        self.assertIn('class="profile-device-option-group"', ACCOUNT_JS)
        self.assertIn('.profile-device-basics > div { display: grid;', ACCOUNT_CSS)
        self.assertIn('/customer/me/inquiries?page=', ACCOUNT_JS)
        self.assertIn('/customer/me/inquiries/${encodeURIComponent(inquiryId)}?lang=', ACCOUNT_JS)
        self.assertIn('/cancel', ACCOUNT_JS)
        self.assertIn('/customer/me/quotes', ACCOUNT_JS)
        self.assertIn('data-download-quote', ACCOUNT_JS)
        self.assertIn('grid-template-columns: 240px minmax(0, 760px)', ACCOUNT_CSS)

    def test_customer_share_viewer_marks_unavailable_items_and_imports_safely(self) -> None:
        self.assertIn('id="customer-share-dialog"', CUSTOMER_HTML)
        self.assertIn('/customer/shares/${code}?lang=${lang}', CUSTOMER_SHARE_VIEWER)
        self.assertIn('/import', CUSTOMER_SHARE_VIEWER)
        self.assertIn('item.available', CUSTOMER_SHARE_VIEWER)
        self.assertIn('idempotency_key: importKey', CUSTOMER_SHARE_VIEWER)

    def test_optional_configuration_grid_stays_two_columns_at_all_widths(self) -> None:
        self.assertGreaterEqual(
            CUSTOMER_COMPONENTS_CSS.count(
                'grid-template-columns: repeat(2, minmax(0, 1fr));'
            ),
            2,
        )

    def test_home_entries_and_reload_reset_scroll_without_changing_selection(self) -> None:
        self.assertIn('js/scroll-reset.js', CUSTOMER_HTML)
        self.assertNotIn('navigation?.type !== "reload"', CUSTOMER_SCROLL_RESET)
        self.assertIn("behavior: 'instant'", CUSTOMER_SCROLL_RESET)
        self.assertNotIn('delete window.botenResetReloadScroll', CUSTOMER_SCROLL_RESET)
        self.assertIn("history.scrollRestoration = 'manual'", CUSTOMER_SCROLL_RESET)
        self.assertIn("window.addEventListener('pagehide'", CUSTOMER_SCROLL_RESET)
        self.assertIn("history.state?.botenScroll", CUSTOMER_SCROLL_RESET)
        self.assertIn("window.addEventListener('pageshow'", CUSTOMER_SCROLL_RESET)
        self.assertIn("window.botenRememberLanguageScroll", CUSTOMER_SCROLL_RESET)
        self.assertIn("if (event.persisted) stop()", CUSTOMER_SCROLL_RESET)
        customer_main = (WEB_ROOT / "js" / "main.js").read_text(encoding="utf-8")
        self.assertIn('requestAnimationFrame(window.botenResetReloadScroll)', customer_main)

    def test_sales_can_open_catalog_navigation(self) -> None:
        self.assertIn('data-view="products" type="button"', ADMIN_HTML)
        self.assertIn('data-view="config-catalog" type="button"', ADMIN_HTML)
        self.assertIn('data-view="tool-catalog" type="button"', ADMIN_HTML)
        self.assertIn('data-view="accessory-catalog" type="button"', ADMIN_HTML)
        self.assertNotIn('data-view="products" data-admin-only', ADMIN_HTML)
        self.assertNotIn('data-view="config-catalog" data-admin-only', ADMIN_HTML)
        self.assertNotIn('data-view="tool-catalog" data-admin-only', ADMIN_HTML)
        self.assertNotIn('data-view="accessory-catalog" data-admin-only', ADMIN_HTML)
        self.assertNotIn('state.products = [];\n      state.users = [];\n      state.configCatalog = [];', ADMIN_JS)

    def test_catalog_roots_use_separate_sidebar_routes(self) -> None:
        self.assertIn('"tool-catalog": "catalog-tools"', ADMIN_JS)
        self.assertIn('"accessory-catalog": "catalog-accessories"', ADMIN_JS)
        self.assertIn('window.selectCatalogRootFromNavigation?.(catalogRootsByView[view])', ADMIN_JS)
        self.assertIn('window.selectCatalogRootFromNavigation = function', ADMIN_CATALOG_V2)
        self.assertNotIn('class="catalog-root-tabs"', ADMIN_CATALOG_V2)
        self.assertNotIn('class="catalog-root-toolbar"', ADMIN_CATALOG_V2)
        self.assertIn('class="catalog-flat-list"', ADMIN_CATALOG_V2)
        self.assertIn('catalogAction.textContent = "添加分类"', ADMIN_JS)
        self.assertIn('parent_id: category?.parent_id || currentCatalogRootId()', ADMIN_CATALOG_V2)

    def test_catalog_prices_keep_table_layout_and_align_currency_tracks(self) -> None:
        self.assertIn('class="catalog-price-values"', ADMIN_CATALOG_V2)
        self.assertIn('class="catalog-currency-mark"', ADMIN_CATALOG_V2)
        self.assertIn('.catalog-price-values > span', ADMIN_CSS)
        self.assertIn('font-variant-numeric: tabular-nums', ADMIN_CSS)
        self.assertNotIn('.catalog-price-cell { display: grid;', ADMIN_CSS)

    def test_catalog_collapse_state_survives_language_rerender(self) -> None:
        self.assertIn('const content = $(".catalog-group-content", group);', ADMIN_JS)
        self.assertIn('if (content) content.hidden = collapsed;', ADMIN_JS)
        self.assertIn('group.dataset.catalogCategory', ADMIN_JS)
        self.assertIn('target.tagName !== "BUTTON"', ADMIN_JS)

    def test_admin_initial_load_is_independently_fault_tolerant(self) -> None:
        self.assertIn('const [selector, columns, load] = loaders[key];', ADMIN_JS)
        self.assertIn('await load();', ADMIN_JS)
        self.assertIn('generation !== viewGeneration || session !== sessionGeneration', ADMIN_JS)
        self.assertIn('无法加载数据', ADMIN_JS)
        self.assertIn('[502, 503, 504].includes(failure.status)', ADMIN_JS)

    def test_product_editor_uses_atomic_save_endpoint(self) -> None:
        self.assertIn('catalog-v2.js', ADMIN_HTML)
        self.assertIn('/api/v1/admin/products/${encodeURIComponent(product.id)}/editor', ADMIN_CATALOG_V2)
        self.assertIn('base_option_groups:', ADMIN_CATALOG_V2)
        self.assertIn('price_variants:', ADMIN_CATALOG_V2)
        self.assertIn('optional_config_ids:', ADMIN_CATALOG_V2)
        self.assertIn('translation_status: product.translation_status', ADMIN_CATALOG_V2)

    def test_quote_and_share_pdf_downloads_use_dom_links(self) -> None:
        self.assertIn('exportQuote(quote, "", exportQuoteButton)', ADMIN_JS)
        self.assertIn('window.downloadBenchShopPdf', ADMIN_JS)
        download = (WEB_ROOT / "js" / "pdf-download.js").read_text(encoding="utf-8")
        self.assertIn('document.body.append(link);', download)
        self.assertIn('link.click();', download)
        self.assertNotIn('printWindow.document.write', ADMIN_JS)

    def test_business_details_use_native_modal_and_restore_focus(self) -> None:
        self.assertIn('root.showModal()', ADMIN_JS)
        self.assertIn('root.setAttribute("aria-labelledby", "business-detail-title")', ADMIN_JS)
        self.assertIn('opener.focus({ preventScroll: true })', ADMIN_JS)

    def test_new_catalog_line_uses_the_selected_currency(self) -> None:
        self.assertIn('const referencePrice = Math.max(0, toFiniteNumber(selectedCurrency === "USD"', ADMIN_JS)

    def test_toast_is_promoted_above_open_dialogs(self) -> None:
        self.assertIn('document.querySelectorAll("dialog[open]")', ADMIN_JS)
        self.assertIn('host.appendChild(toast)', ADMIN_JS)

    def test_auth_ui_uses_country_selected_phone_inputs(self) -> None:
        customer_html = (WEB_ROOT / "index.html").read_text(encoding="utf-8")
        customer_auth = (WEB_ROOT / "js" / "auth.js").read_text(encoding="utf-8")
        self.assertIn('data-auth-identifier="email"', customer_html)
        self.assertIn('id="auth-country"', customer_html)
        self.assertIn('id="auth-calling-code"', customer_html)
        self.assertIn('id="auth-phone"', customer_html)
        self.assertIn('id="auth-name"', customer_html)
        self.assertIn('register-only', customer_html)
        self.assertIn('phone_country: authPhone().country', customer_auth)
        self.assertIn('localStorage.getItem("boten-language") === "en" ? "email" : "phone"', customer_auth)
        self.assertIn('isRegister ? isEnglish : isEmail', customer_auth)
        self.assertIn('email: document.getElementById("auth-email").value.trim().toLowerCase() || null', customer_auth)

    def test_auth_failure_releases_submit_and_uses_structured_translation(self) -> None:
        customer_auth = (WEB_ROOT / "js" / "auth.js").read_text(encoding="utf-8")
        self.assertIn('let authSubmitting = false', customer_auth)
        self.assertIn('submit.setAttribute("aria-busy", "true")', customer_auth)
        self.assertIn('submit.removeAttribute("aria-busy")', customer_auth)
        self.assertIn('authSubmitting = false', customer_auth)
        self.assertIn('ACCOUNT_CREDENTIALS_INVALID', customer_auth)
        self.assertIn('X-UI-Language', customer_auth)
        self.assertIn('REQUEST_TIMEOUT', customer_auth)
        self.assertIn('NETWORK_UNAVAILABLE', customer_auth)

    def test_staff_can_enter_admin_with_their_customer_session(self) -> None:
        customer_html = (WEB_ROOT / "index.html").read_text(encoding="utf-8")
        customer_auth = (WEB_ROOT / "js" / "auth.js").read_text(encoding="utf-8")
        self.assertIn('id="account-admin-entry"', customer_html)
        self.assertIn('sessionStorage.setItem(ADMIN_TOKEN_KEY, token)', customer_auth)
        self.assertIn('window.open("./admin/", "_blank")', customer_auth)
        self.assertNotIn('popup,width=', customer_auth)
        self.assertIn('["admin", "sales"].includes(currentUser.role)', customer_auth)
        self.assertIn('sessionStorage.getItem(CUSTOMER_TOKEN_KEY)', ADMIN_JS)

    def test_color_editor_uses_bilingual_names_and_image_preview(self) -> None:
        customer_api = (WEB_ROOT / "js" / "catalog-api.js").read_text(encoding="utf-8")
        self.assertIn('data-color-field="name_zh"', ADMIN_CATALOG_V2)
        self.assertIn('data-color-field="name_en"', ADMIN_CATALOG_V2)
        self.assertIn('data-color-field="display_color"', ADMIN_CATALOG_V2)
        self.assertIn('data-color-image-preview', ADMIN_CATALOG_V2)
        self.assertIn('id="product-images-editor"', ADMIN_HTML)
        self.assertIn('data-move-product-image', ADMIN_CATALOG_V2)
        self.assertIn('data-remove-product-image', ADMIN_CATALOG_V2)
        self.assertIn('data-preview-product-image', ADMIN_CATALOG_V2)
        self.assertIn('.product-image-row {', ADMIN_CSS)
        self.assertIn('设备至少需要保留一个启用的外观颜色', ADMIN_CATALOG_V2)
        self.assertIn('colorNames[color.code] = color.name || color.code', customer_api)

    def test_customer_catalog_v2_sales_contact_and_independent_catalog(self) -> None:
        customer_api = (WEB_ROOT / "js" / "catalog-api.js").read_text(encoding="utf-8")
        customer_price = (WEB_ROOT / "js" / "price.js").read_text(encoding="utf-8")
        runtime_config = (WEB_ROOT / "js" / "runtime-config.js").read_text(encoding="utf-8")
        self.assertIn('window.BOTEN_API_BASE = "";', runtime_config)
        self.assertNotIn('window.location.port', runtime_config)
        self.assertNotIn(':8001', runtime_config)
        self.assertIn('/snapshot?lang=${language}', customer_api)
        self.assertIn('base_option_groups', customer_api)
        self.assertIn('optional_categories', customer_api)
        self.assertNotIn('id="pricing-preview"', CUSTOMER_HTML)
        self.assertNotIn('/api/v1/pricing/preview', customer_price)
        self.assertIn('id="sales-contact-open"', CUSTOMER_HTML)
        self.assertIn('id="sales-contact-dialog"', CUSTOMER_HTML)
        self.assertIn('function initSalesContact()', customer_price)
        self.assertIn('window.BOTEN_SALES_CONTACT', runtime_config)
        self.assertIn('typeof window.BOTEN_API_BASE !== "string"', runtime_config)
        self.assertIn('info@boten-diesel.com', runtime_config)
        self.assertNotIn('id="sales-contact-phone"', CUSTOMER_HTML)
        self.assertIn('class="btn btn-secondary btn-sm sales-whatsapp-button"', CUSTOMER_HTML)
        self.assertIn('https://wa.me/8617625542926', runtime_config)
        self.assertIn('id="catalog-marketplace"', CUSTOMER_HTML)
        self.assertIn('/api/v1/catalog/items?type=', CUSTOMER_MARKETPLACE)
        self.assertIn('/cart/catalog-options/${encodeURIComponent(id)}', CUSTOMER_MARKETPLACE)
        self.assertIn('window.refreshCatalogCartOnly', CUSTOMER_MARKETPLACE)
        self.assertNotIn('catalog-item-price', CUSTOMER_MARKETPLACE)
        self.assertIn('specialNote: option.special_note', customer_api)
        self.assertIn('option-special-note', CUSTOMER_RENDERER)
        self.assertNotIn('option-note', CUSTOMER_RENDERER)

    def test_customer_device_description_preserves_database_line_breaks(self) -> None:
        self.assertIn(
            'rendererElements.pageDesc.textContent = model.description',
            CUSTOMER_RENDERER,
        )
        page_description_rule = CUSTOMER_LAYOUT_CSS.split('.page-desc {', 1)[1].split('}', 1)[0]
        self.assertIn('white-space: pre-line;', page_description_rule)
        self.assertIn('overflow-wrap: anywhere;', page_description_rule)

    def test_saved_cart_requests_current_catalog_language(self) -> None:
        customer_cart = (WEB_ROOT / "js" / "cart.js").read_text(encoding="utf-8")
        customer_price = (WEB_ROOT / "js" / "price.js").read_text(encoding="utf-8")
        self.assertIn('/configs?lang=${cartLanguage()}', customer_cart)
        self.assertIn('const language = cartLanguage()', customer_cart)
        self.assertIn('/cart/catalog-items?lang=${language}', customer_cart)
        self.assertIn('/configs?lang=${language}', customer_cart)
        self.assertIn('/cart/share', customer_cart)
        self.assertIn('/api/v1/cart/export/pdf', customer_cart)
        self.assertIn('idempotency_key: createPdfRequestKey()', customer_cart)
        self.assertIn('/cart/batch-archive', customer_cart)
        self.assertIn('item_type: item.itemType', customer_cart)
        self.assertIn('getColorLabel(snapshot.currentColor, model)', customer_price)
        self.assertNotIn('Green 绿色', customer_price)

    def test_customer_cart_uses_device_tool_accessory_order(self) -> None:
        catalog_repository = (BACKEND_ROOT / "catalog_cart_repository.py").read_text(encoding="utf-8")
        config_repository = (BACKEND_ROOT / "config_repository.py").read_text(encoding="utf-8")
        commerce_repository = (BACKEND_ROOT / "commerce_repository.py").read_text(encoding="utf-8")
        self.assertIn("function compareCartChronology", CUSTOMER_CART)
        self.assertIn("function compareCatalogSystemOrder", CUSTOMER_CART)
        self.assertIn("function orderCartItems(items)", CUSTOMER_CART)
        self.assertLess(CUSTOMER_CART.index('item.itemType === "device_config"'), CUSTOMER_CART.index('item.catalogType === "tools"'))
        self.assertLess(CUSTOMER_CART.index('item.catalogType === "tools"'), CUSTOMER_CART.index('item.catalogType === "accessories"'))
        self.assertIn("function renderCatalogCartGroup(type, items,", CUSTOMER_CART)
        self.assertNotIn("data-select-cart-group=", CUSTOMER_CART)
        self.assertIn("data-edit-catalog-group=", CUSTOMER_CART)
        self.assertNotIn("data-detail-catalog-group=", CUSTOMER_CART)
        self.assertIn("COALESCE(o.sort_order, 2147483647)", catalog_repository)
        self.assertIn("ORDER BY created_at ASC, id ASC", config_repository)
        self.assertIn('ITEM_TYPE_ORDER = {"device_config": 0, "standalone_kit": 1, "tool": 2, "accessory": 3}', commerce_repository)
        self.assertIn("key=_canonical_cart_order", commerce_repository)

    def test_catalog_cart_groups_have_editable_quantity_dialogs(self) -> None:
        self.assertIn("function showCatalogGroupDialog(type, productId)", CUSTOMER_CART)
        self.assertIn("data-catalog-quantity-step", CUSTOMER_CART)
        self.assertIn("data-mark-catalog-delete", CUSTOMER_CART)
        self.assertIn("marked-for-delete", CUSTOMER_CART)
        self.assertIn('/cart/batch-archive', CUSTOMER_CART)
        self.assertIn('method: "PATCH"', CUSTOMER_CART)
        self.assertIn('cartTitle: "我的购物车"', CUSTOMER_LANGUAGE)
        self.assertIn('cartTitle: "My Cart"', CUSTOMER_LANGUAGE)
        self.assertIn('.catalog-group-dialog.is-editing', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('.share-dialog.catalog-group-dialog {', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('width: min(94vw, 1120px);', CUSTOMER_COMPONENTS_CSS)
        self.assertLess(CUSTOMER_COMPONENTS_CSS.index('.share-dialog {'), CUSTOMER_COMPONENTS_CSS.index('.share-dialog.catalog-group-dialog {'))
        self.assertIn('.catalog-dialog-stepper {', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('renderDeviceCartCard(unit.item, ++deviceIndex)', CUSTOMER_CART)
        self.assertIn('class="cart-item-kind-title"', CUSTOMER_CART)
        self.assertIn('class="cart-catalog-group-total"', CUSTOMER_CART)
        self.assertIn('#cart-items :where(*) {\n  font-size: 14px;', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('class="cart-detail-option"', CUSTOMER_CART)
        self.assertIn('window.normalizeCatalogCode?.(option.code)', CUSTOMER_CART)
        self.assertIn('.share-dialog.cart-detail-dialog { width: min(92vw, 538px)', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('items.reduce((total, item) => total + Number(item.quantity || 1), 0)', CUSTOMER_CART)

    def test_cart_footer_contains_whole_cart_share_and_pdf_actions(self) -> None:
        self.assertIn('exportCombinedPdf: "导出 PDF"', CUSTOMER_LANGUAGE)
        self.assertIn('exportCombinedPdf: "Export PDF"', CUSTOMER_LANGUAGE)
        self.assertIn('class="cart-header-actions"', CUSTOMER_HTML)
        self.assertNotIn('id="cart-pdf"', CUSTOMER_HTML)
        self.assertNotIn('id="cart-share"', CUSTOMER_HTML)
        self.assertIn('function requestCartShareExport(', CUSTOMER_CART)
        footer = CUSTOMER_HTML.split('class="cart-panel-footer"')[1]
        self.assertIn('class="cart-footer-actions"', footer)
        self.assertLess(footer.index('id="cart-share-export"'), footer.index('id="cart-inquiry"'))
        self.assertIn('value="pdf"', CUSTOMER_CART)
        self.assertIn('value="share"', CUSTOMER_CART)
        self.assertIn('rows="3" required', CUSTOMER_CART)
        self.assertIn('JSON.stringify({ items, lang: cartLanguage(), note, reuse_existing: true })', CUSTOMER_CART)
        self.assertIn('id="customer-share-note" class="customer-share-note"', CUSTOMER_HTML)
        self.assertIn('function renderCustomerShareDevice(item, index)', CUSTOMER_SHARE_VIEWER)
        self.assertIn('class="customer-share-option-code"', CUSTOMER_SHARE_VIEWER)
        self.assertIn('class="profile-detail-group profile-share-note"', ACCOUNT_JS)
        self.assertIn('class="profile-business-card-note"', ACCOUNT_JS)
        self.assertIn('data-download-share=', ACCOUNT_JS)
        self.assertIn('/shares/${encodeURIComponent(shareCode)}/pdf?lang=', ACCOUNT_JS)
        self.assertIn('function downloadProfilePdf(', ACCOUNT_JS)
        self.assertIn('Object.prototype.hasOwnProperty.call(share, "note")', ACCOUNT_JS)
        self.assertIn('class="share-note-block"', ADMIN_JS)
        self.assertIn('share.note ? escapeHtml(share.note) : "无备注"', ADMIN_JS)
        self.assertIn('class="share-item-quantity"', ADMIN_JS)
        for removed_style in ('.cart-selection-toolbar', '.cart-item-select', '.cart-item.selected', '.cart-batch-actions'):
            self.assertNotIn(removed_style, CUSTOMER_COMPONENTS_CSS)

    def test_cart_actions_operate_on_all_saved_items(self) -> None:
        self.assertIn("function allCartItems()", CUSTOMER_CART)
        self.assertIn("async function shareCart(items, note)", CUSTOMER_CART)
        self.assertIn("async function exportCartPdf(items, note)", CUSTOMER_CART)
        self.assertIn("function requestCartInquiry()", CUSTOMER_CART)
        self.assertIn('document.getElementById("cart-share-export")', CUSTOMER_CART)
        self.assertIn('document.getElementById("cart-inquiry")', CUSTOMER_CART)
        self.assertIn('inquiryTitle: "联系销售获取报价"', CUSTOMER_LANGUAGE)
        self.assertIn('inquiryTitle: "Contact Sales for a Quote"', CUSTOMER_LANGUAGE)
        self.assertIn('href="./account/#my-inquiries"', CUSTOMER_CART)
        self.assertNotIn('data-copy-inquiry-number', CUSTOMER_CART)
        self.assertIn('footer.innerHTML = `<a class="btn btn-primary"', CUSTOMER_CART)

    def test_quote_lifecycle_management_exposes_archive_restore_and_history(self) -> None:
        self.assertIn('data-view-panel="quotes"', ADMIN_HTML)
        self.assertIn('管理草稿、已导出、已发送和已归档的报价', ADMIN_HTML)
        self.assertIn('id="quote-status-filter"', ADMIN_HTML)
        self.assertIn('function quoteListPath()', ADMIN_JS)
        self.assertIn('new URLSearchParams({ status: state.quoteStatus, page: state.quotePage, page_size: state.quotePageSize })', ADMIN_JS)
        self.assertIn('function quoteLifecycleLabel(status)', ADMIN_JS)
        self.assertIn('data-archive-quote=', ADMIN_JS)
        self.assertIn('data-restore-quote=', ADMIN_JS)
        self.assertIn('data-quote-history=', ADMIN_JS)
        self.assertIn('/staff/quotes/${encodeURIComponent(quote.id)}/archive', ADMIN_JS)
        self.assertIn('/staff/quotes/${encodeURIComponent(quote.id)}/restore', ADMIN_JS)
        self.assertIn('/staff/quotes/${encodeURIComponent(quoteId)}/history', ADMIN_JS)
        self.assertIn('dialog.quote-history-dialog', ADMIN_CSS)
        self.assertIn('data-open-inquiry-quote=', ADMIN_JS)
        self.assertIn('async function openInquiryQuote(button)', ADMIN_JS)
        self.assertIn('function inquirySourceSummary(item)', ADMIN_JS)
        self.assertNotIn('class="inquiry-source-section share-detail-group"', ADMIN_JS)
        self.assertIn('处理时间线', ADMIN_JS)
        self.assertIn('function quoteCustomerContext(quote = {}, fallbackInquiry = null)', ADMIN_JS)
        self.assertIn('recipientUserId: customer.recipientUserId', ADMIN_JS)
        self.assertIn('archivedQuote: "已撤回（仅历史记录）"', ACCOUNT_JS)
        self.assertIn('quote.lifecycle_status === "archived" || quote.prices_hidden', ACCOUNT_JS)
        self.assertIn('quoteVersion: quote.version', ADMIN_JS)
        self.assertIn('version: quoteId ? quoteVersion : null', ADMIN_JS)
        self.assertIn('quoteVersion = saved.version', ADMIN_JS)
        self.assertIn('const exportAction = status === "archived" ? ""', ADMIN_JS)

    def test_quote_editor_remains_editable_on_phone_viewports(self) -> None:
        self.assertIn('@media (max-width: 600px) {', ADMIN_CSS)
        self.assertIn('.product-dialog .quote-editor-card {', ADMIN_CSS)
        self.assertIn('--editor-gutter: 14px;', ADMIN_CSS)
        self.assertIn('overflow-y: auto;', ADMIN_CSS)
        self.assertIn('@media (max-width: 600px), (max-height: 520px)', ADMIN_CSS)
        self.assertIn('class="quote-editor-body"', ADMIN_JS)
        self.assertRegex(ADMIN_CSS, r'\.quote-editor-body\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;')
        self.assertRegex(ADMIN_CSS, r'\.quote-edit-list\s*\{[^}]*overflow:\s*visible;[^}]*min-height:\s*116px;')
        self.assertIn('grid-template-columns: minmax(72px, 1fr) 44px 80px 42px;', ADMIN_CSS)
        self.assertRegex(ADMIN_CSS, r'\.quote-editor-card > footer \.button\s*\{[^}]*min-height:\s*44px;')

    def test_admin_api_status_lives_in_sidebar_without_a_desktop_topbar(self) -> None:
        self.assertIn('id="sidebar-api-status"', ADMIN_HTML)
        overview = ADMIN_HTML.index('data-view="dashboard"')
        self.assertLess(overview, ADMIN_HTML.index('id="sidebar-api-status"'))
        self.assertLess(ADMIN_HTML.index('id="sidebar-api-status"'), ADMIN_HTML.index('data-view="products"'))
        self.assertNotIn('<header class="topbar">', ADMIN_HTML)
        self.assertIn('sidebarStatus.querySelector("span").textContent = "API 正常"', ADMIN_JS)
        self.assertIn('.nav-api-status', ADMIN_CSS)

    def test_tool_and_accessory_navigation_use_semantic_svg_icons(self) -> None:
        self.assertIn('data-view="tool-catalog" type="button"><span class="nav-icon nav-icon-svg"', ADMIN_HTML)
        self.assertIn('data-view="accessory-catalog" type="button"><span class="nav-icon nav-icon-svg"', ADMIN_HTML)
        self.assertIn('.nav-icon-svg svg', ADMIN_CSS)

    def test_admin_sidebar_supports_persistent_desktop_icon_mode(self) -> None:
        self.assertIn('class="sidebar-brand-label">工作台</span>', ADMIN_HTML)
        self.assertIn('id="sidebar-collapse-toggle"', ADMIN_HTML)
        self.assertIn('aria-controls="sidebar"', ADMIN_HTML)
        self.assertIn('const SIDEBAR_COLLAPSED_KEY = "boten_admin_sidebar_collapsed"', ADMIN_JS)
        self.assertIn('function setSidebarCollapsed(collapsed, persist = true)', ADMIN_JS)
        self.assertIn('localStorage.setItem(SIDEBAR_COLLAPSED_KEY', ADMIN_JS)
        self.assertIn('@media (min-width: 1025px)', ADMIN_CSS)
        self.assertIn('.admin-app.sidebar-collapsed { --sidebar-width: 78px; }', ADMIN_CSS)
        self.assertIn('@media (max-width: 1024px)', ADMIN_CSS)
        self.assertIn('.sidebar-collapse-toggle { display: none; }', ADMIN_CSS)

    def test_business_lists_use_table_and_narrow_card_layouts(self) -> None:
        inquiry_filter = ADMIN_HTML.split('id="inquiry-filter-form"', 1)[1].split("</form>", 1)[0]
        self.assertNotIn("<details", inquiry_filter)
        self.assertEqual(inquiry_filter.count("<select"), 1)
        self.assertIn('<optgroup label="待办">', inquiry_filter)
        self.assertIn('class="table-wrap business-table-wrap inquiry-table-wrap"', ADMIN_HTML)
        self.assertIn('aria-label="询价列表"', ADMIN_HTML)
        self.assertIn('class="business-table inquiries-business-table"', ADMIN_HTML)
        self.assertIn('.business-table tbody tr { display: grid;', ADMIN_CSS)
        self.assertIn('.business-table-wrap { max-width: 100%; overflow-x: auto;', ADMIN_CSS)
        self.assertIn('colspan="6" class="empty">暂无询价记录', ADMIN_JS)
        self.assertIn('colspan="6" class="empty">暂无分享记录', ADMIN_JS)
        self.assertIn('<th>发送人</th><th>分享备注</th><th>分享内容</th>', ADMIN_HTML)
        self.assertIn('<th>询价联系人</th><th>询价备注</th><th>询价内容</th>', ADMIN_HTML)
        self.assertIn('<col class="inquiry-col-contact" /><col class="inquiry-col-note" /><col class="inquiry-col-content" />', ADMIN_HTML)
        inquiry_row = ADMIN_JS.split('function renderInquiries(', 1)[1].split('</tr>', 1)[0]
        self.assertEqual(re.findall(r'data-label="([^"]+)"', inquiry_row), ['询价联系人', '询价备注', '询价内容', '业务进度'])
        self.assertIn('<section class="share-note-block"><h3 class="share-meta-title">询价备注</h3>', ADMIN_JS)
        self.assertIn('function renderCommerceCountLines(counts, models = [])', ADMIN_JS)
        self.assertIn('[Number(counts.kit || 0), "件独立套件"]', ADMIN_JS)
        self.assertIn('[Number(counts.device || 0), "台设备"]', ADMIN_JS)
        self.assertIn('[Number(counts.tool || 0), "件工具"]', ADMIN_JS)
        self.assertIn('[Number(counts.accessory || 0), "件附件"]', ADMIN_JS)
        self.assertIn('.join(" · ");', ADMIN_JS)
        self.assertIn('.business-content-counts { display: grid;', ADMIN_CSS)
        self.assertIn('function renderCustomerLines(name, email, phone, detail = false)', ADMIN_JS)
        self.assertIn('renderCustomerLines(share.sender_name, share.sender_email, share.sender_phone)', ADMIN_JS)
        self.assertIn('renderQuoteCustomerLines(quote.customer_name, quote.customer_phone, quote.customer_email)', ADMIN_JS)
        self.assertIn('.business-customer-lines { display: grid;', ADMIN_CSS)
        self.assertIn('id="quote-query"', ADMIN_HTML)
        self.assertIn('function quoteListPath()', ADMIN_JS)
        self.assertIn('bindPagedSearch("quotes", "quote", loadQuotes)', ADMIN_JS)
        self.assertIn('listSearchTimers.set(prefix, setTimeout(', ADMIN_JS)
        self.assertIn('openBusinessDetail("inquiry", "询价详情"', ADMIN_JS)
        self.assertIn('dialog.business-detail-drawer', ADMIN_CSS)
        self.assertIn('const selectedSourceId = sourceSelect.value;', ADMIN_JS)
        self.assertIn('candidates.some((item) => String(item.id) === selectedSourceId)', ADMIN_JS)
        self.assertIn('const expectedCatalogType = kind === "tool" ? "tools"', ADMIN_JS)
        self.assertIn('.filter(([, value]) => isConfiguredValue(value))', ADMIN_JS)
        self.assertNotIn('["通道", categoryList.some((item) => item.id === "channel") ? singleValue("channel") : "未配置"]', ADMIN_JS)
        self.assertIn('const isConfiguredValue = (value) =>', ADMIN_JS)
        self.assertIn('"未配置", "未选择", "无", "none", "not configured"', ADMIN_JS)
        self.assertIn('renderCustomerLines(share.sender_name, share.sender_email, share.sender_phone)', ADMIN_JS)
        self.assertIn('openBusinessDetail("share",', ADMIN_JS)
        self.assertIn('分享记录 <span translate="no">', ADMIN_JS)
        self.assertIn('<h3 class="share-meta-title">报价状态</h3>${quoteState}', ADMIN_JS)

    def test_customer_picker_and_large_quote_editor_accessibility_contract(self) -> None:
        self.assertNotIn('placeholder="姓名、邮箱或手机号" autofocus', ADMIN_JS)
        self.assertIn('window.matchMedia("(min-width: 701px)").matches', ADMIN_JS)
        self.assertIn('requestAnimationFrame(() => (mode === "search" ? input : picker.querySelector(', ADMIN_JS)
        self.assertIn('.quote-customer-result:focus-visible', ADMIN_CSS)
        self.assertIn('outline: 2px solid var(--orange)', ADMIN_CSS)
        self.assertIn('content-visibility: auto', ADMIN_CSS)
        self.assertIn('contain-intrinsic-block-size: auto 54px', ADMIN_CSS)
        self.assertIn('width="${Number(item.image_width) || 640}"', ADMIN_CATALOG_V2)
        self.assertIn('alt_zh || item.alt_en || "设备图片"', ADMIN_CATALOG_V2)

    def test_catalog_pages_stage_cart_changes_until_summary_confirmation(self) -> None:
        for marker in (
            'id="catalog-summary-panel"',
            'id="catalog-cart-summary-list"',
            'id="catalog-summary-toggle"',
            'id="catalog-summary-close"',
        ):
            self.assertIn(marker, CUSTOMER_HTML)
        self.assertNotIn('id="catalog-draft-summary-list"', CUSTOMER_HTML)
        self.assertNotIn("drafts: new Map()", CUSTOMER_MARKETPLACE)
        self.assertIn("window.getCatalogCartSnapshot", CUSTOMER_CART)
        self.assertIn("function renderMarketplaceSummary", CUSTOMER_MARKETPLACE)
        self.assertIn("const selected = inCartQuantity > 0", CUSTOMER_MARKETPLACE)
        self.assertIn('id="catalog-summary-update"', CUSTOMER_HTML)
        self.assertIn('expected_versions: catalogMarketplaceState.pendingVersions.get(id)', CUSTOMER_MARKETPLACE)
        self.assertIn('class="catalog-product-selected-mark"', CUSTOMER_MARKETPLACE)
        self.assertIn('window.addEventListener("boten:cart-updated"', CUSTOMER_MARKETPLACE)
        self.assertIn('catalogSummary.hidden = !showCatalog', CUSTOMER_RENDERER)
        self.assertIn('catalogSummaryToggle.hidden = !showCatalog', CUSTOMER_RENDERER)
        self.assertIn('function bindCatalogSummaryDrawer()', CUSTOMER_MARKETPLACE)
        self.assertIn('panel.setAttribute("aria-modal", "true")', CUSTOMER_MARKETPLACE)
        self.assertIn('.catalog-summary-panel.open {', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('.catalog-product-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-sm); }', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('aria-labelledby="catalog-cart-summary-title"', CUSTOMER_HTML)
        self.assertNotIn('id="catalog-summary-title"', CUSTOMER_HTML)
        self.assertNotIn('class="catalog-summary-section"', CUSTOMER_HTML)
        self.assertIn('.catalog-summary-heading {', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('.catalog-summary-list { display: grid;', CUSTOMER_COMPONENTS_CSS)
        self.assertNotIn('.catalog-summary-quantity {', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('.catalog-product-card.selected {', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('.catalog-product-card.selected .catalog-add-button:disabled {', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('background: #087a55;', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('class="summary-option-code"', CUSTOMER_RENDERER)
        self.assertIn('detailItems,', CUSTOMER_PRICE)
        self.assertIn('id="catalog-drawer-toggle"', CUSTOMER_HTML)
        self.assertNotIn('setMarketplaceStatus(marketplaceText("addedToCart"', CUSTOMER_MARKETPLACE)
        self.assertNotIn('.catalog-marketplace-status.success', CUSTOMER_COMPONENTS_CSS)
        self.assertNotIn('class="catalog-product-in-cart"', CUSTOMER_MARKETPLACE)
        self.assertIn('class="catalog-quantity-label"', CUSTOMER_MARKETPLACE)
        self.assertIn('async function stageMarketplaceQuantity(optionId, target)', CUSTOMER_MARKETPLACE)
        self.assertIn('if (target === 0 && originalQuantity > 0', CUSTOMER_MARKETPLACE)
        self.assertIn('await window.confirmCartRemoval?.(message, title)', CUSTOMER_MARKETPLACE)
        self.assertIn('async function updateMarketplaceCart()', CUSTOMER_MARKETPLACE)
        self.assertIn('method: "PUT"', CUSTOMER_MARKETPLACE)
        self.assertIn('window.refreshCatalogCartOnly', CUSTOMER_MARKETPLACE)
        self.assertIn('window.refreshCatalogCartOnly = async function refreshCatalogCartOnly()', CUSTOMER_CART)
        self.assertIn('window.confirmCartRemoval = confirmCartRemoval', CUSTOMER_CART)

    def test_desktop_selection_sidebars_scroll_inside_the_viewport(self) -> None:
        self.assertIn('max-height: calc(100dvh - var(--header-height) - (2 * var(--space-lg)))', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('.summary-panel .summary-list,\n  .catalog-summary-panel .catalog-summary-list {', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('overscroll-behavior: contain;', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('scrollbar-gutter: stable;', CUSTOMER_COMPONENTS_CSS)

    def test_cart_actions_and_share_filters_are_exposed(self) -> None:
        customer_html = (WEB_ROOT / "index.html").read_text(encoding="utf-8")
        customer_state = (WEB_ROOT / "js" / "state.js").read_text(encoding="utf-8")
        self.assertNotIn('id="share-current"', customer_html)
        self.assertNotIn('id="export-print"', customer_html)
        for element_id in ("cart-share-export", "cart-inquiry", "config-edit-status", "cart-operation-status"):
            self.assertIn('id="{}"'.format(element_id), customer_html)
        for removed_id in ("cart-select-all", "cart-share-selected", "cart-pdf-selected", "cart-remove-selected"):
            self.assertNotIn('id="{}"'.format(removed_id), customer_html)
        self.assertIn("missingCount", customer_state)
        for element_id in ("share-filter-form", "share-query", "share-status-filter", "share-page-summary"):
            self.assertIn('id="{}"'.format(element_id), ADMIN_HTML)
        for removed_filter in ("share-product-filter", "share-created-from", "share-created-to"):
            self.assertNotIn('id="{}"'.format(removed_filter), ADMIN_HTML)
        self.assertIn('/shares/${button.dataset.closeShare}/status', ADMIN_JS)

    def test_customer_price_boundary_and_unified_top_selector_are_explicit(self) -> None:
        backend_routes = (BACKEND_ROOT / "config_routes.py").read_text(encoding="utf-8")
        pdf_service = (BACKEND_ROOT / "pdf_service.py").read_text(encoding="utf-8")
        customer_renderer = (WEB_ROOT / "js" / "renderer.js").read_text(encoding="utf-8")
        self.assertIn('user=Depends(staff_user)', backend_routes)
        self.assertIn('without_prices({"items": list_public_catalog_items', backend_routes)
        self.assertGreaterEqual(backend_routes.count('include_prices=False'), 2)
        self.assertIn('render_quote_pdf(result)', backend_routes)
        self.assertIn('include_prices: bool = False', pdf_service)
        for value in ('device:${m.id}', 'catalog:tools', 'catalog:accessories'):
            self.assertIn(value, customer_renderer)
        self.assertIn('window.botenShowDeviceSelection', customer_renderer)

    def test_inquiry_workflow_is_separate_from_shares_and_exposed_to_staff(self) -> None:
        backend_routes = (BACKEND_ROOT / "config_routes.py").read_text(encoding="utf-8")
        inquiry_repository = (BACKEND_ROOT / "inquiry_repository.py").read_text(encoding="utf-8")
        self.assertIn('data-view="inquiries"', ADMIN_HTML)
        self.assertIn('data-view-panel="inquiries"', ADMIN_HTML)
        self.assertIn('const STAFF_INQUIRY_API = "/api/v1/staff/inquiries"', ADMIN_JS)
        self.assertIn('${STAFF_INQUIRY_API}?', ADMIN_JS)
        self.assertIn('convert-to-quote', ADMIN_JS)
        self.assertIn('/pdf?lang=', ADMIN_JS)
        self.assertIn('renderQuoteSourceStatus', ADMIN_JS)
        self.assertIn('class="inquiry-share-layout"', ADMIN_JS)
        self.assertIn('class="share-device-summary"', ADMIN_JS)
        self.assertIn('inquiryGroups.devices.map(', ADMIN_JS)
        self.assertIn('.inquiry-share-layout { display: grid;', ADMIN_CSS)
        self.assertIn('class="inquiry-dialog-content"', CUSTOMER_CART)
        self.assertIn('.inquiry-dialog-content { min-height: 0;', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('.inquiry-dialog-card > .cart-confirm-actions { flex: 0 0 auto;', CUSTOMER_COMPONENTS_CSS)
        for marker in ('quote_add_kind', 'quote_add_device', 'quote_add_source', 'data-delete-quote-line', 'reference_price', 'price_overridden'):
            self.assertIn(marker, ADMIN_JS)
        self.assertIn('const isLockedQuoteLine', ADMIN_JS)
        self.assertIn('device_specifications', ADMIN_JS)
        self.assertIn('item.customer_email_snapshot?.trim()', ADMIN_JS)
        self.assertIn('source_inquiry_id', ADMIN_JS)
        self.assertIn('idempotency_key: crypto.randomUUID?.()', ADMIN_JS)
        self.assertIn('确认发送', ADMIN_JS)
        self.assertIn('restoreBusinessFilterState()', ADMIN_JS)
        self.assertIn('function canonicalCommerceItems(', ADMIN_JS)
        self.assertIn('function aggregateCommerceItems(', ADMIN_JS)
        self.assertIn('quote-commerce-group-title', ADMIN_JS)
        self.assertIn('quote-customer-summary', ADMIN_JS)
        self.assertIn('openRecipientPicker', ADMIN_JS)
        self.assertIn('name="manual_address"', ADMIN_JS)
        self.assertIn('name="manual_customer"', ADMIN_JS)
        self.assertIn('event.submitter?.value !== "apply"', ADMIN_JS)
        self.assertNotIn('openManualCustomerEditor', ADMIN_JS)
        self.assertIn('customer_phone:', ADMIN_JS)
        self.assertIn('手动填写本次报价信息', ADMIN_JS)
        self.assertIn('class="quote-customer-result"', ADMIN_JS)
        self.assertNotIn('name="recipient_query"', ADMIN_JS)
        self.assertIn('item.kind === "product" ? "设备基础价格"', ADMIN_JS)
        self.assertIn('event.target.matches(".quote-qty-input, .quote-price-input")', ADMIN_JS)
        self.assertIn('.quote-edit-row:focus-within .quote-item-name', ADMIN_CSS)
        self.assertIn('.quote-commerce-group-title { position: sticky;', ADMIN_CSS)
        self.assertIn('@router.get("/staff/inquiries")', backend_routes)
        self.assertIn('@router.post("/staff/inquiries/{inquiry_id}/convert-to-quote"', backend_routes)
        self.assertIn('def inquiry_quote_items(', inquiry_repository)

    def test_customer_page_restores_visible_device_or_first_in_catalog_order(self) -> None:
        customer_state = (WEB_ROOT / "js" / "state.js").read_text(encoding="utf-8")
        customer_renderer = (WEB_ROOT / "js" / "renderer.js").read_text(encoding="utf-8")
        self.assertIn('sessionStorage.getItem("boten-page-device-state")', customer_state)
        self.assertIn('configData.models.filter((model) => model.navigationVisible !== false)', customer_state)
        self.assertIn('visibleModels.find((model) => model.id === preferredModelId)', customer_state)
        self.assertIn('visibleModels[0] || { id: null, categories: [], colors: [] }', customer_state)
        self.assertIn('if (saved?.currentModelId !== firstModel.id) saved = null;', customer_state)
        self.assertIn('const selectionViewStorageKey = "boten-page-selection-view"', customer_renderer)
        self.assertIn('return "home"', customer_renderer)
        self.assertIn('navigation !== "reload" && navigation !== "back_forward"', customer_renderer)
        self.assertNotIn('applySelectionView("none")', customer_renderer)

    def test_cart_cards_and_destructive_confirmation_use_the_page_design_system(self) -> None:
        self.assertIn('class="cart-item-toolbar"', CUSTOMER_CART)
        self.assertIn('btn btn-secondary btn-sm cart-item-details', CUSTOMER_CART)
        self.assertIn('confirmCartRemoval(message, title)', CUSTOMER_CART)
        self.assertIn('dialog.className = "share-dialog cart-confirm-dialog"', CUSTOMER_CART)
        self.assertNotIn('window.confirm(', CUSTOMER_CART)
        self.assertIn('continueEditingTitle', CUSTOMER_CART)
        self.assertNotIn('window.confirm(message)', CUSTOMER_CART)
        self.assertIn('width: min(525px, 80vw)', CUSTOMER_COMPONENTS_CSS)
        self.assertIn('id="cancel-config-edit" class="btn btn-secondary btn-sm config-edit-cancel"', CUSTOMER_HTML)

    def test_cart_device_edit_uses_the_loaded_snapshot_model(self) -> None:
        self.assertIn("const loadedModelId = state.getSnapshot().currentModelId", CUSTOMER_CART)
        self.assertIn("window.botenShowDeviceSelection?.(loadedModelId)", CUSTOMER_CART)
        self.assertIn("if (!deviceShown)", CUSTOMER_CART)

    def test_product_mapping_v2_supports_device_specific_notes(self) -> None:
        self.assertIn('state.mappingEditor.selected', ADMIN_CATALOG_V2)
        self.assertIn('optionalCategories(catalog.items || [])', ADMIN_CATALOG_V2)
        self.assertIn('data-edit-mapping-note', ADMIN_CATALOG_V2)
        self.assertIn('optional_config_overrides', ADMIN_CATALOG_V2)
        self.assertIn('mapping-option-code', ADMIN_CATALOG_V2)
        self.assertIn('option-special-note', CUSTOMER_RENDERER)

    def test_catalog_v2_exposes_three_roots_and_manual_bilingual_crud(self) -> None:
        for root_id in ("catalog-optional", "catalog-tools", "catalog-accessories"):
            self.assertIn(root_id, ADMIN_CATALOG_V2)
        self.assertIn('/api/v1/admin/catalog/categories', ADMIN_CATALOG_V2)
        self.assertIn('/api/v1/admin/catalog/items', ADMIN_CATALOG_V2)
        self.assertIn('translation_status', ADMIN_CATALOG_V2)
        self.assertIn('/api/v1/admin/catalog/translation-draft', ADMIN_CATALOG_V2)
        self.assertIn('data-catalog-root', ADMIN_CATALOG_V2)
        self.assertNotIn('data-catalog-translation-filter', ADMIN_CATALOG_V2)
        self.assertNotIn('catalogReview', ADMIN_CATALOG_V2)
        self.assertNotIn('id="product-translation-draft"', ADMIN_HTML)
        self.assertNotIn('<span>翻译状态</span>', ADMIN_HTML)
        # Simultaneous bilingual editing is exercised by browser_admin_bilingual_filters.cjs.
        self.assertNotIn('右上角切换当前编辑的内容语言', ADMIN_CATALOG_V2)

    def test_catalog_item_editor_uses_shared_editor_card_layout(self) -> None:
        for marker in (
            'class="catalog-dialog-footer"',
            'class="catalog-dialog-footer-actions"',
            'class="catalog-field-list"',
            'class="catalog-field catalog-image-field"',
            'class="compact-check catalog-footer-enabled"',
        ):
            self.assertIn(marker, ADMIN_CATALOG_V2)
        self.assertIn('dialogClass: "catalog-item-editor-dialog"', ADMIN_CATALOG_V2)
        self.assertIn('<select name="category_id" required><option value="">请选择分类</option>', ADMIN_CATALOG_V2)
        self.assertIn('itemCategoryOptions(selectedCategoryId, catalogType)', ADMIN_CATALOG_V2)
        self.assertNotIn('type="hidden" value="${escapeHtml(selectedCategoryId)}"', ADMIN_CATALOG_V2)

    def test_catalog_editors_use_aligned_rows_and_footer_status_controls(self) -> None:
        self.assertIn('footerControl = ""', ADMIN_CATALOG_V2)
        self.assertIn('class="compact-check catalog-footer-enabled"', ADMIN_CATALOG_V2)
        self.assertIn('<span>启用分类</span>', ADMIN_CATALOG_V2)
        self.assertIn('<span>启用${labels.singular}</span>', ADMIN_CATALOG_V2)
        self.assertIn('catalog-field catalog-image-field', ADMIN_CATALOG_V2)
        self.assertIn('<span>人民币参考价格</span><input name="price_cny"', ADMIN_CATALOG_V2)
        self.assertIn('<span>美元参考价格</span><input name="price_usd"', ADMIN_CATALOG_V2)
        self.assertLess(
            ADMIN_CATALOG_V2.index('catalog-field catalog-image-field'),
            ADMIN_CATALOG_V2.index('${translationFields(item || {}'),
        )
        self.assertIn('.catalog-image-field { align-items: center;', ADMIN_CSS)
        self.assertIn('.catalog-footer-enabled {', ADMIN_CSS)
        self.assertIn('.language-value-field > [data-content-lang] { grid-column: 2;', ADMIN_CSS)

    def test_catalog_image_preview_follows_complete_image_design_rule(self) -> None:
        self.assertIn('.catalog-image-preview { position: relative;', ADMIN_CSS)
        self.assertIn('padding: 8px;', ADMIN_CSS)
        self.assertIn('.catalog-image-preview img { position: absolute; inset: 8px;', ADMIN_CSS)
        self.assertIn('object-fit: contain;', ADMIN_CSS)
        self.assertIn('object-position: center;', ADMIN_CSS)

    def test_device_editor_v2_has_base_options_and_price_variants(self) -> None:
        for panel_id in ("editor-panel-base-options", "editor-panel-pricing", "editor-panel-options"):
            self.assertIn('id="{}"'.format(panel_id), ADMIN_HTML)
        self.assertIn('motor', ADMIN_CATALOG_V2)
        self.assertIn('power', ADMIN_CATALOG_V2)
        self.assertIn('channel', ADMIN_CATALOG_V2)
        self.assertIn('price_cny_minor', ADMIN_CATALOG_V2)
        self.assertIn('price_usd_minor', ADMIN_CATALOG_V2)
        self.assertIn('base-option-row-simple', ADMIN_CATALOG_V2)
        self.assertIn('base-option-row-power', ADMIN_CATALOG_V2)
        self.assertNotIn('data-base-price-confirmed', ADMIN_CATALOG_V2)
        self.assertNotIn('data-variant-confirmed', ADMIN_CATALOG_V2)
        self.assertNotIn('<span>价格已确认</span>', ADMIN_CATALOG_V2)

    def test_device_enabled_control_is_in_the_dialog_footer(self) -> None:
        footer = ADMIN_HTML.index('<footer class="product-dialog-footer">')
        enabled = ADMIN_HTML.index('name="enabled"', footer)
        actions = ADMIN_HTML.index('class="product-dialog-footer-actions"', enabled)
        self.assertLess(footer, enabled)
        self.assertLess(enabled, actions)

    def test_product_editor_warns_for_every_unsaved_module(self) -> None:
        self.assertIn('function productEditorSnapshot()', ADMIN_CATALOG_V2)
        self.assertIn('selected: Array.from(editor.selected || []).sort()', ADMIN_CATALOG_V2)
        self.assertIn('window.hasUnsavedProductChanges', ADMIN_CATALOG_V2)
        self.assertIn('window.addEventListener("beforeunload"', ADMIN_CATALOG_V2)
        self.assertIn('className = "confirm-dialog"', ADMIN_JS)
        self.assertIn('dialog.classList.contains("confirm-dialog")', ADMIN_JS)
        self.assertIn('aria-describedby', ADMIN_JS)
        self.assertIn('继续编辑', ADMIN_JS)

    def test_color_editor_uses_aligned_controls_without_exposing_color_code(self) -> None:
        self.assertIn('class="color-state-controls"', ADMIN_CATALOG_V2)
        self.assertIn('aria-label="选择前端显示的文字颜色"', ADMIN_CATALOG_V2)
        self.assertNotIn('<code>${escapeHtml(color.display_color', ADMIN_CATALOG_V2)
        self.assertIn('const TEXT_COLOR_PRESETS', ADMIN_CATALOG_V2)
        for label in ("红色", "绿色", "蓝色", "黄色", "黑色", "灰色"):
            self.assertIn(label, ADMIN_CATALOG_V2)
        self.assertIn('<select data-color-field="display_color"', ADMIN_CATALOG_V2)
        self.assertIn('style="color:${escapeOptionHtml(displayColor)}"', CUSTOMER_RENDERER)
        self.assertIn('.product-dialog .color-image-preview img', ADMIN_CSS)
        self.assertIn('aspect-ratio: 2 / 1;', ADMIN_CSS)
        self.assertIn('position: absolute; inset: 8px;', ADMIN_CSS)
        self.assertIn('width: calc(100% - 16px); height: calc(100% - 16px);', ADMIN_CSS)
        self.assertIn('object-fit: contain;', ADMIN_CSS)

    def test_pages_expose_skip_links_and_complete_tab_semantics(self) -> None:
        self.assertIn('class="skip-link" href="#admin-content"', ADMIN_HTML)
        self.assertIn('class="skip-link" href="#main-content"', CUSTOMER_HTML)
        self.assertIn('role="tab" aria-selected="true" aria-controls="editor-panel-basic"', ADMIN_HTML)
        self.assertIn('role="tablist" aria-label="配置分类"', CUSTOMER_HTML)
        self.assertIn('aria-controls="options-panel"', CUSTOMER_RENDERER)

    def test_customer_accessible_names_follow_the_selected_language(self) -> None:
        for key in (
            "skipToContent", "languageSwitcher", "cartCount", "configurationArea",
            "gallery", "previousImage", "nextImage", "appearanceSelection",
            "motorSelection", "powerSelection", "channelSelection",
            "deviceConfiguration", "categoryTabs", "catalogTabs", "catalogCategories",
            "jumpTo", "colorSwatch",
        ):
            self.assertIn(f'{key}:', CUSTOMER_LANGUAGE)
        self.assertIn('skipLink.textContent = text.skipToContent', CUSTOMER_LANGUAGE)
        self.assertIn('gallery.setAttribute("aria-label", text.gallery)', CUSTOMER_LANGUAGE)
        self.assertIn('categoryTabs.setAttribute("aria-label", text.categoryTabs)', CUSTOMER_LANGUAGE)
        self.assertIn('catalogCategories.setAttribute("aria-label", text.catalogCategories)', CUSTOMER_LANGUAGE)
        self.assertIn('window.botenI18n?.t("slide")', CUSTOMER_RENDERER)
        self.assertIn('window.botenI18n?.t("jumpTo")', CUSTOMER_RENDERER)
        self.assertIn('prefersReducedMotion() ? "auto" : "smooth"', CUSTOMER_RENDERER)

    def test_catalog_filtering_and_hash_navigation_are_restorable(self) -> None:
        self.assertIn('id="mapping-search"', ADMIN_HTML)
        self.assertIn('data-mapping-filter="selected"', ADMIN_HTML)
        self.assertIn('window.location.hash = view', ADMIN_JS)
        self.assertIn('window.addEventListener("hashchange"', ADMIN_JS)

    def test_customer_drawers_manage_focus_and_background_inertness(self) -> None:
        self.assertIn('region.inert = true', CUSTOMER_RENDERER)
        self.assertIn('previousFocus?.focus({ preventScroll: true })', CUSTOMER_RENDERER)
        self.assertIn('trapCartFocus(event)', CUSTOMER_CART)
        self.assertIn('panel._returnFocus?.focus({ preventScroll: true })', CUSTOMER_CART)

    def test_account_management_uses_separate_safe_workflows(self) -> None:
        for dialog_id in ("user-dialog", "user-role-dialog", "user-password-dialog", "user-archive-dialog"):
            self.assertIn('id="{}"'.format(dialog_id), ADMIN_HTML)
        self.assertIn('id="user-search"', ADMIN_HTML)
        self.assertIn('id="user-archived-filter"', ADMIN_HTML)
        self.assertIn('data-field-error="email"', ADMIN_HTML)
        self.assertIn('class ApiError extends Error', ADMIN_JS)
        self.assertIn('ACCOUNT_ERROR_TEXT_ZH', ADMIN_JS)
        self.assertIn('ACCOUNT_ERROR_TEXT_EN', ADMIN_JS)
        self.assertIn('applyUserMutation(result', ADMIN_JS)
        self.assertIn('操作已保存，但列表同步失败', ADMIN_JS)
        self.assertIn('button.setAttribute("aria-busy", "true")', ADMIN_JS)
        self.assertIn('/archive`, { method: "POST"', ADMIN_JS)
        self.assertIn('/restore`, { method: "POST"', ADMIN_JS)


if __name__ == "__main__":
    unittest.main()
