"""Dashboard integration tests against a migrated, disposable SQLite database."""
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from backend import config, database, database_upgrade
from backend.auth_routes import current_user
from backend.dashboard_repository import dashboard
from backend.inquiry_repository import list_staff_inquiries
from backend.main import app
from backend.quote_repository import list_quotes


NOW = datetime(2026, 9, 13, 4, tzinfo=timezone.utc)


class DashboardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix='benchshop-dashboard-')
        cls.addClassCleanup(cls.temp.cleanup)
        path = Path(cls.temp.name) / 'test.db'
        cls.patches = [patch.object(module, 'DATABASE_PATH', path) for module in (config, database, database_upgrade)]
        for item in cls.patches:
            item.start()
            cls.addClassCleanup(item.stop)
        database_upgrade.upgrade_database()
        with database.get_connection() as db:
            for user_id, role in [('admin', 'admin'), ('a', 'sales'), ('b', 'sales'), ('customer', 'customer'), ('customer2', 'customer')]:
                db.execute('INSERT INTO users(id,role,display_name,email) VALUES (?,?,?,?)', (user_id, role, user_id, user_id+'@example.invalid'))
            db.execute("INSERT INTO products(id,name,title_name,enabled) VALUES ('p','P','Product',1),('off','Off','Off',0)")
            db.execute("INSERT INTO saved_configs(id,user_id,name,product_id,snapshot_json) VALUES ('config','customer','Legacy share','p','{}')")
            for n in range(26):
                cls.inquiry(db, f'a{n:02}', 'a', updated='2026-09-09 04:00:00')
            cls.inquiry(db, 'b1', 'b')
            cls.inquiry(db, 'unassigned', None)
            cls.inquiry(db, 'boundary', 'a', updated='2026-09-10 04:00:00')
            cls.inquiry(db, 'pending', 'a')
            cls.inquiry(db, 'sent', 'a')
            cls.inquiry(db, 'closed', 'a', status='closed')
            cls.inquiry(db, 'cancelled', 'a', status='cancelled')
            cls.inquiry(db, 'beijing_today', 'b', created='2026-09-12T16:00:00+00:00')
            cls.inquiry(db, 'beijing_yesterday', 'b', created='2026-09-12T15:59:59+00:00')
            for quote_id, owner, status, valid, source in [
                ('draft_a', 'a', 'draft', None, 'pending'),
                ('draft_b', 'b', 'draft', None, None),
                ('sent_a', 'a', 'sent', '2026-09-14', 'sent'),
                ('sent_b', 'b', 'sent', '2026-09-14', None),
                ('exact_7d', 'a', 'sent', '2026-09-20T04:00:00Z', None),
                ('outside_7d', 'a', 'sent', '2026-09-20T04:00:01Z', None),
                ('expired', 'a', 'sent', '2026-09-13T04:00:00Z', None),
                ('today_valid', 'a', 'sent', '2026-09-13', None),
                ('yesterday_expired', 'a', 'sent', '2026-09-12', None),
                ('no_validity', 'a', 'sent', None, None),
                ('withdrawn', 'a', 'sent', '2026-09-14', None),
                ('archived', 'a', 'archived', '2026-09-14', None),
            ]:
                db.execute('''INSERT INTO commerce_quotes(id,user_id,title,items_json,lifecycle_status,valid_until,
                    source_type,source_document_id,created_at,updated_at) VALUES (?,?,?,'[]',?,?,?,?,'2026-09-13 00:00:00','2026-09-13 00:00:00')''',
                    (quote_id, owner, quote_id, status, valid, 'inquiry' if source else 'direct', source))
                if status == 'sent':
                    revision_id = 'revision-' + quote_id
                    db.execute("INSERT INTO quote_revisions(id,quote_id,revision_number,snapshot_json,created_by) VALUES (?,?,1,?,?)",
                               (revision_id, quote_id, json.dumps({'quote': {'valid_until': valid}}), owner))
                    db.execute("INSERT INTO quote_deliveries(id,quote_id,recipient_user_id,delivered_by,revision_id,delivered_at) VALUES (?,?,'customer',?,?,'2026-09-12 17:00:00')",
                               ('delivery-' + quote_id, quote_id, owner, revision_id))
            # Historical deliveries may carry different expiry dates.
            db.execute("INSERT INTO quote_revisions(id,quote_id,revision_number,snapshot_json,created_by) VALUES ('second-validity','today_valid',2,?,'a')",
                       (json.dumps({'quote': {'valid_until': '2026-09-16'}}),))
            db.execute("INSERT INTO quote_deliveries(id,quote_id,recipient_user_id,delivered_by,revision_id) VALUES ('second-delivery','today_valid','customer2','a','second-validity')")
            db.execute("UPDATE quote_deliveries SET status='withdrawn' WHERE quote_id='withdrawn'")
            # The current draft may also have a different historical date.
            db.execute("UPDATE commerce_quotes SET valid_until='2026-09-27' WHERE id='today_valid'")
            db.execute("INSERT INTO quotes(id,config_id,user_id,items_json,created_at) VALUES ('legacy_quote','config','a','[]','2026-09-13 00:00:00')")
            for n, (active, expires) in enumerate([(1, '2026-09-14'), (0, '2026-09-14'), (1, '2026-09-13T04:00:00Z')]):
                db.execute("INSERT INTO commerce_shares(id,code,created_by,expires_at,active,view_count,created_at) VALUES (?,?,'customer',?,?,3,'2026-09-13 00:00:00')", (f's{n}', f'10000{n}', expires, active))
            db.execute("INSERT INTO config_shares(id,config_id,code,created_by,expires_at,view_count,created_at) VALUES ('legacy','config','200000','customer','2026-09-14',2,'2026-09-13 00:00:00')")
            for kind in ('optional', 'tools', 'accessories'):
                db.execute('INSERT INTO categories(id,name,catalog_type,parent_id) VALUES (?,?,?,?)',
                           ('test-'+kind, kind, kind, 'catalog-'+kind))
                for n in range(2):
                    db.execute('INSERT INTO options(id,category_id,code,name,enabled) VALUES (?,?,?,?,?)', (kind+str(n), 'test-'+kind, kind+str(n), kind, n))

    @staticmethod
    def inquiry(db, name, owner, status='assigned', updated='2026-09-13 00:00:00', created='2026-09-13 00:00:00'):
        db.execute('''INSERT INTO customer_inquiries(id,inquiry_number,created_by,source_type,status,assigned_to,
            idempotency_key,item_count,created_at,updated_at) VALUES (?,?,'customer','cart',?,?,?,1,?,?)''',
            (name, name, status if owner else 'new', owner, name, created, updated))

    def setUp(self):
        self.clocks = [patch('backend.' + module + '.utc_now', return_value=NOW) for module in ('dashboard_repository', 'inquiry_repository', 'dashboard_rules')]
        for clock in self.clocks:
            clock.start()
        self.addCleanup(lambda: [clock.stop() for clock in reversed(self.clocks)])

    def test_roles_and_paginated_queue_match(self):
        a = dashboard({'id': 'a', 'role': 'sales'})
        b = dashboard({'id': 'b', 'role': 'sales'})
        admin = dashboard({'id': 'admin', 'role': 'admin'})
        self.assertEqual(28, a['counts']['followup'])
        self.assertEqual(26, a['counts']['stale'])
        self.assertEqual(3, b['counts']['followup'])
        self.assertEqual(32, admin['counts']['followup'])
        self.assertEqual(1, a['counts']['unassigned'])
        self.assertNotIn('admin', a)
        self.assertNotIn('admin', b)
        self.assertIn('admin', admin)
        for user in ({'id': 'a', 'role': 'sales'}, {'id': 'b', 'role': 'sales'}, {'id': 'admin', 'role': 'admin'}):
            result = dashboard(user)
            for queue in ('followup', 'stale'):
                first = list_staff_inquiries(user['id'], user['role'], page_size=20, queue=queue)
                self.assertEqual(result['counts'][queue], first['total'])
                if queue == 'followup':
                    self.assertEqual([row['id'] for row in result['tasks']['inquiries']], [row['id'] for row in first['items'][:5]])
        self.assertEqual(8, len(list_staff_inquiries('a', 'sales', page=2, queue='followup')['items']))

    def test_quote_scope_and_lifecycle_ignore_legacy_expiry(self):
        for owner, role in [('a', 'sales'), ('b', 'sales'), ('admin', 'admin')]:
            result = dashboard({'id': owner, 'role': role})
            self.assertEqual(result['counts']['due'], 0)
            self.assertEqual(result['tasks']['due'], [])
            self.assertEqual(result['counts']['drafts'], len(list_quotes(None if role == 'admin' else owner, status_filter='draft')))
        a = dashboard({'id': 'a', 'role': 'sales'})
        sent = {r['id'] for r in list_quotes('a', status_filter='sent')}
        self.assertTrue({'expired', 'yesterday_expired', 'exact_7d', 'outside_7d', 'no_validity'} <= sent)
        self.assertNotIn('sent_b', sent)
        self.assertEqual(2, a['counts']['drafts'])  # Includes legacy document once.

    def test_time_range_assigned_inquiries_and_public_shares(self):
        a = dashboard({'id': 'a', 'role': 'sales'}, 7)
        b = dashboard({'id': 'b', 'role': 'sales'}, 30)
        self.assertEqual(a['trend']['shares'], b['trend']['shares'][-7:])
        self.assertNotEqual(a['trend']['inquiries'], b['trend']['inquiries'][-7:])
        self.assertEqual('2026-09-13', a['trend']['dates'][-1])
        self.assertEqual(1, b['trend']['inquiries'][-2])
        self.assertEqual([0]*5, a['trend']['inquiries'][:5])
        self.assertEqual(4, a['trend']['shares'][-1])
        self.assertEqual({'active': 2, 'views': 11}, a['shares'])
        self.assertEqual({'active', 'closed', 'expired'}, {r['status'] for r in a['recent']['shares']})
        self.assertEqual(a['counts'], dashboard({'id': 'a', 'role': 'sales'}, 30)['counts'])
        self.assertEqual(11, a['trend']['quotes'][-1])
        self.assertEqual({'draft': 2, 'sent': 8, 'archived': 1}, a['distribution']['quotes'])
        self.assertEqual(a['counts']['followup'], a['distribution']['inquiries']['working'])
        for user_id in ('a', 'b'):
            scoped = dashboard({'id': user_id, 'role': 'sales'}, 7)
            rows = list_staff_inquiries(user_id, 'sales', scope='assigned', created_from='2026-09-13', created_to='2026-09-13')
            self.assertEqual(scoped['trend']['inquiries'][-1], rows['total'])
            rows = list_staff_inquiries(user_id, 'sales', scope='assigned', status='working')
            self.assertEqual(scoped['distribution']['inquiries']['working'], rows['total'])
        for item in a['catalog']:
            self.assertEqual((1, 2), (item['enabled'], item['total']))

    def test_catalog_counts_follow_visible_tree(self):
        def tools():
            return next(row for row in dashboard({'id': 'admin', 'role': 'admin'})['catalog']
                        if row['view'] == 'tool-catalog')

        with database.get_connection() as db:
            db.execute("INSERT INTO categories(id,name,catalog_type) VALUES ('detached','Old','tools')")
            for key, category in [('old', 'detached'), ('root', 'catalog-tools'), ('deleted', 'test-tools')]:
                db.execute("INSERT INTO options(id,category_id,code,name) VALUES (?,?,?,?)", (key, category, key, key))
            db.execute("UPDATE options SET deleted_at=CURRENT_TIMESTAMP WHERE id='deleted'")
        try:
            row = tools()
            self.assertEqual((row['enabled'], row['total'], row['unassigned']), (1, 2, 2))
            with database.get_connection() as db:
                db.execute("UPDATE categories SET enabled=0 WHERE id='catalog-tools'")
            self.assertEqual(tools()['enabled'], 0)
        finally:
            with database.get_connection() as db:
                db.execute("UPDATE categories SET enabled=1 WHERE id='catalog-tools'")
                db.execute("DELETE FROM options WHERE id IN ('old','root','deleted')")
                db.execute("DELETE FROM categories WHERE id='detached'")

    def test_audit_pagination_keeps_tied_rows_stable_across_new_writes(self):
        client = TestClient(app)
        previous = app.dependency_overrides.copy()
        self.addCleanup(lambda: (app.dependency_overrides.clear(), app.dependency_overrides.update(previous)))
        app.dependency_overrides[current_user] = lambda: {'id': 'admin', 'role': 'admin'}
        url = '/api/v1/admin/audit-logs'
        with database.get_connection() as db:
            db.executemany("""INSERT INTO audit_logs(id,user_id,action,entity_type,created_at)
                              VALUES (?,'admin','test','product','2099-01-01 00:00:00')""",
                           [(str(i),) for i in range(205)])
        first = client.get(url).json()
        self.assertEqual(len(first['items']), 200)
        with database.get_connection() as db:
            db.execute("""INSERT INTO audit_logs(id,user_id,action,entity_type,created_at)
                          VALUES ('new','admin','test','product','2099-01-01 00:00:00')""")
        last = client.get(url, params={'before': first['next_cursor']}).json()
        self.assertEqual([row['id'] for row in first['items'] + last['items']][:205],
                         [str(i) for i in reversed(range(205))])
        self.assertEqual(client.get(url + '?before=unknown').status_code, 400)
        self.assertEqual(client.get(url + '?limit=201').status_code, 422)

    def test_api_auth_validation_and_read_only(self):
        client = TestClient(app)
        previous = app.dependency_overrides.copy()
        self.addCleanup(lambda: (app.dependency_overrides.clear(), app.dependency_overrides.update(previous)))
        with database.get_connection() as db:
            before = db.execute('SELECT COUNT(*) FROM audit_logs').fetchone()[0]
        for role, user_id, expected in [('customer', 'customer', 403), ('sales', 'a', 200), ('admin', 'admin', 200)]:
            app.dependency_overrides[current_user] = lambda role=role, user_id=user_id: {'id': user_id, 'role': role}
            response = client.get('/api/v1/staff/dashboard?days=7')
            self.assertEqual(expected, response.status_code, response.text)
            if expected == 200:
                self.assertEqual(7, response.json()['days'])
                self.assertEqual(role == 'admin', 'admin' in response.json())
        self.assertEqual(422, client.get('/api/v1/staff/dashboard?days=14').status_code)
        self.assertEqual(422, client.get('/api/v1/staff/inquiries?queue=invalid').status_code)
        app.dependency_overrides.pop(current_user, None)
        self.assertEqual(401, client.get('/api/v1/staff/dashboard').status_code)
        with database.get_connection() as db:
            self.assertEqual(before, db.execute('SELECT COUNT(*) FROM audit_logs').fetchone()[0])


if __name__ == '__main__':
    unittest.main()
