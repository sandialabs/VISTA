// Full-stack journey for the built-in VISTA default dataset (real backend).
//
// 1. Load Test Data in a new project: the shared progress bar advances and all
//    1080 images arrive with filename metadata.
// 2. Download Test Data (.zip): the zip keeps the dataset subfolders.
// 3. Upload a few images from the zip into a second project with the
//    documented regex: they get the same metadata Load Test Data applies.
// Screenshots: artifacts/default-dataset-*.png.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { test, expect, request: pwRequest } = require('@playwright/test');

const BACKEND = process.env.E2E_BACKEND_URL || 'http://127.0.0.1:8000';
const GROUP = process.env.E2E_GROUP || 'qa-line';
const SHOTS = path.resolve(__dirname, '../../artifacts');
const RUN = Date.now().toString(36);
const DATASET_REGEX = '^(?<drawing>[^_]+)_(?<lot>[^_]+)_(?<serial>[^_]+)_(?<side>[^_]+)_(?<modality>[^_]+)(?:_(?<scan>[^_]+))?$';

fs.mkdirSync(SHOTS, { recursive: true });

async function shot(page, name) {
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, `default-dataset-${name}.png`), animations: 'disabled' });
}

async function api(ctx, method, url, data) {
  const response = await ctx.fetch(`${BACKEND}${url}`, { method, data });
  const body = await response.json().catch(() => null);
  if (!response.ok()) throw new Error(`${method} ${url} -> ${response.status()} ${JSON.stringify(body)}`);
  return body;
}

// Minimal zip reader (central directory; stored or deflated members).
function readZip(buffer) {
  let eocd = buffer.length - 22;
  while (eocd >= 0 && buffer.readUInt32LE(eocd) !== 0x06054b50) eocd -= 1;
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    const method = buffer.readUInt16LE(offset + 10);
    const compressed = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    entries.push({ name, method, compressed, local });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  const read = (entry) => {
    const start = entry.local + 30 + buffer.readUInt16LE(entry.local + 26) + buffer.readUInt16LE(entry.local + 28);
    const data = buffer.subarray(start, start + entry.compressed);
    return entry.method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
  };
  return { entries, read };
}

let ctx;
const ids = {};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  ctx = await pwRequest.newContext();
  ids.load = (await api(ctx, 'POST', '/api/projects/', { name: `Default dataset load ${RUN}`, meta_group_id: GROUP })).id;
  ids.upload = (await api(ctx, 'POST', '/api/projects/', { name: `Default dataset upload ${RUN}`, meta_group_id: GROUP })).id;
});

test.afterAll(async () => {
  await ctx?.dispose();
});

test('Load Test Data loads 1080 images with filename metadata and progress', async ({ page }) => {
  await page.goto(`/project/${ids.load}?tab=project_data&dataTab=load_images`);
  const panel = page.getByRole('tabpanel', { name: 'Load Images' });
  await expect(panel.getByRole('heading', { name: 'Upload Images' })).toBeVisible();
  await shot(page, '1-before');

  // Slow each batch slightly so the in-progress state is observable.
  await page.route('**/load-test-data?**', async (route) => {
    await new Promise((resolve) => { setTimeout(resolve, 150); });
    await route.continue();
  });
  await panel.getByRole('button', { name: 'Load Test Data', exact: true }).click();
  const bar = panel.getByRole('progressbar', { name: 'Image upload data progress' });
  await expect(bar).toBeVisible();
  await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow')), { timeout: 30_000 }).toBeGreaterThan(20);
  await expect(panel.getByText(/MB \/ 14\.92 MB uploaded/)).toBeVisible();
  await shot(page, '2-progress');

  await expect(panel.getByTestId('load-test-data-result')).toHaveText('Loaded 1080 new test images.', { timeout: 120_000 });
  await expect(bar).toHaveCount(0);
  await shot(page, '3-loaded');

  const summary = await api(ctx, 'GET', `/api/projects/${ids.load}/data-summary`);
  expect(summary.active_image_count).toBe(1080);
  expect(summary.part_count).toBe(0);
  const images = await api(ctx, 'GET', `/api/projects/${ids.load}/images?limit=2000`);
  const byName = Object.fromEntries(images.map((image) => [image.filename, image.metadata]));
  expect(byName['0A1234_17760704_001_A_optical.jpg']).toMatchObject({
    drawing: '0A1234', lot: '17760704', serial: '001', side: 'A', modality: 'optical',
  });
  expect(byName['0A1234_17760704_001_A_optical.jpg']).not.toHaveProperty('scan');
  expect(byName['0A1234_17760704_090_F_acoustic_FIE.jpg']).toMatchObject({
    drawing: '0A1234', lot: '17760704', serial: '090', side: 'F', modality: 'acoustic', scan: 'FIE',
  });

  // A second click finds everything already loaded.
  await page.unroute('**/load-test-data?**');
  await panel.getByRole('button', { name: 'Load Test Data', exact: true }).click();
  await expect(panel.getByTestId('load-test-data-result')).toHaveText(
    'Loaded 0 new test images (1080 already in the project).',
    { timeout: 60_000 },
  );

  // Metadata Manager shows the filename keys as user metadata.
  await page.getByRole('tab', { name: 'Metadata Manager' }).click();
  for (const key of ['drawing', 'lot', 'serial', 'side', 'modality', 'scan']) {
    await expect(page.getByText(key, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  }
  await shot(page, '4-metadata-manager');
});

test('Download Test Data saves a zip that keeps the dataset folders', async ({ page }) => {
  await page.goto(`/project/${ids.upload}?tab=project_data&dataTab=load_images`);
  const panel = page.getByRole('tabpanel', { name: 'Load Images' });
  const downloadPromise = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download Test Data (.zip)' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('VISTA_default_dataset.zip');
  const zipPath = path.join(os.tmpdir(), `vista-default-${RUN}.zip`);
  await download.saveAs(zipPath);
  const zip = readZip(fs.readFileSync(zipPath));
  expect(zip.entries).toHaveLength(1080);
  const folders = new Set(zip.entries.map((entry) => entry.name.split('/').slice(0, 2).join('/')));
  expect([...folders].sort()).toEqual([
    'VISTA_default_dataset/acoustic_FIE_AB',
    'VISTA_default_dataset/acoustic_FIE_CDEF',
    'VISTA_default_dataset/optical_AB',
    'VISTA_default_dataset/optical_CDEF',
  ]);
  expect(zip.entries.some((entry) => entry.name.endsWith('regex.txt'))).toBe(false);

  // Extract a few images for the upload journey.
  const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vista-default-'));
  const picks = [
    'VISTA_default_dataset/optical_AB/0A1234_17760704_002_B_optical.jpg',
    'VISTA_default_dataset/optical_CDEF/0A1234_17760704_002_E_optical.jpg',
    'VISTA_default_dataset/acoustic_FIE_AB/0A1234_17760704_002_B_acoustic_FIE.jpg',
    'VISTA_default_dataset/acoustic_FIE_CDEF/0A1234_17760704_002_E_acoustic_FIE.jpg',
  ];
  ids.extracted = picks.map((name) => {
    const entry = zip.entries.find((item) => item.name === name);
    const bytes = zip.read(entry);
    expect(bytes.subarray(0, 2).toString('hex')).toBe('ffd8');
    const out = path.join(extractDir, path.basename(name));
    fs.writeFileSync(out, bytes);
    return out;
  });
});

test('Uploading images from the zip with the documented regex applies the same metadata', async ({ page }) => {
  await page.goto(`/project/${ids.upload}?tab=project_data&dataTab=load_images`);
  const panel = page.getByRole('tabpanel', { name: 'Load Images' });
  await panel.locator('#file-input').setInputFiles(ids.extracted);
  await panel.getByLabel('Parsing method').selectOption('regex');
  await panel.getByRole('textbox', { name: 'Regex' }).fill(DATASET_REGEX);
  await shot(page, '5-upload-regex');
  await panel.getByRole('button', { name: 'Upload Images' }).click();
  await expect.poll(async () => (await api(ctx, 'GET', `/api/projects/${ids.upload}/data-summary`)).active_image_count, { timeout: 60_000 }).toBe(4);

  const images = await api(ctx, 'GET', `/api/projects/${ids.upload}/images?limit=100`);
  const byName = Object.fromEntries(images.map((image) => [image.filename, image.metadata]));
  expect(byName['0A1234_17760704_002_B_optical.jpg']).toMatchObject({
    drawing: '0A1234', lot: '17760704', serial: '002', side: 'B', modality: 'optical',
  });
  expect(byName['0A1234_17760704_002_B_optical.jpg']).not.toHaveProperty('scan');
  expect(byName['0A1234_17760704_002_E_acoustic_FIE.jpg']).toMatchObject({
    drawing: '0A1234', lot: '17760704', serial: '002', side: 'E', modality: 'acoustic', scan: 'FIE',
  });
  await shot(page, '6-uploaded');
});
