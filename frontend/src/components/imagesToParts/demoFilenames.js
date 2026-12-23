// Demo filenames for the Images to Parts filename-grouping methods. Shared by
// unit tests and e2e specs. Each set lists the settings to use and the parts
// (and image counts) users should see.

const DEMO_FILENAME_SETS = {
  underscore: {
    method: 'simple',
    delimiter: '_',
    groupByPieces: [3],
    filenames: [
      'D1001_LOT01_SN0001_front.png',
      'D1001_LOT01_SN0001_back.png',
      'D1001_LOT01_SN0002_front.png',
      'D1001_LOT01_SN0002_back.png',
      'D1001_LOT02_SN0003_front.png',
    ],
    expectedParts: { SN0001: 2, SN0002: 2, SN0003: 1 },
  },
  hyphen: {
    method: 'simple',
    delimiter: '-',
    groupByPieces: [3],
    filenames: [
      'MC5007-LOT06-SN06001-V1.jpg',
      'MC5007-LOT06-SN06001-V2.jpg',
      'MC5007-LOT06-SN06002-V1.jpg',
      'MC5007-LOT07-SN07001-V1.jpg',
    ],
    expectedParts: { SN06001: 2, SN06002: 1, SN07001: 1 },
  },
  space: {
    method: 'simple',
    delimiter: ' ',
    groupByPieces: [4],
    filenames: [
      'Bracket A12 SN 3301 top.png',
      'Bracket A12 SN 3301 side.png',
      'Bracket A12 SN 3302 top.png',
    ],
    expectedParts: { 3301: 2, 3302: 1 },
  },
  multiChar: {
    method: 'simple',
    delimiter: '__',
    groupByPieces: [2],
    filenames: [
      'PLATE__S0042__ANGLE__top.png',
      'PLATE__S0042__ANGLE__bottom.png',
      'PLATE__S0043__ANGLE__top.png',
    ],
    expectedParts: { S0042: 2, S0043: 1 },
  },
  dot: {
    method: 'simple',
    delimiter: '.',
    groupByPieces: [3],
    filenames: [
      'BRK.2041.SN77.left.png',
      'BRK.2041.SN77.right.png',
      'BRK.2041.SN78.left.png',
    ],
    expectedParts: { SN77: 2, SN78: 1 },
  },
  mixedPattern: {
    method: 'pattern',
    pattern: '{model} LOT-{lot} SN {serial}_{view}',
    groupByFields: ['lot', 'serial'],
    filenames: [
      'MC5007 LOT-06 SN 06001_V1.jpg',
      'MC5007 LOT-06 SN 06001_V2.jpg',
      'MC5007  LOT-06  SN  06002_V1.jpg',
      'MC5007 lot-06 sn 06002_V2.jpg',
      'MC5008 LOT-07 SN 07001_V1.jpg',
    ],
    expectedParts: { '06-06001': 2, '06-06002': 2, '07-07001': 1 },
  },
  regex: {
    method: 'regex',
    regex: 'serial(?<serial>[A-Z0-9]+)-cam',
    groupByGroups: [1],
    filenames: [
      'scan-2026-12-20T101500Z-serialAB12C-cam3.png',
      'scan-2026-12-20T101530Z-serialAB12C-cam4.png',
      'scan-2026-12-21T090000Z-serialZZ900-cam1.png',
    ],
    expectedParts: { AB12C: 2, ZZ900: 1 },
  },
};

// Files that should not match the demo settings (shown as unmatched).
const DEMO_UNMATCHED_FILENAMES = [
  'calibration_target.png',
  'notes-overview.png',
];

module.exports = { DEMO_FILENAME_SETS, DEMO_UNMATCHED_FILENAMES };
