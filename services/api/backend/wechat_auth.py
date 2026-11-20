"""WeChat service-account OAuth for the customer website."""
import json
import logging
import os
import re
import secrets
import sqlite3
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Literal
from urllib.error import URLError
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, build_opener

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

from .account_errors import AccountError
from .auth_routes import (
    LoginRequest, RegisterRequest, authenticate_login, bearer_token, current_user,
    registration_arguments, registration_conflict,
)
from .database import get_connection
from .rate_limit import enforce
from .reauth_service import verify_sensitive_password
from .security import hash_token, to_iso, utc_now
from .user_repository import PUBLIC_USER_FIELDS, _public, create_session, create_user


PREFIX = "/api/v1/auth/wechat"
CALLBACK = PREFIX + "/callback"
COOKIE = "__Host-boten_wechat_flow"
PROVIDER = "wechat_web"
FLOW_LIFETIME = timedelta(minutes=10)
router = APIRouter(prefix=PREFIX, tags=["auth"])


class RedactWechatCallback(logging.Filter):
    def filter(self, record):
        args = record.args
        return not (isinstance(args, tuple) and len(args) == 5 and str(args[2]).split("?", 1)[0] == CALLBACK)


logging.getLogger("uvicorn.access").addFilter(RedactWechatCallback())


@dataclass(frozen=True)
class WechatSettings:
    app_id: str
    app_secret: str = field(repr=False)
    origin: str


def wechat_settings():
    if os.getenv("BOTEN_WECHAT_WEB_ENABLED") != "1":
        return None
    app_id = os.getenv("BOTEN_WECHAT_APP_ID", "").strip()
    app_secret = os.getenv("BOTEN_WECHAT_APP_SECRET", "").strip()
    origin = os.getenv("BOTEN_WECHAT_ORIGIN", "").strip().rstrip("/")
    try:
        parsed = urlsplit(origin)
        if (not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", app_id) or not app_secret or
                parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or
                parsed.path or parsed.query or parsed.fragment or parsed.port not in (None, 443) or
                origin != "https://" + parsed.netloc):
            return None
    except ValueError:
        return None
    hostname = parsed.hostname
    canonical = "https://" + (f"[{hostname}]" if ":" in hostname else hostname)
    return WechatSettings(app_id, app_secret, canonical)


def checked_settings(request: Request):
    settings = wechat_settings()
    if not settings or request.url.hostname != urlsplit(settings.origin).hostname:
        raise HTTPException(status_code=404, detail="WeChat sign-in unavailable")
    if request.headers.get("origin", settings.origin) != settings.origin:
        raise AccountError("ACCOUNT_PERMISSION_DENIED", status_code=403)
    return settings


def checked_destination(value: str) -> str:
    # Restore only public, site-root pages. Password fields, authorization values
    # and arbitrary destinations never travel through the OAuth round trip.
    try:
        parsed = urlsplit(value)
    except ValueError:
        raise HTTPException(status_code=422, detail="Invalid return page") from None
    path = unquote(parsed.path)
    if (parsed.scheme or parsed.netloc or not value.startswith("/") or value.startswith("//")
            or path not in ("/", "/index.html", "/account/", "/account/index.html")
            or any(ord(char) < 32 or char == "\\" for char in unquote(value))):
        raise HTTPException(status_code=422, detail="Invalid return page")
    query = [(key, item) for key, item in parse_qsl(parsed.query) if key in ("share", "model", "lang", "view")]
    return urlunsplit(("", "", parsed.path, urlencode(query), parsed.fragment))


def redirect_result(path: str, status: str) -> RedirectResponse:
    parsed = urlsplit(path)
    query = [*parse_qsl(parsed.query), ("wechat", status)]
    destination = urlunsplit(("", "", parsed.path, urlencode(query), parsed.fragment))
    return RedirectResponse(destination, status_code=303, headers={"Referrer-Policy": "no-referrer"})


def browser_hash(request: Request) -> str:
    cookie = request.cookies.get(COOKIE, "")
    return hash_token(cookie) if re.fullmatch(r"[0-9a-f]{48}", cookie) else ""


def delete_browser_cookie(response: Response):
    response.delete_cookie(COOKIE, path="/", secure=True, httponly=True, samesite="lax")


class RejectRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def exchange_wechat_code(settings: WechatSettings, code: str) -> str:
    query = urlencode(dict(appid=settings.app_id, secret=settings.app_secret, code=code,
                           grant_type="authorization_code"))
    try:
        opener = build_opener(RejectRedirect())
        with opener.open("https://api.weixin.qq.com/sns/oauth2/access_token?" + query, timeout=8) as response:
            payload = json.loads(response.read(16384))
    except (URLError, TimeoutError, OSError, ValueError):
        raise ValueError("WeChat code exchange failed") from None
    open_id = payload.get("openid") if isinstance(payload, dict) else None
    if not isinstance(open_id, str) or not 1 <= len(open_id) <= 128 or payload.get("errcode"):
        raise ValueError("WeChat did not return an identity")
    return open_id


@router.get("/available")
def available(request: Request):
    settings = wechat_settings()
    return {"enabled": bool(settings and request.url.hostname == urlsplit(settings.origin).hostname)}


@router.get("/start")
def start(request: Request, return_to: str = Query("/", max_length=800)):
    settings = checked_settings(request)
    destination = checked_destination(return_to)
    enforce("wechat-start:" + (request.client.host if request.client else "unknown"), limit=30, window_seconds=300)
    state, browser = secrets.token_hex(24), secrets.token_hex(24)
    now = utc_now()
    with get_connection() as db:
        db.execute("DELETE FROM wechat_oauth_flows WHERE expires_at <= ? OR browser_hash = ?",
                   (to_iso(now), browser_hash(request)))
        db.execute("""
            INSERT INTO wechat_oauth_flows(state_hash, browser_hash, app_id, return_to, expires_at, status)
            VALUES(?, ?, ?, ?, ?, 'started')
        """, (hash_token(state), hash_token(browser), settings.app_id, destination, to_iso(now + FLOW_LIFETIME)))
    params = dict(appid=settings.app_id, redirect_uri=settings.origin + CALLBACK, response_type="code",
                  scope="snsapi_base", state=state)
    response = RedirectResponse("https://open.weixin.qq.com/connect/oauth2/authorize?" + urlencode(params) + "#wechat_redirect",
                                status_code=303, headers={"Referrer-Policy": "no-referrer"})
    response.set_cookie(COOKIE, browser, max_age=int(FLOW_LIFETIME.total_seconds()), path="/",
                        secure=True, httponly=True, samesite="lax")
    return response


@router.get("/callback")
def callback(request: Request, state: str = "", code: str = ""):
    try:
        settings = checked_settings(request)
    except HTTPException as error:
        if error.status_code != 404:
            raise
        return redirect_result("/", "error")
    browser = browser_hash(request)
    if not browser or not re.fullmatch(r"[0-9a-f]{48}", state):
        return redirect_result("/", "error")
    now = to_iso(utc_now())
    digest = hash_token(state)
    with get_connection() as db:
        flow = db.execute("""
            UPDATE wechat_oauth_flows SET status='exchanging'
            WHERE state_hash=? AND browser_hash=? AND app_id=? AND expires_at>? AND status='started'
            RETURNING return_to
        """, (digest, browser, settings.app_id, now)).fetchone()
    if not flow:
        return redirect_result("/", "error")
    try:
        if not code or len(code) > 512:
            raise ValueError("Missing or invalid code")
        open_id = exchange_wechat_code(settings, code)
    except ValueError:
        with get_connection() as db:
            db.execute("DELETE FROM wechat_oauth_flows WHERE state_hash=?", (digest,))
        response = redirect_result(flow["return_to"], "error")
        delete_browser_cookie(response)
        return response
    with get_connection() as db:
        verified = db.execute("""
            UPDATE wechat_oauth_flows SET status='verified', open_id=?
            WHERE state_hash=? AND expires_at>?
        """, (open_id, digest, to_iso(utc_now()))).rowcount
    return redirect_result(flow["return_to"], "finish" if verified else "error")


class FinishRequest(LoginRequest, RegisterRequest):
    mode: Literal["login", "register"] | None = None
    password: str = Field(default="", max_length=1024)


def customer_only(user):
    if not user or user["role"] != "customer" or not user["enabled"] or user["deleted_at"]:
        raise AccountError("ACCOUNT_PERMISSION_DENIED", status_code=403)


def flow_for(db, browser, app_id):
    flow = db.execute("""
        SELECT state_hash, open_id FROM wechat_oauth_flows
        WHERE browser_hash=? AND app_id=? AND status='verified' AND expires_at>?
    """, (browser, app_id, to_iso(utc_now()))).fetchone()
    if not flow:
        raise AccountError("WECHAT_FLOW_EXPIRED", status_code=409)
    return flow


def bound_user(db, app_id, open_id):
    return db.execute("""
        SELECT user_id FROM wechat_identities WHERE provider=? AND app_id=? AND open_id=?
    """, (PROVIDER, app_id, open_id)).fetchone()


def load_user(db, user_id):
    return _public(db.execute("SELECT " + PUBLIC_USER_FIELDS + " FROM users WHERE id=?", (user_id,)).fetchone())


@router.post("/finish")
def finish(payload: FinishRequest, request: Request, response: Response):
    settings = checked_settings(request)
    browser = browser_hash(request)
    with get_connection() as db:
        flow = flow_for(db, browser, settings.app_id)
    arguments = None
    proof = None
    if payload.mode == "login":
        proof = authenticate_login(payload, request)
        customer_only(proof)
    elif payload.mode == "register":
        enforce("register:{}".format(request.client.host if request.client else "unknown"), limit=10, window_seconds=3600)
        arguments = registration_arguments(payload, request)
    try:
        with get_connection() as db:
            db.execute("BEGIN IMMEDIATE")
            latest = flow_for(db, browser, settings.app_id)
            if latest["state_hash"] != flow["state_hash"]:
                raise AccountError("WECHAT_FLOW_EXPIRED", status_code=409)
            binding = bound_user(db, settings.app_id, flow["open_id"])
            if binding:
                if arguments or (proof and proof["id"] != binding["user_id"]):
                    raise AccountError("WECHAT_ALREADY_BOUND", status_code=409)
                user = load_user(db, binding["user_id"])
                customer_only(user)
                if proof and user["version"] != proof["version"]:
                    raise AccountError("ACCOUNT_VERSION_CONFLICT", status_code=409)
            elif arguments or proof:
                user = create_user(**arguments, db=db) if arguments else load_user(db, proof["id"])
                customer_only(user)
                if proof and user["version"] != proof["version"]:
                    raise AccountError("ACCOUNT_VERSION_CONFLICT", status_code=409)
                existing = db.execute("""
                    SELECT 1 FROM wechat_identities WHERE provider=? AND app_id=? AND user_id=?
                """, (PROVIDER, settings.app_id, user["id"])).fetchone()
                if existing:
                    raise AccountError("WECHAT_ALREADY_BOUND", status_code=409)
                db.execute("""
                    INSERT INTO wechat_identities(provider, app_id, open_id, user_id)
                    VALUES(?, ?, ?, ?)
                """, (PROVIDER, settings.app_id, flow["open_id"], user["id"]))
            else:
                return {"status": "needs_account"}
            session = create_session(user, provider=PROVIDER, db=db)
            db.execute("DELETE FROM wechat_oauth_flows WHERE state_hash=?", (flow["state_hash"],))
    except sqlite3.IntegrityError:
        if arguments:
            raise registration_conflict(arguments)
        raise AccountError("WECHAT_ALREADY_BOUND", status_code=409)
    delete_browser_cookie(response)
    return {"status": "signed_in", "user": user, "session": session}


@router.post("/cancel", status_code=204)
def cancel(request: Request, response: Response):
    checked_settings(request)
    with get_connection() as db:
        db.execute("DELETE FROM wechat_oauth_flows WHERE browser_hash=?", (browser_hash(request),))
    delete_browser_cookie(response)


@router.get("/binding")
def binding_status(user=Depends(current_user)):
    customer_only(user)
    with get_connection() as db:
        bound = db.execute("SELECT 1 FROM wechat_identities WHERE provider=? AND user_id=?",
                           (PROVIDER, user["id"])).fetchone()
    return {"bound": bool(bound)}


class UnlinkRequest(BaseModel):
    current_password: str = Field(max_length=1024)


@router.post("/unlink")
def unlink(payload: UnlinkRequest, token=Depends(bearer_token), user=Depends(current_user)):
    customer_only(user)
    verify_sensitive_password(user["id"], payload.current_password)
    with get_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        latest = load_user(db, user["id"])
        customer_only(latest)
        if latest["version"] != user["version"]:
            raise AccountError("ACCOUNT_VERSION_CONFLICT", status_code=409)
        session = db.execute("SELECT auth_provider FROM sessions WHERE user_id=? AND token_hash=?",
                             (user["id"], hash_token(token))).fetchone()
        if not session:
            raise AccountError("ACCOUNT_SESSION_EXPIRED", status_code=401)
        db.execute("DELETE FROM wechat_oauth_flows WHERE EXISTS (SELECT 1 FROM wechat_identities "
                   "WHERE user_id=? AND provider=? AND app_id=wechat_oauth_flows.app_id AND open_id=wechat_oauth_flows.open_id)",
                   (user["id"], PROVIDER))
        db.execute("DELETE FROM wechat_identities WHERE provider=? AND user_id=?", (PROVIDER, user["id"]))
        db.execute("DELETE FROM sessions WHERE user_id=? AND auth_provider=?", (user["id"], PROVIDER))
    return {"session_revoked": session["auth_provider"] == PROVIDER}
