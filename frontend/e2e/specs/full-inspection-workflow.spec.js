const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { mockFullInspectionWorkflowRoutes } = require('../fixtures/fullInspectionWorkflowMocks');

const reportDesktopScreenshotPath = path.resolve(__dirname, '../../artifacts/e2e-inspection-report-desktop.png');
const reportNarrowScreenshotPath = path.resolve(__dirname, '../../artifacts/e2e-inspection-report-narrow.png');

async function expectRawImageCount(page, expectedCount) {
  const rawImagesCard = page.locator('article.summary-card').filter({ has: page.getByRole('heading', { name: 'Raw Images' }) });
  await expect(rawImagesCard.locator('p')).toHaveText(String(expectedCount));
}

test.describe('Full inspection workflow end-to-end', () => {
  test('creates project, uploads files, inspects parts, and validates report readiness', async ({ page }, testInfo) => {
    const {
      projectId,
      getUploadedImages,
      getParts,
      getSavedWorkspaceStates,
      getReportRequests,
    } = await mockFullInspectionWorkflowRoutes(page);

    await page.goto('/', { waitUntil: 'networkidle' });

    await page.getByRole('button', { name: 'Create Your First Project' }).click();
    await page.getByLabel('Project Name *').fill('Workflow E2E Project');
    await page.getByLabel('Description').fill('Workflow coverage for upload, inspection, and reporting');
    // The access group comes from the groups the user belongs to.
    await expect(page.getByLabel('Access Group *')).toHaveValue('qa-team');
    // Option values stay PT1/PT3; users see the "Image" / "CT" labels.
    await page.getByLabel('Project Type *').selectOption({ label: 'Image' });
    await expect(page.getByLabel('Project Type *')).toHaveValue('PT1');
    await page.getByRole('button', { name: 'Create Project' }).click();

    await expect(page.getByText('0 folders, 1 project total')).toBeVisible();
    await page.getByRole('link', { name: 'Workflow E2E Project' }).click();

    await expect(page).toHaveURL(new RegExp(`/project/${projectId}$`));

    await page.getByRole('tab', { name: 'Project Data' }).click();
    await expect(page.getByTestId('project-data-summary')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Load Images', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expectRawImageCount(page, 0);

    const uploads = [
      { name: 'part-a-front.png', mimeType: 'image/png', buffer: Buffer.from('fake-image-a') },
      { name: 'part-a-back.png', mimeType: 'image/png', buffer: Buffer.from('fake-image-b') },
      { name: 'part-b-front.png', mimeType: 'image/png', buffer: Buffer.from('fake-image-c') },
    ];

    await page.locator('#file-input').setInputFiles(uploads);
    await expect(page.getByText('3 files selected')).toBeVisible();
    await page.getByRole('button', { name: 'Upload Images' }).click();

    await expect.poll(() => getUploadedImages().length).toBe(3);
    await expectRawImageCount(page, 3);

    await page.getByRole('tab', { name: 'Inspection' }).click();
    const workbench = page.locator('section[aria-label="Inspection Workbench"]');
    await expect(workbench).toBeVisible();

    await expect(workbench.locator('.flexlayout__tab_button', { hasText: 'Part Summary' }).first()).toBeVisible();
    const frontImageButton = workbench.getByRole('button', { name: 'front', exact: true }).first();
    await expect(frontImageButton).toBeVisible();
    await frontImageButton.click();
    await expect(frontImageButton).toHaveClass(/\bactive\b/);
    await expect(frontImageButton).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Pass' }).click();
    await expect(page.getByText('Passed: 1')).toBeVisible();
    await expect(page.getByText('Rejected: 0')).toBeVisible();

    await page.locator('article.workbench-part-row', { hasText: 'Housing E2E B' }).click();
    await page.getByRole('button', { name: 'Reject' }).click();

    await expect(page.getByText('Passed: 1')).toBeVisible();
    await expect(page.getByText('Rejected: 1')).toBeVisible();

    const reviewBadges = page.getByTestId('part-review-state');
    await expect(reviewBadges).toContainText(['Pass', 'Reject', 'Unreviewed']);

    await expect.poll(() => getParts().map((part) => part.review_state)).toEqual(['pass', 'reject_confirmed', 'unreviewed']);
    await expect.poll(() => getSavedWorkspaceStates().length).toBeGreaterThan(0);

    await page.goto(`/project/${projectId}/report`, { waitUntil: 'networkidle' });
    await expect(page).toHaveURL(new RegExp(`/project/${projectId}\\?tab=report$`));
    await expect(page.getByRole('heading', { name: 'Project Report' })).toBeVisible();
    const reportPanel = page.getByRole('region', { name: 'Project Report' });
    await expect(reportPanel).toHaveClass(/project-configuration-panel/);
    await expect(reportPanel.getByText(/export station|schema 03|concise part disposition/i)).toHaveCount(0);
    // Advanced options start collapsed, so the export button is the only visible control.
    await expect(reportPanel.getByRole('button')).toHaveText(['Export Production Report']);
    await expect(reportPanel.getByRole('combobox')).toHaveCount(1);
    const formatSelect = page.getByLabel('File format');
    await expect(formatSelect).toHaveValue('xlsx');
    await expect(formatSelect.locator('option')).toHaveText(['Excel (.xlsx)', '.csv', '.pdf']);

    // CSV export: one row per part with the default columns.
    await formatSelect.selectOption('csv');
    const csvDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export Production Report' }).click();
    const csvDownload = await csvDownloadPromise;
    expect(csvDownload.suggestedFilename()).toBe('Workflow E2E Project-production-report.csv');
    const csvPath = testInfo.outputPath('production-report.csv');
    await csvDownload.saveAs(csvPath);
    const csvLines = fs.readFileSync(csvPath, 'utf8').replace(/^\ufeff/, '').trim().split(/\r?\n/);
    expect(csvLines[0]).toBe(
      'Part Identifier,Part Disposition,Disposition By,NCR Identifier,NCR Comment,NCR Failure Code,'
      + 'NCR Disposition Code,NCR Status,NCR Approver,Number of NCRs',
    );
    expect(csvLines).toHaveLength(4);
    expect(csvLines.slice(1).map((line) => line.split(',').slice(0, 2))).toEqual([
      // Part identifier is the display name when one is set.
      ['Housing E2E A', 'Pass'],
      ['Housing E2E B', 'Reject'],
      ['Housing E2E C', 'Not reviewed'],
    ]);
    await expect(page.getByText('Production report downloaded (.csv).')).toBeVisible();

    // Advanced options: add image and annotation columns, export as PDF.
    await page.getByText('Advanced options').click();
    await expect(page.getByRole('checkbox', { name: 'Part identifier' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /images \/ filenames/i })).not.toBeChecked();
    await page.getByRole('checkbox', { name: /images \/ filenames/i }).check();
    await page.getByRole('checkbox', { name: /annotations affiliated/i }).check();

    // Options are one vertical list, and each checkbox is centred on its label text.
    const optionGeometry = await page.locator('.production-report-columns > label').evaluateAll((labels) => (
      labels.map((label) => {
        const box = label.querySelector('input').getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(label);
        const textRects = [...range.getClientRects()].filter((rect) => rect.left >= box.right);
        const text = textRects[0];
        return {
          left: box.left,
          top: label.getBoundingClientRect().top,
          offset: Math.abs((box.top + box.height / 2) - (text.top + text.height / 2)),
          lines: new Set(textRects.map((rect) => Math.round(rect.top))).size,
        };
      })
    ));
    expect(optionGeometry).toHaveLength(12);
    optionGeometry.forEach((item, index) => {
      expect(item.left).toBeCloseTo(optionGeometry[0].left, 0);
      if (index > 0) expect(item.top).toBeGreaterThan(optionGeometry[index - 1].top);
      expect(item.offset).toBeLessThanOrEqual(1);
      expect(item.lines).toBe(1);
    });

    await page.addStyleTag({
      content: '*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }',
    });
    await page.screenshot({ path: reportDesktopScreenshotPath, fullPage: true });

    await page.getByLabel('File format').selectOption('pdf');
    const pdfDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export Production Report' }).click();
    const pdfDownload = await pdfDownloadPromise;
    expect(pdfDownload.suggestedFilename()).toBe('Workflow E2E Project-production-report.pdf');
    const pdfPath = testInfo.outputPath('production-report.pdf');
    await pdfDownload.saveAs(pdfPath);
    expect(fs.readFileSync(pdfPath).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    await page.getByLabel('File format').selectOption('xlsx');
    const xlsxDownloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export Production Report' }).click();
    expect((await xlsxDownloadPromise).suggestedFilename()).toBe('Workflow E2E Project-production-report.xlsx');

    await expect.poll(() => getReportRequests().map((request) => request.format)).toEqual(['csv', 'pdf', 'xlsx']);
    expect(getReportRequests()[1].columns).toEqual([
      'part_identifier', 'part_disposition', 'disposition_by', 'ncr_identifier', 'ncr_comment',
      'ncr_failure_code', 'ncr_disposition_code', 'ncr_status', 'ncr_approver', 'images',
      'annotations', 'ncr_count',
    ]);

    await page.setViewportSize({ width: 375, height: 900 });
    const exportButton = page.getByRole('button', { name: 'Export Production Report' });
    await expect(exportButton).toBeVisible();
    const buttonBounds = await exportButton.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      return { left: rect.left, right: rect.right, viewportWidth: window.innerWidth };
    });
    expect(buttonBounds.left).toBeGreaterThanOrEqual(0);
    expect(buttonBounds.right).toBeLessThanOrEqual(buttonBounds.viewportWidth);
    // The report card itself must fit the narrow viewport (the shared project
    // header tab strip scrolls horizontally on every tab and is not measured).
    const reportOverflow = await reportPanel.evaluate((panel) => {
      const viewportWidth = window.innerWidth;
      return [...panel.querySelectorAll('*')]
        .filter((element) => element.getBoundingClientRect().right > viewportWidth + 1)
        .map((element) => element.className || element.tagName);
    });
    expect(reportOverflow).toEqual([]);
    await page.screenshot({ path: reportNarrowScreenshotPath, fullPage: true });
  });
});
