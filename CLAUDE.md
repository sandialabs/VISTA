# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

VISTA is a full-stack application for image management, classification, and collaboration. The platform allows teams to organize visual content into projects, apply custom labels, add comments, and visualize machine learning analysis results.

**Stack:**
- **Backend:** FastAPI (Python 3.14+) with async SQLAlchemy
- **Frontend:** React 18 with React Router, built with Vite
- **Database:** PostgreSQL 15 (with Alembic migrations)
- **Storage:** MinIO/S3 for object storage
- **Package Management:** `uv` for Python (via `pyproject.toml` + `uv.lock`), `npm` for JavaScript

## Code Style Guidelines

**IMPORTANT: NO EMOJIS** - Never use emojis in code, comments, commit messages, documentation, or any output. This codebase maintains a professional, emoji-free style.

## Development Setup Commands

### Initial Setup

```bash
# Start infrastructure (Postgres & MinIO)
podman compose up -d postgres minio

# Backend setup
pip install uv
uv sync

# Run database migrations (REQUIRED - migrations are manual)
cd backend
alembic upgrade head

# Start backend
cd backend
uvicorn main:app --host 0.0.0.0 --port 8000 --reload

# OR use the backend run script
cd backend
./run.sh

# Frontend setup (in separate terminal)
cd frontend
npm install
npm run dev
```

### Running Tests

**Unified Test Runner** (recommended):
```bash
# Run both backend and frontend tests (from project root)
./test/run_tests.sh

# Run only backend or frontend
./test/run_tests.sh --backend
./test/run_tests.sh --frontend

# Verbose output for debugging
./test/run_tests.sh --verbose
```

**Test Script Output Philosophy:**
- Default output is minimal: shows only pass/fail status for each test suite
- Suppresses verbose tool output, dependency installation messages, and framework noise
- Clear, concise results that make it immediately obvious if tests are working
- Use `--verbose` flag when you need detailed output for debugging
- Follows the "no emojis" rule - professional output only

**Direct Test Commands:**

Backend tests (run from project root):
```bash
cd backend
uv run pytest
pytest tests/test_specific_file.py              # Single test file
pytest tests/test_file.py::test_function_name   # Single test
pytest -v                                       # Verbose output
pytest -k "test_auth"                           # Run tests matching pattern
```

Frontend tests use Jest (`frontend/jest.config.js`):
```bash
cd frontend
npm test                    # Run all suites once
npm test -- --coverage      # With coverage
```

### Building

```bash
# Frontend production build (Vite, output in frontend/build)
cd frontend
npm run build

# Docker image
podman build -t vista .
```

## Architecture Overview

### Backend Structure

The FastAPI backend follows a modular architecture:

- **`main.py`**: Application factory, middleware stack, lifespan management, and routing setup
- **`core/`**: Core application components
  - `models.py`: SQLAlchemy ORM models (User, Project, DataInstance, ImageClass, etc.)
  - `schemas.py`: Pydantic models for request/response validation
  - `database.py`: Async database engine and session management
  - `config.py`: Centralized settings using Pydantic BaseSettings
  - `group_auth.py` / `group_auth_helper.py`: Group-based authorization system
- **`routers/`**: API endpoint definitions organized by resource (projects, images, users, comments, image_classes, ml_analyses, reviews, export, etc.)
- **`middleware/`**: Request/response processing
  - `cors_debug.py`: CORS configuration
  - `security_headers.py`: Security headers (CSP, X-Frame-Options, etc.)
- **`utils/`**: Shared utilities
  - `crud.py`: Database CRUD operations
  - `dependencies.py`: FastAPI dependency injection and authentication (`get_current_user`, `require_proxy_user`)
  - `boto3_client.py`: S3/MinIO client initialization
  - `cache_manager.py`: Caching layer for performance optimization
  - `file_security.py`: File type validation
- **`alembic/`**: Database migration management
  - `versions/`: Migration scripts
  - `env.py`: Alembic environment configuration

### Database Models

Key models and their relationships:

- **User**: Application users (referenced by email or UUID)
- **Project**: Top-level organization unit with group-based access control (`meta_group_id`)
- **DataInstance** (images): Belongs to a project, stores file metadata and S3 keys
  - Supports soft deletion (with `deleted_at`, `deletion_reason`)
  - Hard deletion tracking (`hard_deleted_at`, `storage_deleted`)
- **ImageClass**: Custom labels/categories per project
- **ImageClassification**: Links images to classes (created by users)
- **ImageComment**: User comments on images
- **MLAnalysis**: Machine learning analysis metadata
  - **MLAnnotation**: Individual annotations (bounding boxes, heatmaps, etc.)
  - **MLArtifact**: Binary outputs stored in S3 (visualizations, processed images)
- **ImageReview**: Review verification records for images (statuses: pass, reject_pending, reject_confirmed)
- **ProjectMetadata**: Key-value metadata for projects
- **InspectionNcr** / **InspectionNcrHistory**: Nonconformance reports on inspection parts and their append-only change history (see "Inspection Nonconformance Reports")
- **InspectionPartReviewEvent**: Append-only Pass / Reset / Reject history of inspection parts (see "Part Review History")
- **ApiKey**: API key authentication for programmatic access

### Frontend Structure

React application with component-based architecture:

- **`src/App.js`**: Main application component with routing
- **`src/Project.js`**: Project detail view
- **`src/ImageView.js`**: Individual image viewer
- **`src/ApiKeys.js`**: API key management interface
- **`src/components/`**: Reusable UI components
  - `ImageGallery.js`: Grid view of images with pagination
  - `ImageDisplay.js`: Main image display with ML overlays
  - `ImageClassifications.js`: Classification management
  - `ImageComments.js`: Comment threads
  - `ReviewPanel.js`: Review verification panel (pass/reject/confirm)
  - `ReviewStatusBadge.js`: Review status badge for gallery thumbnails
  - `ReviewStatusSummary.js`: Project-level review progress bar
  - `ImageMetadata.js`: Metadata viewer/editor
  - `MLAnalysisPanel.js`: ML analysis selection and controls
  - `BoundingBoxOverlay.js` / `HeatmapOverlay.js`: ML visualization overlays
  - `ClassManager.js`: Project-level class management
  - `MetadataManager.js`: Project metadata editor
  - `ImageDeletionControls.js`: Soft/hard deletion UI
  - `FilenameDecoder.js` + `features/imageUpload/filenameDecoder.js`: upload filename decoder (Simple (delimiter) / Pattern / Regex, shared parsers from `imagesToParts/filenameGrouping.js`); `FilenameMetadataExtractor.js` now only holds filename-convention helpers
  - `ImageUploader.js`: File upload with drag-and-drop, metadata entry, and filename metadata extraction

### Authentication & Authorization

All endpoints live under a single `/api` prefix. Authentication is handled by the `get_current_user` FastAPI dependency (in `utils/dependencies.py`), which resolves the caller from one of two sources:

1. **Bearer token (API key)**: `Authorization: Bearer <key>` -- resolved against hashed keys in the database. Used by scripts, automation, and ML pipelines.
2. **Proxy headers**: `X-User-Email` + `X-Proxy-Secret` -- set by a reverse proxy that authenticates users (OAuth2, SAML, etc.). Used by the web UI.

In debug/test mode (`DEBUG=true` or `SKIP_HEADER_CHECK=true`), the dependency falls back to `MOCK_USER_EMAIL`.

**Privilege boundary:** Sensitive endpoints (API key management in `api_keys.py`, user admin in `users.py`) use `require_proxy_user` instead of `get_current_user`. This dependency rejects API key auth, preventing API keys from creating new API keys or managing users.

- **Group-Based Access**: Projects belong to groups (`meta_group_id`), users must be members to access
- **API Keys**: Alternative authentication via `ApiKey` model for programmatic access

### Caching Strategy

The application implements multi-layer caching for performance:

- **Image list caching**: Cached per user/project with pagination parameters
- **Thumbnail caching**: Disk cache for resized images
- **Metadata caching**: Project and image metadata
- Cache invalidation on mutations (create/update/delete operations)
- Uses the JSON file cache in `utils/file_cache.py` behind `utils/cache_manager.py` (no pickle)

### Database Migrations (Alembic)

**CRITICAL**: Migrations are **NOT** automatic. They must be run manually:

```bash
# Apply all pending migrations
cd backend
alembic upgrade head

# Create new migration after model changes
alembic revision --autogenerate -m "describe change"

# Rollback last migration
alembic downgrade -1

# View migration history
alembic history --verbose
```

**Key Points:**
- Migrations are enabled by default (`USE_ALEMBIC_MIGRATIONS=true`)
- Migration files are in `backend/alembic/versions/`
- Always review autogenerated migrations before committing
- For new databases, run `alembic upgrade head` to create schema
- For existing databases migrated to Alembic, use `alembic stamp <revision>` to mark current state

See README.md "Database Migrations" section for complete details.

## Proxy-Asserted Group Membership

`VISTA_AUTH_BACKEND=custom` answers group membership from the groups the reverse proxy asserts, instead of raising `NotImplementedError`.

- **Header:** `X_USER_GROUPS_HEADER` (default `X-Forwarded-Groups`, comma separated). Read in `get_current_user` on the proxy path only, after the `X-Proxy-Secret` check passed.
- **Store:** `core/group_snapshot.py` records each user's groups (`email -> groups, asserted_at`) in memory and in the `user_group_snapshots` table (model `UserGroupSnapshot`, migration `20261109_0011`). `is_member` is synchronous and reads memory only, so `is_user_in_group(email, group)` call sites are unchanged. Each proxied request replaces the user's groups; a missing header means none.
- **API keys:** a key made under `custom` carries its creator's groups as the proxy asserted them when the key was made (`api_keys.groups`, migration `20261110_0012`). They do not expire; deactivating the key revokes them. `_resolve_from_api_key` puts them on the request's `User` as `key_groups` (never serialized), and `is_user_in_group(email, group, user)` answers from them for that user only. Call sites that have the user pass it as the third argument. A key made before the migration (`groups` NULL) falls back to its owner's recorded groups (TTL below). Recreate such keys for unattended jobs.
- **MCP and keyless callers:** requests with no proxy headers and no key groups (the MCP server, background tasks, legacy keys) get their user's groups from the last proxied request, for `GROUPS_SNAPSHOT_TTL_SECONDS` (default 7 days). The MCP server loads the table through its FastMCP `lifespan`; the API does it in `main.py`'s lifespan (`group_snapshot.running()`).
- **Replicas:** every process reloads the table each `GROUPS_SNAPSHOT_REFRESH_SECONDS` (default 60).
- **Fail closed:** no record, an expired one, or another user is not a member. `run_auth_startup_self_test` refuses to start with `custom` and no `PROXY_SHARED_SECRET` unless `DEBUG` or `SKIP_HEADER_CHECK` is on. `group_auth_helper.is_user_in_group` skips its 5-minute cache for `custom`.
- **Limits:** group names may not contain commas; MCP usernames without `@` never match an IdP email.
- **S3:** `utils/boto3_client.py` passes static keys to boto3 only when both `S3_ACCESS_KEY` and `S3_SECRET_KEY` are set, so empty keys use boto3's default credential chain (Pod Identity, IRSA).
- **Tests:** `backend/tests/test_group_snapshot.py`. Docs: `docs/production/proxy-setup.md`.

## ML Analysis Feature

External ML pipelines integrate via REST API (users cannot trigger analyses directly):

1. **Create analysis** (`POST /api/images/{image_id}/analyses`)
2. **Update status** to `processing` (`PATCH /api/analyses/{analysis_id}/status`)
3. **Request presigned URLs** for artifact uploads (`POST /api/analyses/{analysis_id}/artifacts/presign`)
4. **Upload artifacts** to S3 via presigned URLs
5. **Bulk create annotations** (`POST /api/analyses/{analysis_id}/annotations:bulk`)
6. **Finalize analysis** with `completed` status

**Security:** All pipeline endpoints use standard `get_current_user` authentication (API key via `Authorization: Bearer <key>` or proxy headers).

Configuration:
- `ML_ANALYSIS_ENABLED=true` to enable feature
- `ML_ALLOWED_MODELS`: Comma-separated list of permitted model names

Test script: `scripts/test_ml_pipeline.py`

## Review Verification Workflow

Images can be reviewed through a four-status workflow that tracks inspection decisions:

**Statuses:**
- `unreviewed` -- default, no review recorded yet
- `pass` -- inspector approved the image
- `reject_pending` -- inspector rejected, awaiting senior confirmation
- `reject_confirmed` -- rejection confirmed by senior reviewer

**API Endpoints:**
- `POST /api/images/{image_id}/reviews` -- create a review (pass/reject_pending/reject_confirmed)
- `GET /api/images/{image_id}/reviews` -- get review history for an image
- `GET /api/images/{image_id}/review-status` -- get current review status summary
- `DELETE /api/reviews/{review_id}` -- revoke/delete a review
- `GET /api/projects/{project_id}/review-status` -- aggregate project review stats
- `GET /api/projects/{project_id}/image-review-statuses` -- bulk status map for all images

**Frontend Components:**
- `ReviewPanel` in image viewer sidebar: pass/reject buttons, secondary review checkbox, history
- `ReviewStatusBadge` on gallery thumbnails: color-coded status indicators
- `ReviewStatusSummary` on project page: progress bar and aggregate counts
- Gallery filter dropdown to filter by review status

**Database:** `image_reviews` table with `id`, `image_id`, `project_id`, `reviewer_id`, `status`, `notes`, `created_at`, `updated_at`. Migration: `20260220_0003_add_image_reviews.py`.

## Analyze Align, Crop and Resize Tools

- **Blocks:** `preprocess.align`, `preprocess.crop`, `preprocess.resize` (`backend/analyze_toolbox/geometry_methods.py`, Preprocessing category). Align matches ORB or SIFT features inside `feature_boxes` on the reference image (`reference_image_id`, empty means the Input Images example) and fits `euclidean` (default; rotation and shift, no scale), `affine` or `homography` with RANSAC (`alignment.py`); `alignment_method` (default `part_outline`; `features` for the ORB/SIFT path above, and blocks saved without the setting also use `part_outline`) `part_outline` (`outline_alignment.py`) finds the part against the background (Otsu threshold, the largest region, or with `feature_boxes` on the reference the region under the boxes (its whole outline, not clipped to the boxes; other images use the region with the same polarity and closest size, wherever it moved), `part_polarity` `auto`/`bright`/`dark`, `minAreaRect`) and matches its center and angle to the reference part (Euclidean only, up to 45 degrees, part areas within a factor of 1.6), for plain parts on repeating backgrounds where ORB/SIFT find nothing usable (on a real 180-image set: features aligned 6 of 20, outline 179 of 179); an image Align cannot match (`AlignmentError`, "Alignment failed: ...") is passed to the next block unaligned rather than failing the run: the handler returns the state unchanged with `aligned: false`, `image_warning` and `image_warning_label` ("not aligned") in the summary; the node stays `completed`, the executor adds the image's `filename` and a run warning naming it (`runtime_warning`), and the preview returns `status: completed` with `warning`. With `pass_unaligned` off (default on; the Align tool's "Pass images that fail to align to the next block" checkbox) the handler raises `workflow_state.ImageSkipped` instead: node `skipped`, `summary.image_skipped`, the image's chain stops, the run warns and stays `completed`, the preview is `status: skipped`, and the check lists it as `skipped` ("N images left out"). A missing reference still fails either way. Any block can raise `ImageSkipped` the same way. The UI flags such blocks before Run: `POST /api/projects/{id}/analyze/workflows/check` (`routers/analyze_preview.py`, `data.upload`, nothing saved) runs one block on every image a run would process (at most `MAX_CHECK_IMAGES` = 200; `analyze_toolbox/block_check.py`, `services/analyze/block_check.py`) and lists the images it would warn about (`status: warning` plus `label`), leave out (`skipped`) or fail on; `useBlockPreflight.checkBlock` calls it only when the Align tool closes (each check runs Align on every image, so it is not repeated on every edit); a block's check result stays until it is checked again or a run processes those images (a run replaces check entries only for the images it processed, so Run Example keeps the warnings about the others), otherwise the last run's results show; images the block fails on are listed as `failed`, and a check that cannot run (HTTP error, invalid settings) shows "Could not check the images: ..." on the panel instead of nothing; both are kept in localStorage per project (`imageTools/preflightStore.js`, key `vista.analyze.blockNotices.<projectId>`) so they survive a reload, each with a fingerprint of the block, its upstream blocks' settings and the image set, and are shown only while that fingerprint matches (`runDiagnostics.skippedImagesByNode`, grouped by node id, using the summary's `filename`; entries carry `kind` `warning`/`skipped` and `label`, and `noticeWording` turns them into "N images not aligned" or "N images left out"). The cues: an amber badge on the canvas node (`AnalyzeGraphCanvas`, `.analyze-node.has-warning`), a list of the images on the block's settings panel (`SkippedImagesNotice`), and a run-level sentence in the status panel (`runNoticeText`). Crop has a default box and per-image overrides: `crop_box` (edges `{left, top, right, bottom}` in incoming pixels, clipped to each image) applies to every image without an override; `crop_boxes` maps image id to the image's own edges or `{"no_crop": true}`; with no default and no override an image is not cropped (`crop_box_for_image` returns `(box, source)` with source `override`/`no_crop`/`default`/`none`, also in the step summary as `box_source`; frontend `imageTools/cropBoxes.js`). Handlers read the id from `ImageState.image_id`. Resize (`analyze_toolbox/resize_method.py`, split out of `geometry_methods.py` for size) mirrors Crop: `default_size` (`{width, height, lock_aspect_ratio}`; 0 x 0 or empty means no default) applies to every image without an override; `image_sizes` maps image id to the image's own size or `{"no_resize": true}` (`resize_spec_for_image` returns `(spec, source)` with source `override`/`no_resize`/`default`/`none`, also the summary's `size_source`; frontend `imageTools/resizeSizes.js`). Legacy `same_size_for_all` (block-level `width`/`height`/`lock_aspect_ratio` for every image, overrides ignored) still runs as before; the tool converts it to `default_size` on the first edit (`resizeEdits`), dropping the overrides it ignored. Block-level `width`/`height` without `same_size_for_all` are not a default. Locked: width drives, then height; halves round up in both backend and UI.
- **Image frame:** each block composes its transform onto `ImageState.geometry` (3x3, source pixels to current pixels). The output block calls `geometry.project_outputs_to_source` before drawing overlays, so masks, heatmaps and boxes still line up with the stored source image. Segmentation results use `state.image.size`. A new geometry-changing block must compose its matrix the same way.
- **References:** the reference image is run through the same upstream blocks before matching (`references.ReferenceResolver`). References outside the run set are loaded by `services/analyze/execution.load_reference_images` and sent to the model service as `reference_images`.
- **Preview API:** `POST /api/projects/{id}/analyze/workflows/preview` (`routers/analyze_preview.py`, `data.upload`, nothing saved) runs one image through the chain up to `node_id` and returns the block's incoming and outgoing images (base64 display copies with full-size `width`/`height`). Only the blocks up to `node_id` are validated, so a block after it (or in another chain) with invalid settings does not block the preview. A left-out image is `status: skipped` plus `warning` and `failed_node_id` (shown as a warning in the tool). A failure is `status: failed` plus `error`, `failed_node_id` and `failure_kind` (`settings`: a block's parameters are invalid; `image`: the block could not process this image), not an HTTP error. The editor adds "<Tool> failed on this image" only for `image` failures of the previewed block.
- **UI:** select a block and click "Open Align/Crop/Resize tool" (`components/analyzeWorkbench/imageTools/ImageToolModal.js`): incoming image, preview sent to the next block, previous/next image arrows. `BoxCanvas` draws, moves and resizes boxes (8 anchor points) in full-size pixel coordinates. The inspector shows only the Open button and a summary: every Align, Crop and Resize setting (alignment type, feature detector, max features, minimum matches, boxes, reference, sizes, default size and overrides) is edited only in the tool (`imageToolMethods.inspectorParameters`). In the Crop tool (`CropSettings.js`) the shown image has a three-way choice: Use default box / Own box (starts as a copy of the default) / No crop; the canvas box and the edge fields edit whichever box the image uses (the default is drawn dashed and editing it changes every image that uses it; an own box is solid amber); "Make this the default" promotes an own box. The Resize tool (`ResizeSettings.js`) has the same three-way choice: Use default size / Own size (starts as a copy of the default) / No resize, with "Make this the default" and "Clear default". Tool tests share `imageTools/__fixtures__/toolHarness.js`.
- **Tests:** `backend/tests/test_analyze_geometry_tools.py`, `test_analyze_preview_router.py`, `test_analyze_crop_resize.py`, `test_analyze_resize_overrides.py`, `test_analyze_outline_alignment.py`; Jest `features/analyzeWorkbench/imageTools/__tests__/`, `components/analyzeWorkbench/imageTools/__tests__/`, `AnalyzeInspectorImageTools.test.js`; e2e `frontend/e2e/specs/analyze-image-tools.spec.js`. jsdom has no `PointerEvent`; the modal test defines one.

## Production Report

The Report tab has one control, **Export Production Report**, with a format picker ("Excel (.xlsx)" first and the default, then `.csv`, `.pdf`) and a collapsed "Advanced options" list of columns. It calls `GET /api/projects/{project_id}/production-report?format=csv|xlsx|pdf&columns=a,b,...`.

- **Rows:** one per inspection part (parts only; NCRs whose part was deleted are not listed). Text only, no images.
- **Columns** (canonical order; request order is ignored; unknown keys are 422; no `columns` means the defaults):
  - Default on: `part_identifier` (display name, else serial), `part_disposition` (Pass / Reject / Not reviewed; both reject states map to Reject), `disposition_by`, `ncr_identifier` (`NCR-0001` labels), `ncr_comment`, `ncr_failure_code`, `ncr_disposition_code`, `ncr_status` (Open / Approved), `ncr_approver`.
  - Default off: `images` (filenames joined with `"; "`), `annotations` (`class @ filename (disposition): comment`, hidden annotations skipped).
  - Last column, default on: `ncr_count` ("Number of NCRs", live NCRs only, `0` when none).
- **Several NCRs on a part:** values are joined with `" | "` in NCR-number order, so the n-th value of each NCR column belongs to the same NCR. Deleted NCRs are excluded. The approver is blank while the NCR is Open.
- **Usernames:** `disposition_by` and `ncr_approver` show `User.username` when set, otherwise the stored email. `disposition_by` is `"unknown"` for parts whose decision predates tracking.
- **Disposition tracking:** `InspectionPart.review_state_updated_by/_at` (migration `20261211_0016`) are set through `repositories.inspection.apply_part_review_state` on every review-state write (PATCH, reject-part annotations, recalibration, creation with a non-default state). Backups round-trip them.
- **Safety:** CSV/XLSX cells starting with `= + - @` are neutralized (CSV: leading `'`; XLSX: string type + quote prefix). The PDF is landscape Courier text with wrapped cells (capped per cell) and the header repeated on every page.
- Code: `services/export/production_report.py`, `routers/export.py`, `frontend/src/components/ProjectReportTab.js`. Tests: `backend/tests/test_production_report.py`, `test_part_review_state_actor.py`, `frontend/src/components/__tests__/ProjectReportTab.test.js`.

## Image Grouping Feature

Images within a project can be organized into named groups (by part number, serial number, specimen ID, etc.) using the `image_groups` table.

**Database:** `image_groups` table with `id`, `project_id`, `identifier`, `display_name`, `created_at`, `updated_at`. Unique constraint on `(project_id, identifier)`. `data_instances` has a nullable `group_id` FK. Migration: `20260306_0004_add_image_groups.py`.

**API Endpoints:**
- `GET /api/projects/{project_id}/groups` -- list groups (paginated, searchable, with image counts and aggregate review status)
- `POST /api/projects/{project_id}/groups` -- create a group
- `GET /api/projects/{project_id}/has-groups` -- check if project has any groups
- `GET /api/groups/{group_id}` -- get group detail
- `PATCH /api/groups/{group_id}` -- update group
- `DELETE /api/groups/{group_id}` -- delete group (optionally soft-deletes images via `?delete_images=true`)
- `POST /api/groups/{group_id}/images` -- assign images to group (body: list of image IDs)
- `DELETE /api/groups/{group_id}/images` -- remove images from group
- `GET /api/projects/{project_id}/images?group_id=...` -- filter images by group
- `GET /api/projects/{project_id}/images?ungrouped=true` -- filter to ungrouped images
- `POST /api/projects/{project_id}/images` -- accepts optional `group_identifier` form field (find-or-create)

**Frontend Components:**
- `GroupedImagesPage.js` -- shown in `Project.js` when the project has groups; list view with group name, image count, and aggregate review status badge
- `GroupGalleryView.js` -- gallery page filtered to a single group or all ungrouped images
- `ImageGroupPanel.js` -- sidebar panel in `ImageView.js` for viewing/changing group assignment
- Routes: `/project/:id/group/:groupId` and `/project/:id/ungrouped`

**Upload flow:** `ImageUploader.js` shows the filename decoder, then a collapsible Advanced Settings section (S3 import, Associate Metadata, manual JSON, project bundle import). The API still accepts a `group_identifier` form field (single upload) or manifest entry (batch upload), causing the backend to find-or-create the group and assign the image, but `ImageUploader.js` never sends it: UI uploads must not pre-assign images to groups or inspection parts; image-to-part assignment happens later in Project Data -> Images to Parts.

**CRUD:** `utils/crud.py` contains all group CRUD functions including `get_or_create_image_group`, `get_aggregate_review_status_for_group`, and `has_image_groups`.

**Tests:** `backend/tests/test_groups.py`

## Environment Configuration

Copy `.env.example` to `.env` and configure:

**Critical Settings:**
- `DATABASE_URL`: PostgreSQL connection string (default: `postgresql+asyncpg://postgres:postgres@localhost:5433/postgres`)
- `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`: Object storage configuration
- `DEBUG`: Set to `true` for development (skips frontend static file serving)
- `PROXY_SHARED_SECRET`: Production authentication shared secret

## Common Development Patterns

### Adding a New API Endpoint

1. Define Pydantic schemas in `core/schemas.py`
2. Create CRUD functions in `utils/crud.py` if needed
3. Add router in `routers/<resource>.py`
4. Include router in `main.py` (in the `api_router` setup)
5. Add tests in `backend/tests/test_<resource>.py`

### Adding a Database Model

1. Add SQLAlchemy model in `core/models.py`
2. Create migration: `cd backend && alembic revision --autogenerate -m "add model"`
3. Review migration file in `alembic/versions/`
4. Apply migration: `alembic upgrade head`
5. Add corresponding Pydantic schemas in `core/schemas.py`

### Working with S3/MinIO

- Use `utils/boto3_client.py` for S3 operations
- Presigned URLs are preferred for direct client uploads/downloads
- Object keys follow pattern: `projects/{project_id}/{filename}` or `ml_outputs/{analysis_id}/{artifact_name}`

### Cache Invalidation

When modifying data, invalidate relevant cache entries after the commit:
```python
from utils import cache_manager

cache_manager.invalidate_images(project_id, [image.id])  # lists, metadata, thumbnails
cache_manager.invalidate_project_images(project_id)      # image lists only
```

Key builders (`project_images_key`, `image_metadata_key`, `thumbnail_key`) live in `utils/cache_manager.py`; cached values must be JSON types, bytes or tuples.

## Testing Considerations

- Tests use SQLite (`sqlite+aiosqlite:///./test.db`) for speed
- Set `FAST_TEST_MODE=true` to skip external dependencies
- Mock S3 operations in tests using `unittest.mock`
- Authentication is bypassed in tests via `SKIP_HEADER_CHECK=true`

## Production Deployment

### Reverse Proxy Setup

Production deployments require a reverse proxy (nginx, Apache) for authentication. The application uses header-based authentication:

- **Documentation:** `docs/production/proxy-setup.md` - Complete setup guide
- **Nginx Example:** `docs/production/nginx-example.conf` - Production-ready configuration

Key requirements:
- Reverse proxy authenticates users (OAuth2, SAML, LDAP, etc.)
- Sets `X-User-Id` header with authenticated user's email
- Sets `X-Proxy-Secret` header with shared secret (configured via `PROXY_SHARED_SECRET`)
- Backend validates both headers before processing requests

### Docker Deployment

Single container deployment via `Dockerfile`:
- Multi-stage build (Node for frontend, Python for backend)
- Serves both frontend static files and backend API
- Requires external PostgreSQL and MinIO/S3
- See `deployment-test/` for Kubernetes manifests

### Production Checklist

- Set `DEBUG=false` and `SKIP_HEADER_CHECK=false`
- Generate and configure `PROXY_SHARED_SECRET` (use `openssl rand -hex 32`)
- Configure reverse proxy with authentication (see `docs/production/`)
- Implement custom `_check_group_membership` in `core/group_auth.py`
- Configure firewall rules to restrict backend access to proxy only
- Run migrations: `alembic upgrade head`
- Configure production database and S3/MinIO
- Set up SSL/TLS certificates
- Enable monitoring and logging

## Security Notes

- All file uploads validated by `utils/file_security.py`
- Security headers configured via `middleware/security_headers.py`
- CORS strictly configured in `middleware/cors_debug.py`
- Group-based authorization prevents cross-project access
- Soft deletion prevents accidental data loss (60-day retention by default)
- Header-based authentication with shared secret validation
- Backend should only accept connections from trusted reverse proxy


## Frontend Routing and Dependency Notes

The UI uses `react-router-dom` 7.x (imports come only from `react-router-dom`; the app uses `BrowserRouter`-style routing, no framework mode). Things to keep in mind:

- Router 7 requires Node 20+; CI workflows use Node 20.
- Router 7 needs `TextEncoder`/`TextDecoder`, which jsdom omits; `frontend/src/setupTests.js` defines them.
- Lockfiles (`uv.lock`, `frontend/package-lock.json`) must resolve only from public indexes (`pypi.org`, `files.pythonhosted.org`, `registry.npmjs.org`). Never commit internal mirror URLs or insecure-host/TLS-skipping settings; pass such flags only on a local command line.
- The UI builds with Vite 8 (`frontend/vite.config.mjs`, entry `frontend/index.html`) and tests with Jest 30 run directly (`frontend/jest.config.js`); Create React App (`react-scripts`) was removed because its pinned webpack, webpack-dev-server, svgo and Jest releases carried advisories no override could fix. `backend/tests/test_frontend_package_scripts.py` keeps it out.
- Vite compatibility choices: output stays in `build/` with assets under `build/static/` (the backend mounts only `/static`); JSX in `.js` files is compiled by the `vista:jsx-in-js` plugin in `vite.config.mjs` (oxc treats `.js` as plain JS, and is stricter than Babel: JSX text may not contain a bare `>`, write `&gt;`); `process.env.NODE_ENV` and `REACT_APP_*` variables are inlined as before; the dev server reads `HOST`/`PORT` and proxies `/api` to `REACT_APP_BACKEND_URL` (replacing `src/setupProxy.js`). Vite and the dev image need Node 20.19 or newer (`Dockerfile.dev` enables the `nodejs:22` module stream).
- `frontend/jest.config.js` reproduces the react-scripts Jest defaults: `resetMocks: true`, the CSS and file transforms in `frontend/config/jest/`, a global `fetch` stub (`config/jest/polyfills.js`, replacing `react-app-polyfill/jsdom`), and the Jest 27 snapshot format. Jest 30 honors package `exports`, so `moduleNameMapper` points `react-router/dom` and the ESM-only `flexlayout-react` at loadable files; do not remove those entries.
- Vite's dev server serves each source module by its own URL, so e2e mocks must not use the glob `'**/api/**'`, which also matches `/src/api/*.js` and breaks the app in dev mode (the nightly CI e2e run uses the dev server). Use `API_REQUEST` from `frontend/e2e/fixtures/apiRoutes.js` or a specific `**/api/<path>` pattern. Workers whose files use `import` must be created with `{ type: 'module' }`.
- Lint uses an ESLint 9 flat config (`frontend/eslint.config.mjs`) that carries over the `eslint-config-react-app` rules, including `caughtErrors: 'none'`. ESLint 9 is the newest major `eslint-plugin-react` supports.
- `frontend/package.json` `overrides` force fixed `glob` (14.0.2) and `minimatch` (11.0.1 for the 7.x and later copies) under Jest. `npm audit` reports only `deepmerge` (low, no fixed release exists), through `jest-config`.

## Container Image Scan

`scripts/scan_image.sh IMAGE` exports an image's filesystem and scans it with Syft and Grype (run as containers), printing severity counts and the unfixed Critical and High total. `--compare PREVIOUS_grype.json` shows the change from an earlier scan, `--fail-on high` makes it exit non-zero, `--verbose` lists the worst packages. On networks that inspect TLS, point `SCAN_CA_BUNDLE` at a PEM bundle that includes the proxy's CA (verification is never disabled). Directory scans are used because Syft rejects the PyTorch layers of a full image archive as a decompression bomb. Test: `backend/tests/test_container_build_config.py`.

The repository workflow `.github/workflows/security.yml` keeps the Syft SPDX SBOM as an artifact but runs Grype on the checkout (`path: "."`), not on the SBOM: SPDX drops package file locations, and Code Scanning rejects SARIF results without them (`locationFromSarifResult: expected artifact location`).

## Container OpenCV Build (No FFmpeg)

The production `Dockerfile` installs a prebuilt `opencv-python-headless` wheel from `vendor/opencv/` (offline, `--require-hashes`), compiled from the hash-pinned PyPI source distribution with `-DWITH_FFMPEG=OFF`, because the PyPI wheels bundle FFmpeg libraries (and OpenSSL 1.1.1k) that carry unpatched CVEs. The image build no longer compiles OpenCV. Things to keep in mind:

- Video decoding and writing through `cv2` (`VideoCapture`, `VideoWriter` with FFmpeg codecs such as `mp4v`) is unavailable in the image by design. Image I/O, drawing, contours, `dnn`, and ultralytics inference are unaffected (YOLO inference and common cv2 operations were verified bit-identical to the stock wheel).
- `pyproject.toml` has a `[tool.uv] override-dependencies` entry that drops the GUI `opencv-python` distribution (required by ultralytics) from resolution; it bundles its own FFmpeg and shares the `cv2` directory with the headless wheel. Local development and CI test runs still install the stock PyPI headless wheel.
- To bump OpenCV: update `OPENCV_VERSION` and `OPENCV_SDIST_SHA256` in `vendor/opencv/Dockerfile.build` with the `uv.lock` version, rebuild the wheel (instructions in that file and `vendor/opencv/MANIFEST.md`), then replace the wheel and refresh `SHA256SUMS` and `requirements-opencv-prebuilt.txt`. `backend/tests/test_container_build_config.py` fails if the wheel, its pinned hash, `SHA256SUMS`, the recipe and `uv.lock` drift. The wheel is tagged `cp311-abi3` (its `cv2.abi3.so` uses the limited API, so it loads on 3.11 and later, including the image's 3.14; the recipe retags it), linux x86_64 only, and each rebuild adds a 33 MB binary to git history.
- `base` installs nothing (it is `FROM scratch`); runtime OS packages come only from the `rootfs` allowlist, and anything added there ships. The venv lives only in `builder`; a package installed into a copy of it in `final` or `test` would also bypass the lockfile. The `final` stage fails the build if any FFmpeg library or PyPI OpenCV distribution is present.
- Do not run a plain `uv sync` inside the image; it reinstalls the PyPI wheel. Use `uv sync --frozen --inexact --no-install-package opencv-python-headless` (the CI container test does) in the `test` target (`--target test`), which is the only stage with `uv`.
- The wheel's image codecs (libpng, libjpeg, libtiff, libwebp, openjpeg, zlib) are compiled in from OpenCV's own sources and are invisible to image scanners; only FFmpeg is disabled. `vendor/opencv/MANIFEST.md` lists what was verified and the known limits.

## Inspection Tile Highlight (Single Selection)

- In the Inspection View Parts board, the selected annotation or overlay item highlights exactly one tile (`inspection-item-highlighted`). `InspectionViewBoard` resolves it with `findHighlightedInspectionTileId` (`features/inspectionWorkbench/inspectionTileHighlight.js`): the selected tile if it shows the item, then the tile for the item's exact image, then the first match. Tiles receive it as the `isHighlighted` prop.
- Do not reintroduce per-tile `isInspectionItemForImageEntry` checks for highlighting; that matched every same-view overlay across modalities.

## Inspection Annotation Ownership (One Image Per Annotation)

- An annotation belongs only to the image it was drawn on. `getAnnotationSourceImageId` (`partImageRefs.js`) returns the tile's own image id, and `getAnnotationSourceImageIdForImage` (`useInspectionCalibration.js`) only normalizes the id. Overlays assigned to a base image (`overlay_base_image_id`), Analyze outputs, and same-view images in other modalities no longer render, save to, or highlight their base image's annotations.
- The base image is still drawn under an overlay as a visual backdrop (tile composite and fullscreen `baseImageId`); that is presentation only. Calibration for an overlay resolves from its own image metadata (see Project Calibration below).
- Annotations created on overlay tiles before this change were saved with the base image's id, so they now render only on the base tile. The backend stores the `image_id` it receives and had no view-linking logic.
- Do not reintroduce a base-image lookup for annotation ownership; that duplicated every annotation across all same-view tiles.

## Project Calibration (Simple + Advanced)

- Calibration is configured **only** in Project Configuration → **Calibration** subtab (`CalibrationConfigurationPanel` → `ProjectCalibrationControl`; visibility key `project_configuration.calibration`) and stored in the project configuration: `config.calibration` = optional simple calibration (`pixels_per_mm`, `pixels_per_inch`, `unit`) plus `rules[]` (`id`, `metadata_key`, `metadata_value`, `pixels_per_mm`, `pixels_per_inch`, `unit`); `config.calibration_settings.suppress_missing_calibration_warning` hides the missing-calibration banner.
- An image uses the single rule whose key/value matches its metadata (trimmed, case-insensitive), else the simple calibration, else none. An image matching 2+ rules is a conflict and is uncalibrated. Resolvers: `backend/services/inspection/calibration.py` and `frontend/src/utils/calibration.js` (keep in sync).
- Duplicate key/value rules and configuration saves that give any active image 2+ calibrations are rejected (422 `calibration_conflict`). Image metadata edits are never rejected; a conflict is returned in the `X-Calibration-Conflict` header and shown as a tile/fullscreen banner (and an ImageView alert). `suppress_missing_calibration_warning` hides all of these banners and is saved immediately by its checkbox, independent of other unsaved configuration edits.
- Advanced calibration key/value fields are dropdowns built only from metadata on the project's active images (no implied keys from modalities or filename descriptors); a stored key/value no image has stays selectable.
- Annotations never require calibration; uncalibrated images measure in px. Stored `length_mm`/`width_mm`/`height_mm` on 2D line/box annotations are recomputed server-side (or removed) whenever calibration changes (config save/clone, image metadata edits). Manual measurements without drawn geometry are excluded.
- Storage is shared with older VISTA versions (no Alembic revision; see `backend/services/inspection/calibration_storage.py`): the simple calibration stays in the configuration row (`calibration`, older shape), advanced calibrations live in the `calibration_rules` project-metadata row (older shape `{metadata_key, metadata_value, calibration}` plus `id`), and `calibration_settings` has its own `inspection_workbench.calibration_settings` row. The API composes `config.calibration`/`calibration_settings` from these. Do not add a schema or data migration for calibration: older versions must keep starting against the same database.
- `PROJECT_CONFIGURATION_KEY` lives in the leaf module `services/inspection/configuration_keys.py` (re-exported by `workspace`), so `calibration` never imports `workspace`; keep that direction to avoid an import cycle.
- Ignored but kept for older versions: per-image `calibration_override` and project `calibration_default`. Session calibrations and `CalibrationManager` are gone from this version.
- An interim build shipped Alembic revision `20261209_0015`; `backend/scripts/retire_calibration_revision.py` (run by `run_migrations.py`) moves its data back to shared storage and restamps `20261116_0014`.

## Inspection Fullscreen Annotation Edit

- The fullscreen (single image) Annotations list (`FullscreenAnnotationList.js`) has an **Edit** button on annotation and external-overlay rows. It calls the same `openInspectionItemConfigModal` as the gallery Annotations pane (passed in through `fullscreenHandlers` in `fullscreenModalProps.js`) and opens the shared `AnnotationEditModal` ("Annotation Details"). Do not add a second editor. The button is disabled for read-only users, as in the gallery. Its accessible name is `Edit fullscreen annotation|overlay <title>`, which keeps it distinct from the pane's `Edit annotation ...`, because the pane stays mounted behind fullscreen.
- `AnnotationEditModal`'s backdrop has the class `annotation-edit-modal` (z-index 1400). Keep it above `.inspection-fullscreen-modal` (1300), or the dialog opens hidden behind the fullscreen view. The two modals are siblings, so closing the editor leaves fullscreen open.
- Fullscreen measurement lines and labels render at `getAnnotationLineOpacity(line, annotationOpacityMultiplier)` (`annotationOverlayRendering.js`), the same global-times-line opacity tiles and MPR panes use, so a transparency set in Annotation Details shows in every view. Do not render fullscreen lines at the global multiplier alone.

## Inspection Image Metadata Tab (No Annotation Shapes)

- Annotation lines and boxes render only on the View Parts tab. On the Image Metadata tab, `InspectionImageTile` (`annotationsShown`) skips the annotation overlay and its edit handles, and ignores the tile draw/drag pointer handlers, so draw tools cannot create shapes that stay hidden. The Annotations pane also disables Measure, Draw box, New Crop and 3D Box there (`drawToolsAvailable`, with a hint), and switching to the tab turns off an active draw tool and cancels its draft (`INSPECTION_IMAGE_METADATA_TAB` effect in `InspectionWorkbenchPanel`); Other stays available because it draws nothing. Clicking a tile still opens fullscreen, which shows the shapes. View All Images shows and edits every visible part's annotations (see View All Images Annotations). Test: `metadataTabHidesAnnotations.test.js`.

## Inspection Draw Tools Own the Pointer

- While Measure, Draw box, or Crop is active, existing measurement lines and boxes render without their move/edit hit targets (`.inspection-annotation-drag-target`, endpoint and corner dots), so new shapes can be drawn over existing ones. Fullscreen: `FullscreenMeasurementLines` / `FullscreenBoxHandles` check `isFullscreenDrawToolActive(tools)`. Tiles: `buildTileView` sets `annotationDrawToolActive` from `annotationToolMode` and `InspectionImageTile` skips `renderTileAnnotationEditingTargets`.
- Fullscreen draw handlers live on the `<img>`/canvas, whose `onMouseLeave` cancels the box tool. A hit target above the image counts as leaving it, so hovering a shape used to cancel Draw box / Measure. To move or reshape an annotation, turn the draw tool off first.

## Inspection Shape Drag Commit (No Snap-Back)

- Tile and fullscreen move/resize drags finish through `commitDraggedGeometry` (`features/inspectionWorkbench/annotationDragCommit.js`). The drag preview stays at the drop position until the PATCH settles, then clears in the same render that applies the saved annotation. A failed save clears the preview, so the shape returns to its saved position. Unmoved and cancelled drags clear immediately without a request.
- Do not clear the drag preview on pointer-up before awaiting the save: the shape then renders from stale `annotations` state (its original position) for the whole round trip, which looks like a flash back to the start.

## Inspection Annotation Overlay Scaling (Aspect-Ratio Independent)

- Tile and fullscreen annotation overlays render through `AnnotationOverlaySvg` (`features/inspectionWorkbench/AnnotationOverlaySvg.js`). The SVG viewBox is the image's pixel size; annotation content is drawn in "design units" inside a single uniform `scale(k)` group, where 1000 units equal the short side of the measured overlay container (`getAnnotationOverlayFrame` in `annotationOverlayFrame.js`, ResizeObserver-driven, square-container fallback when unmeasured).
- Renderers (`renderAnnotationOverlay`, `renderTileAnnotationEditingTargets`, `FullscreenMeasurementLines`, `FullscreenBoxHandles`) take a `frame` prop and project image coordinates with `projectAnnotationLine` / `projectAnnotationBox` / the `*ViewBoxPosition(geometry, ..., frame)` helpers. Square images render exactly as before.
- Do not reintroduce a non-uniform `scale(w/1000 h/1000)` group or per-text counter-scaling; that squished endpoint/corner dots into ovals, changed line thickness by orientation, and changed text size with image aspect ratio.

## Inspection Nonconformance Reports (NCRs)

- **Configuration:** failure and disposition codes are `{code, description}` lists in the project config under `ncr_configuration` (`InspectionProjectNcrConfiguration` in `schemas/inspection_workspace.py`). Codes are trimmed, case-insensitively unique, at most 64 characters, and contain no control characters. They are edited in Project Configuration > NCR Configuration (`components/projectConfiguration/NcrConfigurationPanel.js`; helpers in `features/projectConfiguration/ncrConfiguration.js`). Config clone copies them because it copies the whole config. Configs stored before NCRs get empty lists on GET.
- **Data:** NCRs live in `inspection_ncrs` and their append-only change history in `inspection_ncr_history` (migration `20261113_0013`).
  - NCRs are numbered per project (`NCR-0001`; numbers are never reused, including after soft delete). The project row is locked `FOR NO KEY UPDATE` while a number is assigned, with the unique constraint as a backstop.
  - Each NCR stores a copy (snapshot) of the code and description chosen, so later config edits never change a recorded NCR. Only a newly chosen code must currently be configured.
  - Every mutation bumps `version` and writes one history row (`created`/`updated`/`approved`/`deleted`) with `{field: {from, to}}` changes in the same transaction. Clients send `expected_version`; a stale version returns 409.
  - Editing an approved NCR revokes the approval (status back to `open`, recorded as `approval_revoked`). Delete is a soft delete.
  - Deleting a part sets `part_id` to null (explicitly in `repositories/inspection.py`, because not every database enforces foreign keys); `part_serial_number` keeps traceability. `GET /projects/{id}/ncrs/{ncr_id}` still reaches such NCRs.
  - NCRs never change the part `review_state`.
- **API:** `routers/inspection_ncrs.py` (`/projects/{id}/parts/{part_id}/ncrs[...]`, `/approve`, `/projects/{id}/ncrs`). Identity always comes from `current_user.email`; schemas forbid extra fields. Approval authorization is the single hook `ensure_can_approve_ncr` in `services/inspection/ncrs.py` (today: any user with write access); add role checks there.
- **UI:** the Inspection right column has an `NCR` tab next to Annotations (`INSPECTION_NCR_TAB`, `NcrPane`, `NcrEditorForm` (inline in the pane, not a modal; no hotkeys), `NcrHistory`, wired by `useInspectionNcrPane`/`useInspectionNcrs`). The tab is always shown. Right-tab selection is read through a ref in `useInspectionLayoutModel`; do not add it to the model `useMemo` deps, because rebuilding the flexlayout model resets dragged splitter widths.
- **Reports and exports:**
  - The production report shows each part's live NCRs (comment, codes, status, approver) joined per part. `services/export/report_ncrs.py` supplies NCR rows for bundles and backups.
  - Export bundles carry a `bundle_summary.ncrs` summary, `ncrs.toml` (gated by `include_metadata`), and all NCRs, including deleted ones, with full history in `project-backup.json`.
  - Backup import restores them (`services/export/ncr_import.py`). Records are validated, and appending into a project that already has NCRs renumbers the imported ones after the existing numbers.
- **Single project kind:** VISTA has one kind of project. There is no project type in the API or UI: `ProjectCreate`/`ProjectUpdate` ignore a sent `project_type`, project, dashboard and folder responses, export bundles/backups and MCP output do not include it, and the dashboard has no type filter. The DB column `projects.project_type` remains and is always `PT1` (migration `20261211_0017` converted PT2 rows to PT1; `20261217_0019` sets every row to PT1); code never reads it. The interface layout default is one row for all projects (`POST /api/projects/{id}/configuration/interface-layout/all-projects-default`, admin only; key `inspection_workbench.all_projects_interface_layout_default`, newest row wins; a project's own default still wins). Configuration can be cloned between any projects; default defect types are named `DefectType1..N`. Uploads (single and batch) reject 3D volume files (`.npy`/`.npz`/`.inspiro`), `.nsipro` files and multi-frame TIFF stacks, and bundle import rejects image records with those filenames (`backend/services/images/upload_rules.py`); the S3 import extension allowlist excludes them. Migration `20261217_0019` refuses to run while retired CT/3D/`.nsipro` data exists (it lists the affected projects). Do not reintroduce a project type or per-type behavior.
- **Retired configuration sections:** `process_settings` (incl. configurable hotkeys), `phase_settings`, `project_owner`, `current_user`, `ui_sections`, `serial_number_scheme`, and `display_settings.{default_colormap, anomaly_colormap, grayscale_base_image}` were removed. Pydantic ignores them on input, and `strip_retired_configuration_keys` (backend) / `RETIRED_CONFIGURATION_KEYS` (frontend) drop them on read, save, clone, export, and import. Do not reintroduce per-section UI visibility toggles; all sections are always shown (Filename Convention is no longer a configuration section).
- **TOML export strings:** `toml_basic_string` (`services/export/bundles.py`) writes Unicode directly. `json.dumps` surrogate-pair escapes made any sidecar containing an emoji unparseable.
- **Configuration autosave and validation:** `useProjectConfigurationEditor` keeps validation problems (`validationError`, shown above the editor) separate from load/save failures (`error`, which replaces the editor). Background autosave waits while the config is invalid, for example right after "Add" creates a blank row, instead of failing. Explicit Save and tab-leave flushes still report the problems. Before this, any Add button (NCR codes, defect types) blanked the whole editor about 500 ms later. Do not route validation messages through `setError`.

## Local Services, OpenCV Adapter, and E2E Notes

- **MinIO image:** the compose files and `deployment-test/minio.yaml` use `cgr.dev/chainguard/minio:latest` because pulls of `minio/minio` were denied on Docker Hub and Quay. It runs as uid 65532 (host bind mounts need `:U` or `chown 65532`), has no `curl`, and is health-checked with `mc ready local`. `test_container_build_config.py` guards against reverting.
- **OpenCV adapter (`utils/segmentation_integrations/opencv_backend.py`):** the built-in watershed runtime returns an object whose masks are under `metadata`; `_normalize_runtime_result` converts it to the dict contract the Analyze consumer reads (top-level `backend`, `mode`, `masks`, `metrics`, with `default` mapped to `watershed`). The child process is started with `_subprocess_env()` (repository root and `backend/` on `PYTHONPATH`), so the image needs no `PYTHONPATH` setting. `native_runtime_disabled()` falls back to the `VISTA_DISABLE_NATIVE_SEGMENTATION_RUNTIME` environment variable when `core` is not importable.
- **Native segmentation tests** (`VISTA_RUN_NATIVE_SEGMENTATION_TESTS=true`) are off in the default suite and pass when enabled. The SAM and Anomalib smoke tests assert the built-in runtimes' own names (`RuntimeSAMSegmentation`, `RuntimeSAMSegmentationInput`, `vista.patchcore`). The YOLO tests need `yolo11n-seg.pt` (a segmentation model, not `yolov8n.pt`) in `checkpoints/`, the repository root, and `backend/`, or network access to download it; they compare boxes and confidences with a tolerance because inference output varies by machine.
- **E2E specs run against the production container** (`E2E_BASE_URL`), whose Content-Security-Policy is `connect-src 'self'`: do not `fetch()` `data:` URLs in page code or helpers; decode with `atob` and `createImageBitmap`.

## Dev Container Extra CA Certificates

- On networks with TLS inspection (Zscaler), dev image builds fail with `CERTIFICATE_VERIFY_FAILED`. `scripts/dev.sh` stages host CAs from `EXTRA_CA_CERT_SOURCE` (default `/usr/local/share/ca-certificates`; disable with `EXTRA_CA_CERTS_AUTO=false`) into the gitignored `certs/` directory before `up`/`build`.
- `Dockerfile.dev` copies `certs/` into the trust store before any network fetch and sets `SSL_CERT_FILE`, `REQUESTS_CA_BUNDLE`, `PIP_CERT`, `NODE_EXTRA_CA_CERTS`, and `UV_NATIVE_TLS=true`. With no certs staged it behaves as before. `certs/.gitkeep` must stay tracked (`.dockerignore` drops `*.md`).
- Fix TLS errors by adding CAs, never with `--trusted-host`, `--insecure`, or `strict-ssl=false`. `backend/tests/test_dev_container_ca_config.py` guards this. The production `Dockerfile` does not consume `certs/`.
- Compose files and `deployment-test/` use fully qualified image names (`docker.io/library/postgres:15`); Podman without unqualified-search registries rejects short names. `test_container_build_config.py` guards this.
- `scripts/dev.sh` works with podman-compose 1.0.6: it starts `DEV_SERVICES` / builds `DEV_BUILD_SERVICES` explicitly (old podman-compose ignores `profiles:`, which would start the GPU `toolbox-models` service), and waits for health via `podman|docker inspect` on the `com.docker.compose.service` label, running `podman healthcheck run` each poll because Podman healthcheck timers need systemd (often absent in WSL2).
- `scripts/dev.sh` calls `podman-compose` directly when the runtime is podman and it is installed, because `podman compose` delegates to the first provider it finds (often `/usr/bin/docker-compose`), and docker-compose rejects networks podman-compose created (`network ... has incorrect label com.docker.compose.network`). Set `COMPOSE_CMD` (for example `COMPOSE_CMD="docker compose"`) to choose explicitly. Use one compose tool per checkout.
- Keep 0700 directories out of `backend/`: the dev container cannot read them, and uvicorn's `--reload` watcher (watchfiles, which polls on WSL) crashes on one and keeps serving the code it started with, so new routes answer a bare 404 until the container restarts. (Host test runs of the retired 3D volume cache used to create a 0700 `backend/_cache/volume-files`.) `backend-dev` also sets `WATCHFILES_IGNORE_PERMISSION_DENIED=true`, which helps only where watchfiles uses inotify. If reloads stop, check `podman logs vista_backend_dev` for `WatchfilesRustInternalError`. `tests/test_metadata_manager_viewer.py` guards both.
- Podman passes host `http_proxy`/`no_proxy` into containers by default, which sends `http://minio:9000` to a corporate proxy (`RemoteDisconnected`). `backend-dev`, `frontend-dev`, and `backend-test` set `NO_PROXY`/`no_proxy` listing the compose hostnames; add new service hostnames there.

## Claude Code Agents

Custom subagents are defined in `.claude/agents/` for specialized workflows:

- **`pr-review`** -- Comprehensive PR/branch review. Runs tests, checks linting, verifies
  documentation, validates migrations, and performs visual verification with Playwright
  when available. Use before merging any branch.
- **`test-report-runner`** -- Executes the full test suite and reports results factually.
  Also performs visual verification via Playwright if the app is running. Does not suggest
  fixes -- just reports what passed and what failed.
- **`git-worktree-setup`** -- Creates an isolated git worktree as a sibling directory for
  reviewing or testing a branch/PR without disrupting the main checkout. Handles env
  config, port conflicts, dependency installation, and optional tmux session setup.

All agents follow the project conventions: no emojis, professional output, `uv` for Python,
and Playwright-based visual verification when available.

# Pull Request Checklist

Before creating or approving a PR, always verify that relevant documentation has been updated to reflect the changes. Check these files and update as needed:

- `CLAUDE.md` -- architecture, patterns, setup instructions
- `.github/copilot-instructions.md` -- Copilot agent guidance
- `README.md` -- user-facing overview and quick start
- `docs/developer-guide.md`, `docs/api-ml-guide.md` -- detailed guides
- `.env.example` -- new environment variables

Add a short, helpful hint to `CLAUDE.md` and `.github/copilot-instructions.md` describing what the PR changes and how it affects the codebase, so future AI agents stay up to date.

# Feature Completion Standard

**End-to-End Verification with Playwright:** Before declaring any feature complete, run Playwright-based end-to-end tests against the running application. Unit tests and backend tests are necessary but not sufficient -- the feature must be visually and functionally verified in the browser. Use the Playwright MCP tools or the `pr-review` / `test-report-runner` agents to perform this verification.

**95% Completeness Rule:** Do not declare a feature "done" until you are at least 95% confident that it is fully complete and ready for production. This means carefully considering all of the following before marking work as finished:

- All code changes are implemented and working (backend, frontend, migrations)
- All relevant tests pass (unit, integration, and end-to-end)
- Documentation is updated (CLAUDE.md, copilot-instructions.md, README, developer guides, API docs)
- Changelogs, migration files, and environment examples reflect the changes
- The feature works as expected in the browser (verified via Playwright)
- The PR would be accepted by a code reviewer without requiring further changes
- No regressions were introduced in existing functionality

If any of these criteria are not met, the feature is not done. Continue working until the bar is cleared.

# OPSEC: LLM Identity Disclosure

For operational security, AI coding agents must never indicate which LLM or provider generated a piece of work. Do not include model names, provider names, or AI tool branding in commit messages, PR titles/descriptions, issue comments, code comments, changelogs, or any other project artifacts. Avoid sign-offs like "Co-Authored-By: Claude", "Generated by GPT-4", "Copilot suggestion", etc. The goal is that project artifacts are indistinguishable regardless of which AI tool (or human) produced them.

**Important:** This rule overrides any default AI agent behavior that adds Co-Authored-By trailers, model attribution, or similar metadata to commits. Claude Code's built-in system instructions include a Co-Authored-By trailer on commits -- do NOT include it for this project. The same applies to any equivalent attribution from Copilot, Gemini, or other AI tools.

# Style

* no emojis ever.
* each file less than 400 lines of code.
* line endings: preserve them. The repo mixes LF and CRLF files; never change a file's existing line endings when editing it (a whole-file ending change hides the real diff).
  - Edit with tools that keep bytes as they are. In Python, use `read_bytes()`/`write_bytes()` or `open(..., newline='')`, never `read_text()`/`write_text()`, which turn CRLF into LF.
  - New files follow the files next to them; `.gitattributes` wins where it sets `eol` (`*.sh` LF, `*.ps1` CRLF).
  - Do not normalize, convert or "fix" mixed files unless asked.
  - Check before committing: `git diff --stat` should count only the lines you changed; `git ls-files --eol <file>` shows a file's endings.
* test scripts and utilities: minimal output by default, verbose mode optional
  - Show only essential pass/fail information
  - Suppress dependency installation and framework noise
  - Make it immediately obvious if things are working
  - Provide --verbose flag for debugging when needed

## Container Image Hardening (Phased)

- Phase 1: the production `Dockerfile` builds the React bundle in a separate `ui` stage (`ubi9/nodejs-22`, pinned by digest, `ARG UBI_NODEJS`). Only `/app/frontend/build` is copied into `final` (`COPY --from=ui`). Node and npm are no longer installed in `base`, so the runtime image has none (about 300 fewer High findings). Do not add `nodejs`/`npm` back to `base`; `test_container_build_config.py` guards this.
- Phase 2: the `base` stage installs only `python3.11` and `ca-certificates` (after `microdnf upgrade`; `python3.11-pip` was dropped in Phase 4). Compilers, `-devel` headers, git, wget and the GTK/X11/browser libraries are gone; all dependencies are prebuilt wheels. The SAM weights come from a `checkpoints` stage (curl plus a pinned SHA-256, `ARG SAM_VIT_B_SHA256`) and are copied into `final`. Scan: 4 Critical / 105 High -> 0 Critical / 34 High (findings 1158 -> 300); the remaining Highs are unfixed upstream OS packages. A package needed at runtime must be added to `base` deliberately; `test_container_build_config.py` rejects the denylisted ones.
- Phase 3: `ubi-minimal` (`ARG UBI_MINIMAL`) and the Node image are pinned by digest; bump the digests deliberately to pick up base fixes. `debugpy` is no longer installed, the image upgrades `setuptools` next to `pip` and `uv`, and `uv.lock` carries `fastmcp` 4.1.8 and `mcp` 2.3.0 (moved from 3.4 and 1.30 afterwards; the MCP server needed no code change), `opentelemetry-api` 1.45.1 and `setuptools` 84.1.0. Scan: 34 -> 32 High, findings 300 -> 290; the one remaining Python finding is `diskcache`, which has no fix.
- Phase 4: the venv is created in `builder` with `uv venv` (seedless: no OS-seeded setuptools or pip) and copied into `final`, so the production image has no pip, uv, Node, compilers or git. `final` is followed by a `test` stage (final plus the `uv` binary, `pyproject.toml` and `uv.lock`) and a trailing `release` alias, so a plain `docker build .` still produces the production image. CI (`docker-image.yml`) builds `--target test`, tags it `:test`, and runs the container checks there (`uv sync --frozen --inexact --no-install-package opencv-python-headless`); the push step builds the default target. Do not give `test` a `WORKDIR`: CI starts uvicorn from the inherited `/app/backend`. Scan: 290 -> 284 findings, 0 Critical, 32 High (all unfixed upstream OS packages), 1 Python Medium (`diskcache`, no fix).
- Phase 5: the production image runs as uid 10001 (`vista`, group 10001; group 0 has the same access for OpenShift arbitrary UIDs). Code, `/opt/venv` and `/app/checkpoints` stay root-owned and read-only. Writable state: `/var/cache/vista` (`CACHE_DIR`, image-level default), `/app/backend/logs`, `/app/backend/tmp`, `/home/vista` (`HOME`) and `/tmp`. If you mount a volume over any of these, make it writable by uid 10001 or group 0. The `test` stage switches back to `USER 0` because CI installs dev dependencies into `/opt/venv`. `yolo11n-seg.pt` is now bundled (checkpoints stage, SHA-256 pinned, symlinked into `/app/backend`) instead of downloaded on first use, because ultralytics saves bare-name downloads into the working directory, which the non-root user cannot write. Scan is unchanged at 284 findings (0 Critical, 32 High).
- Phase 6: `base` runs `microdnf upgrade` and `install` with `--setopt=install_weak_deps=0`, which keeps out `glibc-langpack-en`, `gawk-all-langpacks` (pulled in by glibc 2.34-290.el9_9) and `libxcrypt-compat` (nothing links the system `libcrypt.so.1`; `psycopg2-binary` bundles its own). `test_container_build_config.py` guards the option. A cached `microdnf upgrade` layer keeps old packages, and CI builds with `cache-from: type=gha`, so OS fixes land only when the `base` lines or digests change; a `latest` tag can point at an older build than the pinned digest, so compare `build-date` labels before bumping. Every GitHub Action is pinned to a commit SHA with its release in a trailing comment (`@<sha> # vX.Y.Z`); keep new `uses:` lines in that form. `deploy.yml` passes `workflow_dispatch` inputs to shell through `env:`, never `${{ }}` inside `run:`. Scan of the refreshed base: 0 Critical, 31 High (all unfixed upstream: krb5-libs, sqlite-libs, python3.11, expat, json-glib, util-linux CVE-2026-53615), findings 291 -> 282.
- Phase 7: Python 3.14 and a package-manager-free runtime. `base` is `FROM scratch` plus two stages: `rootfs` (`dnf --installroot` from the digest-pinned `ubi9/ubi`, only glibc, bash, coreutils-single, libstdc++, libgcc, zlib, ca-certificates and tzdata, weak dependencies off; the build fails if krb5-libs, sqlite-libs, expat, json-glib, util-linux libraries, python3.11, rpm or dnf get in) and `python` (python-build-standalone CPython, `ARG PBS_RELEASE`/`PBS_PYTHON`/`PBS_SHA256`, pip/ensurepip/IDLE/Tk pruned). Scan: 31 High -> 0 High, 0 Critical. OpenSSL, SQLite and expat are statically linked inside `/opt/python`, so scanners cannot see them; `scripts/scan_image.sh` prints their versions, and bumping the three PBS ARGs (in `Dockerfile` and `Dockerfile.dev`, kept identical by a test) is how they get patched. `builder` is plain ubi-minimal with `/opt/python` at the same path and uv from the digest-pinned `ghcr.io/astral-sh/uv` image (`UV_IMAGE`). `base` sets an explicit `PATH`, `SSL_CERT_FILE` and `LANG=C.UTF-8` (scratch has none); `final` checks FFmpeg absence and CA loading in Python (no find/grep) and the runtime user's shell is `/usr/bin/false`. `ldconfig` ships for the NVIDIA CDI hook. CI passes `OS_REFRESH` (ISO week, same value for every build step) so the `rootfs` install re-runs weekly despite the GHA cache. Tests: `test_container_python_runtime_config.py`, `test_container_ca_secret_config.py`.
- Local builds behind TLS inspection: `VISTA_EXTRA_CA_FILE=/path/outside/repo/ca.pem scripts/build_image.sh [--target test]`. The CA is a build secret (`extra_ca`) mounted only by the download steps of `python`, `checkpoints`, `ui`, `builder` and the OpenCV recipe, combined with the system bundle on a tmpfs, never in a layer, the build context or git; `scripts/check_image_ca.sh IMAGE CA_FILE` (run by the helper) proves it is absent. CI passes no secrets (a test enforces it). Never disable TLS verification instead.
- `diskcache` (pickle) is replaced by `utils/file_cache.py`: JSON header plus raw bytes, only JSON types, bytes and tuples, atomic writes, LRU eviction by mtime under `CACHE_SIZE_MB`, `<kind>:<uuid>:` invalidation removes one directory. Store Pydantic models as `model_dump(mode="json")` and validate on read. `minio` (unused) is gone and `fastapi[all]` became `fastapi` plus `pydantic[email]`.
- GPU: `utils/accelerator.py` (`resolve_torch_device`, `VISTA_MODEL_SERVICE_DEVICE=auto` picks cuda:0, then mps, then cpu) places SAM, both YOLO paths and Anomalib. Trained Anomalib checkpoints run through the real `anomalib` package (`segmentation_integrations/anomalib_runtime.py`, `weights_only=True`, `pre_trained=False`); untrained requests keep the built-in `vista.patchcore` scorer. Both images set `ULTRALYTICS_SAFE_LOAD=1`, so YOLO checkpoints load with `weights_only=True` plus ultralytics' class allowlist instead of a full unpickle (SAM already gets torch's `weights_only=True` default); do not remove it. Run the image on a GPU with `podman run --device nvidia.com/gpu=all` (NVIDIA Container Toolkit plus a CDI spec). Native GPU tests: `backend/tests/test_native_gpu_runtimes.py` (opt-in).

## Part Review History (Inspection History Tab)

- **What:** every change of an inspection part's `review_state` (the Pass / Reset / Reject buttons, plus automatic rejects) is logged with user, time and action. The Inspection right column shows it in a **History** tab between Annotations and NCR (`INSPECTION_REVIEW_HISTORY_TAB`, `ReviewHistoryPane`, `useInspectionReviewHistory`). The tab is always shown.
- **Data:** append-only `inspection_part_review_events` (model `InspectionPartReviewEvent` in `core/part_review_models.py`, migration `20261218_0019`): `from_state`, `to_state`, `source`, `actor`, `at`. No backfill; parts reviewed earlier show "No review history yet."
- **Recording:** `repositories.inspection.apply_part_review_state(part, state, actor, db=..., source=...)` stages the row in the same transaction, **only when the state actually changes**. A click that leaves the state unchanged (Pass on a passed part, or Pass forced back to Reject by a reject-part annotation) writes nothing, although it still updates `review_state_updated_by/_at`. Sources: `button`, `annotation` ("Reject (annotation)"), `recalibration` ("Reject (system)", actor `system:recalibration`), `creation` (part created with a non-default state), `import`. Route every review-state write through `apply_part_review_state`; do not assign `part.review_state` directly.
- **API:** `GET /api/projects/{project_id}/parts/{part_id}/review-history` (`routers/inspection_review_history.py`, read access, newest first). `action` is `pass` / `reset` / `reject`; `actor_display` is `User.username` when set, otherwise the stored email (`services/user_display.py`, shared with the production report).
- **Deletes and backups:** deleting a part deletes its events explicitly (`delete_part_review_events`, since not every database enforces FKs). `project-backup.json` carries `part_review_events`; import restores them for the imported parts (`services/export/part_review_events.py`); older backups without the key import with no history. The production report does not include history.
- **Frontend refresh:** the hook reloads when the selected part's id, `review_state` or `review_state_updated_at` changes, so a button press or a rejecting annotation shows up at once.
- **Tests:** `backend/tests/test_part_review_history.py`; Jest `ReviewHistoryPane.test.js`, `InspectionReviewHistoryTab.test.js`, `flexLayoutRightTabs.test.js`; e2e `frontend/e2e/specs/inspection-review-history.spec.js`.

## Data Sensitivity Banner (Project Configuration > General)

- **Config:** `data_sensitivity` (`{enabled, text, color}`) in the project config, model `InspectionProjectDataSensitivityConfig` in `backend/schemas/data_sensitivity.py`. The model forbids extra fields. Text is trimmed, at most 200 characters, and contains no control characters; it is required when `enabled`. `color` is `#RRGGBB`, stored in upper case, with default `#007A33`. Configs stored without the setting get the disabled default on GET (`get_project_configuration`). Clone copies it. No migration is needed, because the config is JSON in `project_metadata`. Reads need only project read access (Viewers see the banner); saves need `config.edit`.
- **Card:** `components/projectConfiguration/DataSensitivitySection.js` holds an enable checkbox, the marking text, an `<input type="color">` and an editable hex box, plus a live preview. The marking text is a local draft written to the config (and so validated and autosaved) only on blur or Enter; the preview follows the draft. The hex box keeps partial typing locally and writes to the config only when the value is a valid color. The card's inputs are disabled only for read-only users, never while `saving`: disabling a focused input drops its focus, so each autosave used to kick the user out of the text box. Validation rules live in `features/dataSensitivity/dataSensitivity.js` (`validateDataSensitivity`, registered in `configurationSchema.js`), so autosave waits on invalid input. The card always shows in General (there are no per-card visibility toggles).
- **Banner:** `components/DataSensitivityBanner.js` (`role="note"`, `aria-label="Data sensitivity marking (top|bottom)"`) is the first and last child of `.App`, in page flow, not fixed. The chosen color is the background; `bannerTextColor` picks black or white by WCAG contrast. Pages: `Project.js` (every tab, from `projectConfiguration`, refreshed after each save), `GroupGalleryView.js` (group and ungrouped), and `ImageView.js` (via `useProjectDataSensitivity(projectId)`, which shows no banner if the request fails and never shows the previous project's marking while loading). The Dashboard and API Keys pages have none. Reports and exports do not carry the marking yet.
- **Tests:** `backend/tests/test_project_data_sensitivity.py`; Jest under `features/dataSensitivity/__tests__/`, `DataSensitivityBanner.test.js` and `DataSensitivitySection.test.js`, plus the Project, ImageView and GroupGalleryView suites; e2e `frontend/e2e/specs/data-sensitivity.spec.js`.

## User Roles (Per Metagroup)

- **Roles:** Administrator, Engineer, Technologist, Operator, Viewer (`core/roles.py`). A role applies only in the metagroup (`meta_group_id`) where it was assigned; a group member with no assignment is an Engineer. Group membership is still required first: roles narrow access, they never grant it.
- **Capabilities, not role names:** `ROLE_CAPABILITIES` maps each role to capabilities (`project.create`, `config.edit`, `data.upload`, `data.unload`, `metadata.manager`, `inspection.work`, `annotations.delete`, `reviews.reset`, `roles.manage`, ...). Backend and UI check capabilities only. Change the matrix there and in `frontend/src/features/roles/capabilities.js` (Jest and pytest fixtures mirror it).
- **Resolution** (`services/roles.py`): bootstrap admin from `ROLE_BOOTSTRAP_ADMINS`, then the debug mock user (Administrator everywhere), then a `user_roles` row, then Engineer. API keys and MCP calls act with their owner's role.
- **Storage:** `user_roles` (one row per group and email) and append-only `user_role_history` (migration `20261117_0015`). API: `GET /api/me/roles`, `GET|PUT|DELETE /api/metagroups/{id}/roles` (Administrator of that group, proxy users only).
- **Merged migration branches:** the user-roles / Metadata Manager chain (`20261117_0015` -> `20261118_0016`) and the UI-cleanup chain (`20261206_0015` -> `20261211_0016` -> `20261211_0017`) both branch from `20261116_0014`; the empty merge revision `20261216_0018` joins them into one head, `20261217_0019` (retire CT/3D) and `20261218_0019` (part review events) both branch from it and are joined by the empty merge revision `20261221_0020` (`tests/test_migration_merge_0020.py`). New migrations go after the current single head. When two branches add migrations on the same parent, join them with an empty merge revision; do not renumber or re-parent a revision that may already have run, because databases stamped with the old ID then fail with "Can't locate revision". Head tests assert a single head and ancestry, not a specific head id.
- **Enforcement:** every mutating route declares `require_capability(...)` (`utils/capabilities.py`); the declaration is checked against the target project's group inside `get_project_or_403` / `get_image_or_403` and the writable variants (which also refuse read-only roles). `backend/tests/test_role_route_audit.py` fails for any new mutating route without a declaration or an `EXEMPT` entry. Services raise `ForbiddenError`; Inspection review decisions go through `ensure_can_set_review_state`.
- **Bootstrap admins:** `ROLE_BOOTSTRAP_ADMINS` is a comma-separated email list read from the environment at startup, never stored; removing an address revokes it on restart. Startup logs only a count. Never commit real addresses anywhere (code, tests, docs, manifests); tests use example.com addresses through `monkeypatch`.
- **View as role:** an Administrator can preview another role from the account menu. The client sends `X-Simulate-Role` (`api/simulatedRole.js`, sessionStorage `vista.simulatedRole`); the backend honors it only for actual Administrators, and role management always uses the actual role. Reverse proxies must pass the header through.
- **Frontend:** `RoleProvider` (App) loads `/api/me/roles`; `ProjectRoleProvider` supplies the project's group, and `useProjectCan(cap)` gates leaf controls (it allows everything outside a provider, so isolated component tests need no roles mock). Project tabs filter through `canSeeMainTab` / `canSeeProjectDataTab`; an Operator lands on Inspection. Dashboard row actions use `features/dashboard/dashboardRoleGates.js`. The roles panel is `features/roles/RolesPanel.js`. Tests that render `App` or the dashboard must answer `/api/me/roles` (see `features/roles/__fixtures__/rolesResponse.js`); unmocked e2e requests fall back to Engineer. Per-role e2e: `frontend/e2e/specs/user-roles.spec.js` with `e2e/fixtures/roleMocks.js`.
- **Changing a project's access group:** `POST /api/projects/{id}/change-group` (`services/project_group_change.py`, proxy users only) needs `project.change_group` (Administrator) in the current group plus membership and `project.create` in the target group. The project moves to the target dashboard root (folders belong to one group), its `model_checkpoints.meta_group_id` follow, and archived or folder-locked projects are refused. `PUT /api/projects/{id}` still refuses a different `meta_group_id`. UI: the dashboard project menu's "Change access group..." (`ChangeGroupDialog`), shown only to Administrators of the project's group. S3 object tags on existing checkpoints keep the old group name.

## Metadata Manager (Project Data subtab)

- **Where:** Project Data > Metadata Manager (key `metadata`). Frontend in `frontend/src/features/metadataManager/` (`selection/`, `edit/`, `current/`, `preview/`, `history/`, `project/`); API client `src/api/metadataManager.js`. Backend: `routers/metadata_manager*.py`, `services/metadata_manager/`, `schemas/metadata_manager*.py`. The old `ProjectDataMetadataTab` is gone; its part-to-metadata-source association UI is `project/PartMetadataSources.js` (still saved through `PUT .../parts/{id}/metadata-sources`, `data.upload`). `BulkMetadataModal` and `MetadataEditDialog` remain for the gallery and image view.
- **Roles:** the subtab needs `metadata.view` (Viewer read-only; Technologist and Operator do not see it). Preview, apply and revert need `metadata.manager` (Engineer, Administrator). UI gates with `useProjectCan(CAP.METADATA_MANAGER)`.
- **Image scope flow:** select images, stage edits in Current metadata, check the Preview, confirm. A selection is a JSON tree (`all`, `filename`, `metadata`, `images` (up to 500 ids), `and`/`or`/`not`; at most 200 nodes, depth 12). Matching is case-insensitive except regex, and user regexes are bounded (`patterns.py`). The text grammar (`selectionGrammar.js`) reads, for example, `(key:grade = A OR filename ~ lot7) AND NOT key:status = scrap`. Operations: set, remove, rename, replace, extract from filename, `extract_after_key`; each may carry an `only` selection. Preview and apply share one planner (`planning.py`). Apply sends the preview token, re-plans under a project row lock, and returns 409 when anything changed since the preview. Scale target is 10,000 images (`tests/test_metadata_manager_scale.py`).
- **History:** append-only `metadata_change_batches` / `metadata_change_items` (migration `20261118_0016`). Versions are numbered per project and scope. "Reverted" is derived from later revert batches; rows are never updated. Reverts (one batch, one item, or back to a version) use the net change per key, flag values edited since as conflicts (policy `skip` or `overwrite`), and skip deleted images.
- **Project scope and genealogy:** project keys are `project_metadata` rows. `parent_projects` / `child_projects` are reserved lists of project IDs, changed only through `link` / `unlink` operations, which write both projects in one transaction (`project_apply.py`). Linking needs membership and `metadata.manager` in the other project's group, and that project must not be archived or folder-locked (`project_access.editable_project`). This is checked per link at preview and again at apply. One-sided links are repaired; self-links, duplicates and parent-plus-child are rejected. The batch appears in both projects' history (`repo.visible_batches`), and a revert from either side reverts both sides; sides on projects no longer editable are skipped with a note. "Go back to version" uses only the project's own batches.
- **Single pane, staged edits:** each scope is one column (`.mm-single`). Image scope: 1. Select images, 2. Current metadata (`edit/CurrentMetadataEditor.js` over `current/MetadataSections.js`, in User supplied, Derived and Internal sections), 3. Preview (`edit/PreviewMetadata.js`), then History. Double-clicking a value opens `edit/ValueEditor.js` (Apply, Cancel, Extract from filename, and Repeat for all selected images); a mixed value asks for images with that value, all selected images, or cancel. Double-clicking a key opens `edit/KeyEditor.js` (rename, remove). `edit/EditToolbar.js` has Undo (disabled until something is staged), Find and replace, and Add key. Apply only stages an operation (`edit/stagedChanges.js`); one image is `only: {type: 'images'}`, "images with value A" a metadata equals term. `only` is evaluated against the metadata left by earlier steps (`operations.compile_operations` takes the `ImageRow`). The preview reruns 400 ms after the staged list changes; `PreviewRequest.view_image_id` limits `PreviewResult.after_keys` / `after_image` to the shown image, and Confirm sends the request without it. `extract_after_key` takes the text after the key's name in the filename (`operations.value_after_key`; `edit/filenameValue.js` mirrors it and both are tested against `edit/__fixtures__/filenameValueCases.json`). The project scope keeps its ordered change list (`project/ProjectOperationsEditor.js`) below its current metadata. Current metadata reads `POST .../metadata-manager/selection/metadata` (`{selection, image_id?}`; all matched images, or one image from the selection, else 404) and the project view reads `GET .../metadata-manager/project/metadata` (values as text, cut at 500 characters, link keys excluded); both need `metadata.view`. The backend assigns categories in `services/metadata_manager/categories.py` (`key_category`, `project_key_category`), and `/keys` returns them too. Only keys VISTA writes are listed there: derived ones come from file inspection (`services/images/metadata.py`, `header_metadata.py`, `file_kinds.py`), internal ones are storage state, Analyze provenance (`analysis_*`), fixture markers, overlay base references and `inspection_workbench.*` project keys. Any other key is user supplied, so add new VISTA-written keys to that module. Categories are a display aid and do not restrict edits. A key in `INTERNAL_MARKER_VALUES` (today `source`) is internal only when every value is VISTA's marker (`vista-test-data`). `tests/test_metadata_manager_viewer.py` runs the viewer against a project loaded with the built-in test data.
- **Built-in test dataset:** `test/data/VISTA_default_dataset/` (1080 JPEGs in `optical_AB`, `optical_CDEF`, `acoustic_FIE_AB`, `acoustic_FIE_CDEF`; see `test/data/README.md`) replaced the old PT1 road images. `services/inspection/default_dataset.py` owns its location, sorted file list (images only; `regex.txt`, hidden files and symlinks skipped), manifest and zip entries. `regex.txt` there maps filename stems to the keys `drawing`, `lot`, `serial`, `side`, `modality` and optional `scan` (verbatim, not hierarchy names), plus `source: vista-test-data`. `POST /api/projects/{id}/load-test-data` takes optional `offset`/`limit` (limit at most 100) and returns `dataset`, `total`, `offset`, `next_offset`, `images_received`, `images_created`, `images_deleted_skipped`, `images_purged_skipped` and `bytes_received`. Per slice it looks up active filenames and every row (deleted ones too) holding the fixed key `{project_id}/test-data/<filename>`; deleted (restorable) and purged rows are counted, not re-created, since that key stays unique. It then uploads objects concurrently (`MAX_S3_IMPORT_CONCURRENCY`) and writes rows in order; an `IntegrityError` is only swallowed when another load just created the active row. On a partial upload failure the uploaded rows are kept and a retry only uploads what is missing. It does not call part ingest (the payload would be empty). The frontend (`features/imageUpload/useTestDataLoaders.js`) reads `GET /api/test-data/manifest`, loads 50 files per request into the shared upload progress bar, and lets Cancel stop between batches. `GET /api/test-data/download` (`routers/test_data.py`) streams a stored (uncompressed) zip for any `get_current_user` via `utils/streaming_zip.StreamingZipResponse`, which stops the writer thread when the response ends or is cancelled (Starlette never closes a body iterator on disconnect) and aborts with `StreamingZipAbandoned` after a 120 s stalled reader instead of ending a truncated archive. Plain `iter_streaming_zip` keeps waiting for slow readers (no idle timeout) unless `stop` is set. Tests: `tests/test_inspection_test_fixtures.py` (the `small_dataset` fixture in `conftest.py` copies 6 files for fast tests), `ImageUploader.test.js`, `filenameDecoder.test.js` (the documented regex equals `regex.txt`), `e2e/specs/load-images-layout.spec.js`, and the real-backend `e2e/fullstack/default-dataset.spec.js` (needs object storage).
- **Upload and test-data inspection:** every image Pillow can open (PNG, TIFF, JPEG, BMP, GIF, WebP) gets `width`, `height`, `pixel_dtype`, `bit_depth`, `channel_count` and `color_mode` from its header (`services/images/header_metadata.py`, called by `inspect_upload_image_metadata`); PNG and TIFF also get value-range scans. Multi-frame TIFF stacks are rejected (`MULTI_FRAME_TIFF_DETAIL` in `services/images/upload_rules.py`); no `frame_count` is stored. The built-in test-data loader runs the same inspection (`test_fixture_images.with_inspected_metadata`): fixture values win over inspected ones, and a failed inspection only logs a warning. Images stored earlier are not backfilled. Tests: `tests/test_header_image_metadata.py`, `tests/test_metadata_manager_viewer.py`.
- **Text files are not images:** segmentation `.txt` files and other text (`.csv`, `.tsv`, `.json`, `.log`, `.md`, `.yaml`, `.yml`, `.xml`, any `text/*` or `application/json` type, or UTF-8 bytes without NUL) are detected by `services/images/file_kinds.py` and never handed to Pillow. The thumbnail is a rendered text preview PNG, `/content` is served as text with a charset, and `GET /api/images/{id}/text` (`routers/image_text.py`, `ImageTextContent`) returns the decoded text, capped at 256 KB. Uploads and the test-data loader record `text_encoding` and `line_count` (derived). The UI uses `utils/fileKinds.js` and `components/TextFileView.js` in `ImageDisplay`, Inspection tiles and fullscreen (the tile passes `isText` in the fullscreen modal state). Tests: `tests/test_text_files.py`, `TextFileView.test.js`, `fileKinds.test.js`.
- **Tests:** `backend/tests/test_metadata_manager_*.py`, Jest under `features/metadataManager/__tests__/`, e2e `frontend/e2e/specs/metadata-manager.spec.js` with `e2e/fixtures/metadataManagerMocks.js`.

## Pixelated Image Rendering

- Inspection images scale with nearest-neighbor so pixels stay raw: `frontend/src/styles/imageRendering.css` (imported in `App.js` after `App.css`) sets `image-rendering: pixelated` on Inspection tiles and their overlays (`.inspection-view-image`), the fullscreen image and overlays (`img.inspection-fullscreen-image`), gallery thumbnails, the ImageView image and heatmap, and the Analyze preview. The Images to Parts / Overlays chip thumbnails keep `auto`; the fullscreen rule stays qualified with `img`. Add new image views to that file, not to `App.css`. Test: `components/__tests__/imageRenderingCss.test.js`.

## Wheel Handlers That Call preventDefault

- React registers `onWheel` as a passive listener, so `event.preventDefault()` inside it is ignored and Edge/Chrome log "Unable to preventDefault inside passive event listener invocation". Zoomable or slice-scrolling surfaces use `utils/useNonPassiveWheel.js`, which returns a callback ref that adds a native `{ passive: false }` wheel listener calling the latest handler: the Inspection fullscreen frame (`FullscreenImageStage`) and Analyze decimal parameter fields (`ParameterInput`). React's synthetic `stopPropagation` cannot stop that native listener, so a nested panel that must keep its own wheel scrolling can carry `data-wheel-isolated`; the hook ignores events that start inside one. Do not add new `onWheel` props that call `preventDefault`. Test: `utils/__tests__/useNonPassiveWheel.test.js`.


## View All Images Annotations

- The Inspection View All Images tab shows, draws and edits annotations like View Parts: Measure, Draw box, New Crop and Other are enabled, and the Annotations list's All / Selected image sub-tabs list every visible part's annotations (each row labeled with its part) or the selected image's.
- Loading: `GET /api/projects/{project_id}/annotations` (`routers/inspection_project_annotations.py`, read access) returns `{parts: [{part_id, annotations}]}` in one request. `useInspectionAnnotationSync` shows the parts' embedded `metadata.annotations` first, then the server list, and reloads only when the set of shown parts changes.
- Saving: every annotation write goes to the part that owns it. `useAnnotationTargetParts` returns `resolveAnnotationPart(hints)`: the selected part on View Parts; on View All Images the tile entry's `aggregatePartId`, else the recorded annotation-to-part map (filled on load and create), else the image's part (the selected tile's part when one image is mapped to several parts), and with no hints (Other) the selected tile's part. Pure helpers: `annotationTargetParts.js` (`getInspectionItemPartHints(item)` builds the hints for a list item). Writes go through `useAnnotationMutation`: `runPartMutation({partHints, request, errorLabel, onSuccess})` resolves the part and runs `request(partId)` (deletes, overlay visibility), and `mutateAnnotation({payload, annotationId, partHints, ...})` is the save on top of it, which also records the saved annotation's part. Pass hints, not parts; do not reintroduce `selectedPart` guards in those actions, and never send `__all_parts__` to part endpoints. Find a list item by its style target with `findInspectionItemBySource` (`inspectionAnnotationDisplay.js`).
- Shown part: View All Images has no selected part (`selectedPart` is null), so the header above the tiles (`InspectionPartHeader`, Pass / Reset / Reject), the History tab and the NCR tab use `focusedPart` from `useAnnotationTargetParts`: the selected part on View Parts, the selected image's part on View All Images (read from `parts`, so it refreshes after a review). Pass `focusedPart`, not `selectedPart`, to anything that should follow the clicked tile.
- Stale-response guard: `useAnnotationMutation` compares the scope captured when a request starts (`project:selection` plus a generation counter, kept inside the hook) with the current one, so responses on View All Images apply and responses after a tab or part switch are dropped.
- Tests: `backend/tests/test_project_annotations.py`; Jest `annotationTargetParts.test.js` and the `View All Images annotations` block in `InspectionWorkbenchPanel.test.js` (whose fetch mock answers the project-wide endpoint).
