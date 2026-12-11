import { OPERATION_LABELS } from '../operations/operationModel';

export function formatWhen(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function describeScope(only) {
  if (!only) return '';
  if (only.type === 'images') return only.ids.length === 1 ? ' (1 image)' : ` (${only.ids.length} images)`;
  if (only.type === 'metadata' && only.op === 'equals') return ` (where ${only.key} is ${only.value})`;
  return ' (some images)';
}

function describeOperation(op) {
  return `${describeAction(op)}${describeScope(op.only)}`;
}

function describeAction(op) {
  if (op.op === 'extract_after_key') return `set ${op.key} from filename`;
  if (op.op === 'set') return `set ${op.key}`;
  if (op.op === 'remove') return `remove ${op.key}`;
  if (op.op === 'rename') return `rename ${op.key} to ${op.new_key}`;
  if (op.op === 'replace') return `replace in ${op.key}`;
  if (op.op === 'link') return `link ${op.relation} project`;
  if (op.op === 'unlink') return `unlink ${op.relation} project`;
  if (op.op === 'extract') return `extract ${op.keys.filter(Boolean).join(', ')} from filename`;
  return OPERATION_LABELS[op.op] || op.op;
}

export function describeRevert(info = {}) {
  if (info.type === 'version') return `Back to version ${info.version}`;
  if (info.type === 'batch') return `Revert of version ${(info.versions || [])[0] ?? '?'}`;
  if (info.type === 'item') return `Revert of one change in version ${(info.versions || [])[0] ?? '?'}`;
  return 'Revert';
}

// One line describing what a batch did.
export function describeBatch(batch) {
  if (batch.kind === 'revert') {
    const skipped = batch.summary?.skipped_keys ? `, ${batch.summary.skipped_keys} edited value(s) kept` : '';
    return `${describeRevert(batch.revert_info)}: ${batch.summary?.changed ?? batch.item_count} restored${skipped}`;
  }
  const ops = (batch.operations || []).map(describeOperation).join('; ');
  return `${ops || 'Change'}: ${batch.summary?.changed ?? batch.item_count} changed`;
}
