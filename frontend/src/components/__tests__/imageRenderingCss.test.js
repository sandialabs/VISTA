const fs = require('fs');
const path = require('path');

const srcDir = path.join(__dirname, '../..');
const renderingCss = fs.readFileSync(path.join(srcDir, 'styles/imageRendering.css'), 'utf8');
const appCss = fs.readFileSync(path.join(srcDir, 'App.css'), 'utf8');
const appJs = fs.readFileSync(path.join(srcDir, 'App.js'), 'utf8');

const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function pixelatedSelectors() {
  const css = withoutComments(renderingCss);
  const selectors = [];
  const ruleRe = /([^{}]+)\{([^}]*)\}/g;
  let match = ruleRe.exec(css);
  while (match) {
    if (/image-rendering:\s*pixelated;/.test(match[2])) {
      match[1].split(',').forEach((s) => selectors.push(s.trim()));
    }
    match = ruleRe.exec(css);
  }
  return selectors;
}

describe('pixelated image rendering', () => {
  test.each([
    '.inspection-view-image',
    '.inspection-view-image.analysis-overlay-image',
    'img.inspection-fullscreen-image',
    '.gallery-item-image img',
    '#image-display .view-image',
    '.heatmap-overlay img',
    '.analyze-preview-frame img',
  ])('%s renders pixelated', (selector) => {
    expect(pixelatedSelectors()).toContain(selector);
  });

  test('fullscreen rule is limited to img so MPR canvases keep smooth scaling', () => {
    expect(pixelatedSelectors()).not.toContain('.inspection-fullscreen-image');
    expect(pixelatedSelectors()).not.toContain('.mpr-slice-canvas');
  });

  test('stylesheet loads after App.css', () => {
    const appIndex = appJs.indexOf("import './App.css';");
    const renderingIndex = appJs.indexOf("import './styles/imageRendering.css';");
    expect(appIndex).toBeGreaterThanOrEqual(0);
    expect(renderingIndex).toBeGreaterThan(appIndex);
  });

  test('App.css does not force smooth rendering on the pixelated images', () => {
    const css = withoutComments(appCss);
    const ruleRe = /([^{}]+)\{([^}]*)\}/g;
    let match = ruleRe.exec(css);
    while (match) {
      if (/image-rendering:\s*(auto|smooth|high-quality)/.test(match[2])) {
        expect(match[1]).not.toMatch(/inspection-view-image|inspection-fullscreen-image|gallery-item-image|view-image|heatmap-overlay|analyze-preview-frame/);
      }
      match = ruleRe.exec(css);
    }
  });
});
