from fastapi.testclient import TestClient

from backend.auth_routes import current_user
from backend.database import get_connection
from backend.main import app
from backend.seed import seed


def test_kit_cart_api_is_user_scoped_versioned_and_hides_prices():
    seed()
    with get_connection() as db:
        product_id, option_id = db.execute("""SELECT po.product_id,po.option_id FROM product_options po
            JOIN products p ON p.id=po.product_id JOIN options o ON o.id=po.option_id
            JOIN categories c ON c.id=o.category_id WHERE po.enabled=1 AND p.enabled=1
            AND o.enabled=1 AND o.deleted_at IS NULL AND c.enabled=1 AND c.catalog_type='optional' LIMIT 1""").fetchone()
        for user_id in ('kit-api-a', 'kit-api-b'):
            db.execute('INSERT INTO users(id,role,email) VALUES (?, ?, ?)', (user_id, 'customer', user_id + '@example.invalid'))
    app.dependency_overrides[current_user] = lambda: {'id': 'kit-api-a', 'role': 'customer'}
    try:
        with TestClient(app) as client:
            payload = {'product_id': product_id, 'option_id': option_id, 'quantity': 2, 'idempotency_key': 'kit-api-create'}
            response = client.post('/api/v1/cart/kit-items', json=payload)
            assert response.status_code == 201, response.text
            item = response.json()
            assert item['quantity'] == 2
            assert 'price' not in response.text and 'snapshot_json' not in response.text
            assert client.post('/api/v1/cart/kit-items', json=payload).json() == item
            receipt = client.get('/api/v1/cart/requests/kit-api-create')
            assert receipt.status_code == 200 and receipt.json()['operation'] == 'kit_create'
            assert 'price' not in receipt.text and 'snapshot_json' not in receipt.text
            assert client.get('/api/v1/cart/kit-items').json()['items'][0]['id'] == item['id']
            updated = client.patch('/api/v1/cart/kit-items/' + item['id'], json={'version': item['version'], 'quantity': 3})
            assert updated.status_code == 200 and updated.json()['quantity'] == 3
            assert client.patch('/api/v1/cart/kit-items/' + item['id'], json={'version': item['version'], 'quantity': 4}).status_code == 409
            app.dependency_overrides[current_user] = lambda: {'id': 'kit-api-b', 'role': 'customer'}
            assert client.get('/api/v1/cart/kit-items').json()['items'] == []
            assert client.delete('/api/v1/cart/kit-items/' + item['id'], params={'version': updated.json()['version']}).status_code == 404
    finally:
        app.dependency_overrides.pop(current_user, None)
