import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import InspectionWorkbenchPanel, {
  applyInspectionImageDisplayOrder,
  getInspectionImageOrderKey,
  getAnnotationOpacityMultiplier,
  normalizeAnnotationTransparencyPercent,
  sortInspectionImageDisplayEntries,
} from '../InspectionWorkbenchPanel';
import ImagesToPartsTab from '../ImagesToPartsTab';

jest.setTimeout(90000);

// PT3 (the removed CT type) can still arrive from legacy project records; it
// must render the same 2D workbench as PT1.
const projectTypes = ['PT1', 'PT3'];

const scenarioByUser = [
  {
    user: 'basic',
    workspaceState: {
      selected_batch_id: 'batch-basic',
      defect_filter: 'all',
      sort_mode: 'defect_desc',
      panel_layout: {
        part_list: { is_open: true, width_px: 300, height_px: 410, orientation: 'vertical' },
        inspector: { is_open: true, width_px: 340, height_px: 400, orientation: 'vertical' },
        mpr_controls: { is_open: false, width_px: 330, height_px: 350, orientation: 'horizontal' },
      },
      inspector: {
        normalization_triage_field: '',
        image_enabled: true,
        modalities: ['visual'],
        view_name: 'front',
        measurements: [{ id: 'basic-length', label: 'Length', value: '12.6' }],
      },
    },
    batches: [{ id: 'batch-basic', name: 'Batch Basic' }],
    parts: [
      {
        id: 'part-basic-1',
        batch_id: 'batch-basic',
        serial_number: 'SN-BASIC-0001',
        display_name: 'Basic Part',
        review_state: 'unreviewed',
        metadata: {
          defect_count: 0,
          configured_views: ['front', 'back'],
          modalities: ['visual'],
          view_images: { front: 'front-basic.png' },
          volume_shape: { axial: 20, coronal: 18, sagittal: 16 },
          overlay_layers: [{ id: 'voids', label: 'Voids', color: '#f59e0b' }],
          annotations: [
            {
              id: 'seed-annotation-basic',
              defect_class: 'seed-basic',
              modality: 'visual',
              disposition: 'open',
              hidden: false,
              updated_by: 'seed-user@example.com',
              updated_at: '2026-03-28T11:00:00Z',
            },
          ],
        },
      },
    ],
  },
  {
    user: 'intermediate',
    workspaceState: {
      selected_batch_id: 'batch-mid-a',
      defect_filter: 'critical_only',
      sort_mode: 'serial_asc',
      selected_part_id: 'part-mid-1',
      mpr: {
        slice_position: { axial: 5, coronal: 4, sagittal: 3 },
        viewport_transform: { zoom: 1.2, panX: 10, panY: -5 },
        contrast_percent: 115,
        active_overlay_ids: ['porosity'],
        cursor_probe: { x: 60, y: 45 },
      },
      panel_layout: {
        part_list: { is_open: true, width_px: 360, height_px: 520, orientation: 'vertical' },
        inspector: { is_open: false, width_px: 410, height_px: 500, orientation: 'horizontal' },
        mpr_controls: { is_open: true, width_px: 390, height_px: 380, orientation: 'horizontal' },
      },
      inspector: {
        normalization_triage_field: 'segmentation_runs',
        image_enabled: false,
        modalities: ['infrared'],
        view_name: 'left',
        measurements: [
          { id: 'mid-length', label: 'Crack length', value: 10.2 },
          { id: 'mid-area', label: 'Pore area', value: '1.8' },
        ],
      },
    },
    batches: [
      { id: 'batch-mid-a', name: 'Batch Mid A' },
      { id: 'batch-mid-b', name: 'Batch Mid B' },
    ],
    parts: [
      {
        id: 'part-mid-1',
        batch_id: 'batch-mid-a',
        serial_number: 'SN-MID-0101',
        display_name: 'Mid Part 1',
        review_state: 'in_review',
        metadata: {
          defects: [{ severity: 'minor' }, { severity: 'critical' }],
          configured_views: ['left', 'right', 'top'],
          modalities: ['visual', 'infrared'],
          view_images: { left: 'left-mid.png' },
          volume_shape: { axial: 32, coronal: 28, sagittal: 24 },
          overlay_layers: [
            { id: 'segmentation', label: 'Segmentation', color: '#ef4444' },
            { id: 'porosity', label: 'Porosity', color: '#8b5cf6' },
          ],
          segmentation_runs: [
            'legacy-seg-entry',
            {
              run_id: 'seeded-seg-mid',
              axis: 'axial',
              slice_index: 3,
              status: 'completed',
              overlay_id: 'segmentation-axial-3',
            },
          ],
          measurement_runs: [
            {
              run_id: 'seeded-measure-mid',
              status: 'completed',
              units: 'mm',
              values: { crack_length_mm: 10.2, pore_area_mm2: 1.8, edge_offset_mm: 0.41 },
            },
          ],
          annotations: [
            {
              id: 'seed-annotation-mid',
              defect_class: 'seed-mid',
              modality: 'infrared',
              disposition: 'needs_info',
              hidden: false,
              updated_by: 'seed-user@example.com',
              updated_at: '2026-03-28T11:00:00Z',
            },
          ],
        },
      },
      {
        id: 'part-mid-2',
        batch_id: 'batch-mid-b',
        serial_number: 'SN-MID-0102',
        display_name: 'Mid Part 2',
        review_state: 'unreviewed',
        metadata: {
          defects: [],
          configured_views: ['front', 'back'],
          volume_shape: { axial: 40, coronal: 36, sagittal: 34 },
        },
      },
    ],
  },
  {
    user: 'advanced',
    workspaceState: {
      selected_batch_id: 'batch-adv-a',
      defect_filter: 'has_defects',
      sort_mode: 'defect_desc',
      selected_part_id: 'part-adv-1',
      mpr: {
        slice_position: { axial: 11, coronal: 8, sagittal: 6 },
        viewport_transform: { zoom: 1.3, panX: 16, panY: -12 },
        contrast_percent: 110,
        active_overlay_ids: ['segmentation', 'porosity'],
        cursor_probe: { x: 55, y: 48 },
      },
      panel_layout: {
        part_list: { is_open: 'yes', width_px: -25, height_px: 9999, orientation: 'diagonal' },
        inspector: { is_open: true, width_px: 260, height_px: 460, orientation: 'vertical' },
        mpr_controls: { is_open: true, width_px: '400', height_px: '420', orientation: 'horizontal' },
      },
      inspector: {
        normalization_triage_field: 73,
        image_enabled: 'no',
        modalities: 'not-a-list',
        view_name: 45,
        measurements: [
          { id: 'adv-invalid-empty', label: ' ', value: '4.5' },
          { id: 'adv-invalid-missing', label: 'Depth' },
          'not-a-measurement',
        ],
      },
    },
    batches: [
      { id: 'batch-adv-a', name: 'Batch Adv A' },
      { id: 'batch-adv-b', name: 'Batch Adv B' },
    ],
    parts: [
      {
        id: 'part-adv-1',
        batch_id: 'batch-adv-a',
        serial_number: 'SN-ADV-9001',
        display_name: 'Adv Part 1',
        review_state: 'reject_pending',
        metadata: {
          defects: [{ severity: 'critical' }, { severity: 'critical' }, { severity: 'major' }],
          modalities: ['visual', 'infrared', 'uv'],
          voxel_dtype: 'uint16',
          view_images: { front: 'adv-front.png', top: 'adv-top.png' },
          volume_shape: { axial: 128, coronal: 96, sagittal: 80 },
          overlay_layers: [
            { id: 'segmentation', label: 'Segmentation', color: '#ef4444' },
            { id: 'heatmap', label: 'Heatmap', color: '#8b5cf6' },
            { id: 'porosity', label: 'Porosity', color: '#f59e0b' },
          ],
          source_images: [
            { filename: 'PT3_GEOMETRIC_DUAL_LABEL_Z000.png', image_id: 'pt3-z-000', metadata: { slice_index: 0 } },
            { filename: 'PT3_GEOMETRIC_DUAL_LABEL_Z016.png', image_id: 'pt3-z-016', metadata: { slice_index: 16 } },
            { filename: 'PT3_GEOMETRIC_DUAL_LABEL_Z032.png', image_id: 'pt3-z-032', metadata: { slice_index: 32 } },
            { filename: 'PT3_GEOMETRIC_DUAL_LABEL_Z048.png', image_id: 'pt3-z-048', metadata: { slice_index: 48 } },
            { filename: 'PT3_GEOMETRIC_DUAL_LABEL_Z063.png', image_id: 'pt3-z-063', metadata: { slice_index: 63 } },
          ],
          annotations: [
            {
              id: 'seed-annotation-adv',
              defect_class: 'seed-adv',
              modality: 'uv',
              disposition: 'open',
              hidden: false,
              updated_by: 'seed-user@example.com',
              updated_at: '2026-03-28T11:00:00Z',
            },
          ],
        },
      },
      {
        id: 'part-adv-2',
        batch_id: 'batch-adv-a',
        serial_number: 'SN-ADV-9002',
        display_name: 'Adv Part 2',
        review_state: 'in_review',
        metadata: {
          defects: [{ severity: 'major' }],
          volume_shape: { axial: 256, coronal: 192, sagittal: 144 },
        },
      },
      {
        id: 'part-adv-3',
        batch_id: 'batch-adv-b',
        serial_number: 'SN-ADV-9003',
        display_name: 'Adv Part 3',
        review_state: 'pass',
        metadata: {
          defects: [],
          volume_shape: { axial: 300, coronal: 240, sagittal: 180 },
        },
      },
    ],
  },
];

function makeImageOrderScenario() {
  return {
    user: 'image-order',
    workspaceState: {
      selected_batch_id: 'batch-image-order',
      selected_part_id: 'part-image-order',
      inspector: {
        image_enabled: true,
        modalities: ['visual'],
        view_name: 'front',
      },
    },
    batches: [{ id: 'batch-image-order', name: 'Batch Image Order' }],
    parts: [
      {
        id: 'part-image-order',
        batch_id: 'batch-image-order',
        serial_number: 'SN-IMAGE-ORDER',
        display_name: 'Image Order Part',
        review_state: 'in_review',
        metadata: {
          configured_views: ['front', 'back'],
          modalities: ['visual'],
          view_images: {
            front: 'order-front.png',
            back: 'order-back.png',
          },
          source_images: [
            {
              filename: 'order-front.png',
              image_id: 'order-front-id',
              side: 'front',
              modality: 'visual',
            },
            {
              filename: 'order-back.png',
              image_id: 'order-back-id',
              side: 'back',
              modality: 'visual',
            },
          ],
          analysis_outputs: [
            {
              filename: 'order-overlay.png',
              image_id: 'order-overlay-id',
              label: 'Porosity overlay',
              analysis_output: true,
              overlay: true,
            },
          ],
        },
      },
    ],
    projectImages: [
      { id: 'order-front-id', filename: 'order-front.png', metadata: { camera: 'alpha', layer: '2' } },
      { id: 'order-back-id', filename: 'order-back.png', metadata: { camera: 'alpha', layer: '1' } },
      { id: 'order-overlay-id', filename: 'order-overlay.png', metadata: { camera: 'beta', layer: '1' } },
    ],
  };
}

function fireCoordinatePointerEvent(target, type, init = {}) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  Object.defineProperties(event, {
    pointerId: { configurable: true, value: init.pointerId ?? 1 },
    pointerType: { configurable: true, value: init.pointerType || 'mouse' },
    isPrimary: { configurable: true, value: init.isPrimary !== false },
  });
  return fireEvent(target, event);
}

// Press-drag-release as a browser delivers it, including the trailing click,
// so tests also guard against the click committing a second annotation.
function dragTilePointer(target, from, to) {
  fireCoordinatePointerEvent(target, 'pointerdown', { ...from, button: 0, pointerId: 1 });
  fireCoordinatePointerEvent(target, 'pointermove', { ...to, pointerId: 1 });
  fireCoordinatePointerEvent(target, 'pointerup', { ...to, button: 0, pointerId: 1 });
  fireEvent.click(target, to);
}

function dragFullscreenMouse(target, from, to) {
  fireEvent.mouseDown(target, { ...from, button: 0 });
  fireEvent.mouseMove(target, to);
  fireEvent.mouseUp(target, { ...to, button: 0 });
  fireEvent.click(target, to);
}

const defaultCalibration = { pixels_per_mm: 20, pixels_per_inch: 508, unit: 'mm' };

const RETIRED_3D_ENDPOINT_PATTERN = /\/(volume-metadata|volume-render-summary|volume-connected-selection|volume-slices?|slice-segmentation|segmentation-runs|measurement-runs|volume-splat-assets|real-gaussian-splat-assets)\b/;
const retired3dEndpointRequests = [];
afterEach(() => {
  const requested = retired3dEndpointRequests.splice(0);
  expect(requested).toEqual([]);
});

function mockWorkbenchFetch({
  user,
  batches,
  parts,
  workspaceState = {},
  // Project calibration (config.calibration); null leaves images uncalibrated.
  calibration = defaultCalibration,
  projectImages = null,
  projectConfiguration = {},
}) {
  let mutableParts = [...parts];
  const uploadedImages = [];
  const savedWorkspaceStates = [];
  const savedConfigurations = [];
  const annotationsByPart = Object.fromEntries(
    mutableParts.map((part) => [part.id, Array.isArray(part.metadata?.annotations) ? [...part.metadata.annotations] : []]),
  );
  let annotationSeq = 0;

  global.fetch = jest.fn((url, options = {}) => {
    if (url.includes('/export-bundle') && !url.includes('/export-bundle-json')) {
      return Promise.resolve({
        ok: true,
        headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/zip' : null) },
        blob: async () => new Blob(['synthetic-bundle']),
      });
    }
    if (url.includes('/export-bundle-json')) {
      return Promise.resolve({
        ok: true,
        json: async () => ({
          project: { id: 'proj-1', project_type: 'PT1' },
          summary: {
            images: { total: mutableParts.length, total_bytes: mutableParts.length * 2048 },
            annotations: {
              total: Object.values(annotationsByPart).reduce((acc, entries) => acc + entries.length, 0),
            },
            overlays: {
              segmentation_runs: mutableParts.reduce(
                (acc, part) => acc + (Array.isArray(part.metadata?.segmentation_runs) ? part.metadata.segmentation_runs.length : 0),
                0,
              ),
            },
          },
        }),
      });
    }
    if (url.includes('/production-report')) {
      return Promise.resolve({
        ok: true,
        headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'text/csv; charset=utf-8' : null) },
        blob: async () => new Blob(['Part Identifier\r\n']),
      });
    }
    if (url.includes('/ingest') && options.method === 'POST') {
      const payload = JSON.parse(options.body || '{}');
      const partsReceived = Array.isArray(payload.batches)
        ? payload.batches.reduce((acc, batch) => acc + (Array.isArray(batch.parts) ? batch.parts.length : 0), 0)
        : 0;
      return Promise.resolve({
        ok: true,
        json: async () => ({
          project_id: 'proj-1',
          counters: {
            batches_received: Array.isArray(payload.batches) ? payload.batches.length : 0,
            parts_received: partsReceived,
            batches_created: 0,
            parts_created: 0,
            parts_skipped_existing: partsReceived,
            parts_skipped_discrepancy: scenarioNameIncludesAdvanced(payload) ? 1 : 0,
          },
          discrepancies: scenarioNameIncludesAdvanced(payload)
            ? [
              {
                code: 'duplicate_serial_in_payload',
                batch_name: payload.batches?.[0]?.name || 'batch',
                serial_number: payload.batches?.[0]?.parts?.[0]?.serial_number || null,
                message: 'Synthetic duplicate for advanced scenario',
              },
            ]
            : [],
        }),
      });
    }
    // The 2D workbench must never call the retired 3D endpoints.
    if (RETIRED_3D_ENDPOINT_PATTERN.test(url)) {
      retired3dEndpointRequests.push(url);
      return Promise.resolve({ ok: false, status: 404, json: async () => ({ detail: 'retired' }) });
    }
    if (url.includes('/workspace-state') && (!options.method || options.method === 'GET')) {
      return Promise.resolve({ ok: true, json: async () => ({ state: workspaceState }) });
    }
    if (url.includes('/configuration') && (!options.method || options.method === 'GET')) {
      return Promise.resolve({
        ok: true,
        json: async () => ({
          config: {
            ...(calibration ? { calibration } : {}),
            ...projectConfiguration,
          },
        }),
      });
    }
    if (url.includes('/configuration') && options.method === 'PUT') {
      const payload = JSON.parse(options.body || '{}');
      savedConfigurations.push(payload);
      return Promise.resolve({
        ok: true,
        json: async () => ({ config: payload.config || {} }),
      });
    }
    if (url.includes('/workspace-state') && options.method === 'PUT') {
      savedWorkspaceStates.push(JSON.parse(options.body || '{}'));
      return Promise.resolve({ ok: true, json: async () => ({ state: workspaceState }) });
    }
    if (url.includes('/batches')) {
      return Promise.resolve({ ok: true, json: async () => batches });
    }
    if (url.includes('/projects/proj-1/images') && options.method === 'POST') {
      const file = options.body?.get?.('file');
      const metadata = JSON.parse(options.body?.get?.('metadata') || '{}');
      const created = {
        id: `uploaded-image-${uploadedImages.length + 1}`,
        filename: file?.name || `uploaded-image-${uploadedImages.length + 1}.png`,
        content_type: file?.type || 'image/png',
        metadata,
      };
      uploadedImages.push(created);
      return Promise.resolve({ ok: true, status: 201, json: async () => created });
    }
    if (url.includes('/parts/image-assignments') && options.method === 'POST') {
      const payload = JSON.parse(options.body || '{}');
      const uploaded = uploadedImages.find((image) => image.filename === payload.filename) || {};
      mutableParts = mutableParts.map((part) => {
        if (part.id !== payload.to_part_id) return part;
        const existing = Array.isArray(part.metadata?.source_images) ? part.metadata.source_images : [];
        return {
          ...part,
          metadata: {
            ...(part.metadata || {}),
            source_images: [
              ...existing.filter((record) => record.filename !== payload.filename),
              {
                filename: payload.filename,
                image_id: uploaded.id,
                side: uploaded.metadata?.side || 'crop',
                modality: uploaded.metadata?.modality || 'visual',
                overlay: false,
                crop_child_image: Boolean(uploaded.metadata?.crop_child_image),
                parent_image_id: uploaded.metadata?.parent_image_id,
                parent_image_filename: uploaded.metadata?.parent_image_filename,
                crop_annotation_id: uploaded.metadata?.crop_annotation_id,
                crop_bbox: uploaded.metadata?.crop_bbox,
              },
            ],
          },
        };
      });
      return Promise.resolve({ ok: true, json: async () => ({ filename: payload.filename, from_part_id: null, to_part_id: payload.to_part_id }) });
    }
    if (url.includes('/image-display-order') && options.method === 'PUT') {
      const segments = url.split('/');
      const partId = segments[segments.indexOf('parts') + 1];
      const payload = JSON.parse(options.body || '{}');
      mutableParts = mutableParts.map((part) => (
        String(part.id) === String(partId)
          ? {
            ...part,
            metadata: {
              ...(part.metadata || {}),
              image_display_order: [...(payload.image_refs || [])],
            },
          }
          : part
      ));
      return Promise.resolve({
        ok: true,
        json: async () => mutableParts.find((part) => String(part.id) === String(partId)),
      });
    }
    if (url.includes('/parts/') && url.includes('/source-images/') && options.method === 'PATCH') {
      const segments = url.split('/');
      const partId = segments[segments.indexOf('parts') + 1];
      const imageKey = decodeURIComponent(segments[segments.length - 1]);
      const payload = JSON.parse(options.body || '{}');
      mutableParts = mutableParts.map((part) => {
        if (String(part.id) !== String(partId)) return part;
        const sourceImages = Array.isArray(part.metadata?.source_images) ? part.metadata.source_images : [];
        return {
          ...part,
          metadata: {
            ...(part.metadata || {}),
            source_images: sourceImages.map((record) => (
              String(record.image_id || record.filename || '') === imageKey
                ? { ...record, ...payload }
                : record
            )),
          },
        };
      });
      return Promise.resolve({
        ok: true,
        json: async () => mutableParts.find((part) => String(part.id) === String(partId)),
      });
    }
    if (url.includes('/parts/') && options.method === 'PATCH') {
      if (url.includes('/annotations/')) {
        const segments = url.split('/');
        const partId = segments[segments.length - 3];
        const annotationId = segments[segments.length - 1];
        const payload = JSON.parse(options.body || '{}');
        const updatedItems = (annotationsByPart[partId] || []).map((annotation) =>
          annotation.id === annotationId
            ? {
              ...annotation,
              ...payload,
              updated_at: '2026-03-28T12:30:00Z',
              updated_by: 'qa-reviewer@example.com',
            }
            : annotation,
        );
        annotationsByPart[partId] = updatedItems;
        return Promise.resolve({
          ok: true,
          json: async () => updatedItems.find((annotation) => annotation.id === annotationId),
        });
      }
      const partId = url.split('/').pop();
      const payload = JSON.parse(options.body || '{}');
      mutableParts = mutableParts.map((part) =>
        part.id === partId ? { ...part, review_state: payload.review_state } : part,
      );
      const updated = mutableParts.find((part) => part.id === partId);
      return Promise.resolve({ ok: true, json: async () => updated });
    }
    if (url.includes('/parts/') && url.includes('/annotations/') && options.method === 'DELETE') {
      const segments = url.split('/');
      const partId = segments[segments.length - 3];
      const annotationId = segments[segments.length - 1];
      annotationsByPart[partId] = (annotationsByPart[partId] || []).filter((annotation) => annotation.id !== annotationId);
      return Promise.resolve({ ok: true, status: 204 });
    }
    if (url.includes('/annotations') && options.method === 'POST') {
      const segments = url.split('/');
      const partId = segments[segments.length - 2];
      annotationSeq += 1;
      const payload = JSON.parse(options.body || '{}');
      const created = {
        id: `annotation-${annotationSeq}`,
        ...payload,
        created_at: '2026-03-28T12:00:00Z',
        created_by: 'qa-reviewer@example.com',
        updated_at: '2026-03-28T12:00:00Z',
        updated_by: 'qa-reviewer@example.com',
      };
      annotationsByPart[partId] = [created, ...(annotationsByPart[partId] || [])];
      return Promise.resolve({ ok: true, json: async () => created });
    }
    if (url.includes('/annotations') && (!options.method || options.method === 'GET')) {
      const segments = url.split('?')[0].split('/');
      const partId = segments[segments.length - 2];
      return Promise.resolve({
        ok: true,
        json: async () => ({ part_id: partId, annotations: annotationsByPart[partId] || [] }),
      });
    }
    if (url.includes('/analyze/overlays/') && options.method === 'DELETE') {
      const overlayId = decodeURIComponent(url.split('/').pop());
      const updatedPart = {
        ...mutableParts[0],
        metadata: {
          ...mutableParts[0].metadata,
          source_images: mutableParts[0].metadata.source_images.map((record) => (
            record.image_id === overlayId
              ? { ...record, overlay_delete_candidate: true, pending_hard_delete_at: '2026-05-02T12:00:00Z' }
              : record
          )),
          analysis_outputs: (mutableParts[0].metadata.analysis_outputs || []).map((record) => (
            record.image_id === overlayId
              ? { ...record, overlay_delete_candidate: true, pending_hard_delete_at: '2026-05-02T12:00:00Z' }
              : record
          )),
        },
      };
      mutableParts[0] = updatedPart;
      return Promise.resolve({ ok: true, json: async () => updatedPart });
    }
    if (url.includes('/images-page?')) {
      const imageRecords = Array.isArray(projectImages) ? projectImages : mutableParts.flatMap((part) => {
        const viewImages = part?.metadata?.view_images || {};
        const viewRecords = Object.entries(viewImages).map(([viewName, imageRef], index) => ({
          id: `${part.id}-image-${index + 1}`,
          filename: imageRef,
          metadata: {
            part_id: part.id,
            serial_number: part.serial_number,
            view_name: viewName,
          },
        }));
        const sourceRecords = Array.isArray(part?.metadata?.source_images)
          ? part.metadata.source_images.map((record, index) => ({
            id: record.image_id || `${part.id}-source-${index + 1}`,
            filename: record.filename,
            metadata: {
              part_id: part.id,
              serial_number: part.serial_number,
              ...record,
            },
          }))
          : [];
        const analysisRecords = Array.isArray(part?.metadata?.analysis_outputs)
          ? part.metadata.analysis_outputs.map((record, index) => ({
            id: record.image_id || `${part.id}-analysis-${index + 1}`,
            filename: record.filename,
            metadata: {
              part_id: part.id,
              serial_number: part.serial_number,
              ...record,
            },
          }))
          : [];
        return [...viewRecords, ...sourceRecords, ...analysisRecords];
      });
      const allImages = [...imageRecords, ...uploadedImages];
      const parsedUrl = new URL(url, 'http://vista.test');
      const offset = Number(parsedUrl.searchParams.get('cursor') || 0);
      const limit = Number(parsedUrl.searchParams.get('limit') || 500);
      const items = allImages.slice(offset, offset + limit);
      const nextOffset = offset + items.length;
      return Promise.resolve({
        ok: true,
        json: async () => ({
          items,
          total: allImages.length,
          next_cursor: nextOffset < allImages.length ? String(nextOffset) : null,
          has_more: nextOffset < allImages.length,
        }),
      });
    }
    // Whole-image class labels: no classes defined by default.
    if (/\/api\/projects\/[^/]+\/classes$/.test(url)) {
      return Promise.resolve({ ok: true, json: async () => [] });
    }
    if (url.includes('/classifications:query')) {
      return Promise.resolve({ ok: true, json: async () => [] });
    }
    if (url.includes('/parts')) {
      return Promise.resolve({ ok: true, json: async () => mutableParts });
    }
    return Promise.resolve({ ok: false, status: 404 });
  });

  return {
    getWorkspaceSaves: () => savedWorkspaceStates,
    getConfigurationSaves: () => savedConfigurations,
  };
}

function scenarioNameIncludesAdvanced(payload) {
  const group = payload?.batches?.[0]?.description || '';
  return /adv/i.test(group);
}


describe('InspectionWorkbenchPanel', () => {
  const getImageOrderSaveCalls = () => global.fetch.mock.calls.filter(([url, options = {}]) => (
    url.includes('/image-display-order') && options.method === 'PUT'
  ));

  const getViewTileLabels = () => Array.from(document.querySelectorAll('.view-cell-title-text > span'))
    .map((element) => element.textContent);

  const openSortMenu = async () => {
    const sortButton = await screen.findByRole('button', { name: 'Sort images' });
    fireEvent.click(sortButton);
    return {
      sortButton,
      menu: screen.getByRole('dialog', { name: 'Image sorting options' }),
    };
  };

  // "View A-Z" no longer exists: VISTA does not treat any user key as "the
  // view". Sorting by the user's own `side` key is the generic equivalent.
  const saveSortAndGetPayload = async (optionName = 'Metadata: side') => {
    const { menu } = await openSortMenu();
    const option = within(menu).getByRole('option', { name: optionName });
    fireEvent.change(within(menu).getByRole('combobox', { name: 'Primary image sort' }), {
      target: { value: option.getAttribute('value') },
    });
    fireEvent.click(within(menu).getByRole('button', { name: 'Apply sort' }));
    await waitFor(() => {
      expect(getImageOrderSaveCalls().length).toBeGreaterThan(0);
    });
    return JSON.parse(getImageOrderSaveCalls().at(-1)[1].body);
  };

  test('applies canonical image order keys stably and sorts common options', () => {
    const entries = [
      { imageId: 'front-id', filename: 'front-10.png', imageRef: 'front.png', label: 'FRONT', viewName: 'front' },
      { imageId: 'back-id', filename: 'back-2.png', imageRef: 'back-id', label: 'BACK', viewName: 'back' },
      { filename: 'legacy.png', imageRef: 'legacy.png', label: 'Legacy overlay', viewName: 'overlay', overlay: true },
      { imageId: 'crop-id', filename: 'crop-1.png', imageRef: 'crop-id', label: 'Crop', viewName: 'crop', cropChild: true },
    ];

    expect(entries.map(getInspectionImageOrderKey)).toEqual([
      'front-id',
      'back-id',
      'legacy.png',
      'crop-id',
    ]);
    expect(
      applyInspectionImageDisplayOrder(entries, ['legacy.png', 'front.png'])
        .map(getInspectionImageOrderKey),
    ).toEqual(['legacy.png', 'front-id', 'back-id', 'crop-id']);
    expect(
      sortInspectionImageDisplayEntries(entries, 'filename_asc')
        .map(getInspectionImageOrderKey),
    ).toEqual(['back-id', 'crop-id', 'front-id', 'legacy.png']);
    expect(
      sortInspectionImageDisplayEntries(entries, 'filename_desc')
        .map(getInspectionImageOrderKey),
    ).toEqual(['legacy.png', 'front-id', 'crop-id', 'back-id']);
    expect(
      sortInspectionImageDisplayEntries(entries, 'type_asc')
        .map(getInspectionImageOrderKey),
    ).toEqual(['back-id', 'front-id', 'legacy.png', 'crop-id']);
    // Unknown/removed sort ids (formerly "view_asc") fall back to filename.
    expect(
      sortInspectionImageDisplayEntries(entries, ['view_asc'])
        .map(getInspectionImageOrderKey),
    ).toEqual(['back-id', 'crop-id', 'front-id', 'legacy.png']);
  });

  test('sorts by image metadata keys hierarchically', () => {
    const entries = [
      { imageId: 'a-id', filename: 'a.png', imageRef: 'a.png', metadata: { batch: 'B', layer: '2' } },
      { imageId: 'b-id', filename: 'b.png', imageRef: 'b.png', metadata: { batch: 'A', layer: '2' } },
      { imageId: 'c-id', filename: 'c.png', imageRef: 'c.png', metadata: { batch: 'A', layer: '10' } },
      { imageId: 'd-id', filename: 'd.png', imageRef: 'd.png', metadata: { batch: 'B', layer: '1' } },
    ];

    expect(
      sortInspectionImageDisplayEntries(entries, ['metadata:batch', 'metadata:layer'])
        .map(getInspectionImageOrderKey),
    ).toEqual(['b-id', 'c-id', 'd-id', 'a-id']);
  });

  test('saves a selected sort order for the full mapped image list', async () => {
    mockWorkbenchFetch(makeImageOrderScenario());
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const { sortButton, menu } = await openSortMenu();
    expect(sortButton).toHaveAttribute('aria-expanded', 'true');
    const primarySort = within(menu).getByRole('combobox', { name: 'Primary image sort' });
    expect(within(primarySort).getAllByRole('option').map((item) => item.textContent)).toEqual(expect.arrayContaining([
      'Filename',
      'Image type',
      'Metadata: camera',
      'Metadata: filename',
    ]));
    expect(within(menu).getByRole('button', { name: 'Add image sort layer' })).toBeInTheDocument();
    expect(within(menu).queryByRole('button', { name: 'Remove deepest image sort layer' })).not.toBeInTheDocument();

    fireEvent.click(within(menu).getByRole('button', { name: 'Primary image sort direction: ascending' }));
    fireEvent.click(within(menu).getByRole('button', { name: 'Apply sort' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Image sorting options' })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sort images' })).toHaveFocus();
    });
    const saveCalls = getImageOrderSaveCalls();
    expect(saveCalls).toHaveLength(1);
    expect(JSON.parse(saveCalls[0][1].body)).toEqual({
      image_refs: ['order-overlay-id', 'order-front-id', 'order-back-id'],
    });
    await waitFor(() => {
      expect(getViewTileLabels()[0]).toBe('order-overlay.png');
    });
  });

  test('sorts View All Images locally without saving a part image order', async () => {
    mockWorkbenchFetch({
      user: 'all-images-sort',
      batches: [{ id: 'batch-a', name: 'Batch A' }],
      workspaceState: { selected_part_id: 'part-sort-a' },
      parts: ['a', 'b'].map((suffix) => ({
        id: `part-sort-${suffix}`,
        batch_id: 'batch-a',
        serial_number: `SN-SORT-${suffix.toUpperCase()}`,
        display_name: `Sort Part ${suffix.toUpperCase()}`,
        review_state: 'unreviewed',
        metadata: {
          source_images: [{ filename: `sort-${suffix}-front.png`, image_id: `sort-${suffix}-front-id`, side: 'front', modality: 'visual' }],
        },
      })),
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    const viewAllImagesTab = await screen.findByRole('tab', { name: 'View All Images' });
    fireEvent.click(viewAllImagesTab);
    await waitFor(() => expect(viewAllImagesTab).toHaveAttribute('aria-selected', 'true'));
    await waitFor(() => expect(getViewTileLabels()).toEqual(['sort-a-front.png', 'sort-b-front.png']));

    const { menu } = await openSortMenu();
    fireEvent.click(within(menu).getByRole('button', { name: 'Primary image sort direction: ascending' }));
    fireEvent.click(within(menu).getByRole('button', { name: 'Apply sort' }));

    await waitFor(() => expect(getViewTileLabels()).toEqual(['sort-b-front.png', 'sort-a-front.png']));
    expect(screen.getByText('Images sorted by Filename (descending).')).toBeInTheDocument();
    expect(getImageOrderSaveCalls()).toHaveLength(0);
  });

  test('adds and removes hierarchical metadata sort layers from the sort selector', async () => {
    mockWorkbenchFetch(makeImageOrderScenario());
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const { menu } = await openSortMenu();
    const primarySort = within(menu).getByRole('combobox', { name: 'Primary image sort' });
    fireEvent.change(primarySort, { target: { value: 'metadata:camera' } });
    fireEvent.click(within(menu).getByRole('button', { name: 'Add image sort layer' }));

    const secondarySort = within(menu).getByRole('combobox', { name: 'Image sort layer 2' });
    expect(within(menu).getByRole('button', { name: 'Remove deepest image sort layer' })).toBeInTheDocument();
    fireEvent.change(secondarySort, { target: { value: 'metadata:layer' } });
    fireEvent.click(within(menu).getByRole('button', { name: 'Apply sort' }));

    await waitFor(() => {
      expect(getImageOrderSaveCalls()).toHaveLength(1);
    });
    expect(JSON.parse(getImageOrderSaveCalls()[0][1].body)).toEqual({
      image_refs: ['order-back-id', 'order-front-id', 'order-overlay-id'],
    });
    await waitFor(() => {
      expect(getViewTileLabels()).toEqual(['order-back.png', 'order-front.png', 'order-overlay.png']);
    });

    const { menu: secondMenu } = await openSortMenu();
    fireEvent.click(within(secondMenu).getByRole('button', { name: 'Remove deepest image sort layer' }));
    expect(within(secondMenu).queryByRole('combobox', { name: 'Image sort layer 2' })).not.toBeInTheDocument();
    expect(within(secondMenu).queryByRole('button', { name: 'Remove deepest image sort layer' })).not.toBeInTheDocument();
  });

  test('closes the sort menu without saving when dismissed', async () => {
    mockWorkbenchFetch(makeImageOrderScenario());
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const { sortButton } = await openSortMenu();
    expect(screen.getByRole('dialog', { name: 'Image sorting options' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: 'Image sorting options' })).not.toBeInTheDocument();
    expect(sortButton).toHaveFocus();
    expect(getViewTileLabels()[0]).toBe('order-front.png');
    expect(getImageOrderSaveCalls()).toHaveLength(0);
  });

  test('does not expose image sorting in read-only inspection', async () => {
    mockWorkbenchFetch(makeImageOrderScenario());
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" readOnly />);

    await screen.findByAltText('order-front.png view');
    expect(screen.queryByRole('button', { name: 'Sort images' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Image sorting options' })).not.toBeInTheDocument();
  });

  test('shows a local error when saving a sort option fails', async () => {
    mockWorkbenchFetch(makeImageOrderScenario());
    const defaultFetch = global.fetch;
    global.fetch = jest.fn((url, options = {}) => {
      if (url.includes('/image-display-order') && options.method === 'PUT') {
        return Promise.resolve({ ok: false, status: 503 });
      }
      return defaultFetch(url, options);
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const { menu } = await openSortMenu();
    fireEvent.click(within(menu).getByRole('button', { name: 'Primary image sort direction: ascending' }));
    fireEvent.click(within(menu).getByRole('button', { name: 'Apply sort' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to save image order (503)',
    );
    expect(screen.queryByRole('dialog', { name: 'Image sorting options' })).not.toBeInTheDocument();
    expect(getViewTileLabels()[0]).toBe('order-front.png');
  });

  test('excludes a deleted overlay from the next sort save', async () => {
    mockWorkbenchFetch(makeImageOrderScenario());
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    fireEvent.click(await screen.findByRole('button', {
      name: 'Delete overlay Porosity overlay',
    }));
    await waitFor(() => {
      expect(getViewTileLabels()).not.toContain('order-overlay.png');
    });

    const payload = await saveSortAndGetPayload('Filename');
    expect(payload).toEqual({
      image_refs: ['order-back-id', 'order-front-id'],
    });
  });

  test('includes a newly mapped image in the next sorted save', async () => {
    const scenario = makeImageOrderScenario();
    scenario.projectImages.push({
      id: 'order-side-id',
      filename: 'order-side.png',
      metadata: {},
    });
    mockWorkbenchFetch(scenario);
    const defaultFetch = global.fetch;
    global.fetch = jest.fn((url, options = {}) => {
      if (
        url.endsWith('/parts/part-image-order')
        && options.method === 'PATCH'
      ) {
        const payload = JSON.parse(options.body || '{}');
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ...scenario.parts[0],
            review_state: payload.review_state,
            metadata: {
              ...scenario.parts[0].metadata,
              source_images: [
                ...scenario.parts[0].metadata.source_images,
                {
                  filename: 'order-side.png',
                  image_id: 'order-side-id',
                  side: 'side',
                  modality: 'visual',
                },
              ],
            },
          }),
        });
      }
      return defaultFetch(url, options);
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await screen.findByRole('button', { name: 'Sort images' });
    fireEvent.click(screen.getByRole('button', { name: 'Pass' }));
    await waitFor(() => {
      expect(getViewTileLabels()).toContain('order-side.png');
    });

    const payload = await saveSortAndGetPayload('Image type');
    expect(payload).toEqual({
      image_refs: [
        'order-back-id',
        'order-front-id',
        'order-side-id',
        'order-overlay-id',
      ],
    });
  });

  test('closes an open sort menu when the part loses sortable image keys', async () => {
    const scenario = makeImageOrderScenario();
    scenario.parts[0].metadata.analysis_outputs = [];
    scenario.projectImages = scenario.projectImages.filter(
      (image) => image.id !== 'order-overlay-id',
    );
    mockWorkbenchFetch(scenario);
    const defaultFetch = global.fetch;
    global.fetch = jest.fn((url, options = {}) => {
      if (
        url.endsWith('/parts/part-image-order')
        && options.method === 'PATCH'
      ) {
        const payload = JSON.parse(options.body || '{}');
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ...scenario.parts[0],
            review_state: payload.review_state,
            metadata: {
              ...scenario.parts[0].metadata,
              configured_views: ['front'],
              view_images: { front: 'order-front.png' },
              source_images: [scenario.parts[0].metadata.source_images[0]],
            },
          }),
        });
      }
      return defaultFetch(url, options);
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await openSortMenu();
    expect(screen.getByRole('dialog', { name: 'Image sorting options' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Pass' }));

    await waitFor(() => {
      expect(getViewTileLabels()).toEqual(['order-front.png']);
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Image sorting options' })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Sort images' })).toBeDisabled();
    expect(getImageOrderSaveCalls()).toHaveLength(0);
  });

  test('focuses tile size after an in-flight sort save leaves one image', async () => {
    const scenario = makeImageOrderScenario();
    scenario.parts[0].metadata.analysis_outputs = [];
    scenario.projectImages = scenario.projectImages.filter(
      (image) => image.id !== 'order-overlay-id',
    );
    mockWorkbenchFetch(scenario);
    const defaultFetch = global.fetch;
    let resolveSave;
    global.fetch = jest.fn((url, options = {}) => {
      if (url.includes('/image-display-order') && options.method === 'PUT') {
        const payload = JSON.parse(options.body || '{}');
        return new Promise((resolve) => {
          resolveSave = () => resolve({
            ok: true,
            json: async () => ({
              ...scenario.parts[0],
              metadata: {
                ...scenario.parts[0].metadata,
                image_display_order: payload.image_refs,
              },
            }),
          });
        });
      }
      if (
        url.endsWith('/parts/part-image-order')
        && options.method === 'PATCH'
      ) {
        const payload = JSON.parse(options.body || '{}');
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ...scenario.parts[0],
            review_state: payload.review_state,
            metadata: {
              ...scenario.parts[0].metadata,
              configured_views: ['front'],
              view_images: { front: 'order-front.png' },
              source_images: [scenario.parts[0].metadata.source_images[0]],
            },
          }),
        });
      }
      return defaultFetch(url, options);
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const { menu } = await openSortMenu();
    fireEvent.click(within(menu).getByRole('button', { name: 'Primary image sort direction: ascending' }));
    fireEvent.click(within(menu).getByRole('button', { name: 'Apply sort' }));
    await waitFor(() => {
      expect(resolveSave).toBeDefined();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Pass' }));
    await waitFor(() => {
      expect(getViewTileLabels()).toEqual(['order-front.png']);
    });

    resolveSave();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sort images' })).toBeDisabled();
    });
    expect(screen.getByLabelText('Inspection tile columns')).toHaveFocus();
  });

  test('merges a delayed sort save into fresh same-part metadata and review state', async () => {
    const scenario = makeImageOrderScenario();
    scenario.projectImages.push({
      id: 'concurrent-image-id',
      filename: 'concurrent.png',
      metadata: {},
    });
    mockWorkbenchFetch(scenario);
    const defaultFetch = global.fetch;
    let resolveSave;
    global.fetch = jest.fn((url, options = {}) => {
      if (url.includes('/image-display-order') && options.method === 'PUT') {
        const payload = JSON.parse(options.body || '{}');
        return new Promise((resolve) => {
          resolveSave = () => resolve({
            ok: true,
            json: async () => ({
              ...scenario.parts[0],
              metadata: {
                ...scenario.parts[0].metadata,
                image_display_order: payload.image_refs,
              },
            }),
          });
        });
      }
      if (
        url.endsWith('/parts/part-image-order')
        && options.method === 'PATCH'
      ) {
        const payload = JSON.parse(options.body || '{}');
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ...scenario.parts[0],
            review_state: payload.review_state,
            metadata: {
              ...scenario.parts[0].metadata,
              concurrent_marker: 'preserve-me',
              source_images: [
                ...scenario.parts[0].metadata.source_images,
                {
                  filename: 'concurrent.png',
                  image_id: 'concurrent-image-id',
                  side: 'concurrent',
                  modality: 'visual',
                },
              ],
            },
          }),
        });
      }
      return defaultFetch(url, options);
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const { menu } = await openSortMenu();
    fireEvent.click(within(menu).getByRole('button', { name: 'Primary image sort direction: ascending' }));
    fireEvent.click(within(menu).getByRole('button', { name: 'Apply sort' }));
    await waitFor(() => {
      expect(resolveSave).toBeDefined();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Pass' }));
    await waitFor(() => {
      expect(getViewTileLabels()).toContain('concurrent.png');
    });

    resolveSave();
    await waitFor(() => {
      expect(screen.getByText('Passed: 1')).toBeInTheDocument();
    });
    expect(getViewTileLabels()).toContain('concurrent.png');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sort images' })).toHaveFocus();
    });
  });

  test('applies a successful sort save after switching away from the part in flight', async () => {
    const scenario = makeImageOrderScenario();
    scenario.parts.push({
      id: 'part-image-order-second',
      batch_id: 'batch-image-order',
      serial_number: 'SN-IMAGE-ORDER-2',
      display_name: 'Second Image Order Part',
      review_state: 'in_review',
      metadata: {
        configured_views: ['front', 'back'],
        modalities: ['visual'],
        view_images: {
          front: 'second-front.png',
          back: 'second-back.png',
        },
        source_images: [
          {
            filename: 'second-front.png',
            image_id: 'second-front-id',
            side: 'front',
            modality: 'visual',
          },
          {
            filename: 'second-back.png',
            image_id: 'second-back-id',
            side: 'back',
            modality: 'visual',
          },
        ],
      },
    });
    scenario.projectImages.push(
      { id: 'second-front-id', filename: 'second-front.png', metadata: {} },
      { id: 'second-back-id', filename: 'second-back.png', metadata: {} },
    );
    mockWorkbenchFetch(scenario);
    const defaultFetch = global.fetch;
    let resolveSave;
    global.fetch = jest.fn((url, options = {}) => {
      if (url.includes('/image-display-order') && options.method === 'PUT') {
        const payload = JSON.parse(options.body || '{}');
        return new Promise((resolve) => {
          resolveSave = () => resolve({
            ok: true,
            json: async () => ({
              ...scenario.parts[0],
              metadata: {
                ...scenario.parts[0].metadata,
                image_display_order: payload.image_refs,
              },
            }),
          });
        });
      }
      return defaultFetch(url, options);
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const { menu } = await openSortMenu();
    fireEvent.change(within(menu).getByRole('combobox', { name: 'Primary image sort' }), {
      target: { value: 'metadata:side' },
    });
    fireEvent.click(within(menu).getByRole('button', { name: 'Apply sort' }));
    await waitFor(() => {
      expect(resolveSave).toBeDefined();
    });

    const secondPartRow = document.querySelectorAll('.workbench-part-row')[1];
    secondPartRow.focus();
    fireEvent.click(secondPartRow);
    await waitFor(() => {
      expect(document.querySelector('.view-board .view-cell-title span')).toHaveTextContent('second-front.png');
    });
    resolveSave();
    await waitFor(() => {
      expect(screen.getAllByText('Second Image Order Part').length).toBeGreaterThan(0);
    });
    expect(secondPartRow).toHaveFocus();

    fireEvent.click(document.querySelectorAll('.workbench-part-row')[0]);
    await waitFor(() => {
      expect(document.querySelector('.view-board .view-cell-title span')).toHaveTextContent('order-back.png');
    });
  });

  test('excludes a stale view mapping backed by a deleted source from image sorting', async () => {
    const scenario = makeImageOrderScenario();
    scenario.parts[0].metadata = {
      configured_views: ['front', 'back', 'side'],
      modalities: ['visual'],
      view_images: {
        front: 'deleted.png',
        back: 'alive-back.png',
        overlay: 'deleted-overlay.png',
        legacy: 'view-only-legacy.png',
      },
      source_images: [
        {
          filename: 'deleted.png',
          image_id: 'deleted-id',
          side: 'front',
          modality: 'visual',
          delete_candidate: true,
        },
        {
          filename: 'alive-back.png',
          image_id: 'alive-back-id',
          side: 'back',
          modality: 'visual',
        },
        {
          filename: 'alive-side.png',
          image_id: 'alive-side-id',
          side: 'side',
          modality: 'visual',
        },
      ],
      analysis_outputs: [
        {
          filename: 'deleted-overlay.png',
          image_id: 'deleted-overlay-id',
          analysis_output: true,
          overlay_delete_candidate: true,
        },
      ],
    };
    scenario.projectImages = [
      { id: 'deleted-id', filename: 'deleted.png', metadata: {} },
      { id: 'alive-back-id', filename: 'alive-back.png', metadata: {} },
      { id: 'alive-side-id', filename: 'alive-side.png', metadata: {} },
      { id: 'deleted-overlay-id', filename: 'deleted-overlay.png', metadata: {} },
      { id: 'view-only-legacy-id', filename: 'view-only-legacy.png', metadata: {} },
    ];
    mockWorkbenchFetch(scenario);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await screen.findByRole('button', { name: 'Sort images' });
    expect(getViewTileLabels()).toEqual(['alive-back.png', 'alive-side.png', 'view-only-legacy.png']);

    const payload = await saveSortAndGetPayload('Filename');
    expect(payload).toEqual({
      image_refs: ['alive-back-id', 'alive-side-id', 'view-only-legacy.png'],
    });
  });

  test('does not resurrect a deleted view ID from an active image with the same filename', async () => {
    const scenario = makeImageOrderScenario();
    scenario.parts[0].metadata = {
      configured_views: ['front', 'back', 'side'],
      modalities: ['visual'],
      view_images: {
        front: {
          image_id: 'deleted-id',
          filename: 'shared.png',
        },
      },
      source_images: [
        {
          filename: 'shared.png',
          image_id: 'deleted-id',
          side: 'front',
          modality: 'visual',
          delete_candidate: true,
        },
        {
          filename: 'shared.png',
          image_id: 'active-id',
          side: 'back',
          modality: 'visual',
        },
        {
          filename: 'alive-side.png',
          image_id: 'alive-side-id',
          side: 'side',
          modality: 'visual',
        },
      ],
    };
    scenario.projectImages = [
      { id: 'deleted-id', filename: 'shared.png', metadata: {} },
      { id: 'active-id', filename: 'shared.png', metadata: {} },
      { id: 'alive-side-id', filename: 'alive-side.png', metadata: {} },
    ];
    mockWorkbenchFetch(scenario);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await screen.findByRole('button', { name: 'Sort images' });
    expect(getViewTileLabels()).toEqual(['shared.png', 'alive-side.png']);

    const payload = await saveSortAndGetPayload('Filename');
    expect(payload).toEqual({
      image_refs: ['alive-side-id', 'active-id'],
    });
  });

  test('does not treat a deleted concrete ID as loaded through an active filename alias', async () => {
    const scenario = makeImageOrderScenario();
    scenario.parts[0].metadata = {
      configured_views: ['front', 'back', 'side'],
      modalities: ['visual'],
      view_images: {
        front: {
          image_id: 'deleted-id',
          filename: 'shared.png',
        },
      },
      source_images: [
        {
          filename: 'shared.png',
          image_id: 'active-id',
          side: 'back',
          modality: 'visual',
        },
        {
          filename: 'alive-side.png',
          image_id: 'alive-side-id',
          side: 'side',
          modality: 'visual',
        },
      ],
    };
    scenario.projectImages = [
      {
        id: 'deleted-id',
        filename: 'shared.png',
        deleted_at: '2026-07-25T12:00:00Z',
        metadata: {},
      },
      { id: 'active-id', filename: 'shared.png', metadata: {} },
      { id: 'alive-side-id', filename: 'alive-side.png', metadata: {} },
    ];
    mockWorkbenchFetch(scenario);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await screen.findByRole('button', { name: 'Sort images' });
    expect(getViewTileLabels()).toEqual(['shared.png', 'alive-side.png']);

    const payload = await saveSortAndGetPayload('Filename');
    expect(payload).toEqual({
      image_refs: ['alive-side-id', 'active-id'],
    });
  });

  test('reserves a deleted UUID before an active image with that UUID as its filename', async () => {
    const collidingDeletedId = '8bd25f48-8d17-4b90-a534-e53258dca37f';
    const scenario = makeImageOrderScenario();
    scenario.parts[0].metadata = {
      configured_views: ['front', 'back', 'side'],
      modalities: ['visual'],
      view_images: {
        front: {
          image_id: collidingDeletedId,
          filename: 'deleted-original.png',
        },
      },
      source_images: [
        {
          filename: collidingDeletedId,
          image_id: 'active-filename-collision-id',
          side: 'back',
          modality: 'visual',
          delete_candidate: 'false',
        },
        {
          filename: 'alive-side.png',
          image_id: 'alive-side-id',
          side: 'side',
          modality: 'visual',
        },
      ],
    };
    scenario.projectImages = [
      {
        id: collidingDeletedId,
        filename: 'deleted-original.png',
        deleted_at: '2026-07-25T12:00:00Z',
        metadata: {},
      },
      {
        id: 'active-filename-collision-id',
        filename: collidingDeletedId,
        metadata: {},
      },
      { id: 'alive-side-id', filename: 'alive-side.png', metadata: {} },
    ];
    mockWorkbenchFetch(scenario);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await screen.findByRole('button', { name: 'Sort images' });
    expect(getViewTileLabels()).toEqual([collidingDeletedId, 'alive-side.png']);

    const payload = await saveSortAndGetPayload('Filename');
    expect(payload).toEqual({
      image_refs: ['active-filename-collision-id', 'alive-side-id'],
    });
  });


  test('normalizes annotation transparency and converts it to an opacity multiplier', () => {
    expect(normalizeAnnotationTransparencyPercent(-9)).toBe(0);
    expect(normalizeAnnotationTransparencyPercent(44.6)).toBe(45);
    expect(normalizeAnnotationTransparencyPercent(140)).toBe(100);
    expect(normalizeAnnotationTransparencyPercent('invalid')).toBe(0);
    expect(getAnnotationOpacityMultiplier(0)).toBe(1);
    expect(getAnnotationOpacityMultiplier(25)).toBe(0.75);
    expect(getAnnotationOpacityMultiplier(100)).toBe(0);
  });

  test('hydrates the inspection image lookup across every cursor page', async () => {
    const projectImages = Array.from({ length: 501 }, (_, index) => ({
      id: `image-${index}`,
      filename: `image-${index}.png`,
      metadata: {},
    }));
    mockWorkbenchFetch({
      user: 'pagination',
      batches: [{ id: 'batch-1', name: 'Batch 1' }],
      workspaceState: { selected_batch_id: 'batch-1', selected_part_id: 'part-page' },
      projectImages,
      parts: [{
        id: 'part-page',
        batch_id: 'batch-1',
        serial_number: 'SN-PAGE',
        display_name: 'Paginated Part',
        review_state: 'unreviewed',
        metadata: {
          configured_views: ['front'],
          view_images: { front: 'image-500.png' },
          source_images: [{ filename: 'image-500.png', image_id: 'image-500', side: 'front', modality: 'visual' }],
          annotations: [],
        },
      }],
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    expect(await screen.findByRole('heading', { name: 'Paginated Part' })).toBeInTheDocument();
    const pageCalls = global.fetch.mock.calls.filter(([url]) => String(url).includes('/images-page?'));
    expect(pageCalls).toHaveLength(2);
    expect(new URL(pageCalls[1][0], 'http://vista.test').searchParams.get('cursor')).toBe('500');
  });

  test('aborts the previous project load and ignores its late response after a project switch', async () => {
    let resolveProjectAParts;
    const projectAPartsResponse = new Promise((resolve) => {
      resolveProjectAParts = resolve;
    });
    const response = (payload) => ({ ok: true, json: async () => payload });
    const partFor = (projectId) => ({
      id: `part-${projectId}`,
      batch_id: `batch-${projectId}`,
      serial_number: `SN-${projectId}`,
      display_name: `Part ${projectId.toUpperCase()}`,
      review_state: 'unreviewed',
      metadata: { configured_views: [], source_images: [], annotations: [] },
    });

    global.fetch = jest.fn((url, options = {}) => {
      const requestUrl = String(url);
      const projectId = requestUrl.includes('/project-a/') ? 'project-a' : 'project-b';
      if (options.method === 'PUT') return Promise.resolve(response({ state: {} }));
      if (requestUrl.includes('/batches')) {
        return Promise.resolve(response([{ id: `batch-${projectId}`, name: `Batch ${projectId}` }]));
      }
      if (requestUrl.includes('/parts')) {
        if (projectId === 'project-a') return projectAPartsResponse;
        return Promise.resolve(response([partFor(projectId)]));
      }
      if (requestUrl.includes('/workspace-state')) {
        return Promise.resolve(response({
          state: {
            selected_batch_id: `batch-${projectId}`,
            selected_part_id: `part-${projectId}`,
          },
        }));
      }
      if (requestUrl.includes('/configuration')) return Promise.resolve(response({ config: {} }));
      if (requestUrl.includes('/metadata-dict')) return Promise.resolve(response({}));
      if (requestUrl.includes('/images-page?')) {
        return Promise.resolve(response({ items: [], total: 0, next_cursor: null, has_more: false }));
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    const { rerender } = render(
      <InspectionWorkbenchPanel projectId="project-a" projectType="PT1" />,
    );
    await waitFor(() => {
      expect(global.fetch.mock.calls.filter(([url]) => String(url).includes('/project-a/'))).toHaveLength(5);
    });
    const projectASignals = new Set(
      global.fetch.mock.calls
        .filter(([url]) => String(url).includes('/project-a/'))
        .map(([, options]) => options?.signal),
    );
    expect(projectASignals.size).toBe(1);
    const [projectASignal] = projectASignals;
    expect(projectASignal).toBeTruthy();
    expect(projectASignal.aborted).toBe(false);

    rerender(<InspectionWorkbenchPanel projectId="project-b" projectType="PT1" />);
    expect(projectASignal.aborted).toBe(true);
    expect(await screen.findByRole('heading', { name: 'Part PROJECT-B' })).toBeInTheDocument();

    resolveProjectAParts(response([partFor('project-a')]));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Part PROJECT-B' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Part PROJECT-A' })).not.toBeInTheDocument();
    });
  });

  test('does not reapply stale launch filters after a PT1 user selects another part', async () => {
    const parts = [
      {
        id: 'part-overlay-1',
        batch_id: 'batch-1',
        serial_number: 'SN-OVERLAY-001',
        display_name: 'Overlay Part 1',
        review_state: 'unreviewed',
        metadata: {
          configured_views: ['front'],
          modalities: ['visual'],
          view_images: { front: 'overlay-part-1.png' },
          source_images: [{ filename: 'overlay-part-1.png', image_id: 'img-overlay-1', side: 'front', modality: 'visual', overlay: false }],
          annotations: [],
        },
      },
      {
        id: 'part-overlay-2',
        batch_id: 'batch-1',
        serial_number: 'SN-OVERLAY-002',
        display_name: 'Overlay Part 2',
        review_state: 'unreviewed',
        metadata: {
          configured_views: ['front'],
          modalities: ['visual'],
          view_images: { front: 'overlay-part-2.png' },
          source_images: [{ filename: 'overlay-part-2.png', image_id: 'img-overlay-2', side: 'front', modality: 'visual', overlay: false }],
          annotations: [],
        },
      },
    ];
    const launchFilters = { selected_part_id: 'part-overlay-1' };
    mockWorkbenchFetch({
      user: 'stale-launch-filter',
      batches: [{ id: 'batch-1', name: 'Batch 1' }],
      workspaceState: { selected_batch_id: 'batch-1', selected_part_id: 'part-overlay-1' },
      parts,
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" launchFilters={launchFilters} />);

    expect(await screen.findByRole('heading', { name: 'Overlay Part 1' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Overlay Part 2').closest('article'));

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Overlay Part 2' })).toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(screen.getByRole('heading', { name: 'Overlay Part 2' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Overlay Part 1' })).not.toBeInTheDocument();
  });

  test('applies a launch filter selected_image_ref for the launched part', async () => {
    const parts = [
      {
        id: 'part-launch-1',
        batch_id: 'batch-1',
        serial_number: 'SN-LAUNCH-001',
        display_name: 'Launch Part 1',
        review_state: 'unreviewed',
        metadata: {
          configured_views: ['front', 'back'],
          modalities: ['visual'],
          view_images: { front: 'launch-front.png', back: 'launch-back.png' },
          source_images: [
            { filename: 'launch-front.png', image_id: 'img-launch-front', side: 'front', modality: 'visual', overlay: false },
            { filename: 'launch-back.png', image_id: 'img-launch-back', side: 'back', modality: 'visual', overlay: false },
          ],
          annotations: [],
        },
      },
    ];
    mockWorkbenchFetch({
      user: 'launch-image-ref',
      batches: [{ id: 'batch-1', name: 'Batch 1' }],
      workspaceState: { selected_batch_id: 'batch-1' },
      parts,
    });

    render(
      <InspectionWorkbenchPanel
        projectId="proj-1"
        projectType="PT1"
        launchFilters={{ selected_part_id: 'part-launch-1', selected_image_ref: 'launch-back.png' }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Launch Part 1' })).toBeInTheDocument();
    // The requested image ref must survive the image-selection fallback effect,
    // which otherwise resets the selection to the first available image.
    await waitFor(() => {
      expect(document.body.textContent).toContain('launch-back.png');
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(document.body.textContent).toContain('launch-back.png');
  });

  test('shows part summary modality buttons only for loaded image modalities', async () => {
    mockWorkbenchFetch({
      user: 'loaded-modalities',
      batches: [{ id: 'batch-1', name: 'Batch 1' }],
      workspaceState: { selected_batch_id: 'batch-1', selected_part_id: 'part-loaded-modalities' },
      parts: [
        {
          id: 'part-loaded-modalities',
          batch_id: 'batch-1',
          serial_number: 'SN-LOADED-001',
          display_name: 'Loaded Modalities Part',
          review_state: 'unreviewed',
          metadata: {
            configured_views: ['front', 'thermal'],
            modalities: ['visual', 'infrared', 'uv'],
            view_images: { front: 'front-loaded.png', thermal: 'thermal-loaded.png' },
            source_images: [
              { filename: 'front-loaded.png', image_id: 'img-front-loaded', side: 'front', modality: 'visual', overlay: false },
              { filename: 'thermal-loaded.png', image_id: 'img-thermal-loaded', side: 'thermal', modality: 'infrared', overlay: false },
            ],
            annotations: [],
          },
        },
      ],
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const modalityToggles = await screen.findByLabelText('Loaded Modalities Part modality toggles');
    expect(within(modalityToggles).getByRole('button', { name: 'visual' })).toBeInTheDocument();
    expect(within(modalityToggles).getByRole('button', { name: 'infrared' })).toBeInTheDocument();
    expect(within(modalityToggles).queryByRole('button', { name: 'uv' })).not.toBeInTheDocument();
  });

  test('part summary filter selectors only list metadata keys that distinguish loaded images', async () => {
    mockWorkbenchFetch({
      user: 'part-summary-distinguishing-filter-keys',
      batches: [{ id: 'batch-1', name: 'Batch 1' }],
      workspaceState: { selected_batch_id: 'batch-1', selected_part_id: 'part-filter-keys' },
      parts: [
        {
          id: 'part-filter-keys',
          batch_id: 'batch-1',
          serial_number: 'SN-FILTER-001',
          display_name: 'Filter Key Part',
          review_state: 'unreviewed',
          metadata: {
            configured_views: ['front', 'back'],
            modalities: ['visual', 'thermal'],
            view_images: { front: 'filter-front.png', back: 'filter-back.png' },
            source_images: [
              { filename: 'filter-front.png', image_id: 'img-filter-front', side: 'front', modality: 'visual', overlay: false, metadata: { project_type: 'PT1', station: 'alpha' } },
              { filename: 'filter-back.png', image_id: 'img-filter-back', side: 'back', modality: 'thermal', overlay: false, metadata: { project_type: 'PT1', station: 'beta' } },
            ],
            annotations: [],
          },
        },
      ],
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const primarySelect = await screen.findByLabelText('Filter Key Part primary image filter key');
    const modalitySelect = screen.getByLabelText('Filter Key Part modality image filter key');
    const secondarySelect = screen.getByLabelText('Filter Key Part secondary image filter key');
    // The images carry a user key named "side" (not "view"); it is offered
    // under its own name and no synthesized "view" key exists.
    expect(primarySelect).toHaveValue('side');
    expect(modalitySelect).toHaveValue('modality');
    expect(secondarySelect).toHaveValue('layer');
    const primaryOptions = within(primarySelect).getAllByRole('option').map((option) => option.value);
    expect(primaryOptions).toEqual(expect.arrayContaining(['side', 'modality', 'station']));
    expect(primaryOptions).not.toContain('view');
    expect(primaryOptions).not.toContain('project_type');
    expect(primaryOptions).not.toContain('missing_key');
  });

  test('shows loaded images when normalized workspace state has no saved modalities', async () => {
    mockWorkbenchFetch({
      user: 'new-project-empty-modalities',
      batches: [{ id: 'batch-1', name: 'Batch 1' }],
      workspaceState: {
        selected_batch_id: 'batch-1',
        selected_part_id: 'part-new-project',
        inspector: {
          normalization_triage_field: '',
          image_enabled: true,
          modalities: [],
          view_name: '',
          viewport_transform: { zoom: 1, panX: 0, panY: 0 },
          measurements: [],
        },
      },
      parts: [
        {
          id: 'part-new-project',
          batch_id: 'batch-1',
          serial_number: 'SN-NEW-001',
          display_name: 'New Project Part',
          review_state: 'unreviewed',
          metadata: {
            configured_views: ['front'],
            modalities: ['visual'],
            view_images: { front: 'new-project-front.png' },
            source_images: [
              { filename: 'new-project-front.png', image_id: 'img-new-front', side: 'front', modality: 'visual', overlay: false },
            ],
            annotations: [],
          },
        },
      ],
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getByAltText('new-project-front.png view')).toBeInTheDocument());
    expect(screen.queryByText('No mapped images match the current filters.')).not.toBeInTheDocument();
    expect(within(screen.getByLabelText('New Project Part modality toggles')).getByRole('button', { name: 'visual' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('lists configured source modalities without duplicating overlays as modalities', async () => {
    mockWorkbenchFetch({
      user: 'configured-source-modalities',
      batches: [{ id: 'batch-1', name: 'Batch 1' }],
      workspaceState: { selected_batch_id: 'batch-1', selected_part_id: 'part-configured-modalities' },
      projectConfiguration: {
        image_modalities: [
          { id: 'optical', label: 'Optical' },
          { id: 'thermal', label: 'Thermal' },
        ],
      },
      parts: [
        {
          id: 'part-configured-modalities',
          batch_id: 'batch-1',
          serial_number: 'SN-CONFIG-001',
          display_name: 'Configured Modalities Part',
          review_state: 'unreviewed',
          metadata: {
            configured_views: ['front'],
            modalities: ['optical', 'thermal', 'segmentation'],
            view_images: { front: 'front-optical.png' },
            source_images: [
              { filename: 'front-optical.png', image_id: 'img-optical', side: 'front', modality: 'optical', overlay: false },
              { filename: 'front-thermal.png', image_id: 'img-thermal', side: 'front', modality: 'thermal', overlay: false },
              { filename: 'front-segmentation.png', image_id: 'img-overlay', side: 'front', modality: 'segmentation', overlay: true },
            ],
            annotations: [],
          },
        },
      ],
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const modalityToggles = await screen.findByLabelText('Configured Modalities Part modality toggles');
    expect(within(modalityToggles).getByRole('button', { name: 'optical' })).toBeInTheDocument();
    expect(within(modalityToggles).getByRole('button', { name: 'thermal' })).toBeInTheDocument();
    expect(within(modalityToggles).queryByRole('button', { name: 'segmentation' })).not.toBeInTheDocument();
    expect(within(screen.getByLabelText('Configured Modalities Part layer toggles')).getByRole('button', { name: 'OVERLAY' })).toBeInTheDocument();
  });

  test('hides an image from the inspection workbench after moving it from a part to unassigned', async () => {
    let parts = [
      {
        id: 'part-1',
        batch_id: 'batch-1',
        serial_number: 'SN-001',
        display_name: 'Part 1',
        review_state: 'unreviewed',
        metadata: {
          configured_views: ['front'],
          modalities: ['visual'],
          view_images: { front: 'assigned-a.png' },
          source_images: [
            { filename: 'assigned-a.png', image_id: 'img-assigned-a', side: 'front', modality: 'visual', overlay: false },
          ],
          annotations: [],
        },
      },
    ];
    const images = [{ id: 'img-assigned-a', filename: 'assigned-a.png', metadata: { part_id: 'part-1', view_name: 'front' } }];
    const rebuildPartImageMaps = (part, retainedSourceImages) => ({
      ...part,
      metadata: {
        ...part.metadata,
        source_images: retainedSourceImages,
        configured_views: retainedSourceImages.map((record) => record.side).filter(Boolean),
        modalities: retainedSourceImages.map((record) => record.modality).filter(Boolean),
        view_images: retainedSourceImages.reduce((acc, record) => {
          if (record.side && !record.overlay) acc[record.side] = record.filename;
          return acc;
        }, {}),
        overlay_images: {},
      },
    });

    global.fetch = jest.fn();
    jest.spyOn(global, 'fetch').mockImplementation((url, options = {}) => {
      if (url.includes('/parts/image-assignments') && options.method === 'POST') {
        const payload = JSON.parse(options.body || '{}');
        parts = parts.map((part) => rebuildPartImageMaps(
          part,
          (part.metadata.source_images || []).filter((record) => record.filename !== payload.filename),
        ));
        return Promise.resolve({ ok: true, json: async () => ({ filename: payload.filename, from_part_id: 'part-1', to_part_id: payload.to_part_id }) });
      }
      if (url.includes('/batches')) return Promise.resolve({ ok: true, json: async () => [{ id: 'batch-1', name: 'Batch 1' }] });
      if (url.includes('/parts/') && url.includes('/annotations') && (!options.method || options.method === 'GET')) {
        return Promise.resolve({ ok: true, json: async () => ({ part_id: 'part-1', annotations: [] }) });
      }
      if (url.includes('/parts')) return Promise.resolve({ ok: true, json: async () => parts });
      if (url.includes('/workspace-state')) return Promise.resolve({ ok: true, json: async () => ({ state: { selected_batch_id: 'batch-1', selected_part_id: 'part-1' } }) });
      if (url.includes('/configuration')) return Promise.resolve({ ok: true, json: async () => ({ config: {} }) });
      if (url.includes('/images-page?')) return Promise.resolve({
        ok: true,
        json: async () => ({ items: images, total: images.length, next_cursor: null, has_more: false }),
      });
      return Promise.resolve({ ok: false, status: 404, json: async () => ({}) });
    });

    const { unmount } = render(
      <ImagesToPartsTab projectId="proj-1" parts={parts} images={images} />,
    );

    fireEvent.dragStart(screen.getByRole('button', { name: 'assigned-a.png' }));
    fireEvent.drop(screen.getByTestId('images-to-parts-unassigned-target'));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/projects/proj-1/parts/image-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'assigned-a.png', image_id: 'img-assigned-a', to_part_id: null }),
      });
    });
    await waitFor(() => expect(parts[0].metadata.source_images).toHaveLength(0));
    unmount();

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    expect(await screen.findByText('No mapped images for this part.')).toBeInTheDocument();
    expect(screen.queryByAltText('assigned-a.png view')).not.toBeInTheDocument();
    expect(screen.queryByText('assigned-a.png')).not.toBeInTheDocument();
  });

  const buildRegressionPart = (id, displayName, filename, imageId, batchId = 'batch-1') => ({
    id,
    batch_id: batchId,
    serial_number: id.toUpperCase(),
    display_name: displayName,
    review_state: 'unreviewed',
    metadata: {
      configured_views: ['front'],
      modalities: ['visual'],
      view_images: { front: filename },
      source_images: [
        { filename, image_id: imageId, side: 'front', modality: 'visual', overlay: false },
      ],
      annotations: [],
    },
  });

  test('keeps remaining parts and images visible in inspection after another part is deleted', async () => {
    const remainingPart = buildRegressionPart('part-remaining', 'Remaining Part', 'remaining-part.png', 'img-remaining-part');
    mockWorkbenchFetch({
      user: 'part-delete-regression',
      batches: [{ id: 'batch-1', name: 'Batch 1' }],
      workspaceState: { selected_batch_id: 'batch-1', selected_part_id: 'part-deleted' },
      parts: [remainingPart],
      projectImages: [
        { id: 'img-remaining-part', filename: 'remaining-part.png', metadata: { part_id: 'part-remaining', view_name: 'front' } },
        { id: 'img-deleted-part', filename: 'deleted-part.png', metadata: { part_id: 'part-deleted', view_name: 'front' } },
      ],
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    expect(await screen.findAllByText('Remaining Part')).toHaveLength(2);
    expect(screen.getByText('Parts: 1')).toBeInTheDocument();
    expect(screen.getByAltText('remaining-part.png view')).toHaveAttribute('src', '/api/images/img-remaining-part/content');
    expect(screen.queryByText('Deleted Part')).not.toBeInTheDocument();
    expect(screen.queryByText('deleted-part.png')).not.toBeInTheDocument();
  });

  test('keeps loaded images visible and hides unloaded images in inspection', async () => {
    const part = {
      ...buildRegressionPart('part-with-unload', 'Part With Unload', 'remaining-image.png', 'img-remaining-image'),
      metadata: {
        configured_views: ['front', 'back'],
        modalities: ['visual'],
        view_images: { front: 'remaining-image.png', back: 'unloaded-image.png' },
        source_images: [
          { filename: 'remaining-image.png', image_id: 'img-remaining-image', side: 'front', modality: 'visual', overlay: false },
          { filename: 'unloaded-image.png', image_id: 'img-unloaded-image', side: 'back', modality: 'visual', overlay: false },
        ],
        annotations: [],
      },
    };
    mockWorkbenchFetch({
      user: 'image-unload-regression',
      batches: [{ id: 'batch-1', name: 'Batch 1' }],
      workspaceState: { selected_batch_id: 'batch-1', selected_part_id: 'part-with-unload' },
      parts: [part],
      projectImages: [
        { id: 'img-remaining-image', filename: 'remaining-image.png', metadata: { part_id: 'part-with-unload', view_name: 'front' } },
        { id: 'img-unloaded-image', filename: 'unloaded-image.png', deleted_at: '2026-06-25T12:00:00Z', metadata: { part_id: 'part-with-unload', view_name: 'back' } },
      ],
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    expect(await screen.findAllByText('Part With Unload')).toHaveLength(2);
    expect(screen.getByAltText('remaining-image.png view')).toHaveAttribute('src', '/api/images/img-remaining-image/content');
    expect(screen.queryByAltText('unloaded-image.png view')).not.toBeInTheDocument();
    expect(screen.queryByText('unloaded-image.png')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Part With Unload view toggles')).toHaveTextContent('front');
    expect(screen.getByLabelText('Part With Unload view toggles')).not.toHaveTextContent('back');
  });

  test('renders a legacy part and image whose stored metadata still carries .nsipro fields', async () => {
    const legacyNsipro = { capture: { scanner: 'CT-9', operator: 'alice' } };
    const part = {
      ...buildRegressionPart('part-legacy-nsipro', 'Legacy Nsipro Part', 'legacy.png', 'img-legacy'),
      metadata: {
        configured_views: ['front'],
        modalities: ['visual'],
        view_images: { front: 'legacy.png' },
        nsipro_metadata: legacyNsipro,
        nsipro_payload: { extracted_fields: { operator: 'alice' }, raw: 'operator=alice' },
        nsipro_metadata_sources: [{ key: 'associated_upload_metadata:scan.nsipro:abcd1234', file_type: 'nsipro' }],
        associated_metadata_ref: 'associated_upload_metadata:scan.nsipro:abcd1234',
        associated_metadata: { file_type: 'nsipro', parser: 'nsipro-key-value', nsipro_metadata: legacyNsipro },
        source_images: [{
          filename: 'legacy.png',
          image_id: 'img-legacy',
          side: 'front',
          modality: 'visual',
          overlay: false,
          nsipro_metadata: legacyNsipro,
          nsipro_payload: 'operator=alice',
        }],
        annotations: [],
      },
    };
    mockWorkbenchFetch({
      user: 'legacy-nsipro',
      batches: [{ id: 'batch-1', name: 'Batch 1' }],
      workspaceState: { selected_batch_id: 'batch-1', selected_part_id: 'part-legacy-nsipro' },
      parts: [part],
      projectImages: [{
        id: 'img-legacy',
        filename: 'legacy.png',
        metadata: {
          part_id: 'part-legacy-nsipro',
          view_name: 'front',
          nsipro_metadata: legacyNsipro,
          associated_metadata: { file_type: 'nsipro', parser: 'nsipro-key-value' },
        },
      }],
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    expect(await screen.findAllByText('Legacy Nsipro Part')).toHaveLength(2);
    expect(screen.getByAltText('legacy.png view')).toHaveAttribute('src', '/api/images/img-legacy/content');
    fireEvent.click(screen.getByRole('tab', { name: 'Image Metadata' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Metadata for legacy.png')).toHaveTextContent('view_name');
    });
  });

  test('keeps remaining parts and loaded images visible after part deletion and image unload happen together', async () => {
    const survivor = {
      ...buildRegressionPart('part-survivor', 'Survivor Part', 'survivor-loaded.png', 'img-survivor-loaded'),
      metadata: {
        configured_views: ['front', 'back'],
        modalities: ['visual'],
        view_images: { front: 'survivor-loaded.png', back: 'survivor-unloaded.png' },
        source_images: [
          { filename: 'survivor-loaded.png', image_id: 'img-survivor-loaded', side: 'front', modality: 'visual', overlay: false },
          { filename: 'survivor-unloaded.png', image_id: 'img-survivor-unloaded', side: 'back', modality: 'visual', overlay: false },
        ],
        annotations: [],
      },
    };
    const secondSurvivor = buildRegressionPart('part-second-survivor', 'Second Survivor Part', 'second-survivor.png', 'img-second-survivor');
    mockWorkbenchFetch({
      user: 'combined-delete-unload-regression',
      batches: [{ id: 'batch-1', name: 'Batch 1' }],
      workspaceState: { selected_batch_id: 'batch-1', selected_part_id: 'part-deleted' },
      parts: [survivor, secondSurvivor],
      projectImages: [
        { id: 'img-survivor-loaded', filename: 'survivor-loaded.png', metadata: { part_id: 'part-survivor', view_name: 'front' } },
        { id: 'img-survivor-unloaded', filename: 'survivor-unloaded.png', deleted_at: '2026-06-25T12:00:00Z', metadata: { part_id: 'part-survivor', view_name: 'back' } },
        { id: 'img-second-survivor', filename: 'second-survivor.png', metadata: { part_id: 'part-second-survivor', view_name: 'front' } },
        { id: 'img-deleted-part', filename: 'deleted-combined.png', metadata: { part_id: 'part-deleted', view_name: 'front' } },
      ],
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    expect(await screen.findAllByText('Survivor Part')).toHaveLength(2);
    expect(screen.getByText('Second Survivor Part')).toBeInTheDocument();
    expect(screen.getByText('Parts: 2')).toBeInTheDocument();
    expect(screen.getByAltText('survivor-loaded.png view')).toHaveAttribute('src', '/api/images/img-survivor-loaded/content');
    expect(screen.queryByAltText('survivor-unloaded.png view')).not.toBeInTheDocument();
    expect(screen.queryByText('survivor-unloaded.png')).not.toBeInTheDocument();
    expect(screen.queryByText('Deleted Combined Part')).not.toBeInTheDocument();
    expect(screen.queryByText('deleted-combined.png')).not.toBeInTheDocument();
  });

  afterEach(() => {
    delete global.fetch;
  });

  test.each(projectTypes)('supports progressive PT workflows for %s', async (projectType) => {
    for (const scenario of scenarioByUser) {
      const workspaceTracker = mockWorkbenchFetch(scenario);
      const { unmount } = render(<InspectionWorkbenchPanel projectId="proj-1" projectType={projectType} />);

      await waitFor(() => {
        expect(screen.getByText(`Batches: ${scenario.batches.length}`)).toBeInTheDocument();
      });
      expect(screen.queryByTestId('request-ingest-validation')).not.toBeInTheDocument();
      expect(screen.getByText(`Parts: ${scenario.parts.length}`)).toBeInTheDocument();
      expect(screen.queryByTestId('mpr-panel')).not.toBeInTheDocument();
      expect(screen.queryByTestId('pt3-inspection-layout')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Draw 3D box on MPR slices' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Part Selection' })).not.toBeInTheDocument();
      expect(screen.getByLabelText('Batch')).toBeInTheDocument();
      expect(screen.getByLabelText('Status')).toBeInTheDocument();
      expect(screen.getByLabelText('Filter')).toBeInTheDocument();
      expect(screen.getByLabelText('Sort')).toBeInTheDocument();
      expect(screen.getByTestId('selected-image-panel')).toBeInTheDocument();

      // Inspection-status filter
      fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'pass' } });
      const filteredRows = screen.queryAllByTestId('part-review-state');
      if (filteredRows.length > 0) {
        const expectedPassedRows = scenario.parts.filter((part) => (part.review_state || '').toLowerCase() === 'pass');
        expect(filteredRows.length).toBeLessThanOrEqual(expectedPassedRows.length);
      } else {
        expect(screen.getByText('No parts found for the current filters.')).toBeInTheDocument();
      }

      // Reset filter and test batch filter
      fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'all' } });
      if (scenario.batches.length > 1) {
        fireEvent.change(screen.getByLabelText('Batch'), { target: { value: scenario.batches[0].id } });
        const expectedBatchRows = scenario.parts.filter((part) => part.batch_id === scenario.batches[0].id);
        expect(screen.getAllByTestId('part-review-state').length).toBe(expectedBatchRows.length);
      }

      // Review action updates indicator, and Reset returns the part to unreviewed.
      // Wait for the pass PATCH instead of only the summary text: some seeded
      // scenarios already have one passed part, so `Passed: 1` can be true
      // before the async save finishes and the Reset button is enabled again.
      fireEvent.click(screen.getByRole('button', { name: /^pass$/i }));
      await waitFor(() => {
        expect(global.fetch).toHaveBeenCalledWith(
          expect.stringContaining(`/parts/${scenario.parts[0].id}`),
          expect.objectContaining({
            method: 'PATCH',
            body: JSON.stringify({ review_state: 'pass' }),
          }),
        );
      });
      const expectedPassedAfterPass = scenario.parts.filter(
        (part) => part.id === scenario.parts[0].id || (part.review_state || '').toLowerCase() === 'pass',
      ).length;
      await waitFor(() => {
        expect(screen.getByText(`Passed: ${expectedPassedAfterPass}`)).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: /^reset$/i }));
      await waitFor(() => {
        expect(global.fetch).toHaveBeenCalledWith(
          expect.stringContaining(`/parts/${scenario.parts[0].id}`),
          expect.objectContaining({
            method: 'PATCH',
            body: JSON.stringify({ review_state: 'unreviewed' }),
          }),
        );
      });

      const seedAnnotationType = scenario.parts[0].metadata.annotations[0].defect_class;
      await waitFor(() => {
        expect(screen.getByTestId('annotation-list')).toHaveTextContent(seedAnnotationType);
        expect(screen.getByTestId('annotation-list')).toHaveTextContent('seed-user@example.com');
        expect(screen.getByTestId('annotation-list')).toHaveTextContent(new Date('2026-03-28T11:00:00Z').toLocaleString());
      });
      fireEvent.click(screen.getByRole('button', { name: 'Other' }));
      fireEvent.change(screen.getByLabelText('Annotation defect type'), { target: { value: 'Other' } });
      fireEvent.change(screen.getByPlaceholderText('annotation modality'), { target: { value: 'visual' } });
      fireEvent.change(screen.getByPlaceholderText('annotation comment'), { target: { value: `${scenario.user}-crack` } });
      fireEvent.click(screen.getByRole('button', { name: /save annotation/i }));
      await waitFor(() => {
        expect(global.fetch).toHaveBeenCalledWith(
          expect.stringContaining('/annotations'),
          expect.objectContaining({ method: 'POST' }),
        );
        expect(screen.getByTestId('annotation-list')).toHaveTextContent('Other');
        expect(screen.getByTestId('annotation-list')).toHaveTextContent(`${scenario.user}-crack`);
      });
      fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'all' } });
      fireEvent.change(screen.getByLabelText('Batch'), { target: { value: '' } });
      await waitFor(() => {
        expect(workspaceTracker.getWorkspaceSaves().length).toBeGreaterThan(0);
      });
      const lastWorkspaceSave = workspaceTracker.getWorkspaceSaves().at(-1);
      expect(lastWorkspaceSave?.state).toEqual(expect.objectContaining({
        review_filter: expect.any(String),
        part_filter: expect.any(String),
        sort_mode: expect.any(String),
      }));

      unmount();
    }
  }, 90000);


  test('clears stale batch filter so unbatched selected part images stay visible', async () => {
    mockWorkbenchFetch({
      user: 'unbatched-selection',
      workspaceState: {
        selected_batch_id: 'batch-1',
        selected_part_id: 'part-unbatched',
        inspector: { image_enabled: true, modalities: ['visual'], view_name: 'front' },
      },
      batches: [{ id: 'batch-1', name: 'Batch 1' }],
      parts: [
        {
          id: 'part-unbatched',
          batch_id: null,
          serial_number: 'UNBATCHED-1',
          display_name: 'Unbatched Part',
          review_state: 'unreviewed',
          metadata: {
            configured_views: ['front'],
            modalities: ['visual'],
            source_images: [
              { filename: 'unbatched-front.png', image_id: 'img-unbatched-front', side: 'front', modality: 'visual', overlay: false },
            ],
            annotations: [],
          },
        },
      ],
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByText('Unbatched Part').length).toBeGreaterThan(0));
    expect(screen.getByLabelText('Batch')).toHaveValue('');
    expect(screen.getByText('unbatched-front.png')).toBeInTheDocument();
    expect(screen.getByAltText('unbatched-front.png view')).toBeInTheDocument();
  });

  test('shows filename-decoded image to part mappings in inspection workbench', async () => {
    const decodedScenario = {
      user: 'filename-decoding',
      workspaceState: { selected_part_id: 'part-decoded-1' },
      batches: [],
      parts: [
        {
          id: 'part-decoded-1',
          batch_id: null,
          serial_number: '9',
          display_name: '100 22 7 9',
          review_state: 'unreviewed',
          metadata: {
            design_number: '100',
            lot_number: '22',
            set_number: '7',
            serial_number: '9',
            configured_views: ['left', 'right'],
            modalities: ['thermal', 'visual'],
            view_images: {
              left: 'DWG100_LT22_PN7_SN9_VWleft_MDvisual_false.png',
              right: 'DWG100_LT22_PN7_SN9_VWright_MDthermal_false.png',
            },
            source_images: [
              { filename: 'DWG100_LT22_PN7_SN9_VWleft_MDvisual_false.png', image_id: 'img-left', side: 'left', modality: 'visual', overlay: false },
              { filename: 'DWG100_LT22_PN7_SN9_VWright_MDthermal_false.png', image_id: 'img-right', side: 'right', modality: 'thermal', overlay: false },
            ],
            annotations: [],
          },
        },
      ],
    };

    mockWorkbenchFetch(decodedScenario);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => {
      expect(screen.getAllByText('100 22 7 9').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByRole('button', { name: 'left' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'right' }).length).toBeGreaterThan(0);
    expect(screen.getByTestId('selected-image-panel')).toBeInTheDocument();
  });

  test.each(projectTypes)('does not apply inspector hotkeys for %s', async (projectType) => {
    const scenario = scenarioByUser[1];
    const workspaceTracker = mockWorkbenchFetch(scenario);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType={projectType} />);

    await waitFor(() => {
      expect(screen.getByText(`Batches: ${scenario.batches.length}`)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /^pass$/i })).toBeEnabled();
    // Let any initial workspace/config persistence settle before sampling.
    await act(async () => {});
    const partUpdateCalls = () => global.fetch.mock.calls.filter(([url, options = {}]) => (
      String(url).includes('/parts/') && String(options.method || 'GET').toUpperCase() === 'PATCH'
    ));
    const before = partUpdateCalls().length;
    const reviewSummary = () => [
      screen.queryByText(/Passed: \d+/)?.textContent,
      screen.queryByText(/Rejected: \d+/)?.textContent,
    ];
    const summaryBefore = reviewSummary();

    await act(async () => {
      ['a', 'r', 'h', 'A', 'R', 'H'].forEach((key) => fireEvent.keyDown(document, { key }));
    });

    expect(partUpdateCalls()).toHaveLength(before);
    expect(reviewSummary()).toEqual(summaryBefore);
    expect(screen.queryByTestId('shortcut-help-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('inspector-hotkey-hints')).not.toBeInTheDocument();
    expect(screen.queryByText(/Shortcut help/i)).not.toBeInTheDocument();
    expect(workspaceTracker.getConfigurationSaves().length).toBe(0);
    workspaceTracker.getWorkspaceSaves().forEach((entry) => {
      expect(entry?.state?.inspector || {}).not.toHaveProperty('shortcut_help_visible');
    });
  });

  test('applies configured inspection layout labels, placement, and dimensions', async () => {
    const scenario = scenarioByUser[0];
    mockWorkbenchFetch(scenario);
    window.innerWidth = 1800;
    window.dispatchEvent(new Event('resize'));
    const hierarchy = {
      leftColumn: 'part_summary',
      centerTabs: ['image_metadata', 'view_parts'],
      rightColumn: 'annotations',
      layout: {
        gridTemplateColumns: '300px minmax(620px, 1fr) 380px',
        gapPx: 18,
        minHeightPx: 680,
      },
      regions: {
        part_summary: {
          slot: 'left',
          label: 'Configured Navigator',
          order: 1,
          widthPx: 300,
          minWidthPx: 260,
          maxWidthPx: 360,
          minHeightPx: 500,
        },
        image_metadata: {
          slot: 'center',
          label: 'Configured Metadata',
          tabGroup: 'center',
          order: 1,
          minWidthPx: 540,
        },
        view_parts: {
          slot: 'center',
          label: 'Configured Parts',
          tabGroup: 'center',
          order: 2,
          minWidthPx: 620,
        },
        annotations: {
          slot: 'right',
          label: 'Configured Findings',
          order: 1,
          widthPx: 380,
          minWidthPx: 300,
          maxWidthPx: 460,
        },
      },
    };

    const { unmount } = render(
      <InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" hierarchy={hierarchy} />,
    );

    await waitFor(() => {
      expect(screen.getByText(`Batches: ${scenario.batches.length}`)).toBeInTheDocument();
    });

    const grid = screen.getByTestId('inspection-layout-grid');
    expect(grid).not.toBeEmptyDOMElement();
    await waitFor(() => {
      expect(grid.style.getPropertyValue('--inspection-grid-template-columns')).toBe('220px minmax(0, 1fr) 220px');
    });
    expect(grid.style.getPropertyValue('--inspection-layout-gap')).toBe('18px');
    expect(grid.style.getPropertyValue('--inspection-layout-min-height')).toBe('680px');

    expect(screen.getByRole('tab', { name: 'Configured Navigator' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'View All Images' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Configured Metadata' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Configured Parts' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Inspection' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Configured Findings' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Configured Parts' }));
    expect(screen.getAllByText('Configured Parts').length).toBeGreaterThan(0);

    unmount();
  });

  test('supports drag-resizing side columns and persists widths to project configuration', async () => {
    const scenario = scenarioByUser[0];
    const workspaceTracker = mockWorkbenchFetch(scenario);
    window.innerWidth = 1800;
    window.dispatchEvent(new Event('resize'));

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => {
      expect(screen.getByText(`Batches: ${scenario.batches.length}`)).toBeInTheDocument();
    });

    const leftDivider = screen.getByTestId('inspection-divider-left');
    fireEvent.pointerDown(leftDivider, { clientX: 320 });
    fireEvent.pointerMove(window, { clientX: 360 });
    fireEvent.pointerUp(window, { clientX: 360 });

    await waitFor(() => {
      expect(workspaceTracker.getConfigurationSaves().length).toBeGreaterThan(0);
    });
    const latestSave = workspaceTracker.getConfigurationSaves().at(-1);
    expect(latestSave?.config?.inspection_layout?.column_widths).toEqual(expect.objectContaining({
      left_px: expect.any(Number),
      right_px: expect.any(Number),
    }));
  });

  test('renders the configured inspection layout before any parts are loaded', async () => {
    mockWorkbenchFetch({
      user: 'empty',
      batches: [],
      parts: [],
      workspaceState: {},
    });

    const { unmount } = render(<InspectionWorkbenchPanel projectId="proj-empty" projectType="PT1" />);

    await waitFor(() => {
      expect(screen.getByText('Batches: 0')).toBeInTheDocument();
      expect(screen.getByText('Parts: 0')).toBeInTheDocument();
    });

    expect(screen.getByTestId('inspection-empty-state')).toHaveTextContent('No part selected');
    expect(screen.getByTestId('inspection-layout-grid')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Part Summary' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Image Metadata' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'View All Images' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'View Parts' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Inspection' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Annotations' })).toBeInTheDocument();
    expect(screen.getByTestId('selected-image-panel')).toHaveTextContent(
      'No part selected. Select a part to inspect mapped images.',
    );
    expect(screen.getByTestId('annotation-controls')).toHaveTextContent('For selected part: No part selected');
    expect(screen.getByRole('button', { name: 'Measure on tiles' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Draw box on tiles' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'New Crop on tiles' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Other' })).toBeDisabled();

    unmount();
  });

  test('switches center pane between inspector images and selected image metadata', async () => {
    mockWorkbenchFetch(scenarioByUser[0]);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => {
      expect(screen.getAllByText('Basic Part').length).toBeGreaterThan(0);
    });

    expect(screen.getByAltText('front-basic.png view')).toHaveAttribute('src', '/api/images/part-basic-1-image-1/content');
    fireEvent.click(screen.getByRole('tab', { name: 'Image Metadata' }));
    expect(screen.getByRole('tab', { name: 'Image Metadata' })).toHaveAttribute('aria-selected', 'true');

    await waitFor(() => {
      expect(screen.getByLabelText('Metadata for front-basic.png')).toHaveTextContent('view_name');
    });
    expect(screen.queryByText(/Selected image:/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Metadata for front-basic.png')).toHaveTextContent('front');
    const viewPartsTab = screen.getByRole('tab', { name: 'View Parts' });
    fireEvent.click(viewPartsTab);
    await waitFor(() => expect(viewPartsTab).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByRole('tab', { name: 'Part Summary' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Filter Images' })).not.toBeInTheDocument();
  });

  test('View All Images replaces part summary with aggregate image filters and batch filtering', async () => {
    const scenario = {
      user: 'view-all-images',
      batches: [{ id: 'batch-a', name: 'Batch A' }, { id: 'batch-b', name: 'Batch B' }],
      workspaceState: { selected_part_id: 'part-all-a' },
      parts: [
        {
          id: 'part-all-a',
          batch_id: 'batch-a',
          serial_number: 'SN-ALL-A',
          display_name: 'All Part A',
          review_state: 'unreviewed',
          metadata: {
            source_images: [{ filename: 'all-a-front.png', image_id: 'all-a-front-id', side: 'front', modality: 'visual' }],
          },
        },
        {
          id: 'part-all-b',
          batch_id: 'batch-b',
          serial_number: 'SN-ALL-B',
          display_name: 'All Part B',
          review_state: 'unreviewed',
          metadata: {
            source_images: [{ filename: 'all-b-front.png', image_id: 'all-b-front-id', side: 'front', modality: 'visual' }],
          },
        },
      ],
    };
    mockWorkbenchFetch(scenario);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const viewAllImagesTab = await screen.findByRole('tab', { name: 'View All Images' });
    fireEvent.click(viewAllImagesTab);
    await waitFor(() => expect(viewAllImagesTab).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByRole('tab', { name: 'Filter Images' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Part Summary' })).not.toBeInTheDocument();
    expect(screen.getByText('All Images')).toBeInTheDocument();
    expect(screen.getByText('2 parts • 2 mapped')).toBeInTheDocument();
    expect(screen.getByText('all-a-front.png')).toBeInTheDocument();
    expect(screen.getByText('all-b-front.png')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Batch'), { target: { value: 'batch-b' } });

    await waitFor(() => expect(screen.getByText('1 parts • 1 mapped')).toBeInTheDocument());
    expect(screen.queryByText('all-a-front.png')).not.toBeInTheDocument();
    expect(screen.getByText('all-b-front.png')).toBeInTheDocument();
  });

  // Red team: data saved by the retired 3D (CT) workbench.
  describe('legacy 3D data', () => {
    const legacySegment = {
      id: 'legacy-segment-1',
      annotation_kind: 'vista_segment',
      image_id: null,
      defect_class: 'Legacy CT Pore',
      comment: 'Created with VISTA Segmentation Helpers.',
      modality: 'volume',
      disposition: 'open',
      hidden: false,
      geometry: {
        segment: {
          version: 2,
          axis: 'axial',
          min_slice: 1,
          max_slice: 3,
          image_width: 400,
          image_height: 200,
          volume_dimensions: [400, 200, 8],
          areas: [{ tool: 'rectangle', start: { x: 10, y: 10 }, end: { x: 60, y: 40 }, volumeRuns: [[1, 10, 10, 60]] }],
        },
      },
      bbox: { x: 10, y: 10, width: 50, height: 30 },
    };
    const legacyCube = {
      id: 'legacy-cube-1',
      defect_class: '3D Box',
      image_id: null,
      modality: 'volume',
      geometry: { cube: { axis: 'axial', startSlice: 1, endSlice: 4, x: 1, y: 1, width: 5, height: 5, imageWidth: 10, imageHeight: 10 } },
      bbox: { x: 1, y: 1, width: 5, height: 5 },
    };
    const withLegacyAnnotations = () => {
      const scenario = scenarioByUser[0];
      return {
        ...scenario,
        parts: scenario.parts.map((part, index) => (index === 0
          ? { ...part, metadata: { ...part.metadata, annotations: [...part.metadata.annotations, legacySegment, legacyCube] } }
          : part)),
      };
    };

    test.each(projectTypes)('ignores stored vista_segment annotations in the %s annotation list and overlays', async (projectType) => {
      mockWorkbenchFetch(withLegacyAnnotations());
      render(<InspectionWorkbenchPanel projectId="proj-1" projectType={projectType} />);

      await waitFor(() => expect(screen.getByTestId('annotation-list')).toHaveTextContent('seed-basic'));
      const list = screen.getByTestId('annotation-list');
      expect(list).not.toHaveTextContent('Legacy CT Pore');
      expect(list).not.toHaveTextContent('VISTA segment');
      expect(screen.queryByText(/slices 1-3/)).not.toBeInTheDocument();

      fireEvent.click(screen.getByAltText('front-basic.png view'));
      const fullscreenList = await screen.findByTestId('fullscreen-annotation-list');
      expect(fullscreenList).not.toHaveTextContent('Legacy CT Pore');
      expect(screen.queryByTestId('fullscreen-mpr-slice')).not.toBeInTheDocument();
    });

    test('hydrates a workspace state that still carries legacy mpr settings', async () => {
      const scenario = scenarioByUser[2];
      expect(scenario.workspaceState.mpr).toBeTruthy();
      const tracker = mockWorkbenchFetch({
        ...scenario,
        workspaceState: {
          ...scenario.workspaceState,
          mpr: {
            ...scenario.workspaceState.mpr,
            reconstruction_mode: 'splat',
            ray_march_settings: { style: 'not-a-style' },
            display_window: 'garbage',
            slice_position: { axial: -5, coronal: 'x' },
          },
          panel_layout: { ...scenario.workspaceState.panel_layout, mpr_controls: 'bad' },
        },
      });
      render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

      await waitFor(() => expect(screen.getByText(`Batches: ${scenario.batches.length}`)).toBeInTheDocument());
      expect(screen.getByTestId('selected-image-panel')).toBeInTheDocument();
      expect(screen.queryByTestId('mpr-panel')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('3D view')).not.toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'pass' } });
      await waitFor(() => expect(tracker.getWorkspaceSaves().length).toBeGreaterThan(0));
      tracker.getWorkspaceSaves().forEach(({ state }) => {
        expect(state).not.toHaveProperty('mpr');
        expect(state.panel_layout).not.toHaveProperty('mpr_controls');
      });
    });

    test('ignores a launch filter that targets a retired MPR pane or volume overlays', async () => {
      const scenario = scenarioByUser[1];
      const onInspectionShareStateChange = jest.fn();
      mockWorkbenchFetch(scenario);
      render(
        <InspectionWorkbenchPanel
          projectId="proj-1"
          projectType="PT3"
          launchFilters={{ active_mpr_pane: 'volume', active_overlay_ids: ['segmentation'], active_metadata_tab: 'other' }}
          onInspectionShareStateChange={onInspectionShareStateChange}
        />,
      );

      await waitFor(() => expect(screen.getByText(`Batches: ${scenario.batches.length}`)).toBeInTheDocument());
      await waitFor(() => expect(onInspectionShareStateChange).toHaveBeenCalled());
      onInspectionShareStateChange.mock.calls.forEach(([state]) => {
        expect(state).not.toHaveProperty('activeMprPane');
        expect(state).not.toHaveProperty('activeOverlayIds');
        expect(state).not.toHaveProperty('activeMetadataTab');
      });
      expect(screen.queryByTestId('mpr-panel')).not.toBeInTheDocument();
    });
  });

  test('deletes annotations from the main annotations list', async () => {
    mockWorkbenchFetch(scenarioByUser[0]);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getByTestId('annotation-list')).toHaveTextContent('seed-basic'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete annotation seed-basic' }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/projects/proj-1/parts/part-basic-1/annotations/seed-annotation-basic',
        { method: 'DELETE' },
      );
      expect(screen.getByTestId('annotation-list')).not.toHaveTextContent('seed-basic');
    });
  });

  test('renders Analyze overlay outputs over their source image in the inspection window', async () => {
    mockWorkbenchFetch({
      user: 'analyze-output',
      batches: [{ id: 'batch-output', name: 'Batch Output' }],
      parts: [
        {
          id: 'part-output-1',
          batch_id: 'batch-output',
          serial_number: 'SN-OUTPUT-1',
          display_name: 'Analyze Output Part',
          review_state: 'in_review',
          metadata: {
            source_images: [
              { filename: 'source.png', image_id: 'source-image-1', side: 'front', modality: 'visual', overlay: false },
              {
                filename: 'source_analyze_overlay.png',
                image_id: 'overlay-image-1',
                label: 'Segmentation Overlay :: Watershed From Seeds',
                side: 'front',
                modality: 'analyze-overlay',
                overlay: true,
                analysis_output: true,
                analysis_method_name: 'Watershed From Seeds',
                completed_at: '2026-04-01T09:15:00Z',
                overlay_base_image_id: 'source-image-1',
                overlay_base_filename: 'source.png',
              },
            ],
            analysis_outputs: [
              {
                filename: 'source_analyze_overlay.png',
                image_id: 'overlay-image-1',
                label: 'Segmentation Overlay :: Watershed From Seeds',
                analysis_output: true,
                analysis_method_name: 'Watershed From Seeds',
                completed_at: '2026-04-01T09:15:00Z',
                overlay_base_image_id: 'source-image-1',
              },
            ],
          },
        },
      ],
      workspaceState: {},
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByText('Analyze Output Part').length).toBeGreaterThan(0));
    const viewBoard = document.querySelector('.view-board');
    expect(screen.queryByLabelText('Image categories')).not.toBeInTheDocument();
    const layerControls = screen.getByLabelText('Analyze Output Part layer toggles');
    expect(within(layerControls).getByRole('button', { name: 'SOURCE' })).toHaveAttribute('aria-pressed', 'true');
    const analysisOverlayToggle = within(layerControls).getByRole('button', { name: 'OVERLAY' });
    expect(analysisOverlayToggle).toHaveAttribute('aria-pressed', 'true');
    const restoredComposite = await screen.findByTestId('inspection-overlay-composite');
    expect(restoredComposite).toBeInTheDocument();
    expect(screen.getByLabelText('Inspection tile columns')).toHaveAttribute('max', '1');
    expect(viewBoard.style.getPropertyValue('--inspection-tile-columns')).toBe('1');
    fireEvent.change(screen.getByLabelText('Inspection tile columns'), { target: { value: '1' } });
    expect(viewBoard.style.getPropertyValue('--inspection-tile-columns')).toBe('1');
    expect(screen.getByLabelText('Inspection tile columns value')).toHaveValue(1);
    fireEvent.change(screen.getByLabelText('Inspection tile columns value'), { target: { value: '2' } });
    expect(screen.getByLabelText('Inspection tile columns')).toHaveValue('1');
    expect(viewBoard.style.getPropertyValue('--inspection-tile-columns')).toBe('1');
    expect(screen.getByText('source_analyze_overlay.png')).toBeInTheDocument();
    expect(screen.getByText(`Analysis: Watershed From Seeds • ${new Date('2026-04-01T09:15:00Z').toLocaleString()}`)).toBeInTheDocument();
    expect(within(restoredComposite).getByAltText(/^(?:source\.png|source_analyze_overlay\.png) source$/)).toHaveAttribute('src', '/api/images/source-image-1/content');
    expect(within(restoredComposite).getByAltText(/^(?:source\.png|source_analyze_overlay\.png) overlay$/)).toHaveAttribute('src', '/api/images/overlay-image-1/content');
    fireEvent.click(restoredComposite);
    expect(screen.getByAltText('Watershed From Seeds :: Segmentation Overlay fullscreen')).toBeInTheDocument();
    expect(screen.getByAltText('Watershed From Seeds :: Segmentation Overlay source fullscreen')).toHaveAttribute('src', '/api/images/source-image-1/content');
    fireEvent.click(screen.getByLabelText('Close fullscreen image'));

    fireEvent.click(screen.getByRole('button', { name: 'Delete overlay Watershed From Seeds :: Segmentation Overlay' }));
    await waitFor(() => {
      expect(screen.queryByText('Watershed From Seeds :: Segmentation Overlay')).not.toBeInTheDocument();
    });
    expect(global.fetch).toHaveBeenCalledWith('/api/projects/proj-1/analyze/overlays/overlay-image-1', { method: 'DELETE' });
  });

  test('labels assigned external overlay tiles with their overlay filename', async () => {
    mockWorkbenchFetch({
      user: 'external-overlay-subtext',
      batches: [{ id: 'batch-external-overlay', name: 'Batch External Overlay' }],
      parts: [
        {
          id: 'part-external-overlay-1',
          batch_id: 'batch-external-overlay',
          serial_number: 'SN-EXTERNAL-OVERLAY-1',
          display_name: 'External Overlay Part',
          review_state: 'in_review',
          metadata: {
            configured_views: ['front'],
            modalities: ['visual'],
            view_images: { front: 'external-overlay-front.png' },
            source_images: [
              { filename: 'external-overlay-front.png', image_id: 'external-overlay-source', side: 'front', modality: 'visual', overlay: false },
              {
                filename: 'external-mask.png',
                image_id: 'external-mask-image',
                side: 'front',
                modality: 'overlay',
                overlay: true,
                overlay_base_image_id: 'external-overlay-source',
                overlay_base_filename: 'external-overlay-front.png',
              },
            ],
          },
        },
      ],
      workspaceState: { inspector: { image_enabled: true, modalities: ['visual'], view_name: 'front' } },
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getByText('external-mask.png')).toBeInTheDocument());
    expect(screen.getByText('Overlay: external-mask.png')).toBeInTheDocument();
  });

  test('limits inspection tile columns to the configured project maximum', async () => {
    const scenario = makeImageOrderScenario();
    scenario.parts[0].metadata.source_images = Array.from({ length: 10 }, (_, index) => ({
      image_ref: `image-${index}.png`,
      image_id: `image-${index}`,
      label: `Image ${index}`,
      view: `view-${index}`,
      modality: 'visual',
    }));
    scenario.projectImages = scenario.parts[0].metadata.source_images.map((sourceImage) => ({
      id: sourceImage.image_id,
      filename: sourceImage.image_ref,
      metadata: { view: sourceImage.view, modality: 'visual' },
    }));
    mockWorkbenchFetch({
      ...scenario,
      projectConfiguration: {
        display_settings: {
          inspection_tile_max_columns: 4,
        },
      },
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getByLabelText('Inspection tile columns')).toHaveAttribute('max', '4'));
    const viewBoard = document.querySelector('.view-board');
    expect(viewBoard.style.getPropertyValue('--inspection-tile-columns')).toBe('3');
    fireEvent.change(screen.getByLabelText('Inspection tile columns value'), { target: { value: '10' } });
    expect(screen.getByLabelText('Inspection tile columns')).toHaveValue('4');
    expect(viewBoard.style.getPropertyValue('--inspection-tile-columns')).toBe('4');
    // Let the image class list (loaded once tiles exist) settle inside act.
    await waitFor(() => expect(global.fetch.mock.calls.some(([url]) => /\/projects\/proj-1\/classes$/.test(String(url)))).toBe(true));
    await act(async () => {});
  });


  test('keeps black-hat Analyze overlays attached to a single inspection tile when switching parts', async () => {
    mockWorkbenchFetch({
      user: 'black-hat-output',
      batches: [{ id: 'batch-blackhat', name: 'Batch Black Hat' }],
      parts: [
        {
          id: 'part-blackhat-1',
          batch_id: 'batch-blackhat',
          serial_number: 'SN-BLACKHAT-1',
          display_name: 'Black Hat Overlay Part',
          review_state: 'in_review',
          metadata: {
            configured_views: ['front'],
            modalities: ['visual'],
            view_images: { front: 'blackhat-source.png' },
            source_images: [
              { filename: 'blackhat-source.png', image_id: 'blackhat-source-image', side: 'front', modality: 'visual', overlay: false },
            ],
            analysis_outputs: [
              {
                filename: 'blackhat-source_blackhat_overlay.png',
                image_id: 'blackhat-overlay-image',
                label: 'Black-Hat Analysis :: Morphology Overlay',
                overlay: true,
                analysis_output: true,
                side: 'front',
                modality: 'analyze-overlay',
                overlay_base_image_id: 'blackhat-source-image',
                overlay_base_filename: 'blackhat-source.png',
              },
            ],
          },
        },
        {
          id: 'part-normal-2',
          batch_id: 'batch-blackhat',
          serial_number: 'SN-NORMAL-2',
          display_name: 'Normal Part',
          review_state: 'unreviewed',
          metadata: {
            configured_views: ['front'],
            modalities: ['visual'],
            view_images: { front: 'normal-source.png' },
            source_images: [
              { filename: 'normal-source.png', image_id: 'normal-source-image', side: 'front', modality: 'visual', overlay: false },
            ],
          },
        },
      ],
      workspaceState: { selected_batch_id: 'batch-blackhat', selected_part_id: 'part-blackhat-1' },
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByText('Black Hat Overlay Part').length).toBeGreaterThan(0));
    const viewBoard = document.querySelector('.view-board');
    const blackHatLayerControls = screen.getByLabelText('Black Hat Overlay Part layer toggles');
    const blackHatOverlayToggle = within(blackHatLayerControls).getByRole('button', { name: 'OVERLAY' });
    expect(blackHatOverlayToggle).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(within(viewBoard).getAllByTestId('inspection-overlay-composite')).toHaveLength(1));
    expect(within(viewBoard).queryByAltText(/^(?:blackhat-source\.png|blackhat-source_blackhat_overlay\.png|normal-source\.png) view$/)).not.toBeInTheDocument();
    expect(within(viewBoard).getAllByAltText(/^(?:blackhat-source\.png|blackhat-source_blackhat_overlay\.png|normal-source\.png) source$/)).toHaveLength(1);
    expect(within(viewBoard).getAllByAltText(/^(?:blackhat-source\.png|blackhat-source_blackhat_overlay\.png|normal-source\.png) overlay$/)).toHaveLength(1);
    expect(viewBoard.querySelectorAll('.view-cell')).toHaveLength(1);

    fireEvent.click(screen.getByText('Normal Part'));
    await waitFor(() => expect(within(viewBoard).getByAltText(/^(?:blackhat-source\.png|blackhat-source_blackhat_overlay\.png|normal-source\.png) view$/)).toHaveAttribute('src', '/api/images/normal-source-image/content'));
    expect(within(viewBoard).queryByTestId('inspection-overlay-composite')).not.toBeInTheDocument();
    expect(viewBoard.querySelectorAll('.view-cell')).toHaveLength(1);

    fireEvent.click(screen.getByText('Black Hat Overlay Part'));
    await waitFor(() => expect(within(viewBoard).getByText('blackhat-source_blackhat_overlay.png')).toBeInTheDocument());
    expect(within(viewBoard).getAllByTestId('inspection-overlay-composite')).toHaveLength(1);
    expect(within(viewBoard).queryByAltText(/^(?:blackhat-source\.png|blackhat-source_blackhat_overlay\.png|normal-source\.png) view$/)).not.toBeInTheDocument();
    expect(viewBoard.querySelectorAll('.view-cell')).toHaveLength(1);

    const blackHatFrontToggle = screen.getByLabelText('Black Hat Overlay Part view toggles').querySelector('button');
    fireEvent.click(blackHatFrontToggle);
    fireEvent.click(screen.getByText('Normal Part'));
    fireEvent.click(screen.getByText('Black Hat Overlay Part'));
    await waitFor(() => expect(within(viewBoard).getByText('blackhat-source_blackhat_overlay.png')).toBeInTheDocument());
    const filteredViewBoard = document.querySelector('.view-board');
    expect(within(filteredViewBoard).getAllByTestId('inspection-overlay-composite')).toHaveLength(1);
    expect(within(filteredViewBoard).queryByAltText(/^(?:blackhat-source\.png|blackhat-source_blackhat_overlay\.png|normal-source\.png) view$/)).not.toBeInTheDocument();
    expect(filteredViewBoard.querySelectorAll('.view-cell')).toHaveLength(1);
  });

  test('shows measurement instructions and persists geometry calibration payload when creating a line', async () => {
    mockWorkbenchFetch(scenarioByUser[0]);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    fireEvent.click(screen.getByAltText('front-basic.png view'));
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));
    expect(screen.getByRole('button', { name: 'Done Measuring' })).toHaveClass('active');
    expect(document.querySelector('.inspection-fullscreen-stage .workbench-notice')).not.toBeInTheDocument();

    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    expect(fullscreenImage.tagName).toBe('IMG');
    expect(fullscreenImage).toHaveAttribute('src', '/api/images/part-basic-1-image-1/content');
    expect(screen.queryByTestId('fullscreen-mpr-slice')).not.toBeInTheDocument();
    Object.defineProperty(fullscreenImage, 'width', { configurable: true, value: 1000 });
    Object.defineProperty(fullscreenImage, 'height', { configurable: true, value: 500 });
    fullscreenImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500, right: 1000, bottom: 500 });
    dragFullscreenMouse(fullscreenImage, { clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    expect(global.fetch.mock.calls.some((call) => call[0].includes('/annotations') && call[1]?.method === 'POST')).toBe(false);

    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 1000 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 500 });
	    fireEvent.mouseDown(fullscreenImage, { clientX: 100, clientY: 100, button: 0 });
	    fireEvent.mouseMove(fullscreenImage, { clientX: 200, clientY: 100 });
	    await waitFor(() => expect(screen.getByLabelText('fullscreen measurement overlay')).toHaveTextContent('5.00 mm'));
	    fireEvent.mouseMove(fullscreenImage, { clientX: 300, clientY: 200 });
	    fireEvent.mouseUp(fullscreenImage, { clientX: 300, clientY: 200, button: 0 });
	    fireEvent.click(fullscreenImage, { clientX: 300, clientY: 200 });

    await waitFor(() => {
      const postCall = global.fetch.mock.calls.find((call) => call[0].includes('/annotations') && call[1]?.method === 'POST');
      expect(postCall).toBeDefined();
      const body = JSON.parse(postCall[1].body);
      expect(body.image_id).toBe('part-basic-1-image-1');
      expect(body.geometry.line).toEqual(expect.objectContaining({ imageWidth: 1000, imageHeight: 500 }));
      expect(body.measurements.length_px).toBeDefined();
      expect(body.measurements.length_mm).toBeCloseTo(11.18, 2);
    });
    await waitFor(() => expect(screen.getByLabelText('fullscreen measurement overlay')).toHaveTextContent('11.18 mm'));
  });

  test('creates exactly one measurement per drag in the fullscreen and tile views', async () => {
    const linePosts = () => global.fetch.mock.calls.filter((call) => {
      if (!call[0].includes('/annotations') || call[1]?.method !== 'POST') return false;
      return Boolean(JSON.parse(call[1].body).geometry?.line);
    });
    mockWorkbenchFetch(scenarioByUser[0]);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    const tileImage = await screen.findByAltText('front-basic.png view');
    Object.defineProperty(tileImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(tileImage, 'naturalHeight', { configurable: true, value: 200 });
    tileImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });

    // Click-click on a tile no longer places a line.
    fireEvent.click(screen.getByRole('button', { name: 'Measure on tiles' }));
    expect(screen.getByText(/Click and drag on a tile to draw a measurement line/i)).toBeInTheDocument();
    fireEvent.click(tileImage, { clientX: 40, clientY: 20 });
    fireEvent.click(tileImage, { clientX: 140, clientY: 70 });
    expect(linePosts()).toHaveLength(0);

    dragTilePointer(tileImage, { clientX: 40, clientY: 20 }, { clientX: 140, clientY: 70 });
    await waitFor(() => expect(linePosts()).toHaveLength(1));

    // Measure stays selected after the line; turn it off to open the single image view.
    fireEvent.click(screen.getByRole('button', { name: 'Measure on tiles' }));
    fireEvent.click(tileImage);
    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 1000 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 500 });
    fullscreenImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500, right: 1000, bottom: 500 });
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));
    dragFullscreenMouse(fullscreenImage, { clientX: 100, clientY: 100 }, { clientX: 300, clientY: 200 });
    await waitFor(() => expect(linePosts()).toHaveLength(2));
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(linePosts()).toHaveLength(2);
  });

  test('draws measurement lines and bounding boxes directly on image tiles', async () => {
    mockWorkbenchFetch(scenarioByUser[0]);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());

    const tileImage = screen.getByAltText('front-basic.png view');
    Object.defineProperty(tileImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(tileImage, 'naturalHeight', { configurable: true, value: 200 });
    tileImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });

	    fireEvent.click(screen.getByRole('button', { name: 'Measure on tiles' }));
	    fireCoordinatePointerEvent(tileImage, 'pointerdown', { clientX: 40, clientY: 20, button: 0, pointerId: 1 });
	    fireCoordinatePointerEvent(tileImage, 'pointermove', { clientX: 100, clientY: 60, pointerId: 1 });
	    await waitFor(() => expect(screen.getByLabelText('tile measurement overlay')).toHaveTextContent('3.61 mm'));
	    fireCoordinatePointerEvent(tileImage, 'pointermove', { clientX: 140, clientY: 70, pointerId: 1 });
	    fireCoordinatePointerEvent(tileImage, 'pointerup', { clientX: 140, clientY: 70, button: 0, pointerId: 1 });
	    fireEvent.click(tileImage, { clientX: 140, clientY: 70 });

    await waitFor(() => {
      const postCall = global.fetch.mock.calls.find((call) => {
        if (!call[0].includes('/annotations') || call[1]?.method !== 'POST') return false;
        const body = JSON.parse(call[1].body);
        return body.geometry?.line;
      });
      expect(postCall).toBeDefined();
      const body = JSON.parse(postCall[1].body);
      expect(body.image_id).toBe('part-basic-1-image-1');
      expect(body.geometry.line).toEqual(expect.objectContaining({
        x1: 40,
        y1: 20,
        x2: 140,
        y2: 70,
        imageWidth: 400,
        imageHeight: 200,
      }));
    });
	    await waitFor(() => expect(screen.getByLabelText('tile measurement overlay')).toHaveTextContent('5.59 mm'));
	    expect(screen.getByRole('button', { name: 'Measure on tiles' })).toHaveClass('active');

	    fireEvent.click(screen.getByRole('button', { name: 'Draw box on tiles' }));
	    expect(screen.getByRole('button', { name: 'Measure on tiles' })).not.toHaveClass('active');
	    fireCoordinatePointerEvent(tileImage, 'pointerdown', { clientX: 50, clientY: 30, button: 0, pointerId: 2 });
	    fireCoordinatePointerEvent(tileImage, 'pointermove', { clientX: 170, clientY: 90, pointerId: 2 });
	    await waitFor(() => expect(screen.getByLabelText('tile measurement overlay')).toHaveTextContent('Width 6.00 mm'));
	    fireCoordinatePointerEvent(tileImage, 'pointerup', { clientX: 210, clientY: 130, button: 0, pointerId: 2 });

	    await waitFor(() => {
      const postCall = global.fetch.mock.calls.find((call) => {
        if (!call[0].includes('/annotations') || call[1]?.method !== 'POST') return false;
        const body = JSON.parse(call[1].body);
        return body.geometry?.box;
      });
      expect(postCall).toBeDefined();
      const body = JSON.parse(postCall[1].body);
      expect(body.image_id).toBe('part-basic-1-image-1');
      expect(body.bbox).toEqual(expect.objectContaining({ x: 50, y: 30, width: 160, height: 100 }));
      expect(body.measurements).toEqual(expect.objectContaining({
        width_px: 160,
        height_px: 100,
        width_mm: 8,
        height_mm: 5,
      }));
	    });
	    await waitFor(() => expect(screen.getByLabelText('tile measurement overlay')).toHaveTextContent('Width 8.00 mm'));
	    expect(screen.getByLabelText('tile measurement overlay')).toHaveTextContent('Height 5.00 mm');
	    expect(screen.getByRole('button', { name: 'Draw box on tiles' })).toHaveClass('active');
	  });

  test('anchors source tile annotations to the rendered image bounds', async () => {
    mockWorkbenchFetch(scenarioByUser[0]);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());

    const tileImage = screen.getByAltText('front-basic.png view');
    const tileSurface = tileImage.closest('.inspection-image-annotation-surface');
    expect(tileSurface).toBeInTheDocument();
    expect(tileSurface).toContainElement(screen.getByLabelText('tile measurement overlay'));
    Object.defineProperty(tileImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(tileImage, 'naturalHeight', { configurable: true, value: 200 });
    tileImage.getBoundingClientRect = () => ({ left: 50, top: 25, width: 400, height: 200, right: 450, bottom: 225 });
    tileSurface.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 300, right: 500, bottom: 300 });

    fireEvent.click(screen.getByRole('button', { name: 'Measure on tiles' }));
    dragTilePointer(tileSurface, { clientX: 90, clientY: 45 }, { clientX: 190, clientY: 95 });

    await waitFor(() => {
      const postCall = global.fetch.mock.calls.find((call) => {
        if (!call[0].includes('/annotations') || call[1]?.method !== 'POST') return false;
        const body = JSON.parse(call[1].body);
        return body.geometry?.line;
      });
      expect(postCall).toBeDefined();
      const body = JSON.parse(postCall[1].body);
      expect(body.geometry.line).toEqual(expect.objectContaining({
        x1: 40,
        y1: 20,
        x2: 140,
        y2: 70,
        imageWidth: 400,
        imageHeight: 200,
      }));
    });
  });

  test('assigns whole-image classes per image from the right-column Classes tab and the single image view', async () => {
    mockWorkbenchFetch(makeImageOrderScenario());
    const baseFetch = global.fetch;
    const classes = [
      { id: 'cls-por', name: 'Porosity', description: 'Gas pockets' },
      { id: 'cls-crk', name: 'Crack', description: null },
    ];
    const classifications = [
      { id: 'r-1', image_id: 'order-back-id', class_id: 'cls-crk', created_by_id: 'u1' },
    ];
    let seq = 0;
    const json = (payload, status = 200) => Promise.resolve({
      ok: status < 400, status, json: async () => payload, clone() { return this; },
    });
    global.fetch = jest.fn((url, options = {}) => {
      const method = options.method || 'GET';
      if (/\/api\/projects\/proj-1\/classes$/.test(url) && method === 'GET') return json(classes);
      if (url.endsWith('/api/projects/proj-1/classifications:query')) {
        const ids = JSON.parse(options.body).image_ids;
        return json(classifications.filter((entry) => ids.includes(entry.image_id)));
      }
      const create = url.match(/\/api\/images\/([^/]+)\/classifications$/);
      if (create && method === 'POST') {
        const body = JSON.parse(options.body);
        seq += 1;
        const created = { id: `new-${seq}`, image_id: body.image_id, class_id: body.class_id, created_by_id: 'u1' };
        classifications.push(created);
        return json(created, 201);
      }
      const remove = url.match(/\/api\/classifications\/([^/]+)$/);
      if (remove && method === 'DELETE') {
        const index = classifications.findIndex((entry) => entry.id === remove[1]);
        if (index >= 0) classifications.splice(index, 1);
        return Promise.resolve({ ok: true, status: 204, json: async () => null, clone() { return this; } });
      }
      return baseFetch(url, options);
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('order-front.png view')).toBeInTheDocument());
    const rightTabset = screen.getByTestId('inspection-right-tabset');
    const rightTabBar = within(rightTabset).getAllByRole('tablist')[0];
    expect(within(rightTabBar).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Annotations', 'NCR', 'Classes']);

    // Tiles show no class indicators; classes live in the Classes tab.
    expect(screen.queryByRole('list', { name: /Image classes applied to/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit image classes/ })).not.toBeInTheDocument();
    // One batched query covers every image in view.
    await waitFor(() => expect(global.fetch.mock.calls.some(([url]) => String(url).includes('classifications:query'))).toBe(true));
    const queryCalls = global.fetch.mock.calls.filter(([url]) => String(url).includes('classifications:query'));
    expect(queryCalls).toHaveLength(1);
    expect(JSON.parse(queryCalls[0][1].body).image_ids).toEqual(expect.arrayContaining(['order-front-id', 'order-back-id']));

    fireEvent.click(within(rightTabBar).getByRole('tab', { name: 'Classes' }));
    const pane = await within(rightTabset).findByRole('region', { name: 'Image classes' });
    // Every image in view is listed once with its classes.
    const list = within(pane).getByTestId('image-classes-image-list');
    await waitFor(() => expect(within(list).getByRole('button', { name: /order-back.*classes: Crack/ })).toBeInTheDocument());
    expect(within(list).getByRole('button', { name: /order-front.*no classes/ })).toBeInTheDocument();
    expect(within(pane).getByText('1 of 3 labelled')).toBeInTheDocument();
    // No per-class count bubbles in the Images section.
    expect(within(pane).queryByRole('list', { name: 'Images per class' })).not.toBeInTheDocument();

    // The selected tile's image is edited in the top card; pick the front image.
    fireEvent.click(within(list).getByRole('button', { name: /Select order-front/ }));
    let card = within(pane).getByTestId('image-classes-selected');
    expect(card).toHaveAccessibleName(/order-front\.png/);
    expect(within(card).getByText('Gas pockets')).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('checkbox', { name: /^Porosity image class for order-front/ }));
    await waitFor(() => expect(within(card).getByRole('checkbox', { name: /^Porosity/ })).toBeChecked());
    fireEvent.click(within(card).getByRole('checkbox', { name: /^Crack image class for order-front/ }));
    await waitFor(() => expect(within(card).getByText('2 of 2 classes applied')).toBeInTheDocument());
    const createCall = global.fetch.mock.calls.find(([url, o = {}]) => String(url).endsWith('/api/images/order-front-id/classifications') && o.method === 'POST');
    expect(JSON.parse(createCall[1].body)).toEqual({ image_id: 'order-front-id', class_id: 'cls-por' });
    // The list follows and the selected tile is highlighted.
    expect(within(list).getByRole('button', { name: /order-front.*classes: Porosity, Crack/ })).toBeInTheDocument();
    expect(within(pane).getByText('2 of 3 labelled')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: /Image classes applied to/ })).not.toBeInTheDocument();
    expect(document.querySelector('.view-cell.selected')).toHaveTextContent('order-front.png');

    // Classes are per image: stepping to the next image shows its own state.
    fireEvent.click(within(card).getByRole('button', { name: 'Next image' }));
    card = within(pane).getByTestId('image-classes-selected');
    expect(card).not.toHaveAccessibleName(/order-front/);
    expect(within(card).getByText(/of 2 classes applied/)).toBeInTheDocument();

    // Filter the list to unlabelled images.
    fireEvent.click(within(pane).getByRole('tab', { name: 'Unlabelled' }));
    expect(within(list).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      expect.stringMatching(/order-overlay.*no classes/),
    ]);

    // Single image view shares the same state and can remove a class.
    fireEvent.click(screen.getByAltText('order-front.png view'));
    const panel = await screen.findByTestId('fullscreen-image-classes');
    expect(within(panel).getByLabelText('2 applied')).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('checkbox', { name: /^Porosity/ }));
    await waitFor(() => expect(within(panel).getByRole('checkbox', { name: /^Porosity/ })).not.toBeChecked());
    expect(screen.getByLabelText('Close fullscreen image')).toBeInTheDocument();
    expect(global.fetch.mock.calls.some(([url, o = {}]) => String(url).endsWith('/api/classifications/new-1') && o.method === 'DELETE')).toBe(true);
    fireEvent.click(screen.getByLabelText('Close fullscreen image'));
    // The Classes tab reflects the removal made in the single image view.
    fireEvent.click(within(pane).getByRole('tab', { name: 'All' }));
    await waitFor(() => expect(within(list).getByRole('button', { name: /order-front.*classes: Crack$/ })).toBeInTheDocument());
  });

  test('ignores legacy ui_sections that tried to hide NCRs, image classes, and part summary rows', async () => {
    mockWorkbenchFetch({
      ...makeImageOrderScenario(),
      projectConfiguration: {
        ui_sections: {
          'inspection.ncrs': false,
          'inspection.image_classes': false,
          'inspection.part_summary.views_row': false,
          'inspection.part_summary.modalities_row': false,
          'inspection.part_summary.layers_row': false,
        },
      },
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('order-front.png view')).toBeInTheDocument());
    const rightTabBar = within(screen.getByTestId('inspection-right-tabset')).getAllByRole('tablist')[0];
    await waitFor(() => {
      expect(within(rightTabBar).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Annotations', 'NCR', 'Classes']);
    });
    expect(screen.getByLabelText('Image Order Part view toggles')).toBeInTheDocument();
    expect(screen.getByLabelText('Image Order Part modality toggles')).toBeInTheDocument();
    expect(screen.getByLabelText('Image Order Part layer toggles')).toBeInTheDocument();
    await waitFor(() => {
      expect(global.fetch.mock.calls.some(([url]) => /\/classes$/.test(String(url)))).toBe(true);
    });
  });

  test('resets fullscreen zoom and closes the fullscreen image from the backdrop only', async () => {
    mockWorkbenchFetch(scenarioByUser[0]);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    fireEvent.click(screen.getByAltText('front-basic.png view'));

    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 500 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 250 });
    fullscreenImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 250, right: 500, bottom: 250 });
    fireEvent.wheel(fullscreenImage, { deltaY: -80, clientX: 250, clientY: 125 });
    const zoomLayer = document.querySelector('.inspection-fullscreen-image-zoom-layer');
    expect(zoomLayer.style.transform).toBe('translate(0px, 0px) scale(1.15)');
    fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }));
    expect(zoomLayer.style.transform).toBe('translate(0px, 0px) scale(1)');
    expect(screen.getByTestId('fullscreen-annotation-list')).toBeInTheDocument();

    fireEvent.click(document.querySelector('.inspection-fullscreen-modal-content'));
    expect(screen.getByLabelText('Close fullscreen image')).toBeInTheDocument();
    fireEvent.click(document.querySelector('.inspection-fullscreen-modal'));
    expect(screen.queryByLabelText('Close fullscreen image')).not.toBeInTheDocument();
  });

  test('measures in pixels in fullscreen without calibration and shows the banner', async () => {
    mockWorkbenchFetch({ ...scenarioByUser[0], calibration: null });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    expect(screen.getByRole('status', { name: 'No calibration for front-basic.png' }))
      .toHaveTextContent('No calibration — measurements shown in px');
    fireEvent.click(screen.getByAltText('front-basic.png view'));
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));

    expect(screen.queryByRole('dialog', { name: 'Measurement calibration required' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set Calibration' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done Measuring' })).toHaveClass('active');
    expect(document.querySelector('.inspection-calibration-banner--fullscreen'))
      .toHaveTextContent('No calibration — measurements shown in px');

    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    Object.defineProperty(fullscreenImage, 'width', { configurable: true, value: 1000 });
    Object.defineProperty(fullscreenImage, 'height', { configurable: true, value: 500 });
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 1000 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 500 });
    fullscreenImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500, right: 1000, bottom: 500 });
    dragFullscreenMouse(fullscreenImage, { clientX: 100, clientY: 100 }, { clientX: 400, clientY: 500 });

    await waitFor(() => {
      const postCall = global.fetch.mock.calls.find((call) => call[0].includes('/annotations') && call[1]?.method === 'POST');
      expect(postCall).toBeDefined();
      const body = JSON.parse(postCall[1].body);
      expect(body.measurements).toEqual({ length_px: 500 });
    });
    await waitFor(() => expect(screen.getByLabelText('fullscreen measurement overlay')).toHaveTextContent('500.0 px'));
    expect(screen.getByRole('button', { name: 'Done Measuring' })).toHaveClass('active');
  });

  test('draws tile boxes in pixels without calibration', async () => {
    mockWorkbenchFetch({ ...scenarioByUser[0], calibration: null });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());

    const tileImage = screen.getByAltText('front-basic.png view');
    Object.defineProperty(tileImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(tileImage, 'naturalHeight', { configurable: true, value: 200 });
    tileImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });

    fireEvent.click(screen.getByRole('button', { name: 'Draw box on tiles' }));
    fireCoordinatePointerEvent(tileImage, 'pointerdown', { clientX: 50, clientY: 30, button: 0, pointerId: 3 });
    fireCoordinatePointerEvent(tileImage, 'pointermove', { clientX: 170, clientY: 90, pointerId: 3 });
    fireCoordinatePointerEvent(tileImage, 'pointerup', { clientX: 210, clientY: 130, button: 0, pointerId: 3 });

    await waitFor(() => {
      const postCall = global.fetch.mock.calls.find((call) => {
        if (!call[0].includes('/annotations') || call[1]?.method !== 'POST') return false;
        return Boolean(JSON.parse(call[1].body).geometry?.box);
      });
      expect(postCall).toBeDefined();
      expect(JSON.parse(postCall[1].body).measurements).toEqual({ width_px: 160, height_px: 100 });
    });
    expect(screen.queryByRole('dialog', { name: 'Measurement calibration required' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('tile measurement overlay')).toHaveTextContent('Width 160.0 px'));
  });

  test('hides the missing-calibration banner when the project disables it', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      calibration: null,
      projectConfiguration: { calibration_settings: { suppress_missing_calibration_warning: true } },
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    expect(screen.queryByTestId('calibration-notice-banner')).not.toBeInTheDocument();
    fireEvent.click(screen.getByAltText('front-basic.png view'));
    expect(screen.queryByTestId('calibration-notice-banner')).not.toBeInTheDocument();
  });

  test('uses the advanced calibration matching image metadata', async () => {
    const rule = (id, value, pixelsPerMm) => ({
      id, metadata_key: 'View_Name', metadata_value: value, pixels_per_mm: pixelsPerMm, pixels_per_inch: pixelsPerMm * 25.4, unit: 'mm',
    });
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      calibration: { rules: [rule('front-rule', ' FRONT ', 40), rule('back-rule', 'back', 4)] },
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    expect(screen.queryByTestId('calibration-notice-banner')).not.toBeInTheDocument();

    const tileImage = screen.getByAltText('front-basic.png view');
    Object.defineProperty(tileImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(tileImage, 'naturalHeight', { configurable: true, value: 200 });
    tileImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });
    fireEvent.click(screen.getByRole('button', { name: 'Draw box on tiles' }));
    fireCoordinatePointerEvent(tileImage, 'pointerdown', { clientX: 50, clientY: 30, button: 0, pointerId: 4 });
    fireCoordinatePointerEvent(tileImage, 'pointermove', { clientX: 170, clientY: 90, pointerId: 4 });
    fireCoordinatePointerEvent(tileImage, 'pointerup', { clientX: 210, clientY: 130, button: 0, pointerId: 4 });

    await waitFor(() => {
      const postCall = global.fetch.mock.calls.find((call) => {
        if (!call[0].includes('/annotations') || call[1]?.method !== 'POST') return false;
        return Boolean(JSON.parse(call[1].body).geometry?.box);
      });
      expect(postCall).toBeDefined();
      expect(JSON.parse(postCall[1].body).measurements).toEqual({
        width_px: 160, height_px: 100, width_mm: 4, height_mm: 2.5,
      });
    });
  });

  test('shows a conflict banner and measures in pixels when an image matches two calibrations', async () => {
    const rule = (id, key, value) => ({
      id, metadata_key: key, metadata_value: value, pixels_per_mm: 10, pixels_per_inch: 254, unit: 'mm',
    });
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      projectConfiguration: {
        calibration: {
          ...defaultCalibration,
          rules: [rule('a', 'view_name', 'front'), rule('b', 'serial_number', 'SN-BASIC-0001')],
        },
      },
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    expect(screen.getByRole('status', { name: 'Calibration conflict for front-basic.png' }))
      .toHaveTextContent('Calibration conflict — measurements shown in px');

    const tileImage = screen.getByAltText('front-basic.png view');
    Object.defineProperty(tileImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(tileImage, 'naturalHeight', { configurable: true, value: 200 });
    tileImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });
    fireEvent.click(screen.getByRole('button', { name: 'Draw box on tiles' }));
    fireCoordinatePointerEvent(tileImage, 'pointerdown', { clientX: 50, clientY: 30, button: 0, pointerId: 5 });
    fireCoordinatePointerEvent(tileImage, 'pointermove', { clientX: 170, clientY: 90, pointerId: 5 });
    fireCoordinatePointerEvent(tileImage, 'pointerup', { clientX: 210, clientY: 130, button: 0, pointerId: 5 });
    await waitFor(() => {
      const postCall = global.fetch.mock.calls.find((call) => {
        if (!call[0].includes('/annotations') || call[1]?.method !== 'POST') return false;
        return Boolean(JSON.parse(call[1].body).geometry?.box);
      });
      expect(postCall).toBeDefined();
      expect(JSON.parse(postCall[1].body).measurements).toEqual({ width_px: 160, height_px: 100 });
    });
  });

  test('the disabled-warning setting hides conflict and missing-calibration banners in tiles and fullscreen', async () => {
    const rule = (id, key, value) => ({
      id, metadata_key: key, metadata_value: value, pixels_per_mm: 10, pixels_per_inch: 254, unit: 'mm',
    });
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      calibration: null,
      projectConfiguration: {
        calibration_settings: { suppress_missing_calibration_warning: true },
        calibration: { rules: [rule('a', 'view_name', 'front'), rule('b', 'serial_number', 'SN-BASIC-0001')] },
      },
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    expect(screen.queryByTestId('calibration-notice-banner')).not.toBeInTheDocument();
    fireEvent.click(screen.getByAltText('front-basic.png view'));
    expect(screen.getByLabelText('Close fullscreen image')).toBeInTheDocument();
    expect(screen.queryByTestId('calibration-notice-banner')).not.toBeInTheDocument();
  });

  test('removes annotation mutation tools for archived projects', async () => {
    mockWorkbenchFetch({ ...scenarioByUser[0], calibration: null });
    const tileView = render(
      <InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" readOnly />,
    );
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());

    expect(screen.queryByRole('button', { name: 'Measure on tiles' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Draw box on tiles' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set Calibration' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Measurement calibration required' })).not.toBeInTheDocument();

    tileView.unmount();
    mockWorkbenchFetch({ ...scenarioByUser[0], calibration: null });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" readOnly />);
    const fullscreenTileImage = await screen.findByAltText('front-basic.png view');
    fireEvent.click(fullscreenTileImage);

    expect(screen.getByRole('button', { name: 'Measure' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Draw box' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'New Crop' })).toBeDisabled();
    expect(screen.queryByRole('dialog', { name: 'Measurement calibration required' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set Calibration' })).not.toBeInTheDocument();
  });

  test('keeps archived inspection viewing controls local and sends no mutation requests', async () => {
    mockWorkbenchFetch(scenarioByUser[0]);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" readOnly />);

    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText('Loading annotations…')).not.toBeInTheDocument());
    expect(screen.getByTestId('annotation-list')).toHaveTextContent('seed-basic');

    const hideButton = screen.getByRole('button', { name: /Hide seed-basic/i });
    fireEvent.click(hideButton);
    expect(await screen.findByRole('button', { name: /Show seed-basic/i })).toBeInTheDocument();

    expect(screen.getByRole('button', { name: /Edit annotation seed-basic/i })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Delete annotation seed-basic/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pass' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reject' })).toBeDisabled();

    fireEvent.keyDown(document, { key: 'q' });
    const forbiddenRequests = global.fetch.mock.calls.filter(([, options = {}]) => (
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(options.method || 'GET').toUpperCase())
    ));
    expect(forbiddenRequests).toEqual([]);
  });

  test('renders measurement line and length text in both tile and fullscreen overlays', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      projectConfiguration: {
        defect_types: [
          { name: ' Surface Crack ' },
          { name: 'surface crack' },
          { name: 'Porosity' },
          { name: ' other ' },
        ],
      },
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          annotations: [{
            id: 'measurement-a',
            image_id: 'part-basic-1-image-1',
            defect_class: 'Measurement',
            comment: 'Line check',
            geometry: { line: { x1: 100, y1: 80, x2: 280, y2: 160, imageWidth: 400, imageHeight: 200 } },
            measurements: { length_mm: 4.2 },
            created_by: 'inspector@example.com',
            created_at: '2026-04-01T09:15:00Z',
          }],
        },
      }],
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByLabelText('tile measurement overlay')).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText('Loading annotations…')).not.toBeInTheDocument());
    expect(screen.getByTestId('annotation-list')).toHaveTextContent('inspector@example.com');
    expect(screen.getByTestId('annotation-list')).toHaveTextContent(new Date('2026-04-01T09:15:00Z').toLocaleString());
    fireEvent.click(screen.getByTestId('annotation-list').querySelector('.annotation-entry'));
    expect(screen.queryByRole('dialog', { name: 'Edit annotation' })).not.toBeInTheDocument();
    expect(document.querySelector('.inspection-annotation-selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit annotation Line check' }));
    expect(screen.getByRole('dialog', { name: 'Edit annotation' })).toBeInTheDocument();
    const defectTypeSelect = screen.getByLabelText('Edit annotation defect type');
    expect(defectTypeSelect).toHaveValue('Measurement');
    expect(within(defectTypeSelect).getAllByRole('option').map((option) => option.value)).toEqual([
      '',
      'Surface Crack',
      'Porosity',
      'Other',
      'Measurement',
    ]);
    fireEvent.change(screen.getByLabelText('Edit annotation comment'), { target: { value: 'Unsaved edit' } });
    fireEvent.change(defectTypeSelect, { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel edit annotation' }));
    expect(screen.queryByRole('dialog', { name: 'Edit annotation' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit annotation Unsaved edit' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit annotation Line check' }));
    fireEvent.change(screen.getByLabelText('Edit annotation defect type'), { target: { value: 'Surface Crack' } });
    fireEvent.change(screen.getByLabelText('Edit annotation comment'), { target: { value: 'Saved edit' } });
    fireEvent.change(screen.getByLabelText('Edit annotation overlay color'), { target: { value: '#22c55e' } });
    fireEvent.change(screen.getByLabelText('Edit annotation overlay transparency percent'), { target: { value: '65' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit annotation Saved edit' })).toBeInTheDocument());
    const stylePatchCall = global.fetch.mock.calls.find((call) => {
      if (!call[0].includes('/annotations/measurement-a') || call[1]?.method !== 'PATCH') return false;
      const body = JSON.parse(call[1].body);
      return body.comment === 'Saved edit';
    });
    const stylePatchBody = JSON.parse(stylePatchCall[1].body);
    expect(stylePatchBody.defect_class).toBe('Surface Crack');
    expect(stylePatchBody.metadata).toEqual(expect.objectContaining({
      annotation_color: '#22c55e',
      measurement_color: '#22c55e',
      annotation_fill_opacity: 0.35,
    }));
    expect(screen.getAllByText('4.20 mm').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByAltText('front-basic.png view'));
    await waitFor(() => expect(screen.getAllByText('4.20 mm').length).toBeGreaterThan(1));
    expect(screen.getByTestId('fullscreen-annotation-list')).toHaveTextContent('4.20 mm');
  });

  test('reject part annotations reject the part and can be focused from part summary', async () => {
    const rejectPart = {
      ...scenarioByUser[0].parts[0],
      id: 'reject-part-target',
      batch_id: 'batch-reject',
      serial_number: 'SN-REJECT-TARGET',
      display_name: 'Reject Target Part',
      metadata: {
        ...scenarioByUser[0].parts[0].metadata,
        view_images: { front: 'reject-target-front.png' },
        annotations: [{
          id: 'reject-annotation-a',
          image_id: 'reject-part-target-image-1',
          defect_class: 'Surface Crack',
          comment: 'Rejecting crack',
          disposition: 'reject_part',
          bbox: { x: 50, y: 30, width: 120, height: 60 },
          geometry: { imageWidth: 400, imageHeight: 200, box: { x: 50, y: 30, width: 120, height: 60, imageWidth: 400, imageHeight: 200 } },
          measurements: { width_px: 120, height_px: 60 },
          created_by: 'inspector@example.com',
          created_at: '2026-04-01T09:15:00Z',
        }],
      },
    };
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      batches: [{ id: 'batch-basic', name: 'Batch Basic' }, { id: 'batch-reject', name: 'Batch Reject' }],
      workspaceState: {
        selected_batch_id: '',
        selected_part_id: 'reject-part-target',
        inspector: { image_enabled: true, modalities: ['visual'], view_name: 'front' },
      },
      parts: [
        {
          ...scenarioByUser[0].parts[0],
          id: 'other-rejected-part',
          serial_number: 'SN-OTHER-REJECTED',
          display_name: 'Other Rejected Part',
          review_state: 'reject_confirmed',
          metadata: {
            ...scenarioByUser[0].parts[0].metadata,
            view_images: { front: 'other-rejected-front.png' },
          },
        },
        rejectPart,
      ],
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByRole('button', { name: 'View Reject Annotation' })).toHaveLength(1));
    expect(screen.getAllByText('Other Rejected Part').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Reject Target Part').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'View Reject Annotation' }));

    await waitFor(() => expect(screen.queryByText('Other Rejected Part')).not.toBeInTheDocument());
    expect(screen.getAllByText('Reject Target Part').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Batch')).toHaveValue('batch-reject');
    expect(screen.getByLabelText('Status')).toHaveValue('reject_confirmed');
    expect(screen.getByLabelText('Filter')).toHaveValue('reject-part-target');
    expect(screen.getByLabelText('Inspection tile columns value')).toHaveValue(1);
    await waitFor(() => {
      expect(screen.getByTestId('annotation-list').querySelector('.annotation-entry.selected')).toHaveTextContent('Surface Crack');
      expect(document.querySelector('.inspection-annotation-selected')).toBeInTheDocument();
    });
  });

  test('creation and edit modals include Reject Part disposition and send it to the API', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      projectConfiguration: {
        defect_types: [{ name: 'Surface Crack' }],
      },
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Other' }));
    fireEvent.change(screen.getByLabelText('Annotation defect type'), { target: { value: 'Surface Crack' } });
    fireEvent.change(screen.getByLabelText('Annotation disposition'), { target: { value: 'reject_part' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save annotation' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'View Reject Annotation' })).toBeInTheDocument());
    const createCall = global.fetch.mock.calls.find((call) => call[0].endsWith('/annotations') && call[1]?.method === 'POST');
    expect(JSON.parse(createCall[1].body).disposition).toBe('reject_part');
    expect(screen.getAllByTestId('part-review-state')[0]).toHaveTextContent('Reject');

    fireEvent.click(await screen.findByRole('button', { name: 'Edit annotation seed-basic' }));
    fireEvent.change(screen.getByLabelText('Edit annotation disposition'), { target: { value: 'reject_part' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const patchCall = global.fetch.mock.calls.find((call) => call[0].includes('/annotations/seed-annotation-basic') && call[1]?.method === 'PATCH');
      expect(patchCall).toBeTruthy();
      expect(JSON.parse(patchCall[1].body).disposition).toBe('reject_part');
    });
  });

  test('translates a persisted PT1 measurement from its fullscreen interior without creating a replacement', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          annotations: [{
            id: 'pt1-fullscreen-translate',
            image_id: 'part-basic-1-image-1',
            annotation_kind: 'measurement',
            defect_class: 'Measurement',
            comment: 'Fullscreen translated line',
            geometry: {
              line: { x1: 100, y1: 80, x2: 280, y2: 160, imageWidth: 400, imageHeight: 200 },
            },
            measurements: { length_mm: 4.92, length_px: 196.98 },
            metadata: { measurement_color: '#3b82f6', annotation_color: '#3b82f6' },
            hidden: false,
          }],
        },
      }],
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const tileImage = await screen.findByAltText('front-basic.png view');
    fireEvent.click(tileImage);
    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 200 });
    fullscreenImage.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 400,
      height: 200,
      right: 400,
      bottom: 200,
    });

    const fullscreenOverlay = screen.getByLabelText('fullscreen measurement overlay');
    const lineTarget = fullscreenOverlay.querySelector('line.inspection-annotation-drag-target');
    expect(lineTarget).toBeInTheDocument();
    fireCoordinatePointerEvent(lineTarget, 'pointerdown', { clientX: 190, clientY: 120, button: 0 });
    fireCoordinatePointerEvent(lineTarget, 'pointermove', { clientX: 210, clientY: 130, buttons: 1 });
    fireCoordinatePointerEvent(lineTarget, 'pointerup', { clientX: 210, clientY: 130, button: 0 });

    const annotationUrl = '/api/projects/proj-1/parts/part-basic-1/annotations/pt1-fullscreen-translate';
    await waitFor(() => {
      const calls = global.fetch.mock.calls.filter(([url, options]) => url === annotationUrl && options?.method === 'PATCH');
      expect(calls).toHaveLength(1);
      const body = JSON.parse(calls[0][1].body);
      expect(body.image_id).toBe('part-basic-1-image-1');
      expect(body.geometry.line).toEqual(expect.objectContaining({
        x1: 120,
        y1: 90,
        x2: 300,
        y2: 170,
        imageWidth: 400,
        imageHeight: 200,
      }));
      expect(body.geometry.line.x2 - body.geometry.line.x1).toBe(180);
      expect(body.geometry.line.y2 - body.geometry.line.y1).toBe(80);
    });
    const annotationPosts = global.fetch.mock.calls.filter(([url, options]) => (
      String(url).includes('/annotations') && options?.method === 'POST'
    ));
    expect(annotationPosts).toHaveLength(0);
  });

  test('translates PT1 tile measurements and resizes tile boxes in registered source coordinates', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          annotations: [
            {
              id: 'pt1-tile-line',
              image_id: 'part-basic-1-image-1',
              annotation_kind: 'measurement',
              defect_class: 'Measurement',
              comment: 'Tile translated line',
              geometry: {
                line: { x1: 100, y1: 80, x2: 280, y2: 160, imageWidth: 400, imageHeight: 200 },
              },
              measurements: { length_mm: 4.92, length_px: 196.98 },
              metadata: { measurement_color: '#3b82f6', annotation_color: '#3b82f6' },
              hidden: false,
            },
            {
              id: 'pt1-tile-box',
              image_id: 'part-basic-1-image-1',
              annotation_kind: 'annotation',
              defect_class: 'Bounding Box',
              comment: 'Tile resized box',
              geometry: {
                imageWidth: 400,
                imageHeight: 200,
                box: { x: 40, y: 30, width: 100, height: 60, imageWidth: 400, imageHeight: 200 },
              },
              bbox: { x: 40, y: 30, width: 100, height: 60 },
              measurements: { width_px: 100, height_px: 60 },
              metadata: { annotation_color: '#f97316', annotation_fill_opacity: 0.2 },
              hidden: false,
            },
          ],
        },
      }],
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const tileImage = await screen.findByAltText('front-basic.png view');
    Object.defineProperty(tileImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(tileImage, 'naturalHeight', { configurable: true, value: 200 });
    tileImage.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 400,
      height: 200,
      right: 400,
      bottom: 200,
    });

    const lineTarget = await screen.findByLabelText('Move tile measurement Tile translated line');
    fireCoordinatePointerEvent(lineTarget, 'pointerdown', { clientX: 190, clientY: 120, button: 0, pointerId: 31 });
    fireCoordinatePointerEvent(lineTarget, 'pointermove', { clientX: 210, clientY: 130, buttons: 1, pointerId: 31 });
    fireCoordinatePointerEvent(lineTarget, 'pointerup', { clientX: 210, clientY: 130, button: 0, pointerId: 31 });

    await waitFor(() => {
      const call = global.fetch.mock.calls.find(([url, options]) => (
        url.endsWith('/annotations/pt1-tile-line') && options?.method === 'PATCH'
      ));
      expect(call).toBeDefined();
      expect(JSON.parse(call[1].body).geometry.line).toEqual(expect.objectContaining({
        x1: 120,
        y1: 90,
        x2: 300,
        y2: 170,
      }));
    });

    const boxTarget = screen.getByLabelText('Move tile box Tile resized box');
    fireCoordinatePointerEvent(boxTarget, 'pointerdown', { clientX: 80, clientY: 60, button: 0, pointerId: 30 });
    fireCoordinatePointerEvent(boxTarget, 'pointerup', { clientX: 80, clientY: 60, button: 0, pointerId: 30 });
    const bottomRight = await screen.findByLabelText('Reposition tile bottomRight corner for Tile resized box');
    fireCoordinatePointerEvent(bottomRight, 'pointerdown', { clientX: 140, clientY: 90, button: 0, pointerId: 32 });
    fireCoordinatePointerEvent(bottomRight, 'pointermove', { clientX: 180, clientY: 120, buttons: 1, pointerId: 32 });
    fireCoordinatePointerEvent(bottomRight, 'pointerup', { clientX: 180, clientY: 120, button: 0, pointerId: 32 });

    await waitFor(() => {
      const call = global.fetch.mock.calls.find(([url, options]) => (
        url.endsWith('/annotations/pt1-tile-box') && options?.method === 'PATCH'
      ));
      expect(call).toBeDefined();
      expect(JSON.parse(call[1].body).geometry.box).toEqual(expect.objectContaining({
        x: 40,
        y: 30,
        width: 140,
        height: 90,
      }));
    });
  });

  test('keeps a dragged tile measurement at its drop position while the save is in flight', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          annotations: [{
            id: 'drop-line',
            image_id: 'part-basic-1-image-1',
            annotation_kind: 'measurement',
            defect_class: 'Measurement',
            comment: 'Drop line',
            geometry: { line: { x1: 100, y1: 80, x2: 280, y2: 160, imageWidth: 400, imageHeight: 200 } },
            measurements: { length_px: 196.98 },
            metadata: { measurement_color: '#06b6d4' },
            hidden: false,
          }],
        },
      }],
    });
    // Hold the PATCH open so the frame between pointer-up and the saved
    // response can be inspected.
    const defaultFetch = global.fetch;
    let releasePatch;
    const patchGate = new Promise((resolve) => { releasePatch = resolve; });
    global.fetch = jest.fn((url, options = {}) => (
      url.endsWith('/annotations/drop-line') && options.method === 'PATCH'
        ? patchGate.then(() => defaultFetch(url, options))
        : defaultFetch(url, options)
    ));
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const tileImage = await screen.findByAltText('front-basic.png view');
    Object.defineProperty(tileImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(tileImage, 'naturalHeight', { configurable: true, value: 200 });
    tileImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });

    const lineTarget = await screen.findByLabelText('Move tile measurement Drop line');
    const position = () => ['x1', 'y1', 'x2', 'y2'].map((attr) => (
      screen.getByLabelText('Move tile measurement Drop line').getAttribute(attr)
    ));
    const originalPosition = position();
    fireCoordinatePointerEvent(lineTarget, 'pointerdown', { clientX: 190, clientY: 120, button: 0, pointerId: 41 });
    fireCoordinatePointerEvent(lineTarget, 'pointermove', { clientX: 230, clientY: 140, buttons: 1, pointerId: 41 });
    const droppedPosition = position();
    expect(droppedPosition).not.toEqual(originalPosition);
    fireCoordinatePointerEvent(lineTarget, 'pointerup', { clientX: 230, clientY: 140, button: 0, pointerId: 41 });

    await waitFor(() => expect(global.fetch.mock.calls.some(([url, options]) => (
      url.endsWith('/annotations/drop-line') && options?.method === 'PATCH'
    ))).toBe(true));
    // While the save is pending the line stays where it was dropped.
    expect(position()).toEqual(droppedPosition);

    await act(async () => {
      releasePatch();
      await patchGate;
    });
    await waitFor(() => expect(screen.getByLabelText('Move tile measurement Drop line').getAttribute('x1')).toBe(droppedPosition[0]));
    expect(position()).toEqual(droppedPosition);
  });

  test('ignores middle-mouse drags on tiles: no pan transform and no annotations', async () => {
    mockWorkbenchFetch(scenarioByUser[0]);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const tileImage = await screen.findByAltText('front-basic.png view');
    const surface = tileImage.closest('.inspection-image-annotation-surface');
    fireEvent.click(tileImage);
    fireEvent.click(screen.getByRole('button', { name: 'Close fullscreen image' }));
    fireCoordinatePointerEvent(tileImage, 'pointerdown', { clientX: 100, clientY: 100, button: 1, buttons: 4, pointerId: 41 });
    fireCoordinatePointerEvent(tileImage, 'pointermove', { clientX: 130, clientY: 85, buttons: 4, pointerId: 41 });
    fireCoordinatePointerEvent(tileImage, 'pointerup', { clientX: 130, clientY: 85, button: 1, pointerId: 41 });

    expect(surface.style.transform).toBe('');
    expect(surface).not.toHaveAttribute('data-viewport-pan-x');
    expect(global.fetch.mock.calls.some(([url, options]) => (
      String(url).includes('/annotations') && ['POST', 'PATCH'].includes(options?.method)
    ))).toBe(false);
  });

  test('keeps the fullscreen line hit target above visible paint and translates in saved geometry coordinates', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          annotations: [{
            id: 'pt1-fullscreen-scaled-line',
            image_id: 'part-basic-1-image-1',
            annotation_kind: 'measurement',
            defect_class: 'Measurement',
            comment: 'Scaled fullscreen line',
            geometry: {
              line: { x1: 100, y1: 80, x2: 280, y2: 160, imageWidth: 400, imageHeight: 200 },
            },
            measurements: { length_mm: 4.92, length_px: 196.98 },
            metadata: { measurement_color: '#3b82f6', annotation_color: '#3b82f6' },
            hidden: false,
          }],
        },
      }],
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    fireEvent.click(await screen.findByAltText('front-basic.png view'));
    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 800 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 400 });
    fullscreenImage.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 800,
      height: 400,
      right: 800,
      bottom: 400,
    });

    const fullscreenOverlay = screen.getByLabelText('fullscreen measurement overlay');
    const visibleLine = fullscreenOverlay.querySelector('line[stroke="#3b82f6"]');
    const hitTarget = fullscreenOverlay.querySelector('line.inspection-annotation-drag-target');
    const label = visibleLine.parentElement.querySelector('text');
    expect(visibleLine).toHaveAttribute('pointer-events', 'none');
    expect(label).toHaveAttribute('pointer-events', 'none');
    expect(hitTarget).toHaveAttribute('x1', visibleLine.getAttribute('x1'));
    expect(hitTarget).toHaveAttribute('y1', visibleLine.getAttribute('y1'));
    expect([...visibleLine.parentElement.children].indexOf(hitTarget)).toBeGreaterThan(
      [...visibleLine.parentElement.children].indexOf(label),
    );

    fireCoordinatePointerEvent(hitTarget, 'pointerdown', { clientX: 380, clientY: 240, button: 0 });
    fireCoordinatePointerEvent(hitTarget, 'pointermove', { clientX: 420, clientY: 260, buttons: 1 });
    fireCoordinatePointerEvent(hitTarget, 'pointerup', { clientX: 420, clientY: 260, button: 0 });

    const annotationUrl = '/api/projects/proj-1/parts/part-basic-1/annotations/pt1-fullscreen-scaled-line';
    await waitFor(() => {
      const calls = global.fetch.mock.calls.filter(([url, options]) => url === annotationUrl && options?.method === 'PATCH');
      expect(calls).toHaveLength(1);
      expect(JSON.parse(calls[0][1].body).geometry.line).toEqual(expect.objectContaining({
        x1: 120,
        y1: 90,
        x2: 300,
        y2: 170,
        imageWidth: 400,
        imageHeight: 200,
      }));
    });
  });

  test('maps mismatched fullscreen line endpoint and box translate and corner drags to each saved geometry space', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          annotations: [
            {
              id: 'pt1-fullscreen-scaled-endpoint',
              image_id: 'part-basic-1-image-1',
              annotation_kind: 'measurement',
              defect_class: 'Measurement',
              comment: 'Scaled endpoint line',
              geometry: {
                line: { x1: 100, y1: 80, x2: 280, y2: 160, imageWidth: 400, imageHeight: 200 },
              },
              measurements: { length_mm: 4.92, length_px: 196.98 },
              metadata: { measurement_color: '#3b82f6', annotation_color: '#3b82f6' },
              hidden: false,
            },
            {
              id: 'pt1-fullscreen-scaled-box',
              image_id: 'part-basic-1-image-1',
              annotation_kind: 'annotation',
              defect_class: 'Bounding Box',
              comment: 'Scaled fullscreen box',
              geometry: {
                box: { x: 50, y: 20, width: 50, height: 30, imageWidth: 200, imageHeight: 100 },
              },
              bbox: { x: 50, y: 20, width: 50, height: 30 },
              measurements: { width_px: 50, height_px: 30 },
              metadata: { annotation_color: '#f59e0b', annotation_fill_opacity: 0.2 },
              hidden: false,
            },
          ],
        },
      }],
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    fireEvent.click(await screen.findByAltText('front-basic.png view'));
    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 800 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 400 });
    fullscreenImage.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 800,
      height: 400,
      right: 800,
      bottom: 400,
    });

    const fullscreenList = screen.getByTestId('fullscreen-annotation-list');
    fireEvent.click(within(fullscreenList).getByText('Scaled endpoint line'));
    const startEndpoint = await screen.findByLabelText('Reposition start endpoint for Scaled endpoint line');
    fireCoordinatePointerEvent(startEndpoint, 'pointerdown', { clientX: 200, clientY: 160, button: 0 });
    fireCoordinatePointerEvent(startEndpoint, 'pointermove', { clientX: 160, clientY: 140, buttons: 1 });
    fireCoordinatePointerEvent(startEndpoint, 'pointerup', { clientX: 160, clientY: 140, button: 0 });

    const lineUrl = '/api/projects/proj-1/parts/part-basic-1/annotations/pt1-fullscreen-scaled-endpoint';
    await waitFor(() => {
      const calls = global.fetch.mock.calls.filter(([url, options]) => url === lineUrl && options?.method === 'PATCH');
      expect(calls).toHaveLength(1);
      expect(JSON.parse(calls[0][1].body).geometry.line).toEqual(expect.objectContaining({
        x1: 80,
        y1: 70,
        x2: 280,
        y2: 160,
        imageWidth: 400,
        imageHeight: 200,
      }));
    });

    const fullscreenOverlay = screen.getByLabelText('fullscreen measurement overlay');
    const boxTarget = fullscreenOverlay.querySelector('rect.inspection-annotation-drag-target');
    fireCoordinatePointerEvent(boxTarget, 'pointerdown', { clientX: 300, clientY: 140, button: 0 });
    fireCoordinatePointerEvent(boxTarget, 'pointermove', { clientX: 340, clientY: 180, buttons: 1 });
    fireCoordinatePointerEvent(boxTarget, 'pointerup', { clientX: 340, clientY: 180, button: 0 });

    const boxUrl = '/api/projects/proj-1/parts/part-basic-1/annotations/pt1-fullscreen-scaled-box';
    await waitFor(() => {
      const calls = global.fetch.mock.calls.filter(([url, options]) => url === boxUrl && options?.method === 'PATCH');
      expect(calls).toHaveLength(1);
      expect(JSON.parse(calls[0][1].body).geometry.box).toEqual(expect.objectContaining({
        x: 60,
        y: 30,
        width: 50,
        height: 30,
        imageWidth: 200,
        imageHeight: 100,
      }));
    });

    const bottomRight = await screen.findByLabelText('Reposition bottomRight corner for Scaled fullscreen box');
    fireCoordinatePointerEvent(bottomRight, 'pointerdown', { clientX: 440, clientY: 240, button: 0 });
    fireCoordinatePointerEvent(bottomRight, 'pointermove', { clientX: 480, clientY: 320, buttons: 1 });
    fireCoordinatePointerEvent(bottomRight, 'pointerup', { clientX: 480, clientY: 320, button: 0 });

    await waitFor(() => {
      const calls = global.fetch.mock.calls.filter(([url, options]) => url === boxUrl && options?.method === 'PATCH');
      expect(calls).toHaveLength(2);
      expect(JSON.parse(calls[1][1].body).geometry.box).toEqual(expect.objectContaining({
        x: 60,
        y: 30,
        width: 60,
        height: 50,
        imageWidth: 200,
        imageHeight: 100,
      }));
    });
  });

  test('toggles annotation overlay visibility from the inspection panel', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          annotations: [{
            id: 'measurement-toggle-a',
            image_id: 'part-basic-1-image-1',
            defect_class: 'Measurement',
            comment: 'Toggle line check',
            geometry: { line: { x1: 100, y1: 80, x2: 280, y2: 160, imageWidth: 400, imageHeight: 200 } },
            measurements: { length_mm: 4.2 },
            created_by: 'inspector@example.com',
            created_at: '2026-04-01T09:15:00Z',
          }],
        },
      }],
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const displayToggle = await screen.findByLabelText('Show annotations');
    await waitFor(() => expect(screen.getByLabelText('tile measurement overlay')).toHaveTextContent('4.20 mm'));
    expect(displayToggle).toBeChecked();
    expect(screen.getByTestId('annotation-list')).toHaveTextContent('4.20 mm');

    fireEvent.click(displayToggle);
    await waitFor(() => expect(screen.getByLabelText('tile measurement overlay')).not.toHaveTextContent('4.20 mm'));
    expect(screen.getByTestId('annotation-list')).toHaveTextContent('4.20 mm');

    fireEvent.click(displayToggle);
    await waitFor(() => expect(screen.getByLabelText('tile measurement overlay')).toHaveTextContent('4.20 mm'));
  });

  test('uses per-annotation transparency without a global annotation transparency control', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          annotations: [{
            id: 'measurement-transparency-a',
            image_id: 'part-basic-1-image-1',
            defect_class: 'Measurement',
            comment: 'Transparency line check',
            geometry: { line: { x1: 100, y1: 80, x2: 280, y2: 160, imageWidth: 400, imageHeight: 200 } },
            measurements: { length_mm: 4.2 },
          }],
        },
      }],
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await screen.findByLabelText('Show annotations');
    expect(screen.queryByLabelText('Annotation transparency percent')).not.toBeInTheDocument();
    const overlay = await screen.findByLabelText('tile measurement overlay');
    fireEvent.click(screen.getByRole('button', { name: 'Edit annotation Transparency line check' }));
    fireEvent.change(screen.getByLabelText('Edit annotation overlay transparency percent'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit annotation' })).not.toBeInTheDocument());
    await waitFor(() => expect(overlay.querySelector('g[opacity="0.75"]')).toBeInTheDocument());
    expect(overlay.querySelector('.inspection-annotation-drag-target')).not.toHaveAttribute('opacity');
  });

  test('does not zoom tile images on the mouse wheel so the page can scroll', async () => {
    const base = scenarioByUser[0];
    mockWorkbenchFetch({
      ...base,
      workspaceState: {
        ...base.workspaceState,
        inspector: { ...base.workspaceState.inspector, viewport_transform: { zoom: 2, panX: 40, panY: 20 } },
      },
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const frontImage = await screen.findByAltText('front-basic.png view');
    const frontSurface = frontImage.closest('.inspection-image-annotation-surface');
    // Saved workspaces may still carry a tile viewport_transform; it is ignored.
    expect(frontSurface.style.transform).toBe('');
    expect(frontSurface).not.toHaveAttribute('data-viewport-zoom');

    // Select the tile (clicking opens fullscreen), close the modal, then wheel.
    fireEvent.click(frontImage);
    fireEvent.click(screen.getByRole('button', { name: 'Close fullscreen image' }));
    const notCancelled = fireEvent.wheel(frontSurface, { deltaY: -80, clientX: 200, clientY: 100 });
    expect(notCancelled).toBe(true);
    expect(fireEvent.wheel(frontSurface, { deltaY: 80, clientX: 200, clientY: 100 })).toBe(true);
    expect(frontSurface.style.transform).toBe('');
  });

  test('crops bounding box annotations into child images assigned to the workbench', async () => {
    const originalImage = global.Image;
    const originalCreateElement = document.createElement.bind(document);
    global.Image = class MockImage {
      constructor() {
        this.naturalWidth = 400;
        this.naturalHeight = 200;
        this.width = 400;
        this.height = 200;
      }

      set src(value) {
        this._src = value;
        setTimeout(() => this.onload?.(), 0);
      }

      get src() {
        return this._src;
      }
    };
    const drawImage = jest.fn();
    const toBlob = jest.fn((callback) => callback(new Blob(['crop-bytes'], { type: 'image/png' })));
    jest.spyOn(document, 'createElement').mockImplementation((tagName, ...args) => {
      if (tagName === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage }),
          toBlob,
        };
      }
      return originalCreateElement(tagName, ...args);
    });

    mockWorkbenchFetch({
      ...scenarioByUser[0],
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          modalities: ['optical'],
          source_images: [
            {
              filename: 'part-basic-1-image-1',
              image_id: 'filename-collision-image',
              side: 'collision',
              modality: 'wrong-collision-modality',
              overlay: false,
            },
            {
              filename: 'front-basic.png',
              image_id: 'part-basic-1-image-1',
              side: 'front',
              modality: 'optical',
              overlay: false,
            },
          ],
          annotations: [{
            id: 'box-crop-a',
            image_id: 'part-basic-1-image-1',
            defect_class: 'Scratch',
            modality: 'visual',
            comment: 'Scratch box',
            bbox: { x: 25, y: 40, width: 80, height: 50 },
            geometry: { imageWidth: 400, imageHeight: 200, box: { x: 25, y: 40, width: 80, height: 50, imageWidth: 400, imageHeight: 200 } },
            measurements: { width_px: 80, height_px: 50 },
            created_by: 'inspector@example.com',
            created_at: '2026-04-01T09:15:00Z',
          }],
        },
      }],
    });

    try {
      render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
      await waitFor(() => expect(screen.getByRole('button', { name: 'Crop annotation Scratch box' })).toBeInTheDocument());
      fireEvent.click(screen.getByRole('button', { name: 'Crop annotation Scratch box' }));

      await waitFor(() => expect(drawImage).toHaveBeenCalled());
      expect(drawImage).toHaveBeenCalledWith(expect.any(Object), 25, 40, 80, 50, 0, 0, 80, 50);
      await waitFor(() => expect(global.fetch.mock.calls.some((call) => call[0] === '/api/projects/proj-1/images' && call[1]?.method === 'POST')).toBe(true));
      const uploadCall = global.fetch.mock.calls.find((call) => call[0] === '/api/projects/proj-1/images' && call[1]?.method === 'POST');
      const uploadedFile = uploadCall[1].body.get('file');
      const uploadedMetadata = JSON.parse(uploadCall[1].body.get('metadata'));
      expect(uploadedFile.name).toBe('25_40_child of front-basic.png.png');
      expect(uploadedMetadata).toEqual(expect.objectContaining({
        crop_child_image: true,
        parent_image_id: 'part-basic-1-image-1',
        parent_image_filename: 'front-basic.png',
        crop_annotation_id: 'box-crop-a',
        crop_title: 'Child of front-basic.png',
      }));
      expect(uploadedMetadata.modality).toBe('optical');
      expect(uploadedMetadata.crop_bbox).toEqual(expect.objectContaining({ x: 25, y: 40, width: 80, height: 50 }));
      expect(global.fetch).toHaveBeenCalledWith('/api/projects/proj-1/parts/image-assignments', expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          filename: '25_40_child of front-basic.png.png',
          image_id: 'uploaded-image-1',
          to_part_id: 'part-basic-1',
        }),
      }));
      await waitFor(() => expect(screen.getByAltText('25_40_child of front-basic.png.png view')).toBeInTheDocument());
      // The crop is not tagged with a fabricated side value.
      expect(uploadedMetadata).not.toHaveProperty('side');
    } finally {
      document.createElement.mockRestore();
      global.Image = originalImage;
    }
  });

  test('preserves fullscreen zoom while drawing repeated bounding boxes', async () => {
    mockWorkbenchFetch(scenarioByUser[0]);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    fireEvent.click(screen.getByAltText('front-basic.png view'));

    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 500 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 250 });
    fullscreenImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 250, right: 500, bottom: 250 });

    fireEvent.wheel(fullscreenImage, { deltaY: -80, clientX: 250, clientY: 125 });
    const zoomLayer = document.querySelector('.inspection-fullscreen-image-zoom-layer');
    expect(zoomLayer.style.transform).toBe('translate(0px, 0px) scale(1.15)');
    expect(zoomLayer.style.transformOrigin).toBe('50% 50%');

    const measureButton = screen.getByRole('button', { name: 'Measure' });
    fireEvent.click(measureButton);
    expect(measureButton).toHaveClass('active');
    // No instruction notice is drawn over the image.
    expect(document.querySelector('.inspection-fullscreen-stage .workbench-notice')).not.toBeInTheDocument();
    expect(document.querySelector('.inspection-fullscreen-stage')?.firstElementChild).toHaveClass('inspection-fullscreen-workspace');
    expect(document.querySelector('.inspection-fullscreen-workspace')).toBeInTheDocument();
    expect(zoomLayer.style.transform).toBe('translate(0px, 0px) scale(1.15)');
    fireEvent.click(measureButton);
    expect(measureButton).not.toHaveClass('active');
    expect(document.querySelector('.inspection-fullscreen-stage .workbench-notice')).not.toBeInTheDocument();
    expect(zoomLayer.style.transform).toBe('translate(0px, 0px) scale(1.15)');

    fireEvent.click(screen.getByRole('button', { name: 'Draw box' }));
    expect(screen.getByRole('button', { name: 'Draw box' })).toHaveClass('active');
    expect(zoomLayer.style.transform).toBe('translate(0px, 0px) scale(1.15)');
    expect(zoomLayer.style.transformOrigin).toBe('50% 50%');

    fireEvent.mouseDown(fullscreenImage, { clientX: 80, clientY: 40, button: 0 });
    fireEvent.mouseMove(fullscreenImage, { clientX: 180, clientY: 100 });
    await waitFor(() => expect(screen.getByLabelText('fullscreen measurement overlay')).toHaveTextContent('Width 5.00 mm'));
    fireEvent.mouseUp(fullscreenImage, { clientX: 230, clientY: 120, button: 0 });

    await waitFor(() => {
      const postCall = global.fetch.mock.calls.find((call) => {
        if (!call[0].includes('/annotations') || call[1]?.method !== 'POST') return false;
        const body = JSON.parse(call[1].body);
        return body.geometry?.box;
      });
      expect(postCall).toBeDefined();
      const body = JSON.parse(postCall[1].body);
      expect(body.image_id).toBe('part-basic-1-image-1');
      expect(body.bbox).toEqual(expect.objectContaining({ x: 80, y: 40, width: 150, height: 80 }));
    });
    await waitFor(() => expect(screen.getByLabelText('fullscreen measurement overlay')).toHaveTextContent('Width 7.50 mm'));
    expect(screen.getByLabelText('fullscreen measurement overlay')).toHaveTextContent('Height 4.00 mm');
    expect(screen.getByTestId('fullscreen-annotation-list')).toHaveTextContent('Width 7.50 mm');
    // Draw box stays selected, so the second box is drawn without re-clicking it.
    expect(screen.getByRole('button', { name: 'Draw box' })).toHaveClass('active');
    expect(zoomLayer.style.transform).toBe('translate(0px, 0px) scale(1.15)');

    fireEvent.mouseDown(fullscreenImage, { clientX: 260, clientY: 130, button: 0 });
    fireEvent.mouseMove(fullscreenImage, { clientX: 320, clientY: 170 });
    await waitFor(() => expect(screen.getByLabelText('fullscreen measurement overlay')).toHaveTextContent('Width 3.00 mm'));
    fireEvent.mouseUp(fullscreenImage, { clientX: 340, clientY: 180, button: 0 });

    await waitFor(() => {
      const boxPostCalls = global.fetch.mock.calls.filter((call) => {
        if (!call[0].includes('/annotations') || call[1]?.method !== 'POST') return false;
        const body = JSON.parse(call[1].body);
        return body.geometry?.box;
      });
      expect(boxPostCalls).toHaveLength(2);
      const secondBody = JSON.parse(boxPostCalls[1][1].body);
      expect(secondBody.bbox).toEqual(expect.objectContaining({ x: 260, y: 130, width: 80, height: 50 }));
    });
    expect(zoomLayer.style.transform).toBe('translate(0px, 0px) scale(1.15)');

    expect(screen.getByRole('button', { name: 'Draw box' })).toHaveClass('active');
    fireEvent.click(screen.getByRole('button', { name: 'Draw box' }));
    expect(screen.getByRole('button', { name: 'Draw box' })).not.toHaveClass('active');
  });


  test('maps fullscreen zoomed-and-panned pointer tip pixels to bounding box geometry', async () => {
    mockWorkbenchFetch(scenarioByUser[0]);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    fireEvent.click(screen.getByAltText('front-basic.png view'));

    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 500 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 250 });
    fullscreenImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 250, right: 500, bottom: 250 });

    fireEvent.wheel(fullscreenImage, { deltaY: -80, clientX: 250, clientY: 125 });
    fireEvent.mouseDown(fullscreenImage, { clientX: 250, clientY: 125, button: 0 });
    fireEvent.mouseMove(fullscreenImage, { clientX: 290, clientY: 155 });
    fireEvent.mouseUp(fullscreenImage, { clientX: 290, clientY: 155, button: 0 });

    const zoomLayer = document.querySelector('.inspection-fullscreen-image-zoom-layer');
    expect(zoomLayer.style.transform).toBe('translate(40px, 30px) scale(1.15)');
    expect(zoomLayer.style.transformOrigin).toBe('50% 50%');

    // Simulate the browser's post-transform image bounds so the event client
    // coordinate represents the exact pixel beneath the rendered pointer tip on
    // the zoomed, panned image.
    const transformedRect = {
      left: 2.5,
      top: 11.25,
      width: 575,
      height: 287.5,
      right: 577.5,
      bottom: 298.75,
    };
    fullscreenImage.getBoundingClientRect = () => transformedRect;
    const clientForNaturalPixel = (x, y) => ({
      clientX: transformedRect.left + ((x / 500) * transformedRect.width),
      clientY: transformedRect.top + ((y / 250) * transformedRect.height),
    });

    const pointerTipStart = clientForNaturalPixel(130, 65);
    const pointerTipEnd = clientForNaturalPixel(330, 185);

    fireEvent.click(screen.getByRole('button', { name: 'Draw box' }));
    fireEvent.mouseDown(fullscreenImage, { ...pointerTipStart, button: 0 });
    fireEvent.mouseMove(fullscreenImage, pointerTipEnd);
    await waitFor(() => expect(screen.getByLabelText('fullscreen measurement overlay')).toHaveTextContent('Width 10.00 mm'));
    fireEvent.mouseUp(fullscreenImage, { ...pointerTipEnd, button: 0 });

    await waitFor(() => {
      const postCall = global.fetch.mock.calls.find((call) => {
        if (!call[0].includes('/annotations') || call[1]?.method !== 'POST') return false;
        const body = JSON.parse(call[1].body);
        return body.geometry?.box;
      });
      expect(postCall).toBeDefined();
      const body = JSON.parse(postCall[1].body);
      expect(body.geometry.box).toEqual(expect.objectContaining({
        x: 130,
        y: 65,
        width: 200,
        height: 120,
        imageWidth: 500,
        imageHeight: 250,
      }));
      expect(body.bbox).toEqual(expect.objectContaining({ x: 130, y: 65, width: 200, height: 120 }));
      expect(body.measurements).toEqual(expect.objectContaining({
        width_px: 200,
        height_px: 120,
        width_mm: 10,
        height_mm: 6,
      }));
    });
  });

  test('keeps source-image annotations off Analyze overlays and saves overlay measurements to the overlay image', async () => {
    mockWorkbenchFetch({
      user: 'overlay-measurements',
      batches: [{ id: 'batch-overlay', name: 'Batch Overlay' }],
      parts: [{
        id: 'part-overlay-1',
        batch_id: 'batch-overlay',
        serial_number: 'SN-OVERLAY-1',
        display_name: 'Overlay Part',
        review_state: 'in_review',
        metadata: {
          source_images: [
            { filename: 'source.png', image_id: 'source-image-1', side: 'front', modality: 'visual', overlay: false },
            {
              filename: 'source_overlay.png',
              image_id: 'overlay-image-1',
              label: 'Segmentation Overlay',
              side: 'front',
              modality: 'analyze-overlay',
              overlay: true,
              analysis_output: true,
              overlay_base_image_id: 'source-image-1',
              overlay_base_filename: 'source.png',
            },
          ],
          analysis_outputs: [],
          annotations: [{
            id: 'source-measurement-a',
            image_id: 'source-image-1',
            comment: 'Shared source length',
            geometry: { line: { x1: 40, y1: 40, x2: 140, y2: 40, imageWidth: 200, imageHeight: 100 } },
            measurements: { length_mm: 5 },
            metadata: { measurement_color: '#10b981' },
          }],
        },
      }],
      workspaceState: {},
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getAllByText('5.00 mm').length).toBeGreaterThan(0));
    // The measurement belongs to the source image only; the overlay tile that
    // shares its view must not render a duplicate.
    expect(screen.getAllByText('5.00 mm')).toHaveLength(1);
    expect(screen.getByTestId('inspection-overlay-composite')).not.toHaveTextContent('5.00 mm');

    fireEvent.click(screen.getByTestId('inspection-overlay-composite'));
    await waitFor(() => expect(screen.getByTestId('fullscreen-annotation-list')).toHaveTextContent('Shared source length'));
    // The part-wide list still names the source measurement, but the overlay's
    // fullscreen view does not draw its geometry.
    expect(screen.getAllByText('5.00 mm')).toHaveLength(1);
    expect(screen.getByAltText('Segmentation Overlay source fullscreen')).toHaveAttribute('src', '/api/images/source-image-1/content');
    expect(screen.getByAltText('Segmentation Overlay fullscreen')).toHaveAttribute('src', '/api/images/overlay-image-1/content');

    const fullscreenAnnotationList = screen.getByTestId('fullscreen-annotation-list');
    fireEvent.click(within(fullscreenAnnotationList).getByRole('button', {
      name: 'Hide fullscreen annotation External: Segmentation Overlay',
    }));
    await waitFor(() => {
      expect(screen.queryByAltText('Segmentation Overlay source fullscreen')).not.toBeInTheDocument();
      expect(screen.getByAltText('Segmentation Overlay fullscreen')).toHaveAttribute('src', '/api/images/source-image-1/content');
      expect(within(fullscreenAnnotationList).getByRole('button', {
        name: 'Show fullscreen annotation External: Segmentation Overlay',
      })).toBeInTheDocument();
    });
    fireEvent.click(within(fullscreenAnnotationList).getByRole('button', {
      name: 'Show fullscreen annotation External: Segmentation Overlay',
    }));
    await waitFor(() => {
      expect(screen.getByAltText('Segmentation Overlay source fullscreen')).toHaveAttribute('src', '/api/images/source-image-1/content');
      expect(screen.getByAltText('Segmentation Overlay fullscreen')).toHaveAttribute('src', '/api/images/overlay-image-1/content');
    });

    const fullscreenModal = screen.getByAltText('Segmentation Overlay fullscreen').closest('.inspection-fullscreen-modal-content');
    const fullscreenGlobalVisibility = within(fullscreenModal).getByLabelText('Show annotations');
    fireEvent.click(fullscreenGlobalVisibility);
    expect(screen.queryByAltText('Segmentation Overlay source fullscreen')).not.toBeInTheDocument();
    expect(screen.getByAltText('Segmentation Overlay fullscreen')).toHaveAttribute('src', '/api/images/source-image-1/content');
    fireEvent.click(fullscreenGlobalVisibility);
    await waitFor(() => {
      expect(screen.getByAltText('Segmentation Overlay source fullscreen')).toHaveAttribute('src', '/api/images/source-image-1/content');
      expect(screen.getByAltText('Segmentation Overlay fullscreen')).toHaveAttribute('src', '/api/images/overlay-image-1/content');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));

    const fullscreenImage = screen.getByAltText('Segmentation Overlay fullscreen');
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 200 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 100 });
    fullscreenImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100 });
    dragFullscreenMouse(fullscreenImage, { clientX: 20, clientY: 20 }, { clientX: 80, clientY: 40 });

    await waitFor(() => {
      const postCall = global.fetch.mock.calls.find((call) => call[0].includes('/annotations') && call[1]?.method === 'POST');
      expect(postCall).toBeDefined();
      const body = JSON.parse(postCall[1].body);
      expect(body.image_id).toBe('overlay-image-1');
    });
  });

  test('lets fullscreen Draw box and Measure draw over existing annotations without cancelling', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          annotations: [
            {
              id: 'existing-line',
              image_id: 'part-basic-1-image-1',
              comment: 'Existing line',
              geometry: { line: { x1: 50, y1: 100, x2: 350, y2: 100, imageWidth: 400, imageHeight: 200 } },
              measurements: { length_mm: 15 },
            },
            {
              id: 'existing-box',
              image_id: 'part-basic-1-image-1',
              comment: 'Existing box',
              defect_class: 'Bounding Box',
              bbox: { x: 100, y: 40, width: 200, height: 120 },
              geometry: { box: { x: 100, y: 40, width: 200, height: 120, imageWidth: 400, imageHeight: 200 } },
            },
          ],
        },
      }],
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    fireEvent.click(screen.getByAltText('front-basic.png view'));

    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 200 });
    fullscreenImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });
    const overlay = () => screen.getByLabelText('fullscreen measurement overlay');
    const dragTargetCount = () => overlay().querySelectorAll('.inspection-annotation-drag-target').length;
    await waitFor(() => expect(dragTargetCount()).toBe(2));

    // Draw box: existing shapes drop their move targets, so passing over them
    // never leaves the image surface, and a drag that starts inside the
    // existing box draws a new box instead of grabbing the old one.
    const drawBox = screen.getByRole('button', { name: 'Draw box' });
    fireEvent.click(drawBox);
    expect(dragTargetCount()).toBe(0);
    expect(drawBox).toHaveClass('active');
    dragFullscreenMouse(fullscreenImage, { clientX: 150, clientY: 60 }, { clientX: 250, clientY: 140 });
    await waitFor(() => {
      const boxPost = global.fetch.mock.calls.find((call) => (
        call[0].includes('/annotations') && call[1]?.method === 'POST' && JSON.parse(call[1].body).geometry?.box
      ));
      expect(boxPost).toBeDefined();
      expect(JSON.parse(boxPost[1].body).bbox).toEqual({ x: 150, y: 60, width: 100, height: 80 });
    });

    // Measure: a line drawn across the existing line and box is created.
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }));
    expect(dragTargetCount()).toBe(0);
    dragFullscreenMouse(fullscreenImage, { clientX: 200, clientY: 20 }, { clientX: 200, clientY: 180 });
    await waitFor(() => {
      const linePost = global.fetch.mock.calls.find((call) => (
        call[0].includes('/annotations') && call[1]?.method === 'POST' && JSON.parse(call[1].body).geometry?.line
      ));
      expect(linePost).toBeDefined();
      expect(JSON.parse(linePost[1].body).geometry.line).toEqual(expect.objectContaining({ x1: 200, y1: 20, x2: 200, y2: 180 }));
    });
  });

  test('highlights, repositions, and deletes fullscreen measurement endpoints (Image lens)', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          annotations: [{
            id: 'measurement-endpoint-a',
            image_id: 'part-basic-1-image-1',
            comment: 'Endpoint check',
            geometry: { line: { x1: 100, y1: 80, x2: 280, y2: 160, imageWidth: 400, imageHeight: 200 } },
            measurements: { length_mm: 4.2, length_px: 196.98 },
            metadata: { measurement_color: '#3b82f6' },
          }],
        },
      }],
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    fireEvent.click(screen.getByAltText('front-basic.png view'));

    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 200 });
    fullscreenImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });

    fireEvent.click(screen.getByText('Endpoint check'));
    const endpointDot = await screen.findByLabelText('Reposition end endpoint for Endpoint check');
    expect(screen.getByLabelText('Reposition start endpoint for Endpoint check')).toBeInTheDocument();
    fireEvent.click(endpointDot, { clientX: 282, clientY: 160 });
    expect(screen.queryByTestId('fullscreen-measurement-zoom-lens')).not.toBeInTheDocument();
        fireEvent.click(endpointDot, { clientX: 280, clientY: 160 });

    await waitFor(() => {
      const patchCall = global.fetch.mock.calls.find((call) => call[0].includes('/annotations/measurement-endpoint-a') && call[1]?.method === 'PATCH');
      expect(patchCall).toBeDefined();
      const body = JSON.parse(patchCall[1].body);
      expect(body.geometry.line).toEqual(expect.objectContaining({ x2: 280, y2: 160 }));
      expect(body.measurements.length_px).toBeCloseTo(196.98, 2);
    });

    fireEvent.mouseMove(fullscreenImage, { clientX: 100, clientY: 80 });
    const startDot = await screen.findByLabelText('Reposition start endpoint for Endpoint check');
    fireEvent.click(startDot, { clientX: 100, clientY: 80 });
    fireEvent.click(fullscreenImage, { clientX: 120, clientY: 90 });
    await waitFor(() => {
      const patchCalls = global.fetch.mock.calls.filter((call) => call[0].includes('/annotations/measurement-endpoint-a') && call[1]?.method === 'PATCH');
      expect(patchCalls.length).toBeGreaterThan(1);
      const body = JSON.parse(patchCalls.at(-1)[1].body);
      expect(body.geometry.line.x1).toBeGreaterThanOrEqual(100);
      expect(body.geometry.line.y1).toBeGreaterThanOrEqual(80);
    });
    await waitFor(() => expect(screen.queryByTestId('fullscreen-measurement-zoom-lens')).not.toBeInTheDocument());

	    fireEvent.wheel(fullscreenImage, { deltaY: -80, clientX: 200, clientY: 100 });
	    const zoomLayer = document.querySelector('.inspection-fullscreen-image-zoom-layer');
	    expect(zoomLayer.style.transform).toBe('translate(0px, 0px) scale(1.15)');
	    expect(zoomLayer.style.transformOrigin).toBe('50% 50%');

	    fireEvent.mouseDown(fullscreenImage, { clientX: 200, clientY: 100, button: 0 });
	    fireEvent.mouseMove(fullscreenImage, { clientX: 240, clientY: 130 });
	    fireEvent.mouseUp(fullscreenImage, { clientX: 240, clientY: 130, button: 0 });
	    expect(zoomLayer.style.transform).toBe('translate(40px, 30px) scale(1.15)');

	    fireEvent.click(screen.getByRole('button', { name: 'Delete Endpoint check' }));
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/projects/proj-1/parts/part-basic-1/annotations/measurement-endpoint-a',
        { method: 'DELETE' },
      );
      expect(screen.getByTestId('fullscreen-annotation-list')).not.toHaveTextContent('Endpoint check');
    });
  });

  test('does not render fine-tune zoom lens overlay while editing endpoints', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          annotations: [{
            id: 'measurement-lens-overlay-a',
            image_id: 'part-basic-1-image-1',
            comment: 'Lens overlay check',
            geometry: { line: { x1: 80, y1: 50, x2: 260, y2: 120, imageWidth: 400, imageHeight: 200 } },
            measurements: { length_mm: 3.8, length_px: 193.13 },
            metadata: { measurement_color: '#22c55e' },
          }],
        },
      }],
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    fireEvent.click(screen.getByAltText('front-basic.png view'));

    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 200 });
    fullscreenImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });

    fireEvent.click(screen.getByText('Lens overlay check'));
    const endDot = await screen.findByLabelText('Reposition end endpoint for Lens overlay check');
    fireEvent.click(endDot, { clientX: 260, clientY: 120 });

    expect(screen.queryByLabelText('Measurement fine-tune overlay')).not.toBeInTheDocument();
  });

  test('commits endpoint using the clicked image position after annotation-column selection', async () => {
    mockWorkbenchFetch({
      ...scenarioByUser[0],
      parts: [{
        ...scenarioByUser[0].parts[0],
        metadata: {
          ...scenarioByUser[0].parts[0].metadata,
          annotations: [{
            id: 'measurement-lens-commit-a',
            image_id: 'part-basic-1-image-1',
            comment: 'Lens commit check',
            geometry: { line: { x1: 100, y1: 80, x2: 280, y2: 160, imageWidth: 400, imageHeight: 200 } },
            measurements: { length_mm: 4.2, length_px: 196.98 },
            metadata: { measurement_color: '#3b82f6' },
          }],
        },
      }],
    });
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
    fireEvent.click(screen.getByAltText('front-basic.png view'));

    const fullscreenImage = screen.getByAltText(/fullscreen$/i);
    Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 400 });
    Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 200 });
    fullscreenImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });

    fireEvent.click(screen.getByText('Lens commit check'));
    const endDot = await screen.findByLabelText('Reposition end endpoint for Lens commit check');
    fireEvent.click(endDot, { clientX: 280, clientY: 160 });

    fireEvent.mouseMove(fullscreenImage, { clientX: 320, clientY: 170 });
    fireEvent.click(fullscreenImage, { clientX: 120, clientY: 45 });

    await waitFor(() => {
      const patchCall = global.fetch.mock.calls.find((call) => call[0].includes('/annotations/measurement-lens-commit-a') && call[1]?.method === 'PATCH');
      expect(patchCall).toBeDefined();
      const body = JSON.parse(patchCall[1].body);
      expect(body.geometry.line).toEqual(expect.objectContaining({ x2: 120, y2: 45 }));
    });
  });

  test('assigned overlays are visible by default on PT1 part selection', async () => {
    const views = ['front', 'back'];
    const parts = [1, 2, 3].map((partNumber) => {
      const sourceImages = views.flatMap((view) => {
        const baseFilename = `part-${partNumber}-${view}.png`;
        const baseImageId = `part-${partNumber}-${view}-source`;
        return [
          {
            filename: baseFilename,
            image_id: baseImageId,
            side: view,
            modality: 'visual',
            overlay: false,
          },
          {
            filename: `part-${partNumber}-${view}-overlay.png`,
            image_id: `part-${partNumber}-${view}-overlay`,
            side: view,
            modality: 'overlay',
            overlay: true,
            overlay_base_image_id: baseImageId,
            overlay_base_filename: baseFilename,
          },
        ];
      });
      return {
        id: `part-overlay-${partNumber}`,
        batch_id: 'batch-overlay',
        serial_number: `SN-OVERLAY-${partNumber}`,
        display_name: `Overlay Part ${partNumber}`,
        review_state: 'in_review',
        metadata: {
          configured_views: views,
          modalities: ['visual', 'overlay'],
          view_images: {
            front: `part-${partNumber}-front.png`,
            back: `part-${partNumber}-back.png`,
          },
          source_images: sourceImages,
        },
      };
    });

    mockWorkbenchFetch({
      user: 'assigned-overlays',
      batches: [{ id: 'batch-overlay', name: 'Batch Overlay' }],
      parts,
      workspaceState: {
        selected_batch_id: 'batch-overlay',
        selected_part_id: 'part-overlay-1',
        inspector: { image_enabled: true, modalities: ['visual'], view_name: 'front' },
      },
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByText('Overlay Part 1').length).toBeGreaterThan(0));
    expect(screen.getByText('Overlay Part 2')).toBeInTheDocument();
    expect(screen.getByText('Overlay Part 3')).toBeInTheDocument();

    expect(screen.queryByLabelText('Image categories')).not.toBeInTheDocument();
    const layerControls = screen.getByLabelText('Overlay Part 1 layer toggles');
    const sourceToggle = within(layerControls).getByRole('button', { name: 'SOURCE' });
    const overlayToggle = within(layerControls).getByRole('button', { name: 'OVERLAY' });
    expect(sourceToggle).toHaveAttribute('aria-pressed', 'true');
    expect(overlayToggle).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getAllByTestId('inspection-overlay-composite')).toHaveLength(2));
    expect(screen.getAllByAltText('part-1-front.png source')).toHaveLength(1);
    expect(screen.getAllByAltText('part-1-front-overlay.png overlay')).toHaveLength(1);
    expect(screen.getByText('part-1-front-overlay.png')).toBeInTheDocument();
    expect(screen.getByText('part-1-back-overlay.png')).toBeInTheDocument();
    expect(screen.getByText('Overlay: part-1-front-overlay.png')).toBeInTheDocument();
    expect(screen.getByText('Overlay: part-1-back-overlay.png')).toBeInTheDocument();
    expect(screen.getAllByAltText('part-1-back.png source')).toHaveLength(1);
    expect(screen.getAllByAltText('part-1-back-overlay.png overlay')).toHaveLength(1);
    expect(screen.queryByAltText('part-1-front.png view')).not.toBeInTheDocument();
    expect(overlayToggle).toHaveAttribute('aria-pressed', 'true');
  });

  test('part summary modality buttons toggle matching images in the view window', async () => {
    mockWorkbenchFetch({
      user: 'modality-toggle',
      batches: [{ id: 'batch-modal', name: 'Batch Modal' }],
      parts: [
        {
          id: 'part-modal-1',
          batch_id: 'batch-modal',
          serial_number: 'SN-MODAL-1',
          display_name: 'Modal Part',
          review_state: 'in_review',
          metadata: {
            configured_views: ['front'],
            modalities: ['visual', 'thermal'],
            view_images: { front: 'modal-front-visual.png' },
            source_images: [
              { filename: 'modal-front-visual.png', image_id: 'modal-visual-image', side: 'front', modality: 'visual', overlay: false },
              { filename: 'modal-front-thermal.png', image_id: 'modal-thermal-image', side: 'front', modality: 'thermal', overlay: true },
            ],
          },
        },
      ],
      workspaceState: { inspector: { image_enabled: true, modalities: ['visual'], view_name: 'front' } },
      projectConfiguration: {
        image_modalities: [
          { id: 'visual', label: 'Visual' },
          { id: 'thermal', label: 'Thermal' },
        ],
      },
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByText('Modal Part').length).toBeGreaterThan(0));
    expect(screen.getAllByAltText(/^(?:modal-front-visual\.png|modal-front-thermal\.png) view$/)).toHaveLength(1);

    const partModalityToggles = screen.getByLabelText('Modal Part modality toggles');
    expect(within(partModalityToggles).getByRole('button', { name: 'ALL' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(within(partModalityToggles).getByRole('button', { name: 'thermal' }));
    await waitFor(() => expect(screen.getAllByAltText(/^(?:modal-front-visual\.png|modal-front-thermal\.png) view$/)).toHaveLength(1));
    expect(screen.getByAltText(/^(?:modal-front-visual\.png|modal-front-thermal\.png) view$/)).toHaveAttribute('src', '/api/images/modal-thermal-image/content');
    expect(within(partModalityToggles).getByRole('button', { name: 'visual' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(partModalityToggles).getByRole('button', { name: 'thermal' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(partModalityToggles).getByRole('button', { name: 'ALL' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(within(partModalityToggles).getByRole('button', { name: 'visual' }));
    await waitFor(() => expect(screen.getAllByAltText(/^(?:modal-front-visual\.png|modal-front-thermal\.png) view$/)).toHaveLength(1));
    expect(screen.getByAltText(/^(?:modal-front-visual\.png|modal-front-thermal\.png) view$/)).toHaveAttribute('src', '/api/images/modal-visual-image/content');

    fireEvent.click(within(partModalityToggles).getByRole('button', { name: 'ALL' }));
    await waitFor(() => expect(screen.getAllByAltText(/^(?:modal-front-visual\.png|modal-front-thermal\.png) view$/)).toHaveLength(2));
    expect(within(partModalityToggles).getByRole('button', { name: 'ALL' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(screen.getByLabelText('Modal Part view toggles')).getByRole('button', { name: 'front' }));
    await waitFor(() => expect(screen.getAllByAltText(/^(?:modal-front-visual\.png|modal-front-thermal\.png) view$/)).toHaveLength(2));
  });



  test('All part aggregates view and modality filters across visible parts and collapses rows', async () => {
    mockWorkbenchFetch({
      user: 'all-part-aggregate',
      batches: [{ id: 'batch-all', name: 'Batch All' }],
      parts: [
        {
          id: 'part-all-1',
          batch_id: 'batch-all',
          serial_number: 'SN-ALL-1',
          display_name: 'All Part A',
          review_state: 'unreviewed',
          metadata: {
            configured_views: ['top', 'side'],
            modalities: ['optical', 'thermal'],
            view_images: { top: 'part-a-top-optical.png', side: 'part-a-side-thermal.png' },
            source_images: [
              { filename: 'part-a-top-optical.png', image_id: 'all-a-top-optical', side: 'top', modality: 'optical', overlay: false },
              { filename: 'part-a-side-thermal.png', image_id: 'all-a-side-thermal', side: 'side', modality: 'thermal', overlay: false },
            ],
            annotations: [],
          },
        },
        {
          id: 'part-all-2',
          batch_id: 'batch-all',
          serial_number: 'SN-ALL-2',
          display_name: 'All Part B',
          review_state: 'pass',
          metadata: {
            configured_views: ['top', 'side'],
            modalities: ['optical', 'thermal'],
            view_images: { top: 'part-b-top-optical.png', side: 'part-b-side-thermal.png' },
            source_images: [
              { filename: 'part-b-top-optical.png', image_id: 'all-b-top-optical', side: 'top', modality: 'optical', overlay: false },
              { filename: 'part-b-side-thermal.png', image_id: 'all-b-side-thermal', side: 'side', modality: 'thermal', overlay: false },
            ],
            annotations: [],
          },
        },
      ],
      workspaceState: {
        selected_batch_id: 'batch-all',
        selected_part_id: '__all_parts__',
        inspector: { image_enabled: true, modalities: ['optical'], view_name: 'top' },
      },
      projectConfiguration: {
        image_modalities: [
          { id: 'optical', label: 'Optical' },
          { id: 'thermal', label: 'Thermal' },
        ],
      },
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    const viewAllImagesTab = await screen.findByRole('tab', { name: 'View All Images' });
    fireEvent.click(viewAllImagesTab);
    await waitFor(() => expect(viewAllImagesTab).toHaveAttribute('aria-selected', 'true'));
    const allRow = document.querySelector('.workbench-part-row-all');
    const rows = document.querySelectorAll('.workbench-part-row');
    expect(rows[0]).toHaveTextContent('All Images');
    expect(allRow).toHaveClass('selected');
    await waitFor(() => expect(screen.getAllByAltText(/^(?:part-a-top-optical\.png|part-b-top-optical\.png) view$/)).toHaveLength(2));
    expect(screen.getAllByText('All Part A').length).toBeGreaterThan(0);
    expect(screen.getAllByText('All Part B').length).toBeGreaterThan(0);
    expect(Array.from(document.querySelectorAll('.inspection-image-part-label')).map((element) => element.textContent)).toEqual([
      'All Part A',
      'All Part B',
    ]);

    const { menu } = await openSortMenu();
    fireEvent.click(within(menu).getByRole('button', { name: 'Primary image sort direction: ascending' }));
    fireEvent.click(within(menu).getByRole('button', { name: 'Apply sort' }));
    await waitFor(() => {
      expect(Array.from(document.querySelectorAll('.inspection-image-part-label')).map((element) => element.textContent)).toEqual([
        'All Part B',
        'All Part A',
      ]);
    });
    expect(getImageOrderSaveCalls()).toHaveLength(0);

    fireEvent.click(within(screen.getByLabelText('All Images modality toggles')).getByRole('button', { name: 'thermal' }));
    await waitFor(() => expect(screen.queryByAltText(/^(?:part-a-top-optical\.png|part-b-top-optical\.png) view$/)).not.toBeInTheDocument());
    expect(screen.getAllByAltText(/^(?:part-a-side-thermal\.png|part-b-side-thermal\.png) view$/)).toHaveLength(2);
    expect(within(screen.getByLabelText('All Images modality toggles')).getByRole('button', { name: 'ALL' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(within(screen.getByLabelText('All Images modality toggles')).getByRole('button', { name: 'ALL' }));
    await waitFor(() => expect(screen.getAllByAltText(/^(?:part-a-top-optical\.png|part-b-top-optical\.png) view$/)).toHaveLength(2));
    expect(screen.getAllByAltText(/^(?:part-a-side-thermal\.png|part-b-side-thermal\.png) view$/)).toHaveLength(2);
    expect(within(screen.getByLabelText('All Images modality toggles')).getByRole('button', { name: 'ALL' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(screen.getByLabelText('All Images view toggles')).getByRole('button', { name: 'top' }));
    await waitFor(() => expect(screen.getAllByAltText(/^(?:part-a-top-optical\.png|part-b-top-optical\.png) view$/)).toHaveLength(2));
    expect(screen.queryByAltText(/^(?:part-a-side-thermal\.png|part-b-side-thermal\.png) view$/)).not.toBeInTheDocument();
    expect(within(screen.getByLabelText('All Images view toggles')).getByRole('button', { name: 'ALL' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(within(screen.getByLabelText('All Images view toggles')).getByRole('button', { name: 'ALL' }));
    await waitFor(() => expect(screen.getAllByAltText(/^(?:part-a-side-thermal\.png|part-b-side-thermal\.png) view$/)).toHaveLength(2));
    expect(within(screen.getByLabelText('All Images view toggles')).getByRole('button', { name: 'ALL' })).toHaveAttribute('aria-pressed', 'true');

    const collapseAll = within(allRow).getByRole('button', { name: 'Collapse row' });
    fireEvent.click(collapseAll);
    expect(allRow).toHaveClass('collapsed');
    expect(within(allRow).queryByLabelText('All Images view toggles')).not.toBeInTheDocument();
    expect(within(allRow).getByRole('button', { name: 'Expand row' })).toBeInTheDocument();

    const viewPartsTab = screen.getByRole('tab', { name: 'View Parts' });
    fireEvent.click(viewPartsTab);
    await waitFor(() => expect(viewPartsTab).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByLabelText('All Part A view toggles')).toBeInTheDocument();
    expect(screen.getByLabelText('All Part B view toggles')).toBeInTheDocument();
  });

  test('part summary layer filters deselect All on meta and real part rows', async () => {
    const parts = [
      {
        id: 'part-layer-a',
        batch_id: 'batch-layer',
        serial_number: 'SN-LAYER-A',
        display_name: 'Layer Part A',
        review_state: 'unreviewed',
        metadata: {
          configured_views: ['front'],
          modalities: ['visual'],
          view_images: { front: 'layer-a-front.png' },
          source_images: [
            { filename: 'layer-a-front.png', image_id: 'layer-a-front', side: 'front', modality: 'visual', overlay: false },
            {
              filename: 'layer-a-overlay.png',
              image_id: 'layer-a-overlay',
              side: 'front',
              modality: 'overlay',
              overlay: true,
              overlay_base_image_id: 'layer-a-front',
              overlay_base_filename: 'layer-a-front.png',
            },
          ],
        },
      },
      {
        id: 'part-layer-b',
        batch_id: 'batch-layer',
        serial_number: 'SN-LAYER-B',
        display_name: 'Layer Part B',
        review_state: 'unreviewed',
        metadata: {
          configured_views: ['front'],
          modalities: ['visual'],
          view_images: { front: 'layer-b-front.png' },
          source_images: [
            { filename: 'layer-b-front.png', image_id: 'layer-b-front', side: 'front', modality: 'visual', overlay: false },
            {
              filename: 'layer-b-overlay.png',
              image_id: 'layer-b-overlay',
              side: 'front',
              modality: 'overlay',
              overlay: true,
              overlay_base_image_id: 'layer-b-front',
              overlay_base_filename: 'layer-b-front.png',
            },
          ],
        },
      },
    ];

    mockWorkbenchFetch({
      user: 'layer-filter-all-state',
      batches: [{ id: 'batch-layer', name: 'Batch Layer' }],
      parts,
      workspaceState: {
        selected_batch_id: 'batch-layer',
        selected_part_id: '__all_parts__',
        inspector: { image_enabled: true, modalities: ['visual'], view_name: 'front' },
      },
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByTestId('inspection-overlay-composite')).toHaveLength(2));

    fireEvent.click(within(screen.getByLabelText('All Images layer toggles')).getByRole('button', { name: 'SOURCE' }));
    await waitFor(() => expect(screen.getAllByAltText(/^(?:layer-a-front\.png|layer-a-overlay\.png|layer-b-front\.png|layer-b-overlay\.png) view$/)).toHaveLength(2));
    expect(screen.queryByTestId('inspection-overlay-composite')).not.toBeInTheDocument();
    expect(within(screen.getByLabelText('All Images layer toggles')).getByRole('button', { name: 'ALL' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(within(screen.getByLabelText('All Images layer toggles')).getByRole('button', { name: 'ALL' }));
    await waitFor(() => expect(screen.getAllByTestId('inspection-overlay-composite')).toHaveLength(2));
    expect(within(screen.getByLabelText('All Images layer toggles')).getByRole('button', { name: 'ALL' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('All part ignores stale saved modalities that would hide every loaded image', async () => {
    mockWorkbenchFetch({
      user: 'all-part-stale-modalities',
      batches: [{ id: 'batch-all-stale', name: 'Batch All Stale' }],
      parts: [
        {
          id: 'part-all-stale-1',
          batch_id: 'batch-all-stale',
          serial_number: 'SN-STALE-1',
          display_name: 'All Stale A',
          review_state: 'unreviewed',
          metadata: {
            configured_views: ['top'],
            modalities: ['optical'],
            view_images: { top: 'stale-a-top-optical.png' },
            source_images: [
              { filename: 'stale-a-top-optical.png', image_id: 'stale-a-top-optical', side: 'top', modality: 'optical', overlay: false },
            ],
            annotations: [],
          },
        },
        {
          id: 'part-all-stale-2',
          batch_id: 'batch-all-stale',
          serial_number: 'SN-STALE-2',
          display_name: 'All Stale B',
          review_state: 'unreviewed',
          metadata: {
            configured_views: ['side'],
            modalities: ['thermal'],
            view_images: { side: 'stale-b-side-thermal.png' },
            source_images: [
              { filename: 'stale-b-side-thermal.png', image_id: 'stale-b-side-thermal', side: 'side', modality: 'thermal', overlay: false },
            ],
            annotations: [],
          },
        },
      ],
      workspaceState: {
        selected_batch_id: 'batch-all-stale',
        selected_part_id: '__all_parts__',
        inspector: { image_enabled: true, modalities: ['visual'], view_name: 'front' },
      },
      projectConfiguration: {
        image_modalities: [
          { id: 'optical', label: 'Optical' },
          { id: 'thermal', label: 'Thermal' },
        ],
      },
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByAltText('stale-a-top-optical (1).png view')).toHaveLength(1));
    expect(screen.getAllByAltText('stale-b-side-thermal (1).png view')).toHaveLength(1);
    expect(screen.queryByText('No mapped images match the current filters.')).not.toBeInTheDocument();
    const modalityToggles = screen.getByLabelText('All Images modality toggles');
    expect(within(modalityToggles).getByRole('button', { name: 'optical' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(modalityToggles).getByRole('button', { name: 'thermal' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('All part shows source images whose modalities are not in project configuration', async () => {
    mockWorkbenchFetch({
      user: 'all-part-unconfigured-source-modalities',
      batches: [{ id: 'batch-all-unconfigured', name: 'Batch All Unconfigured' }],
      parts: [
        {
          id: 'part-all-unconfigured-1',
          batch_id: 'batch-all-unconfigured',
          serial_number: 'SN-UNCONFIGURED-1',
          display_name: 'All Unconfigured A',
          review_state: 'unreviewed',
          metadata: {
            configured_views: ['top'],
            modalities: ['optical'],
            view_images: { top: 'unconfigured-a-top-optical.png' },
            source_images: [
              { filename: 'unconfigured-a-top-optical.png', image_id: 'unconfigured-a-top-optical', side: 'top', modality: 'optical', overlay: false },
            ],
            annotations: [],
          },
        },
        {
          id: 'part-all-unconfigured-2',
          batch_id: 'batch-all-unconfigured',
          serial_number: 'SN-UNCONFIGURED-2',
          display_name: 'All Unconfigured B',
          review_state: 'unreviewed',
          metadata: {
            configured_views: ['side'],
            modalities: ['thermal'],
            view_images: { side: 'unconfigured-b-side-thermal.png' },
            source_images: [
              { filename: 'unconfigured-b-side-thermal.png', image_id: 'unconfigured-b-side-thermal', side: 'side', modality: 'thermal', overlay: false },
            ],
            annotations: [],
          },
        },
      ],
      workspaceState: {
        selected_batch_id: 'batch-all-unconfigured',
        selected_part_id: '__all_parts__',
        inspector: { image_enabled: true, modalities: [], view_name: '' },
      },
      projectConfiguration: {
        image_modalities: [{ id: 'visual', label: 'Visual' }],
      },
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByAltText('unconfigured-a-top-optical (1).png view')).toHaveLength(1));
    expect(screen.getAllByAltText('unconfigured-b-side-thermal (1).png view')).toHaveLength(1);
    expect(screen.queryByText('No mapped images match the current filters.')).not.toBeInTheDocument();
  });

  test('part summary keeps segmentation and heatmap overlays in the layers row', async () => {
    mockWorkbenchFetch({
      user: 'overlay-modality-toggle',
      batches: [{ id: 'batch-overlay-modal', name: 'Batch Overlay Modal' }],
      parts: [
        {
          id: 'part-overlay-modal-1',
          batch_id: 'batch-overlay-modal',
          serial_number: 'SN-OVERLAY-MODAL-1',
          display_name: 'Overlay Modality Part',
          review_state: 'in_review',
          metadata: {
            configured_views: ['front'],
            modalities: ['visual', 'segmentation', 'heatmap'],
            view_images: { front: 'overlay-modal-front.png' },
            source_images: [
              { filename: 'overlay-modal-front.png', image_id: 'overlay-modal-source', side: 'front', modality: 'visual', overlay: false },
              {
                filename: 'overlay-modal-segmentation.png',
                image_id: 'overlay-modal-segmentation',
                side: 'front',
                modality: 'segmentation',
                overlay: true,
                overlay_base_image_id: 'overlay-modal-source',
                overlay_base_filename: 'overlay-modal-front.png',
              },
              {
                filename: 'overlay-modal-heatmap.png',
                image_id: 'overlay-modal-heatmap',
                side: 'front',
                modality: 'heatmap',
                overlay: true,
                overlay_base_image_id: 'overlay-modal-source',
                overlay_base_filename: 'overlay-modal-front.png',
              },
            ],
          },
        },
      ],
      workspaceState: { inspector: { image_enabled: true, modalities: ['visual'], view_name: 'front' } },
      projectConfiguration: {
        image_modalities: [{ id: 'visual', label: 'Visual' }],
      },
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByText('Overlay Modality Part').length).toBeGreaterThan(0));
    const modalityToggles = screen.getByLabelText('Overlay Modality Part modality toggles');
    expect(within(modalityToggles).getByRole('button', { name: 'visual' })).toBeInTheDocument();
    expect(within(modalityToggles).queryByRole('button', { name: 'segmentation' })).not.toBeInTheDocument();
    expect(within(modalityToggles).queryByRole('button', { name: 'heatmap' })).not.toBeInTheDocument();

    const layerToggles = screen.getByLabelText('Overlay Modality Part layer toggles');
    const overlayToggle = within(layerToggles).getByRole('button', { name: 'OVERLAY' });
    expect(overlayToggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByAltText(/^(?:overlay-modal-front\.png|overlay-modal-segmentation\.png|overlay-modal-heatmap\.png) overlay$/)).toHaveLength(2);

    fireEvent.click(overlayToggle);
    await waitFor(() => expect(screen.getAllByAltText(/^(?:overlay-modal-front\.png|overlay-modal-segmentation\.png|overlay-modal-heatmap\.png) overlay$/)).toHaveLength(2));
    expect(within(layerToggles).getByRole('button', { name: 'SOURCE' })).toHaveAttribute('aria-pressed', 'false');
    expect(overlayToggle).toHaveAttribute('aria-pressed', 'true');
    expect(within(layerToggles).getByRole('button', { name: 'ALL' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(within(layerToggles).getByRole('button', { name: 'ALL' }));
    await waitFor(() => expect(screen.getAllByAltText(/^(?:overlay-modal-front\.png|overlay-modal-segmentation\.png|overlay-modal-heatmap\.png) overlay$/)).toHaveLength(2));
    expect(within(layerToggles).getByRole('button', { name: 'ALL' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('shows non-overlay mixed-modality source images alongside configured view images', async () => {
    mockWorkbenchFetch({
      user: 'mixed-modality-source',
      batches: [{ id: 'batch-mixed', name: 'Batch Mixed' }],
      parts: [
        {
          id: 'part-mixed-1',
          batch_id: 'batch-mixed',
          serial_number: 'SN-MIXED-1',
          display_name: 'Mixed Modality Part',
          review_state: 'in_review',
          metadata: {
            configured_views: ['front'],
            modalities: ['visual', 'thermal'],
            view_images: { front: 'SN-MIXED-1_front_visual.png' },
            source_images: [
              { filename: 'SN-MIXED-1_front_visual.png', image_id: 'mixed-visual-image', side: 'front', modality: 'visual', overlay: false },
              { filename: 'SN-MIXED-1_front_thermal.png', image_id: 'mixed-thermal-image', side: 'front', modality: 'thermal', overlay: false },
            ],
          },
        },
      ],
      workspaceState: { inspector: { image_enabled: true, modalities: ['visual', 'thermal'], view_name: 'front' } },
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByText('Mixed Modality Part').length).toBeGreaterThan(0));
    const modalityToggles = screen.getByLabelText('Mixed Modality Part modality toggles');
    expect(within(modalityToggles).getByRole('button', { name: 'visual' })).toBeInTheDocument();
    expect(within(modalityToggles).getByRole('button', { name: 'thermal' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByAltText(/^(?:SN-MIXED-1_front_visual\.png|SN-MIXED-1_front_thermal\.png) view$/)).toHaveLength(2));
    const visibleImageSources = screen.getAllByAltText(/^(?:SN-MIXED-1_front_visual\.png|SN-MIXED-1_front_thermal\.png) view$/).map((image) => image.getAttribute('src'));
    expect(visibleImageSources).toEqual(expect.arrayContaining([
      '/api/images/mixed-visual-image/content',
      '/api/images/mixed-thermal-image/content',
    ]));
  });

  test('red team: keeps same-side adversarial filenames from hiding different modalities', async () => {
    mockWorkbenchFetch({
      user: 'mixed-modality-red-team',
      batches: [{ id: 'batch-red-team', name: 'Batch Red Team' }],
      parts: [
        {
          id: 'part-red-team-1',
          batch_id: 'batch-red-team',
          serial_number: 'SN_RED_TEAM_001',
          display_name: 'Red Team Mixed Part',
          review_state: 'in_review',
          metadata: {
            configured_views: ['front'],
            modalities: ['visual', 'infrared', 'uv'],
            view_images: { front: 'SN_RED_TEAM_001__front__visual.png' },
            source_images: [
              { filename: 'SN_RED_TEAM_001__front__visual.png', image_id: 'red-team-visual', side: 'front', modality: 'visual', overlay: 'false' },
              { filename: 'SN_RED_TEAM_001__front__visual.backup.infrared.png', image_id: 'red-team-infrared', side: 'front', modality: 'infrared', overlay: 'false' },
              { filename: 'SN_RED_TEAM_001__front__visual.backup.uv.png', image_id: 'red-team-uv', side: 'front', modality: 'uv', overlay: 'false' },
            ],
          },
        },
      ],
      workspaceState: {},
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByText('Red Team Mixed Part').length).toBeGreaterThan(0));
    const modalityToggles = screen.getByLabelText('Red Team Mixed Part modality toggles');
    expect(within(modalityToggles).getByRole('button', { name: 'visual' })).toBeInTheDocument();
    expect(within(modalityToggles).getByRole('button', { name: 'infrared' })).toBeInTheDocument();
    expect(within(modalityToggles).getByRole('button', { name: 'uv' })).toBeInTheDocument();
    expect(within(modalityToggles).getByRole('button', { name: 'visual' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(modalityToggles).getByRole('button', { name: 'infrared' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(modalityToggles).getByRole('button', { name: 'uv' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.getAllByAltText(/^SN_RED_TEAM_001__front__visual(?: \(1\))?(?:\.backup\.infrared|\.backup\.uv)?\.png view$/)).toHaveLength(3));
  });

  test('does not duplicate original front and back images from source_images when view_images exists', async () => {
    mockWorkbenchFetch({
      user: 'dedupe-originals',
      batches: [{ id: 'batch-dedupe', name: 'Batch Dedupe' }],
      parts: [
        {
          id: 'part-dedupe-1',
          batch_id: 'batch-dedupe',
          serial_number: 'SN-DEDUPE-1',
          display_name: 'Dedupe Part',
          review_state: 'in_review',
          metadata: {
            configured_views: ['front', 'back'],
            view_images: { front: 'front.png', back: 'back.png' },
            source_images: [
              { filename: 'front.png', image_id: 'front-image-1', side: 'front', modality: 'visual', overlay: false },
              { filename: 'back.png', image_id: 'back-image-1', side: 'back', modality: 'visual', overlay: false },
            ],
          },
        },
      ],
      workspaceState: {},
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByText('Dedupe Part').length).toBeGreaterThan(0));
    expect(screen.getAllByAltText('front.png view')).toHaveLength(1);
    expect(screen.getAllByAltText('back.png view')).toHaveLength(1);
    expect(screen.queryByText('IMAGE 1')).not.toBeInTheDocument();
    expect(screen.queryByText('IMAGE 2')).not.toBeInTheDocument();
  });

  test('keeps distinct image IDs inspectable when they share the same filename', async () => {
    mockWorkbenchFetch({
      user: 'same-filename-distinct-ids',
      batches: [{ id: 'batch-shared-name', name: 'Batch Shared Name' }],
      parts: [
        {
          id: 'part-shared-name',
          batch_id: 'batch-shared-name',
          serial_number: 'SN-SHARED-NAME',
          display_name: 'Shared Filename Part',
          review_state: 'in_review',
          metadata: {
            configured_views: ['front', 'back'],
            source_images: [
              { filename: 'capture.png', image_id: 'capture-front-id', side: 'front', modality: 'visual', overlay: false },
              { filename: 'capture.png', image_id: 'capture-back-id', side: 'back', modality: 'visual', overlay: false },
            ],
          },
        },
      ],
      workspaceState: {},
    });

    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);

    await waitFor(() => expect(screen.getAllByText('Shared Filename Part').length).toBeGreaterThan(0));
    // Both images stay inspectable; duplicate filenames get display ordinals.
    const tiles = screen.getAllByAltText(/^capture(?: \(1\))?\.png view$/);
    expect(tiles).toHaveLength(2);
    expect(tiles.map((tile) => tile.getAttribute('src')).sort()).toEqual([
      '/api/images/capture-back-id/content',
      '/api/images/capture-front-id/content',
    ]);
  });

  test('renders center pane tile fallbacks, and crop subtitles', async () => {
    const tileScenario = {
      user: 'tile-fallbacks',
      workspaceState: { selected_part_id: 'part-tiles-1' },
      batches: [],
      parts: [{
        id: 'part-tiles-1',
        batch_id: null,
        serial_number: 'SN-TILES-1',
        display_name: 'Tile Part',
        review_state: 'unreviewed',
        metadata: {
          configured_views: ['front', 'back'],
          modalities: ['visual'],
          view_images: { front: 'tile-front.png' },
          source_images: [
            { filename: 'tile-crop.png', image_id: 'tile-crop-id', modality: 'visual', overlay: false, crop_child_image: true, crop_subtitle: 'Feature 1' },
          ],
          annotations: [],
        },
      }],
      projectImages: [
        { id: 'tile-front-id', filename: 'tile-front.png', metadata: {} },
        { id: 'tile-crop-id', filename: 'tile-crop.png', metadata: { crop_child_image: true } },
      ],
    };
    mockWorkbenchFetch(tileScenario);
    const { unmount } = render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getByAltText('tile-front.png view')).toBeInTheDocument());
    const subtitle = screen.getByDisplayValue('Feature 1');
    expect(subtitle).toHaveClass('view-cell-subtitle-input');
    expect(subtitle).not.toBeDisabled();
    fireEvent.change(subtitle, { target: { value: 'Feature 2' } });
    expect(screen.getByDisplayValue('Feature 2')).toBeInTheDocument();
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      '/api/projects/proj-1/parts/part-tiles-1/source-images/tile-crop-id',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ crop_subtitle: 'Feature 2' }) }),
    ));
    expect(screen.getByLabelText('Filename tile-crop.png').closest('.view-cell')).toHaveAttribute('role', 'button');
    unmount();

    mockWorkbenchFetch(tileScenario);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" readOnly />);
    await waitFor(() => expect(screen.getByAltText('tile-front.png view')).toBeInTheDocument());
    expect(screen.getByDisplayValue('Feature 1')).toBeDisabled();
  });

  test('shows hidden image placeholders when the saved inspector disables images', async () => {
    mockWorkbenchFetch(scenarioByUser[1]);
    render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
    await waitFor(() => expect(screen.getAllByText('Image hidden').length).toBeGreaterThan(0));
    expect(document.querySelector('.view-board img.inspection-view-image')).toBeNull();
  });

  describe('annotation tool usability fixes', () => {
    const annotationPosts = (kind) => global.fetch.mock.calls
      .filter((call) => call[0].includes('/annotations') && call[1]?.method === 'POST')
      .map((call) => JSON.parse(call[1].body))
      .filter((body) => Boolean(body.geometry?.[kind]));

    const setupTile = async () => {
      mockWorkbenchFetch(scenarioByUser[0]);
      render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
      const tileImage = await screen.findByAltText('front-basic.png view');
      Object.defineProperty(tileImage, 'naturalWidth', { configurable: true, value: 400 });
      Object.defineProperty(tileImage, 'naturalHeight', { configurable: true, value: 200 });
      tileImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });
      return tileImage;
    };

    const setupFullscreen = async () => {
      const tileImage = await setupTile();
      fireEvent.click(tileImage);
      const fullscreenImage = screen.getByAltText(/fullscreen$/i);
      Object.defineProperty(fullscreenImage, 'naturalWidth', { configurable: true, value: 400 });
      Object.defineProperty(fullscreenImage, 'naturalHeight', { configurable: true, value: 200 });
      fullscreenImage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 });
      return fullscreenImage;
    };

    test('tile Measure and Draw box stay selected and every new shape uses the same color', async () => {
      const tileImage = await setupTile();
      const measureButton = screen.getByRole('button', { name: 'Measure on tiles' });
      fireEvent.click(measureButton);
      dragTilePointer(tileImage, { clientX: 20, clientY: 20 }, { clientX: 120, clientY: 60 });
      await waitFor(() => expect(annotationPosts('line')).toHaveLength(1));
      expect(measureButton).toHaveClass('active');
      dragTilePointer(tileImage, { clientX: 30, clientY: 120 }, { clientX: 200, clientY: 150 });
      dragTilePointer(tileImage, { clientX: 250, clientY: 20 }, { clientX: 350, clientY: 180 });
      await waitFor(() => expect(annotationPosts('line')).toHaveLength(3));
      expect(measureButton).toHaveClass('active');

      const boxButton = screen.getByRole('button', { name: 'Draw box on tiles' });
      fireEvent.click(boxButton);
      dragTilePointer(tileImage, { clientX: 10, clientY: 10 }, { clientX: 60, clientY: 50 });
      dragTilePointer(tileImage, { clientX: 100, clientY: 100 }, { clientX: 180, clientY: 160 });
      await waitFor(() => expect(annotationPosts('box')).toHaveLength(2));
      expect(boxButton).toHaveClass('active');

      const colors = [...annotationPosts('line'), ...annotationPosts('box')]
        .map((body) => body.metadata.annotation_color);
      expect(new Set(colors)).toEqual(new Set(['#3b82f6']));
    });

    test('Escape cancels a tile shape in progress first, then turns the tool off', async () => {
      const tileImage = await setupTile();
      const boxButton = screen.getByRole('button', { name: 'Draw box on tiles' });
      fireEvent.click(boxButton);
      fireCoordinatePointerEvent(tileImage, 'pointerdown', { clientX: 10, clientY: 10, button: 0, pointerId: 1 });
      fireCoordinatePointerEvent(tileImage, 'pointermove', { clientX: 90, clientY: 90, pointerId: 1 });
      await waitFor(() => expect(screen.getByLabelText('tile measurement overlay')).toHaveTextContent('Width'));
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(screen.getByLabelText('tile measurement overlay')).not.toHaveTextContent('Width'));
      expect(boxButton).toHaveClass('active');
      fireCoordinatePointerEvent(tileImage, 'pointerup', { clientX: 90, clientY: 90, button: 0, pointerId: 1 });
      expect(annotationPosts('box')).toHaveLength(0);

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(boxButton).not.toHaveClass('active');
    });

    test('a cancelled tile pointer keeps the tool selected', async () => {
      const tileImage = await setupTile();
      const measureButton = screen.getByRole('button', { name: 'Measure on tiles' });
      fireEvent.click(measureButton);
      fireCoordinatePointerEvent(tileImage, 'pointerdown', { clientX: 10, clientY: 10, button: 0, pointerId: 1 });
      fireCoordinatePointerEvent(tileImage, 'pointercancel', { clientX: 10, clientY: 10, pointerId: 1 });
      expect(measureButton).toHaveClass('active');
      dragTilePointer(tileImage, { clientX: 20, clientY: 20 }, { clientX: 120, clientY: 60 });
      await waitFor(() => expect(annotationPosts('line')).toHaveLength(1));
    });

    test('Escape typed into a text field does not turn the tool off', async () => {
      await setupTile();
      const measureButton = screen.getByRole('button', { name: 'Measure on tiles' });
      fireEvent.click(measureButton);
      const input = document.createElement('input');
      document.body.appendChild(input);
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(measureButton).toHaveClass('active');
      input.remove();
    });

    test('single image view Measure and Draw box stay selected across drawings and Escape turns them off', async () => {
      const fullscreenImage = await setupFullscreen();
      const measureButton = screen.getByRole('button', { name: 'Measure' });
      fireEvent.click(measureButton);
      dragFullscreenMouse(fullscreenImage, { clientX: 20, clientY: 20 }, { clientX: 120, clientY: 60 });
      await waitFor(() => expect(annotationPosts('line')).toHaveLength(1));
      dragFullscreenMouse(fullscreenImage, { clientX: 40, clientY: 140 }, { clientX: 220, clientY: 160 });
      await waitFor(() => expect(annotationPosts('line')).toHaveLength(2));
      expect(screen.getByRole('button', { name: 'Done Measuring' })).toHaveClass('active');

      const boxButton = screen.getByRole('button', { name: 'Draw box' });
      fireEvent.click(boxButton);
      expect(screen.getByRole('button', { name: 'Measure' })).not.toHaveClass('active');
      dragFullscreenMouse(fullscreenImage, { clientX: 10, clientY: 10 }, { clientX: 60, clientY: 50 });
      await waitFor(() => expect(annotationPosts('box')).toHaveLength(1));
      expect(boxButton).toHaveClass('active');
      // Leaving the image mid-drag discards the box but keeps the tool.
      fireEvent.mouseDown(fullscreenImage, { clientX: 100, clientY: 100, button: 0 });
      fireEvent.mouseLeave(fullscreenImage);
      expect(boxButton).toHaveClass('active');
      dragFullscreenMouse(fullscreenImage, { clientX: 200, clientY: 100 }, { clientX: 300, clientY: 180 });
      await waitFor(() => expect(annotationPosts('box')).toHaveLength(2));
      expect(boxButton).toHaveClass('active');

      const colors = [...annotationPosts('line'), ...annotationPosts('box')]
        .map((body) => body.metadata.annotation_color);
      expect(new Set(colors)).toEqual(new Set(['#3b82f6']));

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(boxButton).not.toHaveClass('active');
      // The single image view itself stays open.
      expect(screen.getByAltText(/fullscreen$/i)).toBeInTheDocument();
    });

    test('single image view New Crop stays selected after a crop', async () => {
      const originalImage = global.Image;
      const originalCreateElement = document.createElement.bind(document);
      global.Image = class MockImage {
        constructor() { this.naturalWidth = 400; this.naturalHeight = 200; this.width = 400; this.height = 200; }

        set src(value) { this._src = value; setTimeout(() => this.onload?.(), 0); }

        get src() { return this._src; }
      };
      jest.spyOn(document, 'createElement').mockImplementation((tagName, ...args) => {
        if (tagName === 'canvas') {
          return {
            width: 0,
            height: 0,
            getContext: () => ({ drawImage: jest.fn() }),
            toBlob: (callback) => callback(new Blob(['crop-bytes'], { type: 'image/png' })),
          };
        }
        return originalCreateElement(tagName, ...args);
      });
      try {
        const fullscreenImage = await setupFullscreen();
        const cropButton = screen.getByRole('button', { name: 'New Crop' });
        fireEvent.click(cropButton);
        dragFullscreenMouse(fullscreenImage, { clientX: 20, clientY: 20 }, { clientX: 120, clientY: 90 });
        const uploads = () => global.fetch.mock.calls.filter((call) => call[0].includes('/projects/proj-1/images') && call[1]?.method === 'POST');
        await waitFor(() => expect(uploads()).toHaveLength(1));
        expect(screen.getByRole('button', { name: 'New Crop' })).toHaveClass('active');
        // The view stays on the parent image.
        expect(screen.getByAltText(/fullscreen$/i)).toBe(fullscreenImage);
        dragFullscreenMouse(fullscreenImage, { clientX: 200, clientY: 50 }, { clientX: 300, clientY: 150 });
        await waitFor(() => expect(uploads()).toHaveLength(2));
        expect(screen.getByRole('button', { name: 'New Crop' })).toHaveClass('active');
      } finally {
        document.createElement.mockRestore();
        global.Image = originalImage;
      }
    });

    test('Draw box can be picked directly while New Crop is active in the single image view', async () => {
      await setupFullscreen();
      fireEvent.click(screen.getByRole('button', { name: 'New Crop' }));
      expect(screen.getByRole('button', { name: 'New Crop' })).toHaveClass('active');
      fireEvent.click(screen.getByRole('button', { name: 'Draw box' }));
      expect(screen.getByRole('button', { name: 'Draw box' })).toHaveClass('active');
      expect(screen.getByRole('button', { name: 'New Crop' })).not.toHaveClass('active');
    });

    test('Escape is left to another open dialog', async () => {
      await setupTile();
      const measureButton = screen.getByRole('button', { name: 'Measure on tiles' });
      fireEvent.click(measureButton);
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      document.body.appendChild(dialog);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(measureButton).toHaveClass('active');
      dialog.remove();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(measureButton).not.toHaveClass('active');
    });

    test('anchor handles are transparent rings with a center dot and no shadow', async () => {
      mockWorkbenchFetch({
        ...scenarioByUser[0],
        parts: [{
          ...scenarioByUser[0].parts[0],
          metadata: {
            ...scenarioByUser[0].parts[0].metadata,
            annotations: [{
              id: 'anchor-line',
              image_id: 'part-basic-1-image-1',
              comment: 'Anchor check',
              geometry: { line: { x1: 100, y1: 80, x2: 280, y2: 160, imageWidth: 400, imageHeight: 200 } },
              measurements: { length_mm: 4.2, length_px: 196.98 },
              metadata: { measurement_color: '#ef4444' },
            }],
          },
        }],
      });
      render(<InspectionWorkbenchPanel projectId="proj-1" projectType="PT1" />);
      await waitFor(() => expect(screen.getByAltText('front-basic.png view')).toBeInTheDocument());
      fireEvent.click(screen.getByAltText('front-basic.png view'));
      fireEvent.click(screen.getByText('Anchor check'));
      const endpointDot = await screen.findByLabelText('Reposition end endpoint for Anchor check');
      expect(endpointDot).toHaveAttribute('fill', 'transparent');
      expect(endpointDot).toHaveAttribute('pointer-events', 'all');
      // A saved annotation keeps its stored color.
      expect(endpointDot).toHaveAttribute('stroke', '#ef4444');
      expect(endpointDot.getAttribute('filter')).toBeNull();
      const centerDot = endpointDot.nextElementSibling;
      expect(centerDot).toHaveClass('inspection-anchor-center-dot');
      expect(centerDot).toHaveAttribute('cx', endpointDot.getAttribute('cx'));
      expect(centerDot).toHaveAttribute('cy', endpointDot.getAttribute('cy'));
      expect(centerDot).toHaveAttribute('pointer-events', 'none');

      // The selected entry in the single image view list is marked and highlighted.
      const entry = screen.getByText('Anchor check').closest('li');
      expect(entry).toHaveClass('selected');
      expect(entry).toHaveAttribute('aria-current', 'true');
      expect(entry.style.getPropertyValue('--annotation-entry-color')).toBe('#ef4444');
    });

    test('measurement labels carry a text halo and an anchor', async () => {
      const tileImage = await setupTile();
      fireEvent.click(screen.getByRole('button', { name: 'Measure on tiles' }));
      dragTilePointer(tileImage, { clientX: 40, clientY: 180 }, { clientX: 360, clientY: 20 });
      await waitFor(() => expect(annotationPosts('line')).toHaveLength(1));
      await waitFor(() => expect(document.querySelector('.inspection-measurement-label')).toBeInTheDocument());
      const label = document.querySelector('.inspection-measurement-label');
      expect(label).toHaveAttribute('stroke', '#ffffff');
      expect(label).toHaveAttribute('paint-order', 'stroke');
      expect(['start', 'middle', 'end']).toContain(label.getAttribute('text-anchor'));
    });
  });
});
