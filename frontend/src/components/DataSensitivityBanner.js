import React from 'react';

import {
  bannerTextColor,
  isDataSensitivityActive,
  normalizeDataSensitivity,
} from '../features/dataSensitivity/dataSensitivity';

// Full-width marking shown at the top and bottom of every project page.
export default function DataSensitivityBanner({ setting, position = 'top' }) {
  if (!isDataSensitivityActive(setting)) return null;
  const { color, text } = normalizeDataSensitivity(setting);
  return (
    <div
      className={`data-sensitivity-banner data-sensitivity-banner-${position}`}
      role="note"
      aria-label={`Data sensitivity marking (${position})`}
      data-testid={`data-sensitivity-banner-${position}`}
      style={{ backgroundColor: color, color: bannerTextColor(color) }}
    >
      {text.trim()}
    </div>
  );
}
