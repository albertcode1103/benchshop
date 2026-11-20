from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from backend import config, database, database_upgrade
from backend.main import app
from backend.user_repository import create_session, create_user, update_user


ROOT = "/api/v1/auth/wechat"
ORIGIN = "https://test.example.invalid"


@pytest.fixture
def isolated(tmp_path, monkeypatch):
    for module in (config, database, database_upgrade):
        monkeypatch.setattr(module, "DATABASE_PATH", tmp_path / "test.db")
    database_upgrade.upgrade_database()
    monkeypatch.setenv("BOTEN_WECHAT_WEB_ENABLED", "1")
    monkeypatch.setenv("BOTEN_WECHAT_ORIGIN", ORIGIN)
    monkeypatch.setenv("BOTEN_WECHAT_APP_ID", "wx-test")
    monkeypatch.setenv("BOTEN_WECHAT_APP_SECRET", "test-secret")
    return TestClient(app, base_url=ORIGIN, follow_redirects=False)


def start(client):
    result = client.get(ROOT + "/start", params={"return_to": "/?share=123456#catalog"})
    assert result.status_code == 303
    return parse_qs(urlsplit(result.headers["location"]).query)["state"][0]


def authorize(client, state):
    return client.get(ROOT + "/callback", params={"state": state, "code": "test-code"})


def test_wechat_binding_checks_original_credentials_and_revokes_only_wechat_sessions(isolated, monkeypatch):
    from backend import wechat_auth

    client = isolated
    calls = []
    monkeypatch.setattr(wechat_auth, "exchange_wechat_code", lambda settings, code: calls.append(code) or "openid")
    user = create_user("example@example.invalid", None, "correct-password", display_name="Customer")
    password_token = create_session(user)["token"]
    state = start(client)
    other = TestClient(app, base_url=ORIGIN, follow_redirects=False)
    assert "wechat=error" in authorize(other, state).headers["location"]
    assert calls == []
    callback = authorize(client, state)
    assert callback.headers["location"] == "/?share=123456&wechat=finish#catalog"
    assert callback.headers["cache-control"] == "no-store"
    assert callback.headers["referrer-policy"] == "no-referrer"
    assert "wechat=error" in authorize(client, state).headers["location"]
    assert calls == ["test-code"]
    assert client.post(ROOT + "/finish", json={}, headers={"Origin": "https://malicious.invalid"}).status_code == 403
    assert client.post(ROOT + "/finish", json={}).json() == {"status": "needs_account"}
    login = {"mode": "login", "identifier": user["email"], "password": "wrong"}
    assert client.post(ROOT + "/finish", json=login).status_code == 401
    login["password"] = "correct-password"
    success = client.post(ROOT + "/finish", json=login)
    assert success.status_code == 200
    assert success.json()["user"]["id"] == user["id"]
    first = success.json()["session"]["token"]
    assert client.post(ROOT + "/finish", json={}).status_code == 409
    authorize(client, start(client))
    returning = client.post(ROOT + "/finish", json={}).json()
    assert returning["user"]["id"] == user["id"]
    unlinked = client.post(ROOT + "/unlink", json={"current_password": "correct-password"},
                           headers={"Authorization": "Bearer " + returning["session"]["token"]})
    assert unlinked.status_code == 200
    assert unlinked.json() == {"session_revoked": True}
    for token, expected in ((first, 401), (returning["session"]["token"], 401), (password_token, 200)):
        assert client.get("/api/v1/auth/me", headers={"Authorization": "Bearer " + token}).status_code == expected


def test_disabled_wechat_and_unsafe_return_path(isolated, monkeypatch):
    client = isolated
    assert client.get(ROOT + "/start", params={"return_to": "//malicious.invalid/"}).status_code == 422
    monkeypatch.setenv("BOTEN_WECHAT_WEB_ENABLED", "0")
    assert client.get(ROOT + "/available").json() == {"enabled": False}
    assert client.get(ROOT + "/start").status_code == 404


def test_wechat_registration_is_atomic_and_customer_only(isolated, monkeypatch):
    from backend import wechat_auth

    client = isolated
    monkeypatch.setattr(wechat_auth, "exchange_wechat_code", lambda settings, code: "new-openid")
    staff = create_user("staff@example.invalid", None, "correct-password", role="sales")
    authorize(client, start(client))
    assert client.post(ROOT + "/finish", json={"mode": "login", "identifier": staff["email"],
                                               "password": "correct-password"}).status_code == 403
    data = {"mode": "register", "display_name": "New Customer", "email": "new@example.invalid",
            "phone": "13911111111", "phone_country": "CN", "password": "correct-password"}
    result = client.post(ROOT + "/finish", json=data)
    assert result.status_code == 200
    user = result.json()["user"]
    assert user["role"] == "customer"
    update_user(user["id"], {"role": "sales"})
    authorize(client, start(client))
    assert client.post(ROOT + "/finish", json={}).status_code == 403


def test_wechat_wrong_account_and_provider_failure_do_not_replace_binding(isolated, monkeypatch):
    from backend import wechat_auth

    client = isolated
    existing = create_user("member@example.invalid", "+8613912345678", "correct-password", phone_country="CN")
    monkeypatch.setattr(wechat_auth, "exchange_wechat_code", lambda settings, code: "first-openid")
    authorize(client, start(client))
    credentials = {"mode": "login", "identifier": existing["email"], "password": "correct-password"}
    assert client.post(ROOT + "/finish", json=credentials).status_code == 200

    monkeypatch.setattr(wechat_auth, "exchange_wechat_code", lambda settings, code: "second-openid")
    authorize(client, start(client))
    assert client.post(ROOT + "/finish", json=credentials).status_code == 409
    with database.get_connection() as db:
        assert db.execute("SELECT user_id, open_id FROM wechat_identities").fetchall()[0][:] == (existing["id"], "first-openid")

    def unavailable(settings, code):
        raise ValueError("mock network failure")

    monkeypatch.setattr(wechat_auth, "exchange_wechat_code", unavailable)
    callback = authorize(client, start(client))
    assert callback.headers["location"].endswith("wechat=error#catalog")
    assert client.post(ROOT + "/finish", json={}).status_code == 409
