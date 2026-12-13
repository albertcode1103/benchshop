import sqlite3
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Request, Response, status
from pydantic import BaseModel, Field

from .user_repository import (
    authenticate,
    create_guest,
    create_session,
    create_user,
    lookup_session,
    revoke_session,
    update_user,
    contact_conflict_field,
)
from .rate_limit import clear, enforce, refund
from .account_validation import normalize_email, normalize_phone, validate_display_name, validate_password
from .phone_countries import public_countries
from .account_errors import AccountError
from .reauth_service import verify_sensitive_password
from .security import SESSION_SECONDS


router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
SESSION_COOKIE = "__Host-benchshop_session"
STAFF_SESSION_COOKIE = "__Host-benchshop_staff_session"
SESSION_EXPIRES_HEADER = "X-BenchShop-Session-Expires"


class RegisterRequest(BaseModel):
    email: Optional[str] = None
    phone: Optional[str] = Field(default=None, max_length=80)
    phone_country: Optional[str] = None
    password: str = Field(max_length=1024)
    display_name: str = ""


class LoginRequest(BaseModel):
    identifier: Optional[str] = Field(default=None, max_length=320)
    phone: Optional[str] = Field(default=None, max_length=80)
    phone_country: Optional[str] = None
    password: str = Field(max_length=1024)
    staff_only: bool = False


class ContactUpdateRequest(BaseModel):
    current_password: str = Field(max_length=1024)
    email: Optional[str] = None
    phone: Optional[str] = Field(default=None, max_length=80)
    phone_country: Optional[str] = None


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(max_length=1024)
    new_password: str = Field(max_length=1024)
    confirm_password: str = Field(max_length=1024)


class ProfileDetailsRequest(BaseModel):
    display_name: Optional[str] = None
    gender: Optional[str] = None
    birth_date: Optional[str] = None
    signature: str = ""
    address: str = Field(default="", max_length=500)
    version: int


def browser_session_cookie(request: Request) -> Optional[str]:
    # Cookie authentication is restricted to app requests that opt in from the same origin.
    scope = request.headers.get("X-BenchShop-Session")
    if scope not in ("browser", "staff"):
        return None
    site = request.headers.get("Sec-Fetch-Site")
    origin = request.headers.get("Origin")
    if site is not None and site != "same-origin":
        return None
    if site is None and origin is not None and origin != "{}://{}".format(request.url.scheme, request.url.netloc):
        return None
    return STAFF_SESSION_COOKIE if scope == "staff" else SESSION_COOKIE


def request_token(request: Request) -> str:
    cookie_name = browser_session_cookie(request)
    if cookie_name:
        cookie = request.cookies.get(cookie_name)
        if cookie:
            return cookie
    authorization = request.headers.get("Authorization", "")
    return authorization[7:].strip() if authorization.lower().startswith("bearer ") else ""


def bearer_token(request: Request) -> str:
    token = request_token(request)
    if not token:
        raise AccountError("ACCOUNT_SESSION_EXPIRED", status_code=401)
    return token


def current_user(request: Request, token: str = Depends(bearer_token)):
    user, expires_at = lookup_session(token)
    expected_id = request.headers.get("X-BenchShop-Account")
    if user is None or (expected_id and user["id"] != expected_id):
        raise AccountError("ACCOUNT_SESSION_EXPIRED", status_code=401)
    request.state.current_user = user
    request.state.session_expires_at = expires_at
    return user


def signed_in(request: Request, response: Response, user):
    session = create_session(user)
    cookie_name = browser_session_cookie(request)
    if cookie_name:
        names = [cookie_name]
        if cookie_name == SESSION_COOKIE and user["role"] in ("admin", "sales"):
            names.append(STAFF_SESSION_COOKIE)
        for name in names:
            response.set_cookie(name, session["token"], max_age=SESSION_SECONDS,
                                httponly=True, secure=True, samesite="lax")
        session = {"expires_at": session["expires_at"]}
    return {"user": user, "session": session}


def require_admin(user=Depends(current_user)):
    if user["role"] != "admin":
        raise AccountError("ACCOUNT_PERMISSION_DENIED", status_code=403)
    return user


def require_catalog_manager(user=Depends(current_user)):
    if user["role"] not in ("admin", "sales"):
        raise AccountError("ACCOUNT_PERMISSION_DENIED", status_code=403)
    return user


@router.post("/guest")
def guest_session(request: Request):
    client = request.client.host if request.client else "unknown"
    enforce("guest:{}".format(client), limit=30, window_seconds=3600)
    user = create_guest()
    return {"user": user, "session": create_session(user)}


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, request: Request, response: Response):
    if browser_session_cookie(request) == STAFF_SESSION_COOKIE:
        raise AccountError("ACCOUNT_PERMISSION_DENIED", status_code=403)
    client = request.client.host if request.client else "unknown"
    enforce("register:{}".format(client), limit=10, window_seconds=3600)
    arguments = registration_arguments(payload, request)
    try:
        user = create_user(**arguments)
    except sqlite3.IntegrityError:
        raise registration_conflict(arguments)
    return signed_in(request, response, user)


def registration_arguments(payload: RegisterRequest, request: Request):
    email = normalize_email(payload.email)
    phone = normalize_phone(payload.phone_country, payload.phone)
    validate_display_name(payload.display_name)
    validate_password(payload.password)
    ui_language = (request.headers.get("X-UI-Language") or "zh-CN").strip().lower()
    if not phone:
        raise AccountError("ACCOUNT_PHONE_REQUIRED", field="phone")
    if ui_language.startswith("en") and not email:
        raise AccountError("ACCOUNT_EMAIL_REQUIRED", field="email")
    return dict(email=email, phone=phone, password=payload.password, display_name=payload.display_name,
                phone_country=payload.phone_country)


def registration_conflict(arguments):
    field = contact_conflict_field(arguments["email"], arguments["phone"])
    return AccountError("ACCOUNT_PHONE_DUPLICATE" if field == "phone" else "ACCOUNT_EMAIL_DUPLICATE",
                        field=field or "contact", status_code=409)


@router.post("/login")
def login(payload: LoginRequest, request: Request, response: Response):
    user = authenticate_login(payload, request)
    staff_only = payload.staff_only or browser_session_cookie(request) == STAFF_SESSION_COOKIE
    if staff_only and user["role"] not in ("admin", "sales"):
        raise AccountError("ACCOUNT_PERMISSION_DENIED", status_code=403)
    expected_id = request.headers.get("X-BenchShop-Account")
    if expected_id and user["id"] != expected_id:
        raise AccountError("ACCOUNT_PERMISSION_DENIED", status_code=403)
    return signed_in(request, response, user)


def authenticate_login(payload: LoginRequest, request: Request):
    client = request.client.host if request.client else "unknown"
    identifier = (payload.identifier or "").strip().lower()
    if not identifier:
        identifier = normalize_phone(payload.phone_country, payload.phone) or ""
    if not identifier: raise AccountError("ACCOUNT_IDENTIFIER_REQUIRED", field="identifier")
    source_key = "login-source:{}".format(client)
    admission = enforce(source_key, limit=20, window_seconds=900)
    key = "login:{}:{}".format(client, identifier)
    enforce(key, limit=5, window_seconds=900)
    user = authenticate(identifier, payload.password)
    if user is None:
        raise AccountError("ACCOUNT_CREDENTIALS_INVALID", field="password", status_code=401)
    clear(key)
    refund(source_key, admission)
    return user


@router.get("/me")
def me(request: Request, response: Response, user=Depends(current_user)):
    expires_at = getattr(request.state, "session_expires_at", None)
    if expires_at:
        response.headers[SESSION_EXPIRES_HEADER] = expires_at
    return user


@router.get("/profile")
def profile(request: Request, response: Response, user=Depends(current_user)):
    return me(request, response, user)


@router.patch("/profile/details")
def update_profile_details(payload: ProfileDetailsRequest, user=Depends(current_user)):
    fields = payload.model_fields_set
    changes = {}
    if "display_name" in fields:
        changes["display_name"] = validate_display_name(payload.display_name or "")
    gender = (payload.gender or "").strip().lower()
    if gender not in ("", "male", "female", "other"):
        raise AccountError("ACCOUNT_GENDER_INVALID", field="gender")
    birth_date = (payload.birth_date or "").strip() or None
    if birth_date:
        try:
            parsed_birth_date = date.fromisoformat(birth_date)
        except ValueError:
            raise AccountError("ACCOUNT_BIRTH_DATE_INVALID", field="birth_date")
        if parsed_birth_date > date.today() or parsed_birth_date.year < 1900:
            raise AccountError("ACCOUNT_BIRTH_DATE_INVALID", field="birth_date")
    signature = (payload.signature or "").strip()
    if len(signature) > 160:
        raise AccountError("ACCOUNT_SIGNATURE_TOO_LONG", field="signature")
    for key, value in {"gender": gender, "birth_date": birth_date, "signature": signature, "address": payload.address.strip()}.items():
        if key in fields:
            changes[key] = value
    return update_user(user["id"], changes, expected_version=payload.version)


@router.get("/countries")
def countries(lang: str = "zh"):
    return {"items": public_countries("en" if lang == "en" else "zh")}


@router.patch("/profile/contact")
def update_contact(payload: ContactUpdateRequest, user=Depends(current_user)):
    verify_sensitive_password(user["id"], payload.current_password)
    email = normalize_email(payload.email) if payload.email is not None else user.get("email")
    if payload.phone is None and payload.phone_country is None:
        country = user.get("phone_country")
        phone = normalize_phone(country, user.get("phone")) if user.get("phone") else None
    elif payload.phone is None or not payload.phone_country:
        raise AccountError("ACCOUNT_PHONE_INVALID", field="phone")
    else:
        country = payload.phone_country.upper()
        phone = normalize_phone(country, payload.phone)
    if not email and not phone: raise AccountError("ACCOUNT_CONTACT_REQUIRED", field="contact")
    try:
        result = update_user(user["id"], {"email": email, "phone": phone, "phone_country": country}, expected_version=user["version"])
    except sqlite3.IntegrityError:
        field = contact_conflict_field(email, phone, user["id"])
        raise AccountError("ACCOUNT_PHONE_DUPLICATE" if field == "phone" else "ACCOUNT_EMAIL_DUPLICATE", field=field or "contact", status_code=409)
    return result


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(payload: PasswordChangeRequest, user=Depends(current_user)):
    verify_sensitive_password(user["id"], payload.current_password)
    if payload.new_password != payload.confirm_password:
        raise AccountError("ACCOUNT_PASSWORD_CONFIRMATION_MISMATCH", field="confirm_password")
    validate_password(payload.new_password)
    update_user(user["id"], {"password": payload.new_password}, expected_version=user["version"])
    return None


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, response: Response):
    token = request_token(request)
    cookie_name = browser_session_cookie(request)
    if not token and not cookie_name:
        raise AccountError("ACCOUNT_SESSION_EXPIRED", status_code=401)
    if request.headers.get("X-BenchShop-Account") and token:
        current_user(request, token)
    if token:
        revoke_session(token)
    if cookie_name:
        response.delete_cookie(cookie_name, httponly=True, secure=True, samesite="lax")
