# Plan: User Roles, then Metadata Manager

Branch: `vista-tk-dev` (started from `vista-tk` at 3d5d42df). Both series go on this branch as
separate commits, roles first. Alembic head at planning time: `20261116_0014`.

Execution rules: follow `CLAUDE.md` (no emojis, files under 400 lines, minimal test output,
`uv` for Python, no AI attribution in commits or artifacts, update docs per the PR checklist,
verify in the browser with Playwright before calling a feature done). One logical commit per
numbered step below, with a plain descriptive message.

Dev stack: `./scripts/dev.sh up` (podman). Frontend http://localhost:3000, API
http://localhost:8000. Do not wrap `dev.sh up` in a short `timeout`; the first build takes
about 15 minutes. A stale or partial `vista_frontend_node_modules` volume causes a missing
`vite` crash; remove the volume and recreate the container.

## Part A: User roles (commits 1 to 6)

### Requirements (from the product spec)
Roles are specific to a metagroup, stored in the VISTA database, and managed from an
interface in the dashboard. Roles: Administrator, Engineer, Technologist, Operator, Viewer.

- Administrator: delete projects, change access group (metagroup), unload images, add anyone
  to any role, simulate the VISTA view as any role (development aid).
- Engineer: everything except the Administrator-only actions.
- Technologist: cannot edit projects in the dashboard (menu grayed out); cannot see or use
  Project Configuration, Unload Parts, Unload Images, Recently Deleted, or the Metadata
  Manager subtab.
- Operator: cannot create projects; sees only the Inspection tab and its features; cannot
  delete annotations; cannot reset Pass/Reject on a part; opening a project from the
  dashboard goes straight to Inspection.
- Viewer: can view the whole project (Configuration, Inspection, Reporting) but cannot modify
  anything.
- DECISION: a user with no assigned role in a metagroup is an **Engineer** there (this
  overrides the spec's "Viewer is the default"). Viewer and Operator exist only when an
  Administrator assigns them.
- Administrator rights apply only to the metagroup where the role was assigned.

### Design
- Permissions are capabilities, not a linear ladder (Viewer sees more than Operator but
  cannot act). `core/roles.py` holds the role to capability map. Endpoints and UI check
  capabilities, never role names.
- Tables: `user_roles` (id, meta_group_id, user_email, role, assigned_by, assigned_at,
  unique on meta_group_id + user_email) and append-only `user_role_history` (actor, from, to,
  at). No row means Engineer.
- Bootstrap: setting `ROLE_BOOTSTRAP_ADMINS` seeds Administrators at startup. The real
  initial Administrators are internal Sandia emails and MUST NOT appear anywhere in this
  repository (code, tests, docs, manifests, git history). Only the variable is plumbed in;
  values are supplied by the deployer through the environment.
  - Format: comma-separated emails, case-insensitive, whitespace trimmed, empty entries
    ignored. Empty or unset (the default) means no bootstrap admins. Validate each entry
    looks like an email and log a warning (not an error) for malformed ones; never log the
    full list at info level.
  - Scope: a bootstrap admin is an Administrator in every metagroup they belong to, resolved
    at request time from the configured list (not written to `user_roles`), so removing an
    email from the variable removes the access on the next restart. Assigned roles in
    `user_roles` still apply on top.
  - In debug mode (`DEBUG` or `SKIP_HEADER_CHECK`) the mock user is also an Administrator.
  - Plumbing checklist (mirror how `ML_ALLOWED_MODELS` and `PROXY_SHARED_SECRET` are carried):
    `backend/core/config.py` (a `ROLE_BOOTSTRAP_ADMINS: str = ""` setting plus a parsed
    property); `.env.example` (documented, commented out or empty, with only a placeholder
    such as `admin@example.com` in the comment); `docker-compose.yml` and
    `docker-compose.dev.yml` (the dev file reads `./.env` through `env_file`; add an explicit
    pass-through only if the compose file lists settings individually);
    `deployment-test/configmap.yaml` (empty value) so Kubernetes deployments can set it
    (use `secret.yaml` instead if the deployer prefers not to keep emails in a ConfigMap);
    `docs/admin/configuration.md`, `docs/production/proxy-setup.md`, `docs/admin-guide.md`
    (what it does, format, that it is the only way to create the first Administrator);
    `CLAUDE.md` and `.github/copilot-instructions.md` (a short hint, no real emails).
  - Tests use only `example.com` addresses and set the variable through monkeypatch.
  - Add a startup log line stating how many bootstrap admins are configured (a count, not
    the addresses), so a deployer can confirm the variable reached the container.
- Enforcement lives in the shared helpers in `backend/utils/dependencies.py`
  (`get_project_or_403`, `get_image_or_403`, `require_writable_project`) plus a
  `require_capability(cap)` dependency applied to each mutating endpoint in `projects.py`,
  `images.py`, `reviews.py`, `folders.py`, `groups.py`, `inspection_workbench.py`,
  `inspection_ncrs.py` and others found by grepping `@router.(post|put|patch|delete)`.
- API keys act with their owner's role. Role management uses `require_proxy_user` so keys
  cannot assign roles.
- Simulate view as role: header `X-Simulate-Role`, honored only when the caller's real role
  is Administrator; the backend enforces the simulated role.
- Endpoints: `GET /api/me/roles` (effective role and capabilities per metagroup);
  `GET`, `PUT`, `DELETE /api/metagroups/{id}/roles` (Administrator only).
- Frontend: a role context from `/api/me/roles`; gate tabs in `features/project/projectTabs.js`
  and `utils/uiSections.js`, the dashboard "..." menu and create button in
  `features/dashboard/`; Operator landing on Inspection; dashboard roles panel for
  Administrators; simulate-as-role selector for Administrators.

### Capability matrix (approved starting point)

| Capability | Viewer | Operator | Technologist | Engineer | Admin |
|---|---|---|---|---|---|
| See dashboard and projects in the group | yes | yes | yes | yes | yes |
| Create project | no | no | yes | yes | yes |
| Edit project (dashboard menu) | no | no | no | yes | yes |
| Delete project, change metagroup, manage roles, simulate role | no | no | no | no | yes |
| Project Configuration tab | view | no | no | edit | edit |
| Upload images and data | no | no | yes | yes | yes |
| Unload parts and images, Recently Deleted | no | no | no | yes | yes |
| Metadata Manager | view | no | no | edit | edit |
| Inspection tab | view | yes | yes | yes | yes |
| Delete annotations, reset Pass/Reject | no | no | yes | yes | yes |
| Reporting tab | view | no | yes | yes | yes |

### Commits
1. Add role model, capability map and role assignment storage (migration `20261117_0015`,
   `core/roles.py`, schemas, tests).
2. Resolve each request's effective role and add the role API (`/api/me/roles`, metagroup
   role management, simulate header) and plumb in `ROLE_BOOTSTRAP_ADMINS` (config,
   `.env.example`, compose and `deployment-test` manifests, admin docs; no real emails).
3. Enforce capabilities on backend endpoints, with a test per protected endpoint family.
4. Add frontend role context; gate tabs, menus and the Operator landing page.
5. Add the dashboard roles panel and the simulate-view-as-role control.
6. Document roles (`CLAUDE.md`, `.github/copilot-instructions.md`, README, developer guide,
   `.env.example`) and add Playwright coverage per role.

## Part B: Metadata Manager (commits 7 to 11)

Rename the Project Data > Metadata subtab to "Metadata Manager" (labels only; keep the key
`metadata` and the section id `project_data.metadata` so saved configurations keep working).
The old `ProjectDataMetadataTab` is not worth building on: start fresh in a new
`frontend/src/features/metadataManager/` folder and delete the old tab at the end. Before
deleting `BulkMetadataModal` and `MetadataEditDialog`, check they are unused elsewhere.

Workflow: select, add changes, preview, confirm, history and revert. The tab has an
**Image metadata | Project metadata** scope switch. Scale target: 10,000 images per project
(largest current projects are PT3 at about 3,000).

### Image metadata
- Selection model: boolean tree with AND, OR, NOT nodes; leaf terms are filename matches
  (contains, equals, starts with, ends with, regex) or metadata terms (key with equals, not
  equals, contains, exists, missing).
- Simple mode: exactly one term. Advanced mode: visual group builder plus an editable text
  grammar, for example `(key:grade = A OR filename ~ "lot7") AND NOT key:status = scrap`. Text
  and graphical views stay in sync both ways; the parser and serializer live in the frontend
  with round-trip tests. The backend accepts and validates only the tree.
- Evaluation is server-side in Python over `(id, filename, metadata)` loaded in one query
  (works on SQLite tests and Postgres), one shared evaluator for selection count, preview and
  apply. Add a 10,000-row performance test.
- Operations: set, remove, rename key, find and replace value, extract from filename (reuse
  `extractValues`, `stripExtension`, `metadataKeyFromFilenameEntry` from
  `components/FilenameMetadataExtractor.js`; do not grow that 458-line file).
- Filename-convention and hierarchy keys are editable; show an informational note when a
  change touches one, since they drive part grouping.

### Project metadata
- Uses the existing `project_metadata` table (one row per key, JSON value).
- Add, edit, remove, rename keys with the same preview, confirm and history flow.
- Genealogy link keys: reserved keys `parent_projects` and `child_projects`, each a JSON list
  of project IDs (any number). UI: required Parent or Child dropdown plus a picker limited to
  projects the user can access (`get_accessible_projects_for_user` in
  `utils/dependencies.py`). Reject self-links and duplicates; recheck access at apply time.
- DECISION: links are reciprocal. Choosing Parent for project B while editing project A
  adds B to A's `parent_projects` AND adds A to B's `child_projects`. Choosing Child does the
  mirror image. Removing a link removes both sides.
  - Both writes happen in one transaction; if either side fails, neither is applied.
  - Writing to B requires the same permission as writing to A: the user must have the
    `metadata.manager` capability in B's metagroup (roles are per metagroup, so B may be in a
    different group) and B must not be locked or archived. Check this at preview time and
    show a per-link error ("you cannot edit project B") instead of failing at apply; recheck
    at apply.
  - History: the reciprocal write is recorded as an item in B's history (scope project, B's
    project id) that references the same batch id, so B's timeline shows the link was added
    by A's edit, with the actor and time. Reverting the batch reverts both sides; reverting
    from B's history reverts A's side too (it is one logical link). Conflict handling applies
    to each side separately (for example B's list was edited since).
  - Idempotent: adding a link that already exists on one side repairs the missing side
    rather than failing. A one-sided link found in preview is shown as "repair".
  - Invalidate caches for both projects after commit.
  - Reserved keys remain `parent_projects` and `child_projects`, lists of project IDs.
  - Tests: reciprocal add, remove, revert, one-sided repair, permission denied on B, B in a
    different metagroup, locked B, self-link rejected, duplicate rejected, atomic rollback.

### Preview, confirm, history
- Preview: `POST .../metadata-manager/preview` is a dry run returning summary counts (added,
  changed, removed, unchanged, conflicts), per-key totals, and per-image diffs 100 at a time;
  UI is a virtualized table with changed-only and per-key filters. It returns a token (hash of
  selection, operations and affected rows' state).
- Confirm: `POST .../apply` with the token; one transaction, chunked bulk updates and history
  inserts (about 1,000 rows per chunk); 409 if data changed since preview; invalidate caches
  after commit (`cache_manager.invalidate_project_images`).
- Tables: `metadata_change_batches` (scope image or project, version, actor, at, summary,
  selection, operations, reverts_batch_id) and `metadata_change_items` (image id or project
  key, filename snapshot, `{key: {from, to}}`). Append-only; revert creates a new inverse
  batch.
- Revert levels: one image's change within a batch, a whole batch, or back to version N
  (undo later batches newest first, with a combined preview). Per-image timeline lists every
  batch that touched the image.
- Conflicts, per image and key: value edited since the batch means the user chooses skip,
  overwrite or cancel; deleted images are skipped and reported; later-added images are left
  alone; link targets no longer accessible are skipped and reported.

### Commits (migration `20261118_0016`)
7. Rename the tab; add the shell, scope switch and image selection with parser round-trip
   tests.
8. Add image operations and the preview endpoint and table.
9. Add apply, history and the three revert levels with conflict handling.
10. Add the project metadata scope and reciprocal parent/child link keys (both projects'
    lists, permission checks on the linked project, history on both sides).
11. Gate on the `metadata.manager` capability from Part A (Engineer and Administrator edit,
    Viewer read-only), add Playwright coverage and docs, remove the old tab.

## Open items for the user
- The real values for `ROLE_BOOTSTRAP_ADMINS` are set by the deployer at deploy time and are
  never committed. Nothing is needed from the user to write the code.
- None. The key names and value shape were confirmed: `parent_projects` and
  `child_projects`, each a JSON list of project IDs.
- Planning docs under `docs/planning/` have been pruned before merges in this repo; remove
  this file before merging to an integration branch.
