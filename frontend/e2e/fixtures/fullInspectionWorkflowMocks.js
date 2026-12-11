const { API_REQUEST } = require('./apiRoutes');

const projectId = 'proj-e2e-inspection';

const initialProject = {
  id: projectId,
  name: 'E2E Inspection Workflow Project',
  description: 'Synthetic project for end-to-end inspection workflow coverage',
  meta_group_id: 'qa-team',
  project_type: 'PT1',
  is_archived: false,
};

function buildReviewStatus(parts, imageCount) {
  const summary = {
    total_images: imageCount,
    reviewed: 0,
    unreviewed: 0,
    passed: 0,
    reject_pending: 0,
    reject_confirmed: 0,
  };

  parts.forEach((part) => {
    const state = part.review_state || 'unreviewed';
    if (state === 'pass') summary.passed += 1;
    else if (state === 'reject_pending') summary.reject_pending += 1;
    else if (state === 'reject_confirmed') summary.reject_confirmed += 1;

    if (state === 'unreviewed') summary.unreviewed += 1;
    else summary.reviewed += 1;
  });

  return summary;
}

const PRODUCTION_REPORT_HEADERS = {
  part_identifier: 'Part Identifier',
  part_disposition: 'Part Disposition',
  disposition_by: 'Disposition By',
  ncr_identifier: 'NCR Identifier',
  ncr_comment: 'NCR Comment',
  ncr_failure_code: 'NCR Failure Code',
  ncr_disposition_code: 'NCR Disposition Code',
  ncr_status: 'NCR Status',
  ncr_approver: 'NCR Approver',
  images: 'Images',
  annotations: 'Annotations',
  ncr_count: 'Number of NCRs',
};

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildProductionReportCsv(parts, columns) {
  const keys = Object.keys(PRODUCTION_REPORT_HEADERS).filter((key) => columns.includes(key));
  const rows = [...parts]
    .sort((left, right) => left.serial_number.localeCompare(right.serial_number) || left.id.localeCompare(right.id))
    .map((part) => {
      let disposition = 'Not reviewed';
      if (part.review_state === 'pass') disposition = 'Pass';
      else if (['reject', 'reject_pending', 'reject_confirmed'].includes(part.review_state)) disposition = 'Reject';
      const values = {
        part_identifier: part.display_name || part.serial_number,
        part_disposition: disposition,
        disposition_by: part.review_state_updated_by || 'unknown',
        images: (part.metadata?.source_images || []).map((image) => image.filename).join('; '),
        annotations: (part.metadata?.annotations || [])
          .filter((annotation) => !annotation.hidden)
          .map((annotation) => `${annotation.defect_class}${annotation.comment ? `: ${annotation.comment}` : ''}`)
          .join('; '),
        ncr_count: '0',
      };
      return keys.map((key) => csvCell(values[key] ?? ''));
    });
  const lines = [keys.map((key) => PRODUCTION_REPORT_HEADERS[key]), ...rows].map((row) => row.join(','));
  return `\ufeff${lines.join('\r\n')}\r\n`;
}

async function mockFullInspectionWorkflowRoutes(page) {
  const projects = [];
  const uploadedImages = [];
  const savedWorkspaceStates = [];
  const reportRequests = [];
  const bundleSummary = {
    imagesTotal: 0,
    overlaysConfiguredLayers: 3,
    annotationsTotal: 1,
  };

  let mutableParts = [
    {
      id: 'part-e2e-001',
      batch_id: 'batch-e2e-1',
      serial_number: 'SN-E2E-001',
      display_name: 'Housing E2E A',
      review_state: 'unreviewed',
      metadata: {
        defects: [{ severity: 'minor' }],
        source_images: [
          { filename: 'part-a-front.png', side: 'front' },
          { filename: 'part-a-back.png', side: 'back' },
        ],
      },
    },
    {
      id: 'part-e2e-002',
      batch_id: 'batch-e2e-1',
      serial_number: 'SN-E2E-002',
      display_name: 'Housing E2E B',
      review_state: 'unreviewed',
      metadata: {
        defects: [{ severity: 'critical' }],
        source_images: [
          { filename: 'part-b-front.png', side: 'front' },
        ],
      },
    },
    {
      id: 'part-e2e-003',
      batch_id: 'batch-e2e-1',
      serial_number: 'SN-E2E-003',
      display_name: 'Housing E2E C',
      review_state: 'unreviewed',
      metadata: {
        defects: [],
        source_images: [],
      },
    },
  ];

  await page.route(API_REQUEST, async (route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();

    if (url.endsWith('/api/users/me')) {
      await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'Unauthorized' }) });
      return;
    }

    if ((url.endsWith('/api/projects/') || url.endsWith('/api/projects')) && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(projects) });
      return;
    }

    // Folder dashboard endpoints (access group "qa-team").
    const pathname = new URL(url).pathname;
    if (pathname === '/api/users/me/access-groups' || pathname === '/api/users/me/groups') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(['qa-team']) });
      return;
    }
    if (pathname === '/api/folders/tree') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ folders: [], root_project_count: projects.length, total_project_count: projects.length }),
      });
      return;
    }
    if (pathname === '/api/dashboard/items') {
      const ids = new URL(url).searchParams.getAll('ids');
      const list = ids.length ? projects.filter((p) => ids.includes(String(p.id))) : projects;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ folders: [], projects: list, total_projects: list.length, total_folders: 0 }),
      });
      return;
    }

    if ((url.endsWith('/api/projects/') || url.endsWith('/api/projects')) && method === 'POST') {
      const payload = request.postDataJSON() || {};
      const created = {
        ...initialProject,
        name: payload.name || initialProject.name,
        description: payload.description || initialProject.description,
        meta_group_id: payload.meta_group_id || initialProject.meta_group_id,
        project_type: payload.project_type || initialProject.project_type,
      };
      projects.splice(0, projects.length, created);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(created) });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}`) && method === 'GET') {
      const project = projects[0] || initialProject;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(project) });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/metadata-dict`)) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/classes`)) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/has-groups`)) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ has_groups: false }) });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/configuration`)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          project_id: projectId,
          config: {
            phase_settings: {
              data_ingestion: { required_parts: 2 },
              inspection: { required_annotations: 1 },
            },
          },
        }),
      });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/data-summary`) && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          part_count: mutableParts.length,
          active_image_count: uploadedImages.length,
          image_metadata_fields: 0,
          overlay_layer_count: bundleSummary.overlaysConfiguredLayers,
          annotation_count: bundleSummary.annotationsTotal,
        }),
      });
      return;
    }

    if (new URL(url).pathname === `/api/projects/${projectId}/images-page` && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: uploadedImages,
          total: uploadedImages.length,
          next_cursor: null,
          has_more: false,
        }),
      });
      return;
    }

    if (url.includes(`/api/projects/${projectId}/images`) && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(uploadedImages) });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/images`) && method === 'POST') {
      const rawPayload = request.postData() || '';
      const filenames = [...rawPayload.matchAll(/filename="([^"]+)"/g)].map((match) => match[1]);
      const filename = filenames[0] || `synthetic-upload-${uploadedImages.length + 1}.png`;
      const image = {
        id: `img-${uploadedImages.length + 1}`,
        filename,
        metadata: {},
      };
      uploadedImages.push(image);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(image) });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/batches`)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'batch-e2e-1', name: 'Batch E2E 1' }]),
      });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/parts`)) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mutableParts) });
      return;
    }

    if (url.includes(`/api/projects/${projectId}/parts/`) && method === 'PATCH') {
      const partId = url.split('/').pop();
      const payload = request.postDataJSON() || {};
      mutableParts = mutableParts.map((part) => (
        part.id === partId
          ? { ...part, review_state: payload.review_state || part.review_state }
          : part
      ));
      const updated = mutableParts.find((part) => part.id === partId);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(updated) });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/workspace-state`) && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          project_id: projectId,
          user_email: 'workflow-e2e@example.com',
          state: {
            selected_batch_id: 'batch-e2e-1',
            selected_part_id: mutableParts[0].id,
            defect_filter: 'all',
            sort_mode: 'serial_asc',
          },
        }),
      });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/workspace-state`) && method === 'PUT') {
      const payload = request.postDataJSON() || {};
      savedWorkspaceStates.push(payload);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/review-status`) && method === 'GET') {
      const summary = buildReviewStatus(mutableParts, uploadedImages.length);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary) });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/export-bundle-json`) && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          bundle_summary: {
            images: { total: bundleSummary.imagesTotal },
            overlays: { configured_layers: bundleSummary.overlaysConfiguredLayers },
            annotations: { total: bundleSummary.annotationsTotal },
          },
        }),
      });
      return;
    }

    if (url.endsWith(`/api/projects/${projectId}/export-bundle`) && method === 'GET') {
      await route.fulfill({ status: 200, headers: { 'content-type': 'application/zip' }, body: 'zip-data' });
      return;
    }

    if (url.includes(`/api/projects/${projectId}/production-report?`) && method === 'GET') {
      const params = new URL(url).searchParams;
      const format = params.get('format');
      const columns = (params.get('columns') || '').split(',').filter(Boolean);
      reportRequests.push({ format, columns });
      if (format === 'csv') {
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/csv; charset=utf-8' },
          body: buildProductionReportCsv(mutableParts, columns),
        });
      } else if (format === 'xlsx') {
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
          body: 'PK synthetic workbook',
        });
      } else {
        await route.fulfill({ status: 200, headers: { 'content-type': 'application/pdf' }, body: '%PDF-1.4 synthetic' });
      }
      return;
    }

    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ detail: 'mock route not found' }) });
  });

  return {
    projectId,
    getUploadedImages: () => uploadedImages,
    getParts: () => mutableParts,
    getSavedWorkspaceStates: () => savedWorkspaceStates,
    getReportRequests: () => reportRequests,
  };
}

module.exports = {
  mockFullInspectionWorkflowRoutes,
};
