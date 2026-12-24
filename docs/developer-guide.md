# Developer Guide

This guide provides comprehensive information for developers contributing to or extending the VISTA application.

## Table of Contents

1. [Overview](#overview)
2. [Getting Started](#getting-started)
3. [Development Environment](#development-environment)
4. [Architecture](#architecture)
5. [Backend Development](#backend-development)
6. [Frontend Development](#frontend-development)
7. [Database](#database)
8. [API Development](#api-development)
9. [Testing](#testing)
10. [Code Style](#code-style)
11. [Security](#security)
12. [Contributing](#contributing)

## Overview

VISTA is a full-stack application for managing, classifying, and collaborating on visual content.

### Technology Stack

**Backend:**
- FastAPI (Python 3.14+) - Modern async web framework
- SQLAlchemy 2.0+ - Async ORM for PostgreSQL
- Alembic - Database migrations
- Pydantic - Data validation and serialization
- boto3 - S3/MinIO integration
- diskcache - Response caching layer

**Frontend:**
- React 18 - UI library with hooks
- React Router 6 - Client-side routing
- Native fetch API - HTTP requests
- CSS3 - Styling (no framework)

**Infrastructure:**
- PostgreSQL 15+ - Primary database
- MinIO/S3 - Object storage
- Docker & Docker Compose - Development environment

**Package Management:**
- uv - Python package manager
- npm - JavaScript package manager

### Repository Structure

```
.
├── backend/                 # FastAPI backend
│   ├── main.py             # Application entry point
│   ├── core/               # Core components
│   │   ├── models.py       # SQLAlchemy models
│   │   ├── schemas.py      # Pydantic schemas
│   │   ├── database.py     # Database engine and session
│   │   ├── config.py       # Configuration settings
│   │   ├── security.py     # Authentication utilities
│   │   └── group_auth.py   # Authorization logic
│   ├── routers/            # API endpoint definitions
│   │   ├── projects.py     # Project endpoints
│   │   ├── images.py       # Image endpoints
│   │   ├── comments.py     # Comment endpoints
│   │   ├── image_classes.py # Classification endpoints
│   │   └── ml_analyses.py  # ML analysis endpoints
│   ├── middleware/         # Request/response processing
│   │   ├── auth.py         # Authentication middleware
│   │   ├── cors_debug.py   # CORS configuration
│   │   └── security_headers.py # Security headers
│   ├── utils/              # Shared utilities
│   │   ├── crud.py         # Database operations
│   │   ├── dependencies.py # FastAPI dependencies
│   │   ├── boto3_client.py # S3 client
│   │   └── cache_manager.py # Caching utilities
│   ├── alembic/            # Database migrations
│   └── tests/              # Backend tests
├── frontend/               # React frontend
│   ├── public/             # Static assets
│   └── src/
│       ├── App.js          # Main component
│       ├── Project.js      # Project view
│       ├── ImageView.js    # Image detail view
│       └── components/     # Reusable components
├── docs/                   # Documentation
├── scripts/                # Utility scripts
├── test/                   # Test utilities
├── deployment-test/        # Kubernetes manifests
└── podman-compose.yml      # Development infrastructure
```

### Analyze Pipeline Studio

Pipeline Studio is implemented by `backend/analyze_toolbox/` and the React `AnalyzeWorkbenchTab` component. The default OpenCV and SAM blocks call local adapters in `backend/utils/segmentation_integrations/`; keep their native toolkit imports behind lazy runtime loaders so test collection and xdist workers do not import OpenCV/SAM extensions until an operational run needs them. The backend test suite forces `VISTA_DISABLE_NATIVE_SEGMENTATION_RUNTIME` on and fakes the OpenCV runtime unless `VISTA_RUN_NATIVE_SEGMENTATION_TESTS=true`, so a bare `pytest` run inside the deployment image (which sets the flag to `false`) cannot load real checkpoints per worker. The executor decodes 2D image files (`backend/analyze_toolbox/image_decode.py`) before applying workflow nodes; only frame 0 of a multi-frame TIFF is used (uploads reject such stacks, so they can only arrive through S3 import). OpenCV defaults include `options.min_peak_distance_px = 1`; SAM can run without prompts or a checkpoint by using a foreground fallback mask.

### Inspection Part Review History

Every change of a part's `review_state` writes one append-only row in `inspection_part_review_events` (`core/part_review_models.py`) through `repositories.inspection.apply_part_review_state(part, state, actor, db=db, source=...)`, in the same transaction as the change. Only real changes are logged: re-pressing the current state, or a Pass that a reject-part annotation forces back to `reject_confirmed`, writes no row. `source` is `button`, `annotation`, `recalibration`, `creation` or `import`. `GET /api/projects/{project_id}/parts/{part_id}/review-history` returns `{part_id, items: [{id, from_state, to_state, action, source, actor, actor_display, at}]}`, newest first, for anyone with read access; `action` is `pass`, `reset` or `reject`. The Inspection right column renders it in the History tab (`ReviewHistoryPane`). Project backups carry the rows as `part_review_events`.

**Align, Crop and Resize blocks.** `preprocess.align`, `preprocess.crop` and `preprocess.resize` are defined in `analyze_toolbox/geometry_methods.py`. Align's `alignment_method` picks `part_outline` (the default, also when the parameter is missing; `outline_alignment.py`) or `features` (ORB/SIFT, RANSAC; `alignment.py`). Part outline: the image is split with an Otsu threshold; on the reference the part is the largest region, or the region covering most of the `feature_boxes` (whole outline, not clipped to the boxes; `auto` `part_polarity` prefers regions that do not touch the image edge); in other images `find_matching_part` takes the region of the same polarity closest in size, then position, to the reference part, and its `minAreaRect` center and angle are matched to the reference part's (angle difference wrapped to plus or minus 45 degrees). The result is Euclidean, goes through the same `_check_plausible` test, and its summary carries `method`, `part_polarity` and the part centers instead of match counts. Tests: `backend/tests/test_analyze_outline_alignment.py`. Crop has a default box (`crop_box`) for every image and per-image overrides (`crop_boxes`, keyed by image id: the image's own edges or `{"no_crop": true}`; `crop_box_for_image` returns the box and its source), Resize (`analyze_toolbox/resize_method.py`) works the same way: `default_size` (`{width, height, lock_aspect_ratio}`) for every image and per-image overrides in `image_sizes` (own size or `{"no_resize": true}`); `resize_spec_for_image` returns `(spec, source)` with source `override`/`no_resize`/`default`/`none`, also in the step summary as `size_source`. The legacy `same_size_for_all` (block-level `width`/`height`/`lock_aspect_ratio` for every image, overrides ignored) is still honored, and the editor converts it to `default_size` on the first edit (`imageTools/resizeSizes.resizeEdits`); handlers get the id from `ImageState.image_id`. Each replaces `state.image` and composes its transform onto `ImageState.geometry`, a 3x3 matrix from source-image pixels to the current image (OpenCV pixel-center convention, helpers in `geometry.py`). The output block calls `project_outputs_to_source` before rendering overlays, which maps masks, labels, heatmaps and detection/measurement boxes back onto the source image. Segmentation results are therefore produced in the frame of the image the model saw (`state.image.size`), not the source size. Alignment (`alignment.py`) detects ORB or SIFT features inside the reference image's `feature_boxes` and across the incoming image, applies Lowe's ratio test and fits the transform with RANSAC; Euclidean refits the RANSAC inliers with a rigid (no scale) least-squares fit. An empty `reference_image_id` means the Input Images example. The reference is run through the same upstream blocks before matching (`references.ReferenceResolver`), and reference images outside the run set are loaded separately (`services/analyze/execution.load_reference_images`) and sent to the toolbox model service as `reference_images`.

**Block previews.** `POST /api/projects/{project_id}/analyze/workflows/preview` (`routers/analyze_preview.py`, `data.upload`) takes `{workflow, node_id, image_id, max_side}` and runs that one image through the block's chain up to and including the block (`analyze_toolbox/preview.py`), with the same handlers a run uses, and saves nothing. The response carries the block's incoming image and its output as base64 display copies (JPEG, or PNG with alpha, at most `max_side` px) with their full-size `width`/`height`. Only the blocks up to the previewed one are validated, so invalid settings on a later block do not block the preview. A failure returns `status: failed` with `error`, `failed_node_id` and `failure_kind` (`settings` or `image`) rather than an HTTP error. A block can pass an image on with a warning by returning `image_warning` (and a short `image_warning_label`) in its summary: Align does this when matching fails, returning the image unaligned, unless its `pass_unaligned` parameter is off, in which case it raises `ImageSkipped` (below). The preview then returns `status: completed` with `warning`, and in a run the node stays `completed` while the executor adds the image's `filename` and a run warning naming it. A block can instead leave an image out by raising `analyze_toolbox.workflow_state.ImageSkipped`; the preview returns `status: skipped` with `warning`, and in a run the executor records that node as `skipped` with `summary.image_skipped` and `runtime_warning`, appends a run warning, stops that image's chain, and does not fail the run. The frontend groups both per block with `runDiagnostics.skippedImagesByNode` (entries carry `kind` and `label`; `noticeWording` builds the text) for the canvas badge (`AnalyzeGraphCanvas`) and the settings-panel list (`SkippedImagesNotice`). Before a run, `POST /api/projects/{project_id}/analyze/workflows/check` (`{workflow, node_id}`; `analyze_toolbox/block_check.check_node`, `services/analyze/block_check.py`) runs the chain up to the block on each image the run would process (at most 200), keeps only the outcome, and returns the images with `status` `warning`, `skipped` or `failed`, a `message` and a `label`; invalid block settings give `status: failed` with `error`. `features/analyzeWorkbench/imageTools/useBlockPreflight.js` exposes `checkBlock(nodeId)`, which the workbench calls when the Align tool closes; the result is kept per block until the block is checked again or a run processes those images (a run replaces check entries only for the images it processed, so Run Example keeps warnings about the others), and the last run's results show otherwise. Failed images are listed too, and a check that cannot run shows its reason on the block's panel. Both are stored in localStorage per project (`imageTools/preflightStore.js`) with a fingerprint (`noticeSignature`: the block, its upstream blocks and their settings, and the run's image set), so they survive a reload and are hidden once anything in the fingerprint changes. The editors are `components/analyzeWorkbench/imageTools/` (`ImageToolModal`, `BoxCanvas`, `ImageToolSettings`, `CropSettings`, `ResizeSettings`); helpers and the debounced `useBlockPreview` hook are in `features/analyzeWorkbench/imageTools/`. The inspector hides every Align, Crop and Resize parameter (`imageToolMethods.EDITOR_ONLY_PARAMETERS`; for Align `reference_image_id`, `feature_boxes`, `transform`, `feature_detector`, `max_features`, `min_matches`) and shows a summary and an "Open ... tool" button instead. Tests: `backend/tests/test_analyze_geometry_tools.py`, `test_analyze_crop_resize.py`, `test_analyze_preview_router.py`, Jest under `imageTools/__tests__/`, e2e `frontend/e2e/specs/analyze-image-tools.spec.js`.

### Inspection Workbench All Part

`InspectionWorkbenchPanel` adds a frontend-only `All` part row at the top of the inspection part summary. The reserved selection ID is `__all_parts__`; it is used only in client state and workspace state. The row aggregates mapped, loaded images from the currently visible/filtered parts, then reuses the normal view, modality, and layer filters so inspectors can compare the same view and modality across all matching parts. Keep backend mutations scoped to real parts only: review updates, annotation edits, image ordering, crop creation, and source-image visibility changes must not send the synthetic ID to part endpoints. Annotations work on this view: `GET /api/projects/{project_id}/annotations` returns `{parts: [{part_id, annotations}]}` for every part, and each annotation create, edit, hide, delete or crop is sent to the part that owns the tile or annotation (`useAnnotationTargetParts.resolveAnnotationPart`); an Other annotation goes to the selected image's part. The `All` row and each real part row can be collapsed, and collapsed rows should remain single-line summaries.

## Getting Started

### Prerequisites

- Git
- Python 3.14+
- Node.js 22+
- Docker and Docker Compose
- uv package manager: `pip install uv`

### Initial Setup

1. **Clone the repository:**
   ```bash
   git clone https://github.com/garland3/yet-another-image-project-app.git
   cd yet-another-image-project-app
   ```

2. **Start infrastructure:**
   ```bash
   podman compose up -d postgres minio
   ```

3. **Set up environment:**
   ```bash
   cp .env.example .env
   # Edit .env with development settings
   ```

4. **Install backend dependencies:**
   ```bash
   pip install uv
   uv sync
   ```

5. **Run database migrations:**
   ```bash
   cd backend
   alembic upgrade head
   ```

6. **Start backend:**
   ```bash
   cd backend
   uvicorn main:app --host 0.0.0.0 --port 8000 --reload
   # Or use: ./run.sh
   ```

7. **Install frontend dependencies (in new terminal):**
   ```bash
   cd frontend
   npm install
   ```

8. **Start frontend dev server:**
   ```bash
   npm run dev
   ```

9. **Access the application:**
   - Frontend: http://localhost:3000
   - Backend API: http://localhost:8000
   - API Docs: http://localhost:8000/docs

## Development Environment

### Development Tools

**Recommended:**
- VS Code with extensions:
  - Python (Microsoft)
  - Pylance (Microsoft)
  - ESLint (Microsoft)
  - Prettier (Prettier)
  - Docker (Microsoft)

**Database Management:**
- pgAdmin: http://localhost:8080 (user: admin@admin.com, pass: admin)
- Or use: `psql -h localhost -p 5432 -U postgres`

**Storage Management:**
- MinIO Console: http://localhost:9001 (user: minioadmin, pass: minioadminpassword)

### Environment Variables

Key development settings in `.env`:

```bash
# Development mode
DEBUG=true
GITLAB_COMMIT_SHA=
SKIP_HEADER_CHECK=true  # Disables auth header validation

# Mock user (when SKIP_HEADER_CHECK=true)
MOCK_USER_EMAIL=dev@example.com
MOCK_USER_GROUPS_JSON='["admin-group", "data-scientists"]'

# Database (Docker)
DATABASE_URL=postgresql+asyncpg://postgres:postgres@localhost:5432/postgres

# Storage (Docker MinIO)
S3_ENDPOINT=localhost:9000
S3_ACCESS_KEY=minioadmin
S3_SECRET_KEY=minioadminpassword
S3_BUCKET=data-storage
S3_USE_SSL=false
```

`GITLAB_COMMIT_SHA` appears in Dashboard Settings as read-only build metadata. GitLab CI supplies it for container images; local development can leave it blank.

### Hot Reloading

**Backend:** FastAPI auto-reloads on code changes when using `--reload` flag

**Frontend:** React dev server auto-reloads on file changes

**Database Models:** After modifying models, create and apply migration:
```bash
cd backend
alembic revision --autogenerate -m "description"
alembic upgrade head
```

## Architecture

### Application Flow

```
User Request → Frontend (React)
              ↓
         REST API (FastAPI)
              ↓
    Authentication Middleware
              ↓
      Authorization Check
              ↓
         Business Logic
              ↓
    Database (PostgreSQL) + Cache (diskcache)
              ↓
       Storage (S3/MinIO)
              ↓
         JSON Response
```

### Key Design Patterns

**Backend:**
- Repository pattern (database access in `repositories/`)
- Service layer (`services/`) that never imports FastAPI or routers
- Dependency injection (FastAPI dependencies)
- Middleware pattern (auth, CORS, security headers)
- Factory pattern (database session, S3 client)
- Caching decorator pattern

**Frontend:**
- Component composition
- Hooks for state management
- Custom hooks for API calls
- Controlled components for forms

### Authentication & Authorization

**Development Mode:**
- Mock user from environment variables
- `SKIP_HEADER_CHECK=true` bypasses header validation

**Production Mode:**
- Header-based authentication via reverse proxy
- Validates `X-User-Email` and `X-Proxy-Secret` headers
- Group-based access control for projects
- Human-only endpoints use `require_authenticated_user`, which rejects `Authorization: Bearer` API keys; this covers API-key and user administration, destructive project operations, database settings, and `POST /api/projects/{project_id}/load-test-data` (fixture seeding). `GET /api/test-data/manifest` and `GET /api/test-data/download` (the default dataset zip) use `get_current_user`, so any signed-in user, including API keys, can read them without a project

**User Roles:**
- Each access group member has one role in that group: Administrator, Engineer (the default when no role is assigned), Technologist, Operator or Viewer. Roles map to capabilities in `backend/core/roles.py`; code checks capabilities, never role names.
- Declare the capability on every new mutating route with `dependencies=[require_capability(Capability.X)]` (`backend/utils/capabilities.py`). The project and image access helpers (`get_project_or_403`, `get_image_or_403` and the writable variants) enforce it against the target group. `backend/tests/test_role_route_audit.py` fails for undeclared mutating routes.
- In the UI, gate controls with `useProjectCan(CAP.X)` inside a project, or `useRoles().can(group, CAP.X)` elsewhere (`frontend/src/features/roles/`). Hide what a role cannot use rather than showing an error after the click; the backend still enforces every rule.
- Initial Administrators come from `ROLE_BOOTSTRAP_ADMINS` (environment only, never committed). In debug mode the mock user is an Administrator in every group; use the account menu's "View as role" (header `X-Simulate-Role`) to check other roles locally.

**Metadata Manager:**
- Bulk metadata changes go through preview then apply: the client sends the preview token back, and the server re-plans and returns 409 if the data changed. Do not add a direct write path that skips the batch and item history (`services/metadata_manager/apply.py`, `project_apply.py`).
- The image scope is one column: selection, Current metadata (edited in place, `edit/CurrentMetadataEditor.js`), Preview. Each double-click edit stages one operation with an optional `only` selection (`edit/stagedChanges.js`: `{type: 'images', ids}` for one image, or a metadata equals term for "images with value A"); `only` is evaluated against the metadata left by earlier operations. The preview runs automatically 400 ms after the staged list changes, and `PreviewResult.after_keys` (key summaries after the changes, for one image when `view_image_id` is sent) drives the Preview table. Confirm sends the same request without `view_image_id`. `extract_after_key` sets a key from the text after its name in the filename (`operations.value_after_key`, mirrored by `edit/filenameValue.js`; both are tested against `edit/__fixtures__/filenameValueCases.json`, so change them together).
- The Current metadata pane groups keys as user supplied, derived or internal using `services/metadata_manager/categories.py`. A key not listed there is shown as user supplied, so when new code writes a key into image metadata from file inspection or for bookkeeping, add it to `DERIVED_KEYS` or `INTERNAL_KEYS` (or an internal prefix).
- Project genealogy lives in the reserved project keys `parent_projects` and `child_projects`. Always change them with `link` / `unlink` operations so both projects stay reciprocal; set, rename and remove reject those keys.

### Caching Strategy

One diskcache store (`utils.cache_manager.get_cache()`) holds three per-user
response caches:

1. **Project image lists:** `GET /api/projects/{id}/images`, 30 minutes.
2. **Image metadata:** `GET /api/images/{id}`, 1 hour.
3. **Thumbnails:** `GET /api/images/{id}/thumbnail`, 24 hours.

Text files stored as images (segmentation `.txt`, CSV, JSON; see `services/images/file_kinds.py`) are never opened with Pillow: the thumbnail is a rendered preview of the first lines, `/content` is served as `text/plain; charset=utf-8`, and `GET /api/images/{id}/text` returns the decoded text (capped at 256 KB, with `truncated`, `line_count` and `encoding`). The UI checks `utils/fileKinds.js` and renders `components/TextFileView.js` instead of an `<img>`.

Every mutation that changes cached image data invalidates through
`cache_manager` after it commits (see [Caching](#caching)).

## Backend Development

### Project Structure

```
backend/
├── main.py                 # FastAPI app factory
├── core/
│   ├── config.py           # Settings (Pydantic BaseSettings)
│   ├── database.py         # Async SQLAlchemy engine
│   ├── models.py           # ORM models
│   ├── security.py         # Password hashing, etc.
│   └── group_auth.py       # Authorization helpers
├── routers/                # API endpoints by resource (HTTP only)
├── services/               # Domain workflows; raise services.errors types
├── repositories/           # Database access helpers
├── schemas/                # Pydantic schemas by resource
├── middleware/             # Request/response middleware
├── utils/                  # Shared utilities
└── tests/                  # pytest tests
```

### Adding a New API Endpoint

1. **Define Pydantic schemas** in `schemas/widgets.py`:
   ```python
   from pydantic import BaseModel
   from uuid import UUID
   from datetime import datetime


   class WidgetCreate(BaseModel):
       name: str
       description: str | None = None


   class WidgetResponse(BaseModel):
       id: UUID
       name: str
       description: str | None
       created_at: datetime

       class Config:
           from_attributes = True
   ```

2. **Add database model** (if needed) in `core/models.py`:
   ```python
   class Widget(Base):
       __tablename__ = "widgets"

       id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
       name = Column(String(255), nullable=False)
       description = Column(Text)
       created_at = Column(DateTime(timezone=True), server_default=func.now())
   ```

3. **Create migration**:
   ```bash
   cd backend
   alembic revision --autogenerate -m "add widget model"
   # Review generated migration
   alembic upgrade head
   ```

4. **Add database operations** in `repositories/widgets.py`:
   ```python
   async def create_widget(db: AsyncSession, widget: WidgetCreate) -> Widget:
       db_widget = Widget(**widget.model_dump())
       db.add(db_widget)
       await db.commit()
       await db.refresh(db_widget)
       return db_widget
   ```

5. **Create router** in `routers/widgets.py`:
   ```python
   from fastapi import APIRouter, Depends, HTTPException
   from sqlalchemy.ext.asyncio import AsyncSession
   from core.database import get_db
   from repositories.widgets import create_widget
   from schemas.widgets import WidgetCreate, WidgetResponse
   from utils.dependencies import get_current_user_email

   router = APIRouter(prefix="/api/widgets", tags=["widgets"])


   @router.post("/", response_model=WidgetResponse, status_code=201)
   async def create_widget_endpoint(
       widget: WidgetCreate,
       db: AsyncSession = Depends(get_db),
       user_email: str = Depends(get_current_user_email),
   ):
       """Create a new widget."""
       db_widget = await create_widget(db, widget)
       return db_widget
   ```

   Project- or image-scoped routes take the resource from a shared access
   dependency instead of checking group membership themselves:

   ```python
   from utils.dependencies import AccessibleImage, ReadableProject, WritableProject


   @router.get("/projects/{project_id}/widgets")
   async def list_project_widgets(project_id: uuid.UUID, project: ReadableProject):
       ...
   ```

   `ReadableProject` returns 404 for a missing project and 403 when the caller is
   not in its `meta_group_id`. `WritableProject` also rejects archived projects
   with 403. `AccessibleImage` does the same for `{image_id}` and honors the
   `include_deleted` query flag. When the project ID comes from a request body,
   call `get_project_or_403` / `get_project_or_403_writable` directly. Tests
   revoke access by patching `utils.dependencies.is_user_in_group`.

   Service code under `backend/services/` never imports FastAPI. Raise a type
   from `services/errors.py` (`ValidationFailedError`, `ForbiddenError`,
   `NotFoundError`, `ConflictError`, `CapacityError`, and so on) or a domain
   error built on one, and let the `ServiceError` handler in `main.py` produce
   the HTTP response. Do not add router `try/except` blocks that only translate
   a service error into an `HTTPException`. Keep `detail` client-safe; log
   bucket names, paths, and raw exception text instead of returning them.

   Imports point one way: routers may import services, repositories, and
   utils, but nothing under `services/`, `repositories/`, or `utils/` imports
   from `routers/` (`tests/test_import_direction.py` enforces this). Routers
   call services directly; do not add private router functions that only
   forward to a service, and patch the owning service module in tests.

6. **Register router** in `main.py`:
   ```python
   from routers import widgets

   api_router.include_router(widgets.router)
   ```

7. **Add tests** in `tests/test_widgets.py`:
   ```python
   import pytest
   from httpx import AsyncClient


   @pytest.mark.asyncio
   async def test_create_widget(client: AsyncClient):
       response = await client.post(
           "/api/widgets/", json={"name": "Test Widget", "description": "Test"}
       )
       assert response.status_code == 201
       data = response.json()
       assert data["name"] == "Test Widget"
   ```

### Database Operations

**Creating records:**
```python
from core.models import Project
from sqlalchemy.ext.asyncio import AsyncSession


async def create_project(db: AsyncSession, name: str, group_id: str):
    project = Project(name=name, meta_group_id=group_id)
    db.add(project)
    await db.commit()
    await db.refresh(project)
    return project
```

**Querying records:**
```python
from sqlalchemy import select


async def get_project(db: AsyncSession, project_id: UUID):
    result = await db.execute(select(Project).where(Project.id == project_id))
    return result.scalar_one_or_none()
```

**Updating records:**
```python
async def update_project(db: AsyncSession, project_id: UUID, name: str):
    project = await get_project(db, project_id)
    if not project:
        raise ValueError("Project not found")
    project.name = name
    await db.commit()
    await db.refresh(project)
    return project
```

**Deleting records:**
```python
async def delete_project(db: AsyncSession, project_id: UUID):
    project = await get_project(db, project_id)
    if project:
        await db.delete(project)
        await db.commit()
```

### Working with S3/MinIO

**Initialize client** (in `utils/boto3_client.py`):
```python
import boto3
from core.config import settings


def get_s3_client():
    return boto3.client(
        "s3",
        endpoint_url=f"http://{settings.S3_ENDPOINT}"
        if not settings.S3_USE_SSL
        else f"https://{settings.S3_ENDPOINT}",
        aws_access_key_id=settings.S3_ACCESS_KEY,
        aws_secret_access_key=settings.S3_SECRET_KEY,
    )
```

**Upload file:**
```python
from utils.boto3_client import get_s3_client

s3_client = get_s3_client()

# Upload from bytes
s3_client.put_object(
    Bucket=settings.S3_BUCKET,
    Key=f"projects/{project_id}/{filename}",
    Body=file_content,
    ContentType=content_type,
)

# Upload from file
s3_client.upload_file(
    "/path/to/file", settings.S3_BUCKET, f"projects/{project_id}/{filename}"
)
```

**Generate presigned URL:**
```python
url = s3_client.generate_presigned_url(
    "get_object",
    Params={"Bucket": settings.S3_BUCKET, "Key": object_key},
    ExpiresIn=3600,  # 1 hour
)
```

### Caching

Build cache keys and invalidate only through `backend/utils/cache_manager.py`
so the read and invalidation patterns cannot drift apart:

```python
from utils import cache_manager

cache = cache_manager.get_cache()
key = cache_manager.image_metadata_key(image_id, current_user.email)
cached = cache.get(key)
if cached is None:
    cached = to_data_instance_schema(db_image)
    cache.set(key, cached, expire=60 * 60)
```

After a mutation commits, call the helper that matches what changed:

- `cache_manager.invalidate_project_images(project_id)` when only the set of
  images in a project changed (uploads, imports, project deletion).
- `cache_manager.invalidate_images(project_id, image_ids)` when existing images
  changed (metadata, group assignment, deletion, restore). It also drops those
  images' cached metadata and thumbnails.

Both helpers are best-effort: a cache failure is logged and never turns a
committed mutation into an HTTP error. Tests that need a failing or recording
cache patch `utils.cache_manager.get_cache`.

## Frontend Development

### Project Structure

```
frontend/src/
├── App.js                  # Main component with routing
├── App.css                 # Global styles
├── Project.js              # Project detail view
├── ImageView.js            # Image detail view
├── ApiKeys.js              # API key management
├── components/
│   ├── ImageGallery.js     # Grid view of images
│   ├── ImageDisplay.js     # Main image with overlays
│   ├── ImageClassifications.js # Classification UI
│   ├── ImageComments.js    # Comment threads
│   ├── MLAnalysisPanel.js  # ML analysis controls
│   ├── ClassManager.js     # Class management
│   └── ...
└── __tests__/              # Jest tests
```

### Component Patterns

**Functional component with hooks:**
```javascript
import React, { useState, useEffect } from 'react';

function MyComponent({ projectId }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    async function fetchData() {
      try {
        const response = await fetch(`/api/projects/${projectId}`);
        if (!response.ok) throw new Error('Failed to fetch');
        const json = await response.json();
        setData(json);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    }

    fetchData();
  }, [projectId]);

  if (loading) return <div>Loading...</div>;
  if (error) return <div>Error: {error}</div>;

  return (
    <div>
      <h2>{data.name}</h2>
      {/* Render data */}
    </div>
  );
}

export default MyComponent;
```

**Custom hook for API calls:**
```javascript
import { useState, useEffect } from 'react';

function useFetch(url) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;

    async function fetchData() {
      try {
        setLoading(true);
        const response = await fetch(url);
        if (!response.ok) throw new Error('Request failed');
        const json = await response.json();

        if (!cancelled) {
          setData(json);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    fetchData();

    return () => { cancelled = true; };
  }, [url]);

  return { data, loading, error };
}

// Usage
function Component() {
  const { data, loading, error } = useFetch('/api/projects');
  // ...
}
```

### API Integration

**GET request:**
```javascript
const response = await fetch('/api/projects');
if (!response.ok) {
  throw new Error(`HTTP error! status: ${response.status}`);
}
const projects = await response.json();
```

**POST request:**
```javascript
const response = await fetch('/api/projects', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    name: 'New Project',
    description: 'Description',
    meta_group_id: 'group-id'
  })
});

if (!response.ok) {
  throw new Error('Failed to create project');
}

const project = await response.json();
```

**File upload:**
```javascript
const formData = new FormData();
formData.append('file', fileInput.files[0]);
formData.append('project_id', projectId);

const response = await fetch('/api/images/upload', {
  method: 'POST',
  body: formData
});
```

### State Management

Use React hooks for state management:

```javascript
import { useState, useCallback } from 'react';

function useProjects() {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(false);

  const fetchProjects = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/projects');
      const data = await response.json();
      setProjects(data);
    } finally {
      setLoading(false);
    }
  }, []);

  const createProject = useCallback(async (projectData) => {
    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(projectData)
    });
    const newProject = await response.json();
    setProjects(prev => [...prev, newProject]);
    return newProject;
  }, []);

  return { projects, loading, fetchProjects, createProject };
}
```

### Styling

The application uses pure CSS (no CSS-in-JS or frameworks):

```css
/* Component-specific styles in App.css */
.my-component {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.my-component__header {
  font-size: 1.5rem;
  font-weight: bold;
}

/* Use BEM naming convention for clarity */
```

### Data Sensitivity Banner

Projects that hold sensitive data can show a marking at the top and bottom of every project-scoped page (project tabs, group and ungrouped galleries, image viewer). The setting is part of the project configuration:

```json
"data_sensitivity": { "enabled": true, "text": "CUI // SENSITIVE", "color": "#502B85" }
```

- Edited in Project Configuration > General > Data Sensitivity (`components/projectConfiguration/DataSensitivitySection.js`). The color picker and the hex text box stay in sync.
- Validated by `backend/schemas/data_sensitivity.py`: text is trimmed, at most 200 characters, has no control characters, and is required when enabled; color must be `#RRGGBB` and is stored in upper case. Older configs get the disabled default on read.
- Rendered by `components/DataSensitivityBanner.js` in page flow. The color is the banner background; the text is black or white, whichever contrasts more. Pages that do not already load the config use `features/dataSensitivity/useProjectDataSensitivity.js`.
- Reads need project read access; saves need the `config.edit` capability. Reports and exports do not include the marking.

## Database

### Models

All models are defined in `backend/core/models.py` using SQLAlchemy 2.0 async:

**Key models:**
- `User` - Application users
- `Project` - Top-level organization unit
- `DataInstance` - Images/files
- `ImageClass` - Custom classification labels
- `ImageClassification` - Links images to classes
- `ImageComment` - Comments on images
- `MLAnalysis` - ML analysis metadata
- `MLAnnotation` - Individual ML annotations
- `MLArtifact` - ML output artifacts

### Migrations

Alembic manages database schema migrations.

**Creating migrations:**
```bash
cd backend
alembic revision --autogenerate -m "add new field"
```

**Reviewing migrations:**
Always review auto-generated migrations before applying:
```bash
cat alembic/versions/<revision>_*.py
```

**Applying migrations:**
```bash
alembic upgrade head
```

**Rolling back:**
```bash
alembic downgrade -1  # Rollback one migration
alembic downgrade <revision>  # Rollback to specific revision
```

**Migration history:**
```bash
alembic history --verbose
alembic current
```

### Common Migration Patterns

**Adding a column:**
```python
def upgrade():
    op.add_column("projects", sa.Column("new_field", sa.String(255), nullable=True))


def downgrade():
    op.drop_column("projects", "new_field")
```

**Adding an index:**
```python
def upgrade():
    op.create_index("ix_projects_name", "projects", ["name"])


def downgrade():
    op.drop_index("ix_projects_name", table_name="projects")
```

**Adding a foreign key:**
```python
def upgrade():
    op.add_column("images", sa.Column("category_id", sa.UUID(), nullable=True))
    op.create_foreign_key(
        "fk_images_category", "images", "categories", ["category_id"], ["id"]
    )


def downgrade():
    op.drop_constraint("fk_images_category", "images")
    op.drop_column("images", "category_id")
```

## API Development

### API Documentation

The API is self-documenting via OpenAPI/Swagger:

- Swagger UI: http://localhost:8000/docs
- ReDoc: http://localhost:8000/redoc
- OpenAPI JSON: http://localhost:8000/openapi.json

### API Changes: Single Project Kind

VISTA no longer has project types. Clients that send or read `project_type`
must be updated:

- `project_type` is no longer part of project create/update requests
  (`POST /api/projects/`, `PUT /api/projects/{project_id}`); if sent it is
  silently ignored. Project responses, dashboard/folder listings
  (`GET /api/dashboard/items`), export bundles and backups, and MCP server
  output no longer include it.
- The `project_type` query parameter of `GET /api/dashboard/items` was removed
  (ignored if sent).
- The layout default endpoint
  `POST /api/projects/{project_id}/configuration/interface-layout/project-type-default`
  was replaced by
  `POST /api/projects/{project_id}/configuration/interface-layout/all-projects-default`
  (same body, administrator permission and response). One default, stored as
  `inspection_workbench.all_projects_interface_layout_default` on the saving
  project, applies to every project; the newest one wins, and a project's own
  default still takes precedence.
- Configuration clone works between any two projects. Projects start with no
  defect types (`defect_types: []`); new entries get the next unused color from
  `DEFECT_TYPE_COLOR_PALETTE` (`configurationSchema.js`).
- Uploads reject `.npy`, `.npz`, `.inspiro` and `.nsipro` files and multi-frame
  TIFF stacks (`backend/services/images/upload_rules.py`).

See [Breaking API changes](admin/database.md#breaking-api-changes) for the
upgrade notes and migration `20261217_0019`.

### Authentication

**Development:** No authentication required when `SKIP_HEADER_CHECK=true`

**Production:** All requests must include:
- `X-User-Email`: User's email
- `X-Proxy-Secret`: Shared secret

### Response Formats

**Success (200 OK):**
```json
{
  "id": "uuid",
  "name": "Project Name",
  "created_at": "2024-01-01T00:00:00Z"
}
```

**Error (4xx/5xx):**
```json
{
  "detail": "Error message",
  "error_context": {"status_code": 404, "path": "/api/...", "request_id": "..."}
}
```

`HTTPException` and service `ServiceError` responses share this shape.

**List with pagination:**
```json
{
  "items": [...],
  "total": 100,
  "skip": 0,
  "limit": 20
}
```

### Best Practices

1. **Use Pydantic models** for request/response validation
2. **Return appropriate status codes:**
   - 200 OK - Successful GET/PUT/PATCH
   - 201 Created - Successful POST
   - 204 No Content - Successful DELETE
   - 400 Bad Request - Invalid input
   - 401 Unauthorized - Authentication required
   - 403 Forbidden - Insufficient permissions
   - 404 Not Found - Resource doesn't exist
   - 500 Internal Server Error - Server error

3. **Use dependency injection** for common operations (db session, current user)
4. **Include docstrings** for OpenAPI documentation
5. **Validate inputs** with Pydantic
6. **Handle errors** gracefully with appropriate error messages

## Testing

### Backend Tests (pytest)

**Location:** `backend/tests/`

**Running tests:**
```bash
cd backend
uv run pytest                       # All tests
pytest tests/test_projects.py       # Specific file
pytest tests/test_projects.py::test_create_project  # Specific test
pytest -v                           # Verbose
pytest -k "auth"                    # Pattern matching
pytest --cov                        # With coverage
```

**Test structure:**
```python
import pytest
from httpx import AsyncClient
from core.models import Project


@pytest.mark.asyncio
async def test_create_project(client: AsyncClient, db_session):
    """Test creating a new project."""
    response = await client.post(
        "/api/projects/",
        json={
            "name": "Test Project",
            "description": "Test",
            "meta_group_id": "test-group",
        },
    )

    assert response.status_code == 201
    data = response.json()
    assert data["name"] == "Test Project"
    assert "id" in data
```

**Fixtures:**
```python
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from httpx import AsyncClient
from main import app


@pytest.fixture
async def db_session():
    """Provide a test database session."""
    engine = create_async_engine("sqlite+aiosqlite:///./test.db")
    # Create tables, yield session, cleanup
    # ...


@pytest.fixture
async def client(db_session):
    """Provide a test client."""
    async with AsyncClient(app=app, base_url="http://test") as ac:
        yield ac
```

### Frontend Tests (Jest)

**Location:** `frontend/src/__tests__/`

**Running tests:**
```bash
cd frontend
npm test                    # Run all suites once
npm test -- --coverage      # With coverage
```

**Test structure:**
```javascript
import { render, screen, fireEvent } from '@testing-library/react';
import MyComponent from '../MyComponent';

test('renders component correctly', () => {
  render(<MyComponent />);
  expect(screen.getByText('Hello')).toBeInTheDocument();
});

test('handles click event', () => {
  render(<MyComponent />);
  const button = screen.getByRole('button');
  fireEvent.click(button);
  expect(screen.getByText('Clicked')).toBeInTheDocument();
});
```

**Mocking API calls:**
```javascript
global.fetch = jest.fn(() =>
  Promise.resolve({
    ok: true,
    json: () => Promise.resolve({ data: 'test' }),
  })
);

test('fetches data', async () => {
  render(<MyComponent />);
  await screen.findByText('test');
  expect(fetch).toHaveBeenCalledWith('/api/endpoint');
});
```

### Integration Tests

Test full workflows combining frontend and backend:

```python
@pytest.mark.asyncio
async def test_upload_and_classify_image(client, db_session):
    # Create project
    project = await create_test_project(db_session)

    # Upload image
    files = {"file": ("test.jpg", image_bytes, "image/jpeg")}
    response = await client.post(
        f"/api/images/upload?project_id={project.id}", files=files
    )
    assert response.status_code == 201
    image = response.json()

    # Create class
    class_response = await client.post(
        f"/api/projects/{project.id}/classes", json={"name": "Test Class"}
    )
    image_class = class_response.json()

    # Classify image
    classify_response = await client.post(
        f"/api/images/{image['id']}/classifications",
        json={"class_id": image_class["id"]},
    )
    assert classify_response.status_code == 201
```

### Test Best Practices

1. **Isolate tests** - Each test should be independent
2. **Use fixtures** for common setup
3. **Test edge cases** - Empty lists, null values, errors
4. **Mock external services** - S3, auth servers, etc.
5. **Use descriptive test names** - What is being tested
6. **Assert specific values** - Not just status codes
7. **Clean up** - Reset database state between tests

## Code Style

### General Guidelines

- **No emojis** - Professional code and documentation only
- **File limit** - Each file should be less than 400 lines
- **Clear naming** - Descriptive variable and function names
- **Comments** - Only when necessary to explain complex logic
- **Documentation** - Docstrings for public APIs

### Python Style (PEP 8)

```python
# Imports grouped and sorted
import os
import sys
from typing import Optional

from fastapi import APIRouter, Depends
from sqlalchemy import select

from core.models import Project
from schemas.projects import ProjectCreate


# Type hints
async def get_project(db: AsyncSession, project_id: UUID) -> Optional[Project]:
    """Get a project by ID.

    Args:
        db: Database session
        project_id: UUID of the project

    Returns:
        Project if found, None otherwise
    """
    result = await db.execute(select(Project).where(Project.id == project_id))
    return result.scalar_one_or_none()


# Constants in CAPS
MAX_FILE_SIZE = 10 * 1024 * 1024  # 10 MB
```

### JavaScript Style

```javascript
// Use const/let, not var
const API_BASE = '/api';
let currentProject = null;

// Arrow functions for callbacks
const fetchProjects = async () => {
  const response = await fetch(`${API_BASE}/projects`);
  return response.json();
};

// Destructuring
const { name, description } = project;

// Template literals
const url = `/api/projects/${projectId}/images`;

// Async/await over promises
async function loadData() {
  try {
    const data = await fetchData();
    processData(data);
  } catch (error) {
    console.error('Failed to load:', error);
  }
}
```

### Linting

**Python:** the project uses Ruff (lint and format) and mypy, not black/isort/flake8. CI enforces both on `backend/services`, `backend/repositories`, `backend/schemas`, and `backend/utils/metadata_values.py`; expand mypy's scope in `pyproject.toml` as more modules stabilize.
```bash
ruff check <changed files>
ruff format <changed files>
mypy
```

**JavaScript:**
```bash
cd frontend
npm run lint
npm run format
```

## Security

### Security Checklist for Developers

- [ ] Validate all user inputs with Pydantic
- [ ] Use parameterized queries (SQLAlchemy handles this)
- [ ] Sanitize file uploads (check file type, size)
- [ ] Use presigned URLs for S3 access
- [ ] Never log sensitive data (passwords, tokens)
- [ ] Use HTTPS in production
- [ ] Implement rate limiting for sensitive endpoints
- [ ] Validate file extensions and MIME types
- [ ] Check group membership before granting access
- [ ] Use constant-time comparison for secrets

### Input Validation

**Always validate inputs:**
```python
from pydantic import BaseModel, validator, Field


class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = Field(None, max_length=5000)
    meta_group_id: str = Field(..., min_length=1, max_length=255)

    @validator("name")
    def name_must_not_be_empty(cls, v):
        if not v or not v.strip():
            raise ValueError("Name cannot be empty")
        return v.strip()
```

### SQL Injection Prevention

SQLAlchemy ORM protects against SQL injection. Always use:

```python
# SAFE - parameterized
result = await db.execute(select(Project).where(Project.id == project_id))

# SAFE - ORM methods
project = Project(name=name, description=description)
db.add(project)

# NEVER - raw SQL with string interpolation
# UNSAFE: await db.execute(f"SELECT * FROM projects WHERE id = '{project_id}'")
```

### File Upload Security

Validate uploaded files:

```python
from utils.file_security import validate_file_type

ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif"}
MAX_FILE_SIZE = 10 * 1024 * 1024  # 10 MB


async def upload_image(file: UploadFile):
    # Check file size
    contents = await file.read()
    if len(contents) > MAX_FILE_SIZE:
        raise HTTPException(400, "File too large")

    # Check file extension
    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(400, "Invalid file type")

    # Validate MIME type
    if not file.content_type.startswith("image/"):
        raise HTTPException(400, "Not an image file")

    # Proceed with upload
    # ...
```

### XSS Prevention

React automatically escapes values in JSX, preventing XSS:

```javascript
// SAFE - React escapes by default
<div>{userInput}</div>

// DANGEROUS - Only use for trusted HTML
<div dangerouslySetInnerHTML={{__html: trustedHtml}} />
```

## Contributing

### Workflow

1. **Create a branch:**
   ```bash
   git checkout -b feature/my-feature
   ```

2. **Make changes** following code style guidelines

3. **Add tests** for new functionality

4. **Run tests:**
   ```bash
   ./test/run_tests.sh
   ```

5. **Commit changes:**
   ```bash
   git add .
   git commit -m "Add feature: description"
   ```

6. **Push to repository:**
   ```bash
   git push origin feature/my-feature
   ```

7. **Create pull request** with description of changes

### Commit Messages

Use clear, descriptive commit messages:

```
Add user profile feature

- Create profile model and schema
- Add profile API endpoints
- Implement profile UI component
- Add profile tests
```

**Format:**
- First line: Brief summary (50 chars or less)
- Blank line
- Detailed description if needed
- List of changes with bullet points

### Pull Request Guidelines

**Good PR:**
- Clear title and description
- References related issues
- Includes tests
- Updates documentation
- Small, focused changes
- All tests passing

**PR template:**
```markdown
## Description
Brief description of changes

## Related Issues
Fixes #123

## Changes
- Added feature X
- Updated component Y
- Fixed bug Z

## Testing
- [ ] Added unit tests
- [ ] Added integration tests
- [ ] Manual testing completed

## Documentation
- [ ] Updated README
- [ ] Updated API docs
- [ ] Added code comments
```

### Code Review

**As author:**
- Respond to all comments
- Make requested changes
- Keep discussions focused
- Be open to feedback

**As reviewer:**
- Be constructive and respectful
- Explain reasoning for suggestions
- Focus on code quality and correctness
- Approve when satisfied

## Additional Resources

### Documentation

- Main README: `/README.md`
- Admin Guide: `/docs/admin-guide.md`
- User Guide: `/docs/user-guide.md`
- Production Setup: `/docs/production/proxy-setup.md`

### External Resources

- FastAPI: https://fastapi.tiangolo.com/
- React: https://react.dev/
- SQLAlchemy: https://docs.sqlalchemy.org/
- PostgreSQL: https://www.postgresql.org/docs/
- MinIO: https://min.io/docs/

### Getting Help

- Check documentation first
- Search existing GitHub issues
- Create new issue with:
  - Clear description
  - Steps to reproduce
  - Expected vs actual behavior
  - Environment details (OS, versions, etc.)
