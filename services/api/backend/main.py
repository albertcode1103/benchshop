from contextlib import asynccontextmanager
import logging
import re
import uuid

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import cors_origin_regex, cors_origins
from .database import initialize_database, write_diagnostic_context
from .repository import get_product, get_public_product_snapshot, list_products
from .customer_payload import without_prices
from .admin_routes import router as admin_router
from .auth_routes import router as auth_router
from .wechat_auth import router as wechat_router
from .config_routes import router as config_router
from .staff_customer_routes import router as staff_customer_router
from .media_routes import admin_media_router, public_media_router
from .audit_repository import write_audit
from .user_repository import get_user_by_token
from .account_errors import AccountError


@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize_database()
    yield


app = FastAPI(
    title="BOTEN Configuration API",
    version="0.1.0",
    lifespan=lifespan,
)
logger = logging.getLogger(__name__)
from .request_limits import RequestSizeLimit
app.add_middleware(RequestSizeLimit)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins(),
    allow_origin_regex=cors_origin_regex(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "X-Quote-Read-Version"],
)


def _request_language(request: Request) -> str:
    value = request.headers.get("x-ui-language") or request.headers.get("accept-language", "zh-CN")
    return "en" if value.lower().startswith("en") else "zh-CN"


def _request_id(request: Request) -> str:
    return getattr(request.state, "request_id", uuid.uuid4().hex[:12])


@app.exception_handler(AccountError)
async def account_error_handler(request: Request, error: AccountError):
    message = error.message(_request_language(request))
    request_id = _request_id(request)
    response = JSONResponse(
        status_code=error.status_code,
        content={"detail": message, "error": {"code": error.code, "field": error.field, "params": error.params}, "request_id": request_id},
    )
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Error-Code"] = error.code
    for name, value in error.headers.items():
        response.headers[name] = value
    return response


@app.exception_handler(RequestValidationError)
async def request_validation_error_handler(request: Request, error: RequestValidationError):
    path = request.url.path
    if path.startswith(("/api/v1/auth/", "/api/v1/admin/users", "/api/v1/admin/catalog", "/api/v1/pricing/")) or (path.startswith("/api/v1/admin/products/") and path.endswith("/editor")):
        first = error.errors()[0] if error.errors() else {}
        location = first.get("loc") or []
        field = str(location[-1]) if location else None
        code = "ACCOUNT_VALIDATION_FAILED" if path.startswith(("/api/v1/auth/", "/api/v1/admin/users")) else "CATALOG_VALIDATION_FAILED"
        domain_error = AccountError(code, field=field)
        return await account_error_handler(request, domain_error)
    # Validator contexts can contain ValueError objects, and input can contain
    # credentials or a large payload. Return only stable, serializable details.
    details = [{key: item[key] for key in ("type", "loc", "msg") if key in item}
               for item in error.errors()]
    return JSONResponse(status_code=422, content={"detail": details})


@app.exception_handler(Exception)
async def unexpected_error_handler(request: Request, error: Exception):
    request_id = _request_id(request)
    logger.exception("Unhandled API error request_id=%s path=%s", request_id, request.url.path)
    return await account_error_handler(request, AccountError("SERVER_UNAVAILABLE", status_code=500))


@app.middleware("http")
async def request_context(request: Request, call_next):
    supplied_id = request.headers.get("x-request-id", "").strip()
    request.state.request_id = supplied_id if re.fullmatch(r"[A-Za-z0-9_.:-]{1,64}", supplied_id) else uuid.uuid4().hex[:12]
    operation = _sqlite_write_operation(request.method, request.url.path)
    context_token = write_diagnostic_context.set((operation, _request_id(request))) if operation else None
    try:
        response = await call_next(request)
    finally:
        if context_token is not None:
            write_diagnostic_context.reset(context_token)
    response.headers["X-Request-ID"] = request.state.request_id
    if request.url.path.startswith(("/api/v1/auth/", "/api/v1/customer/", "/api/v1/staff/", "/api/v1/admin/", "/api/v1/quotes", "/api/v1/cart/", "/api/v1/configs", "/api/v1/config-shares", "/api/v1/shares")) or response.headers.get("content-type", "").startswith("application/pdf"):
        response.headers["Cache-Control"] = "no-store"
    return response


def _sqlite_write_operation(method: str, path: str) -> str | None:
    if method == "POST" and path == "/api/v1/quotes":
        return "quote_save"
    if method in {"POST", "PUT", "PATCH", "DELETE"} and (
        path == "/api/v1/configs" or path.startswith("/api/v1/configs/")
        or path.startswith(("/api/v1/cart/catalog-", "/api/v1/cart/kit-items", "/api/v1/cart/batch-archive"))
    ):
        return "cart_write"
    return None


@app.middleware("http")
async def allow_local_private_network(request: Request, call_next):
    """Allow Chrome/WebView local-port requests during standalone development."""
    response = await call_next(request)
    if request.headers.get("access-control-request-private-network", "").lower() == "true":
        response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response


@app.middleware("http")
async def audit_mutations(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    should_log = request.method in {"POST", "PUT", "PATCH", "DELETE"} and (
        path.startswith("/api/v1/admin/") or path.startswith("/api/v1/quotes")
    )
    is_account_operation = path.startswith("/api/v1/admin/users")
    should_write_generic_audit = (not is_account_operation and response.status_code < 400) or (is_account_operation and response.status_code >= 400)
    if not should_log or not should_write_generic_audit:
        return response
    operation = "accounts" if is_account_operation else "quotes" if path.startswith("/api/v1/quotes") else "admin"
    try:
        user = getattr(request.state, "current_user", None)
        if user is None:
            authorization = request.headers.get("authorization", "")
            token = authorization.split(" ", 1)[1].strip() if authorization.lower().startswith("bearer ") else ""
            user = get_user_by_token(token) if token else None
        if user and user.get("role") in ("admin", "sales"):
            parts = [part for part in path.split("/") if part]
            entity_type = parts[3] if len(parts) > 3 else "operation"
            entity_id = parts[4] if entity_type == "users" and len(parts) > 4 else (parts[-1] if len(parts) > 4 else "")
            details = {"path": path, "status": response.status_code, "request_id": _request_id(request)}
            error_code = response.headers.get("X-Error-Code")
            if error_code:
                details["error_code"] = error_code
            write_audit(user["id"], request.method if response.status_code < 400 else request.method + "_failed", entity_type, entity_id, details)
    except Exception as error:
        logger.warning("audit_write_failed request_id=%s operation=%s:%s error_type=%s",
                       _request_id(request), request.method, operation, type(error).__name__)
    return response

app.include_router(auth_router)
app.include_router(wechat_router)
app.include_router(admin_router)
app.include_router(config_router)
app.include_router(staff_customer_router)
app.include_router(admin_media_router)
app.include_router(public_media_router)


@app.get("/api/v1/health")
def health():
    return {"status": "ok"}


@app.get("/api/v1/ready")
def ready(request: Request = None):
    from .readiness import database_ready
    available = database_ready(_request_id(request) if request is not None else "-")
    return JSONResponse({"status": "ready" if available else "unavailable"}, status_code=200 if available else 503, headers={"Cache-Control": "no-store"})

@app.get("/api/v1/products")
def products(lang: str = Query("zh")):
    return without_prices({"items": list_products(lang)})


@app.get("/api/v1/products/{product_id}")
def product(product_id: str, lang: str = Query("zh")):
    result = get_product(product_id, lang)
    if result is None:
        raise HTTPException(status_code=404, detail="Product not found")
    return without_prices(result, include_model_note=True)


@app.get("/api/v1/products/{product_id}/snapshot")
def product_snapshot(product_id: str, lang: str = Query("zh")):
    result = get_public_product_snapshot(product_id, lang)
    if result is None:
        raise HTTPException(status_code=404, detail="Product not found")
    return without_prices(result, include_model_note=True)
