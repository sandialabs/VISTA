import {
  CAP, DEFAULT_CAPABILITIES, canChangeReviewState, canSeeMainTab, canSeeProjectDataTab,
} from '../capabilities';
import { rolesResponse } from '../__fixtures__/rolesResponse';

const MAIN_TABS = ['project_configuration', 'project_data', 'analyze', 'inspection', 'report'];
const DATA_TABS = [
  'load_images', 'images_to_parts', 'overlays', 'metadata', 'batches',
  'remove_images', 'recently_deleted', 'export_data',
];

function capsFor(role) {
  return new Set(rolesResponse(['g'], role).metagroups[0].capabilities);
}

const visibleMain = (role) => MAIN_TABS.filter((tab) => canSeeMainTab(capsFor(role), tab));
const visibleData = (role) => DATA_TABS.filter((tab) => canSeeProjectDataTab(capsFor(role), tab));

test('each role sees the main project tabs the spec allows', () => {
  expect(visibleMain('administrator')).toEqual(MAIN_TABS);
  expect(visibleMain('engineer')).toEqual(MAIN_TABS);
  expect(visibleMain('technologist')).toEqual(['project_data', 'analyze', 'inspection', 'report']);
  // The only tab left is Inspection, so an Operator lands there.
  expect(visibleMain('operator')).toEqual(['inspection']);
  expect(visibleMain('viewer')).toEqual(['project_configuration', 'project_data', 'inspection', 'report']);
});

test('Project Data subtabs follow upload, unload and metadata capabilities', () => {
  expect(visibleData('engineer')).toEqual(DATA_TABS);
  expect(visibleData('technologist')).toEqual(['load_images', 'images_to_parts', 'overlays', 'batches', 'export_data']);
  expect(visibleData('viewer')).toEqual(['metadata']);
  expect(visibleData('operator')).toEqual([]);
});

test('resetting a Pass/Reject decision needs reviews.reset', () => {
  const operator = capsFor('operator');
  expect(canChangeReviewState(operator, 'unreviewed', 'pass')).toBe(true);
  expect(canChangeReviewState(operator, 'pass', 'reject_confirmed')).toBe(true);
  expect(canChangeReviewState(operator, 'pass', 'unreviewed')).toBe(false);
  expect(canChangeReviewState(capsFor('technologist'), 'pass', 'unreviewed')).toBe(true);
  expect(canChangeReviewState(capsFor('viewer'), 'unreviewed', 'pass')).toBe(false);
});

test('the default capabilities are an Engineer without Administrator-only actions', () => {
  expect([...DEFAULT_CAPABILITIES].sort()).toEqual([...capsFor('engineer')].sort());
  expect(DEFAULT_CAPABILITIES.has(CAP.PROJECT_DELETE)).toBe(false);
  expect(DEFAULT_CAPABILITIES.has(CAP.CONFIG_EDIT)).toBe(true);
});
