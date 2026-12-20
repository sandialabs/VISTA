# Unload All Parts screenshot analysis

The **Unload All Parts** action now lives in the **Images to Parts** subtab
under **Project Data**. The standalone **Unload Parts** subtab has been
removed, and old `?dataTab=unload_parts` links fall back to the default
Project Data subtab (**Load Images**).

Coverage: `frontend/e2e/specs/unload-parts.spec.js` (Playwright) and the
`ImagesToPartsTab: Unload All Parts` block in
`frontend/src/components/__tests__/ImagesToPartsTab.test.js` (Jest).

## Before confirmation

Generated QA artifact (git-ignored): `frontend/artifacts/unload-parts-before.png`

- The **Images to Parts** subtab is selected. No **Unload Parts** subtab exists.
- In the **Automatically Assign Images to Parts** panel, a red
  **Unload All Parts (3)** button sits immediately to the right of
  **Assign Parts**. The count is in the label. The **Parts** column header
  keeps only **Create new part**.
- Three part cards are listed. Images assigned to them do not appear under
  **Unassigned**; only the loose image does.
- The **Parts Loaded** summary card reads **3**.

## After confirmed unload

Generated QA artifact (git-ignored): `frontend/artifacts/unload-parts-after.png`

- **Images to Parts** stays selected after the request and the parts reload.
- The parts list is empty, and every image previously assigned to a part now
  shows under **Unassigned**. No images were removed.
- The button reads **Unload All Parts (0)** and is disabled, which prevents a
  second, empty deletion.
- The **Parts Loaded** summary card changes from **3** to **0**.
- There are no in-tab status messages. Failures (delete errors, or a delete
  that succeeded but whose refresh failed) are reported in the page's general
  error banner.

## Locked (archived) projects

Generated QA artifact (git-ignored): `frontend/artifacts/unload-parts-locked.png`

- **Create new part** and **Unload All Parts** are both still shown, but they
  are greyed out (reduced opacity, not-allowed cursor) and disabled. Hovering
  shows "This project is read-only."
- Clicking either button opens no prompt or confirmation and sends no request.

## Permissions

- The button appears for every role that can open **Images to Parts**
  (`data.upload`). The backend still requires `data.unload` for
  `DELETE /api/projects/{project_id}/parts`. A role without it, such as
  Technologist, gets a 403, which is shown in the page error banner.

## Network and interaction findings

- Dismissing the native confirmation sent no DELETE request and left the
  parts unchanged.
- Accepting the confirmation sent exactly one bulk
  `DELETE /api/projects/{project_id}/parts`.
- After that request, the action reloaded only the parts collection and the
  project summary. It made no further image list or image pagination requests.
  Images to Parts loads images once when it opens.
- Clicking again while the request is in flight is ignored. A response that
  arrives after the user switches projects is discarded.
