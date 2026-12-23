import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { checkAnalyzeBlock } from '../../../api/analyses';
import { skippedNoticesFromRun } from '../runDiagnostics';
import { buildWorkflow, imageIdFor } from '../workflowSerialization';
import { ALIGN_METHOD_ID } from './imageToolMethods';
import { loadNotices, noticeSignature, saveNotices } from './preflightStore';

// Blocks checked before Run (Align passes images it cannot match on unaligned).
const CHECKED_METHOD_IDS = new Set([ALIGN_METHOD_ID]);

// The workflow a run would send, or null while the inputs are not loaded.
function workflowFor(current) {
  if (!current.inputSource || !current.methodById) return null;
  const pool = current.stagedImages.length ? current.stagedImages : current.loadedImages;
  const selected = pool.map(imageIdFor).filter(Boolean);
  if (selected.length === 0) return null;
  return buildWorkflow({
    nodes: current.nodes,
    inputSource: current.inputSource,
    selectedImageIds: selected,
    exampleImageId: current.exampleImageId,
    runScope: 'all',
    methodById: current.methodById,
  });
}

/**
 * Images each block will warn about, before and after Run: ``byNode`` is a
 * Map node id -> {entries: [{imageId, filename, warning, kind, label}],
 * source: 'check' | 'run'} (``kind`` is 'warning' for an image passed on as
 * is, 'skipped' for one left out); ``checking`` holds the blocks being checked.
 *
 * Checking runs the block on every image a run would process, so it only
 * happens when asked: call ``checkBlock(nodeId)`` (the workbench does when the
 * Align tool closes). A block's check result is kept until it is checked
 * again or a run finishes, which replaces all of them with its own notices.
 * Both are stored per project (``preflightStore``) so they survive a reload,
 * and each shows only while the block, its upstream blocks and the image set
 * are unchanged since it was computed.
 */
export default function useBlockPreflight({
  projectId, nodes, inputSource, stagedImages, loadedImages, exampleImageId, methodById, runResult,
}) {
  const [stored, setStored] = useState(() => loadNotices(projectId));
  const [checking, setChecking] = useState(new Set());
  // Why the last check of a block could not run (not stored; shown on its panel).
  const [checkErrors, setCheckErrors] = useState(new Map());
  const latest = useRef({});
  latest.current = { projectId, nodes, inputSource, stagedImages, loadedImages, exampleImageId, methodById };
  const controllers = useRef(new Map());

  useEffect(() => () => controllers.current.forEach((controller) => controller.abort()), []);
  useEffect(() => {
    setStored(loadNotices(projectId));
  }, [projectId]);
  const updateStored = useCallback((update) => setStored((previous) => {
    const next = update(previous);
    saveNotices(latest.current.projectId, next);
    return next;
  }), []);

  // A newer run replaces earlier check results for the images it processed.
  // Check results for other images stay: "Run Example" processes only the
  // example image and must not hide warnings about the rest.
  useEffect(() => {
    if (!runResult) return;
    const workflow = workflowFor(latest.current);
    const processed = new Set((runResult.node_results || [])
      .map((node) => node?.summary?.image_id).filter(Boolean).map(String));
    const runNotices = skippedNoticesFromRun(runResult);
    if (processed.size === 0 && runNotices.size === 0) return; // for example a validation
    updateStored((previous) => {
      const next = {};
      Object.entries(previous).forEach(([nodeId, notice]) => {
        if (notice?.source !== 'check' || !Array.isArray(notice.entries)) return;
        const kept = notice.entries.filter((entry) => !processed.has(String(entry.imageId)));
        if (kept.length > 0) next[nodeId] = { ...notice, entries: kept };
      });
      runNotices.forEach(({ entries }, nodeId) => {
        const signature = noticeSignature(workflow, nodeId);
        const kept = next[nodeId];
        next[nodeId] = kept && kept.signature === signature
          ? { signature, source: 'check', entries: [...kept.entries, ...entries] }
          : { signature, source: 'run', entries };
      });
      return next;
    });
  }, [runResult, updateStored]);

  const setNodeChecking = useCallback((nodeId, on) => setChecking((previous) => {
    const next = new Set(previous);
    if (on) next.add(nodeId); else next.delete(nodeId);
    return next;
  }), []);

  const checkBlock = useCallback(async (nodeId) => {
    const current = latest.current;
    const node = current.nodes.find((item) => item.id === nodeId);
    if (!current.projectId || !node || !CHECKED_METHOD_IDS.has(node.method_id)) return;
    const workflow = workflowFor(current);
    if (!workflow) return;
    const signature = noticeSignature(workflow, nodeId);
    controllers.current.get(nodeId)?.abort();
    const controller = new AbortController();
    controllers.current.set(nodeId, controller);
    setNodeChecking(nodeId, true);
    const setError = (message) => setCheckErrors((previous) => {
      const next = new Map(previous);
      if (message) next.set(nodeId, message); else next.delete(nodeId);
      return next;
    });
    try {
      const payload = await checkAnalyzeBlock(current.projectId, { workflow, nodeId }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (payload?.status !== 'completed') {
        setError(payload?.error || 'The images could not be checked.');
        return;
      }
      setError('');
      const entries = (payload.images || [])
        .filter((item) => ['skipped', 'warning', 'failed'].includes(item.status))
        .map((item) => ({
          imageId: item.image_id,
          filename: item.filename,
          warning: item.message,
          kind: item.status,
          label: item.label || '',
        }));
      updateStored((previous) => ({ ...previous, [nodeId]: { signature, source: 'check', entries } }));
    } catch (error) {
      if (controller.signal.aborted || error?.name === 'AbortError') return;
      // No early warning then; say why, Run still reports.
      const detail = error?.payload?.detail;
      setError((typeof detail === 'string' && detail) || error?.message || 'The images could not be checked.');
    } finally {
      if (controllers.current.get(nodeId) === controller) {
        controllers.current.delete(nodeId);
        setNodeChecking(nodeId, false);
      }
    }
  }, [setNodeChecking, updateStored]);

  const workflow = useMemo(
    () => workflowFor({ nodes, inputSource, stagedImages, loadedImages, exampleImageId, methodById }),
    [nodes, inputSource, stagedImages, loadedImages, exampleImageId, methodById],
  );
  const byNode = useMemo(() => {
    const shown = new Map();
    Object.entries(stored).forEach(([nodeId, notice]) => {
      if (!Array.isArray(notice?.entries) || notice.signature !== noticeSignature(workflow, nodeId)) return;
      shown.set(nodeId, { entries: notice.entries, source: notice.source === 'run' ? 'run' : 'check' });
    });
    checkErrors.forEach((error, nodeId) => {
      shown.set(nodeId, { entries: [], source: 'check', ...shown.get(nodeId), error });
    });
    return shown;
  }, [checkErrors, stored, workflow]);

  return { byNode, checking, checkBlock };
}
