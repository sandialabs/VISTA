import json
import logging
import os
import tempfile
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

import swagger_ui_bundle
from fastapi import FastAPI, HTTPException, Request, status
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.routing import APIRouter
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError

from core import group_snapshot
from core.config import parse_bootstrap_admins, settings
from core.config import settings as _app_settings
from core.database import create_db_and_tables
from core.group_auth import run_auth_startup_self_test
from core.migrations import run_migrations  # legacy no-op
from middleware.cors_debug import add_cors_middleware, debug_exception_middleware
from middleware.request_body_limits import InspectionAnnotationBodyLimitMiddleware
from middleware.security_headers import SecurityHeadersMiddleware
from routers import (
    analyze,
    analyze_preview,
    api_keys,
    comments,
    dashboard_settings,
    export,
    folders,
    groups,
    image_classes,
    image_text,
    images,
    inspection_ncrs,
    inspection_project_annotations,
    inspection_review_history,
    inspection_workbench,
    metadata_manager,
    metadata_manager_history,
    metadata_manager_project,
    ml_analyses,
    project_metadata,
    projects,
    reviews,
    roles,
    test_data,
    users,
)
from services.errors import ServiceError
from utils.boto3_client import boto3_client, ensure_bucket_exists

"""
FastAPI application with modular structure.
Separates app creation from runtime configuration.
"""


# Configure logging
NOISY_THIRD_PARTY_LOGGERS = (
    "PIL",
    "Pillow",
    "boto3",
    "botocore",
    "s3transfer",
    "urllib3",
    "python_multipart",
    "multipart",
)
HIGH_VOLUME_APPLICATION_LOGGERS = (
    "utils.boto3_client",
    "boto3_client",
)

_STANDARD_LOG_RECORD_FIELDS = frozenset(logging.makeLogRecord({}).__dict__) | {
    "message",
    "asctime",
}


def _json_log_value(value):
    """Return a JSON-safe structured logging value without hiding context."""

    try:
        json.dumps(value)
        return value
    except TypeError, ValueError, OverflowError:
        return str(value)


class JSONFormatter(logging.Formatter):
    """Format application logs as JSON while retaining intentional extras."""

    def format(self, record):
        log_entry = {
            "timestamp": self.formatTime(record, self.datefmt),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
            "module": record.module,
            "function": record.funcName,
            "line": record.lineno,
        }
        for key, value in record.__dict__.items():
            if (
                key not in _STANDARD_LOG_RECORD_FIELDS
                and key not in log_entry
                and not key.startswith("_")
            ):
                log_entry[key] = _json_log_value(value)
        if record.exc_info:
            log_entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(log_entry)


def setup_logging():
    """Configure structured logging for the application."""
    log_level = logging.DEBUG if settings.DEBUG else logging.INFO

    # Setup root logger
    root_logger = logging.getLogger()
    root_logger.setLevel(log_level)

    # Remove default handlers
    for handler in root_logger.handlers[:]:
        root_logger.removeHandler(handler)

    # Create JSON formatter
    formatter = JSONFormatter()

    # Add console handler
    console_handler = logging.StreamHandler()
    console_handler.setFormatter(formatter)
    root_logger.addHandler(console_handler)

    # Add file handler for app.json (unless disabled for Docker)
    if not settings.DISABLE_FILE_LOGGING:
        log_file_path = os.path.join(os.getcwd(), "logs", "app.json")
        os.makedirs(os.path.dirname(log_file_path), exist_ok=True)
        file_handler = logging.FileHandler(log_file_path)
        file_handler.setFormatter(formatter)
        root_logger.addHandler(file_handler)

    # Application DEBUG logging is useful during development, but DEBUG output
    # from image and object-storage dependencies is extremely chatty during
    # large imports and can dominate terminal and Docker logging overhead.
    for logger_name in NOISY_THIRD_PARTY_LOGGERS:
        logging.getLogger(logger_name).setLevel(logging.WARNING)
    # Keep useful object-storage startup/error records in development while
    # suppressing one DEBUG success record for every uploaded/copied object.
    for logger_name in HIGH_VOLUME_APPLICATION_LOGGERS:
        logging.getLogger(logger_name).setLevel(logging.INFO)

    return logging.getLogger(__name__)


# Initialize logger
logger = setup_logging()


def _log_role_bootstrap() -> None:
    """Report how many bootstrap Administrators are configured (never the emails)."""
    emails, malformed = parse_bootstrap_admins(settings.ROLE_BOOTSTRAP_ADMINS)
    logger.info("ROLE_BOOTSTRAP_ADMINS: %d bootstrap administrator(s)", len(emails))
    if malformed:
        logger.warning(
            "ROLE_BOOTSTRAP_ADMINS: ignored %d entry(ies) that are not emails",
            malformed,
        )


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan manager."""
    logger.info("Application startup...")
    # Fail closed on unsafe production config and on an unconfigured or
    # stub group-auth backend. Runs unconditionally (including under
    # FAST_TEST_MODE) so a production deployment cannot silently skip the
    # guards by flipping FAST_TEST_MODE=true.
    settings.validate_production_safety()
    run_auth_startup_self_test()
    _log_role_bootstrap()
    if settings.FAST_TEST_MODE:
        logger.info(
            "FAST_TEST_MODE enabled: skipping DB table creation and S3 bucket checks."
        )
    else:
        # The app never migrates on startup; production containers migrate in
        # scripts/start_production_server.sh before uvicorn starts.
        logger.info(
            "Database migrations are applied by 'alembic upgrade head' or scripts/start_production_server.sh, not at app startup"
        )

        # Only create tables if not using Alembic (legacy fallback)
        if not _app_settings.USE_ALEMBIC_MIGRATIONS:
            logger.info(
                "USE_ALEMBIC_MIGRATIONS disabled: using fallback create_all path"
            )
            await create_db_and_tables()
            await run_migrations()  # legacy no-op

        logger.info(f"Checking/Creating S3 bucket: {settings.S3_BUCKET}")
        if boto3_client:
            bucket_exists = ensure_bucket_exists(boto3_client, settings.S3_BUCKET)
            if not bucket_exists:
                logger.error(
                    f"FATAL: Could not ensure S3 bucket '{settings.S3_BUCKET}' exists. Uploads/Downloads will fail."
                )
            else:
                logger.info(f"S3 bucket '{settings.S3_BUCKET}' is ready.")
        else:
            logger.warning(
                "WARNING: Boto3 S3 client not initialized. Object storage operations will fail."
            )
    # Ensure a writable tmp dir exists for any runtime needs
    # Use /tmp for Docker environments where cwd may be read-only
    tmp_dir = (
        tempfile.gettempdir()
        if settings.DISABLE_FILE_LOGGING
        else os.path.join(os.getcwd(), "tmp")
    )
    os.makedirs(tmp_dir, exist_ok=True)
    logger.info("Application startup complete.")
    async with group_snapshot.running():
        yield
    logger.info("Application shutdown...")
    logger.info("Application shutdown complete.")


def _build_error_detail(*, request: Request, status_code: int):
    """Return structured error context without changing the public `detail` message contract."""
    request_id = request.headers.get("x-request-id", "not-provided")
    return {
        "status_code": status_code,
        "method": request.method,
        "path": request.url.path,
        "query": str(request.url.query or ""),
        "request_id": request_id,
        "timestamp": datetime.utcnow().isoformat() + "Z",
        "hint": "Check server logs with request_id, verify auth headers, and validate payload fields.",
    }


# Custom JSON encoder to handle MetaData objects
class CustomJSONEncoder(json.JSONEncoder):
    def default(self, obj):
        if hasattr(obj, "__class__") and obj.__class__.__name__ == "MetaData":
            return {}
        return super().default(obj)


# Custom JSONResponse that uses our encoder
class CustomJSONResponse(JSONResponse):
    def render(self, content) -> bytes:
        return json.dumps(
            content,
            ensure_ascii=False,
            allow_nan=False,
            indent=None,
            separators=(",", ":"),
            cls=CustomJSONEncoder,
        ).encode("utf-8")


def create_app() -> FastAPI:
    """
    Create and configure the FastAPI application.
    App factory pattern for clean separation of concerns.
    """
    app = FastAPI(
        title=settings.APP_NAME,
        lifespan=lifespan,
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_url="/openapi.json",
    )

    # Add CORS middleware
    cors_origins = settings.CORS_ORIGINS.split(",")
    add_cors_middleware(app, cors_origins)

    # Protect metadata-backed annotation parsing with a route-scoped byte cap.
    # Register this before security headers so the outer security middleware
    # also decorates early 413 responses.
    app.add_middleware(InspectionAnnotationBodyLimitMiddleware)

    # Add security headers middleware
    app.add_middleware(SecurityHeadersMiddleware)

    # Add debug middleware if in debug mode
    if settings.DEBUG:
        app.middleware("http")(debug_exception_middleware)

    # Global exception handler for Pydantic ValidationError
    @app.exception_handler(ValidationError)
    async def validation_exception_handler(request: Request, exc: ValidationError):
        logger.error(
            f"ValidationError: {str(exc)}",
            extra={
                "error_details": exc.errors(),
                "request_path": request.url.path,
                "request_method": request.method,
            },
        )
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            content={
                "detail": "Validation failed for one or more fields.",
                "error_context": _build_error_detail(
                    request=request,
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                ),
                "validation_errors": exc.errors(),
            },
        )

    @app.exception_handler(HTTPException)
    async def http_exception_handler(request: Request, exc: HTTPException):
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "detail": exc.detail,
                "error_context": _build_error_detail(
                    request=request,
                    status_code=exc.status_code,
                ),
            },
            headers=exc.headers,
        )

    @app.exception_handler(ServiceError)
    async def service_error_handler(request: Request, exc: ServiceError):
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "detail": exc.detail,
                "error_context": _build_error_detail(
                    request=request,
                    status_code=exc.status_code,
                ),
            },
            headers=exc.headers,
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        logger.exception(
            "Unhandled application error",
            extra={"request_path": request.url.path, "request_method": request.method},
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "detail": "Unexpected server error.",
                "error_context": _build_error_detail(
                    request=request,
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                ),
            },
        )

    # Single /api router -- auth is handled per-endpoint via dependencies
    api_router = APIRouter(prefix="/api")

    api_router.include_router(projects.router, prefix="/projects")
    api_router.include_router(images.router)
    api_router.include_router(image_text.router)
    api_router.include_router(image_classes.router)
    api_router.include_router(comments.router)
    api_router.include_router(project_metadata.router)
    api_router.include_router(metadata_manager.router)
    api_router.include_router(metadata_manager_history.router)
    api_router.include_router(metadata_manager_project.router)
    api_router.include_router(ml_analyses.router)
    api_router.include_router(export.router)
    api_router.include_router(users.router, prefix="/users")
    api_router.include_router(api_keys.router)
    api_router.include_router(reviews.router)
    api_router.include_router(groups.router)
    api_router.include_router(inspection_workbench.router)
    api_router.include_router(inspection_ncrs.router)
    api_router.include_router(inspection_review_history.router)
    api_router.include_router(inspection_project_annotations.router)
    api_router.include_router(analyze.router)
    api_router.include_router(analyze_preview.router)
    api_router.include_router(dashboard_settings.router)
    api_router.include_router(folders.router)
    api_router.include_router(roles.router)
    api_router.include_router(test_data.router)

    # Add health check endpoint (no auth required)
    @app.get("/api/health")
    async def health_check():
        """Health check endpoint for container monitoring."""
        return {"status": "healthy", "timestamp": datetime.utcnow().isoformat() + "Z"}

    app.include_router(api_router)

    # Setup static file serving
    setup_static_files(app)

    # Setup local Swagger UI assets (served without external CDNs)
    setup_local_swagger_ui(app)

    return app


def setup_static_files(app: FastAPI):
    """Configure static file serving for the frontend."""
    # Skip static file serving in debug mode (use npm run dev instead)
    if settings.DEBUG:
        logger.info(
            "DEBUG mode enabled - skipping static file setup (use npm run dev for frontend)"
        )
        return

    # Get frontend build path from settings
    front_end_build_path = settings.FRONTEND_BUILD_PATH
    # Convert to absolute path if it's relative
    if not os.path.isabs(front_end_build_path):
        # Make it relative to the project root (parent of app directory)
        project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        front_end_build_path = os.path.join(project_root, front_end_build_path)

    logger.info(f"Frontend build path: {front_end_build_path}")

    # Serve the static files from the build directory if it exists
    static_dir = os.path.join(front_end_build_path, "static")
    if os.path.isdir(static_dir):
        app.mount("/static", StaticFiles(directory=static_dir), name="static_files")
    else:
        logger.warning(
            f"\n{'=' * 80}\n"
            f"DEVELOPMENT MODE - Frontend build not found\n"
            f"{'=' * 80}\n"
            f"Static directory not found at: {static_dir}\n"
            f"\n"
            f"To run the frontend in development mode:\n"
            f"  cd /workspaces/VISTA/frontend\n"
            f"  npm run dev\n"
            f"\n"
            f"The frontend dev server will run on http://localhost:3000\n"
            f"{'=' * 80}\n"
        )

    # Mount individual files using separate handlers
    @app.get("/favicon.ico")
    async def get_favicon():
        favicon_path = os.path.join(front_end_build_path, "favicon.ico")
        if os.path.exists(favicon_path):
            return FileResponse(favicon_path)
        else:
            raise HTTPException(status_code=404, detail="Favicon not found")

    @app.get("/logo192.png")
    async def get_logo192():
        logo_path = os.path.join(front_end_build_path, "logo192.png")
        if os.path.exists(logo_path):
            return FileResponse(logo_path)
        else:
            raise HTTPException(status_code=404, detail="Logo not found")

    @app.get("/manifest.json")
    async def get_manifest():
        manifest_path = os.path.join(front_end_build_path, "manifest.json")
        if os.path.exists(manifest_path):
            return FileResponse(manifest_path)
        else:
            raise HTTPException(status_code=404, detail="Manifest not found")

    @app.get("/")
    async def get_index():
        index_path = os.path.join(front_end_build_path, "index.html")
        if os.path.exists(index_path):
            return FileResponse(index_path)
        else:
            # Frontend not built - return a simple message instead of crashing
            return JSONResponse(
                content={"message": "Backend API is running. Frontend not built."},
                status_code=200,
            )

    # Catch-all route for React Router - this must be last
    @app.get("/{full_path:path}")
    async def serve_react_app(full_path: str):
        """
        Catch-all route to serve the React app for any path that doesn't match
        an API route or static file. This enables React Router to handle client-side routing.
        """
        # Don't handle API routes through this catch-all
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")

        # Serve the React app's index.html for all other routes
        index_path = os.path.join(front_end_build_path, "index.html")
        if os.path.exists(index_path):
            return FileResponse(index_path)
        else:
            # Frontend not built - return 404 for non-API routes
            raise HTTPException(status_code=404, detail="Frontend not available")


def setup_local_swagger_ui(app: FastAPI):
    """Serve Swagger UI assets locally instead of loading from CDN."""
    try:
        dist_path = Path(swagger_ui_bundle.__file__).parent
        # Mount the swagger ui dist directory
        app.mount(
            "/_swagger_static",
            StaticFiles(directory=str(dist_path)),
            name="swagger_static",
        )

        # Override /docs route to serve local assets
        @app.get("/docs", include_in_schema=False)
        async def custom_swagger_ui_html():
            html_content = f"""<!DOCTYPE html>
<html lang=\"en\">
    <head>
        <meta charset=\"UTF-8\" />
        <title>{settings.APP_NAME} - API Docs</title>
        <link rel=\"stylesheet\" type=\"text/css\" href=\"/_swagger_static/swagger-ui.css\" />
        <style>body {{ margin:0; background:#fafafa; }}</style>
    </head>
    <body>
        <div id=\"swagger-ui\"></div>
        <script src=\"/_swagger_static/swagger-ui-bundle.js\"></script>
        <script src=\"/_swagger_static/swagger-ui-standalone-preset.js\"></script>
        <script>
            window.addEventListener('load', () => {{
                const ui = SwaggerUIBundle({{
                    url: '{app.openapi_url}',
                    dom_id: '#swagger-ui',
                    presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
                    layout: 'StandaloneLayout'
                }});
                window.ui = ui;
            }});
        </script>
    </body>
</html>"""
            return HTMLResponse(content=html_content, status_code=200)
    except Exception as e:
        # If swagger_ui_bundle isn't available, log the error and skip
        logging.error(f"Failed to set up local Swagger UI: {e}", exc_info=True)
        return None


# Create the app instance
app = create_app()
