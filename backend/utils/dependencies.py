import hashlib
import logging
import re
import secrets
import uuid
from typing import Annotated

from fastapi import Depends, HTTPException, Query, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.exc import IntegrityError, ProgrammingError
from sqlalchemy.ext.asyncio import AsyncSession

from core import group_snapshot, locks, models
from core.activity import mark_project_activity
from core.config import settings
from core.database import get_db
from core.group_auth import parse_groups_header
from core.group_auth_helper import is_user_in_group, list_accessible_groups
from repositories import api_keys as api_key_repository
from repositories import images as image_repository
from repositories import projects as project_repository
from repositories import users as user_repository
from schemas.users import User, UserCreate
from services import roles as role_service
from services.roles import SIMULATE_ROLE_HEADER

logger = logging.getLogger(__name__)
security = HTTPBearer(auto_error=False)


def _get_email_from_headers(request: Request) -> str | None:
    """Extract and validate user email from request headers.

    Checks both the configured X_USER_ID_HEADER and the common
    ``X-User-Email`` fallback.  Returns a normalised, lower-cased email
    or ``None`` if the header is missing / invalid.
    """
    headers = {k.lower(): v for k, v in request.headers.items()}
    raw = headers.get(settings.X_USER_ID_HEADER.lower()) or headers.get("x-user-email")
    return get_user_from_header(raw) if raw else None


def get_user_from_header(header_value: str) -> str | None:
    """Extract and validate user email from a raw header value.

    Returns cleaned, lower-cased email or None if invalid.
    """
    if not header_value:
        return None
    email = header_value.strip().lower()
    email_pattern = r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$"
    if not re.match(email_pattern, email):
        return None
    return email


async def _ensure_user_in_db(email: str, db: AsyncSession) -> User:
    """Look up or auto-create a user row, returning a Pydantic User."""
    try:
        db_user = await user_repository.get_user_by_email(db=db, email=email)
        if not db_user:
            user_create = UserCreate(email=email)
            try:
                db_user = await user_repository.create_user(db=db, user=user_create)
            except IntegrityError:
                # Another concurrent request may have created the same email
                # after our initial lookup. Roll back and fetch the existing row.
                await db.rollback()
                db_user = await user_repository.get_user_by_email(db=db, email=email)
                if not db_user:
                    raise
    except ProgrammingError as exc:
        err_text = str(exc).lower()
        if 'relation "users" does not exist' in err_text:
            logger.error(
                "Database schema missing users table; migrations have not been applied.",
                exc_info=exc,
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "Database schema is not initialized (missing 'users' table). "
                    "Run 'alembic upgrade head' before starting the API."
                ),
            ) from exc
        raise
    return User(
        id=db_user.id,
        email=db_user.email,
        username=db_user.username,
        is_active=db_user.is_active,
        created_at=db_user.created_at,
        updated_at=db_user.updated_at,
        groups=[],
    )


async def _resolve_from_api_key(
    credentials: HTTPAuthorizationCredentials,
    db: AsyncSession,
) -> User | None:
    """Try to resolve a user from a Bearer token (API key).

    Returns the User on success, or None if no key matches.
    """
    all_api_keys = await api_key_repository.get_all_active_api_keys(db)
    for api_key_record in all_api_keys:
        if verify_api_key(credentials.credentials, api_key_record.key_hash):
            await api_key_repository.update_api_key_last_used(db, api_key_record.id)
            return User(
                id=api_key_record.user.id,
                email=api_key_record.user.email,
                username=api_key_record.user.username,
                is_active=api_key_record.user.is_active,
                created_at=api_key_record.user.created_at,
                updated_at=api_key_record.user.updated_at,
                groups=[],
                # A key with its own groups grants those, whatever its owner's
                # groups are now; one without falls back to the owner's record.
                key_groups=(
                    frozenset(api_key_record.groups)
                    if group_snapshot.enabled() and api_key_record.groups is not None
                    else None
                ),
            )
    return None


async def get_current_user(
    request: Request,
    db: AsyncSession = Depends(get_db),
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
) -> User:
    """Resolve the current user from the request.

    Resolution order:
    1. Bearer token (API key)
    2. Debug / test mode -- header email or MOCK_USER_EMAIL fallback
    3. Production proxy headers (X-User-Email + X-Proxy-Secret)

    An ``X-Simulate-Role`` header is carried on the user; services.roles honors
    it only where the caller's real role is Administrator.
    """
    user = await _authenticate(request, db, credentials)
    simulate = (request.headers.get(SIMULATE_ROLE_HEADER) or "").strip()
    if simulate and isinstance(user, User):
        user.simulate_role = simulate
    return user


async def _authenticate(
    request: Request,
    db: AsyncSession,
    credentials: HTTPAuthorizationCredentials | None,
) -> User:
    # 1. Bearer token -> API key
    if credentials:
        user = await _resolve_from_api_key(credentials, db)
        if user:
            request.state.auth_method = "api_key"
            return user
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid API key.",
        )

    # 2. Debug / test mode
    if settings.DEBUG or settings.SKIP_HEADER_CHECK:
        email = _get_email_from_headers(request) or settings.MOCK_USER_EMAIL
        request.state.auth_method = "debug"
        return await _ensure_user_in_db(email, db)

    # 3. Production proxy headers
    headers = {k.lower(): v for k, v in request.headers.items()}
    if settings.PROXY_SHARED_SECRET:
        proxy_secret = headers.get(settings.X_PROXY_SECRET_HEADER.lower())
        if not secrets.compare_digest(proxy_secret or "", settings.PROXY_SHARED_SECRET):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid proxy authentication.",
            )

    email = _get_email_from_headers(request)
    if not email:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Provide API key or ensure proxy auth headers are present.",
        )
    request.state.auth_method = "proxy"
    # The proxy's groups header is as trustworthy as its user header: record it
    # only when the shared secret was checked above. Every proxy request is a full
    # assertion, so a missing header means no groups.
    if group_snapshot.enabled():
        if settings.PROXY_SHARED_SECRET:
            values = request.headers.getlist(settings.X_USER_GROUPS_HEADER)
            if not values:
                group_snapshot.warn_no_groups_header(settings.X_USER_GROUPS_HEADER)
            await group_snapshot.record(email, parse_groups_header(values))
        else:
            group_snapshot.warn_unverified_proxy()
    return await _ensure_user_in_db(email, db)


async def require_authenticated_user(
    request: Request,
    db: AsyncSession = Depends(get_db),
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
) -> User:
    """Like get_current_user but rejects API key auth.

    Used for sensitive endpoints where local debug/mock identity or an
    externally authenticated browser user should have access, but API-key
    automation callers should not.
    """
    if credentials:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This endpoint requires authenticated user context. API key access is not allowed.",
        )
    return await get_current_user(request, db, credentials=None)


# --- Project / image access ---


async def get_accessible_group_ids(db: AsyncSession, user: User) -> list[str]:
    """Every access group the user can see, including groups with no projects."""
    candidates = await project_repository.get_known_group_ids(db)
    return list_accessible_groups(user.email, user, candidates)


async def get_accessible_projects_page(
    db: AsyncSession,
    user: User,
    skip: int = 0,
    limit: int | None = 100,
    include_archived: bool = False,
    meta_group_ids: list[str] | None = None,
) -> tuple[list[models.Project], int]:
    """Projects the user can access, filtered by group in SQL before paging.

    Returns ``(page, total)``. Projects inside an archived folder count as
    archived (hidden unless ``include_archived``).
    """
    groups = await get_accessible_group_ids(db, user)
    if meta_group_ids is not None:
        allowed = set(groups)
        groups = [g for g in meta_group_ids if g in allowed]
    hidden = (
        set()
        if include_archived
        else await locks.effectively_archived_folder_ids(db, groups)
    )
    return await project_repository.list_projects_in_groups(
        db,
        groups,
        skip=skip,
        limit=limit,
        include_archived=include_archived,
        hidden_folder_ids=hidden,
    )


async def get_accessible_projects_for_user(
    db: AsyncSession,
    user: User,
    skip: int = 0,
    limit: int | None = 100,
    include_archived: bool = False,
) -> list[models.Project]:
    """Return projects the user can access based on group membership.

    Group filtering happens in the query, so ``skip``/``limit`` page over the
    user's own projects rather than over every project in the database.
    """
    page, _total = await get_accessible_projects_page(
        db, user, skip=skip, limit=limit, include_archived=include_archived
    )
    return page


ARCHIVED_PROJECT_DETAIL = (
    "This project is archived and read-only. Unarchive it to make changes."
)


def locked_by_folder_detail(folder_name: str | None) -> str:
    return (
        f"This project is inside the archived folder '{folder_name or 'unknown'}' "
        "and is read-only. Unarchive the folder to make changes."
    )


async def raise_if_project_locked(db: AsyncSession, project: models.Project) -> None:
    """403 when the project is archived or inside an archived folder."""
    if project.is_archived:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=ARCHIVED_PROJECT_DETAIL
        )
    state = await locks.project_lock_state(db, project)
    if state.locked_by_folder_id is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=locked_by_folder_detail(state.locked_by_folder_name),
        )


async def get_project_or_403(
    project_id: uuid.UUID,
    db: AsyncSession,
    current_user: User,
) -> models.Project:
    """Get a project; raise 404/403 as appropriate.

    This is the single project access check. Routers receive projects through
    ``ReadableProject``/``WritableProject`` or call this directly when the
    project ID does not come from the path.
    """
    db_project = await project_repository.get_project(db, project_id)
    if not db_project:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Project not found"
        )
    if not is_user_in_group(
        current_user.email, db_project.meta_group_id, current_user
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"User '{current_user.email}' does not have access to project '{project_id}'.",
        )
    await role_service.enforce_declared(db, current_user, db_project.meta_group_id)
    return db_project


async def get_project_or_403_writable(
    project_id: uuid.UUID,
    db: AsyncSession,
    current_user: User,
) -> models.Project:
    """Get a project for a data change; 404/403 as appropriate.

    Raises 403 when the project is archived or inside an archived folder, and
    records the change for ``projects.last_activity_at`` (``core.activity``).
    """
    db_project = await get_project_or_403(project_id, db, current_user)
    await role_service.enforce_declared(
        db, current_user, db_project.meta_group_id, write=True
    )
    await raise_if_project_locked(db, db_project)
    mark_project_activity(db, db_project.id)
    return db_project


async def require_writable_project(
    db: AsyncSession, project: models.Project
) -> models.Project:
    """Lock check + activity mark for callers that already resolved access
    (MCP tools, background jobs)."""
    await raise_if_project_locked(db, project)
    mark_project_activity(db, project.id)
    return project


async def get_image_or_403(
    image_id: uuid.UUID,
    db: AsyncSession,
    current_user: User,
    *,
    include_deleted: bool = True,
) -> models.DataInstance:
    """Get an image; raise 404/403 as appropriate.

    This is the single image access check. Soft-deleted images are 404 unless
    ``include_deleted`` is true.
    """
    db_image = await image_repository.get_data_instance(db, image_id)
    if not db_image or (db_image.deleted_at and not include_deleted):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Image not found"
        )
    if not is_user_in_group(
        current_user.email, db_image.project.meta_group_id, current_user
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"User '{current_user.email}' does not have access to image '{image_id}'",
        )
    await role_service.enforce_declared(
        db, current_user, db_image.project.meta_group_id
    )
    return db_image


async def get_image_or_403_writable(
    image_id: uuid.UUID,
    db: AsyncSession,
    current_user: User,
) -> models.DataInstance:
    """Get an image; raise 404/403 as appropriate; also raise 403 if the project is archived."""
    db_image = await get_image_or_403(image_id, db, current_user)
    await role_service.enforce_declared(
        db, current_user, db_image.project.meta_group_id, write=True
    )
    await raise_if_project_locked(db, db_image.project)
    mark_project_activity(db, db_image.project_id)
    return db_image


async def _readable_project(
    project_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> models.Project:
    return await get_project_or_403(project_id, db, current_user)


async def _writable_project(
    project_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> models.Project:
    return await get_project_or_403_writable(project_id, db, current_user)


async def _accessible_image(
    image_id: uuid.UUID,
    include_deleted: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> models.DataInstance:
    return await get_image_or_403(
        image_id, db, current_user, include_deleted=include_deleted
    )


# Route dependencies for the ``{project_id}`` / ``{image_id}`` path parameter.
ReadableProject = Annotated[models.Project, Depends(_readable_project)]
WritableProject = Annotated[models.Project, Depends(_writable_project)]
AccessibleImage = Annotated[models.DataInstance, Depends(_accessible_image)]


# --- API key utilities (unchanged) ---


def generate_api_key() -> str:
    """Generate a secure API key."""
    return secrets.token_urlsafe(32)


def hash_api_key(api_key: str) -> str:
    """Hash an API key for storage using PBKDF2."""
    salt = secrets.token_bytes(32)
    key = hashlib.pbkdf2_hmac("sha256", api_key.encode("utf-8"), salt, 100000)
    return salt.hex() + key.hex()


def verify_api_key(api_key: str, stored_hash: str) -> bool:
    """Verify an API key against its stored hash."""
    try:
        salt_hex = stored_hash[:64]
        hash_hex = stored_hash[64:]
        salt = bytes.fromhex(salt_hex)
        stored_key = bytes.fromhex(hash_hex)
        key = hashlib.pbkdf2_hmac("sha256", api_key.encode("utf-8"), salt, 100000)
        return secrets.compare_digest(key, stored_key)
    except (ValueError, TypeError):
        return False


async def get_user_from_api_key(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
    db: AsyncSession = Depends(get_db),
) -> User | None:
    """Get user from API key if provided (legacy helper kept for compatibility)."""
    if not credentials:
        return None
    return await _resolve_from_api_key(credentials, db)


# --- User context helpers (unchanged) ---


async def resolve_user_id(user: User, db: AsyncSession) -> uuid.UUID:
    """Resolve a user's ID, creating the user in the database if needed."""
    if user.id is not None:
        return user.id
    db_user = await user_repository.get_user_by_email(db=db, email=user.email)
    if db_user:
        user.id = db_user.id
        return db_user.id
    user_create = UserCreate(
        email=user.email, username=user.username, is_active=user.is_active
    )
    db_user = await user_repository.create_user(
        db=db, user=user_create, created_by=user.email
    )
    user.id = db_user.id
    return db_user.id


class UserContext:
    """Automatic user context injection for CRUD operations."""

    def __init__(self, user: User):
        self.user = user
        self.email = user.email
        self.id = user.id


async def get_user_context(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> UserContext:
    """Get resolved user context with automatic ID resolution."""
    await resolve_user_id(current_user, db)
    return UserContext(current_user)
