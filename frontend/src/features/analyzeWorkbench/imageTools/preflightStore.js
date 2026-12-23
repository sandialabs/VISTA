// Keeps the per-block image warnings (pre-run checks and the last run's
// notices) across page reloads. Each stored entry carries a fingerprint of
// what it was computed from: the block, the blocks upstream of it with their
// settings, and the images a run would process. An entry is shown only while
// that fingerprint still matches, so stale warnings never appear.

const KEY_PREFIX = 'vista.analyze.blockNotices.';
const MAX_NODES = 50;

function storageKey(projectId) {
  return `${KEY_PREFIX}${projectId}`;
}

// 53-bit string hash (cyrb53); collisions only hide a warning until re-checked.
function hashString(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Fingerprint of ``nodeId`` in ``workflow`` (from ``buildWorkflow``), or '' if absent. */
export function noticeSignature(workflow, nodeId) {
  const nodes = new Map((workflow?.nodes || []).map((node) => [node.id, node]));
  if (!nodes.has(nodeId)) return '';
  const upstream = new Map((workflow.edges || []).map((edge) => [edge.target_node, edge.source_node]));
  const chain = [];
  const seen = new Set();
  for (let id = nodeId; id && nodes.has(id) && !seen.has(id); id = upstream.get(id)) {
    seen.add(id);
    const node = nodes.get(id);
    chain.unshift([node.id, node.method_id, node.parameters || {}]);
  }
  const source = workflow.source || {};
  const images = [...(source.selected_image_ids || [])].map(String).sort();
  return hashString(JSON.stringify([chain, source.kind || '', images, source.example_image_id || '']));
}

/** Stored notices for a project: {nodeId: {signature, source, entries}}. */
export function loadNotices(projectId) {
  if (!projectId) return {};
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey(projectId)) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    return {};
  }
}

export function saveNotices(projectId, notices) {
  if (!projectId) return;
  try {
    const kept = Object.entries(notices).slice(-MAX_NODES);
    if (kept.length === 0) {
      window.localStorage.removeItem(storageKey(projectId));
    } else {
      window.localStorage.setItem(storageKey(projectId), JSON.stringify(Object.fromEntries(kept)));
    }
  } catch (error) {
    // Storage full or unavailable: the warnings just do not survive a reload.
  }
}
