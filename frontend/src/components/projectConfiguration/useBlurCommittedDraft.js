import { useEffect, useRef, useState } from 'react';

// Local draft for a Project Configuration text entry. What the user types
// stays local; it is written (which triggers validation and autosave) only
// when the field loses focus, on Enter for single-line fields, or when the
// field unmounts while still holding an unsaved draft (for example when the
// subtab changes without the field losing focus first).
//
// While the field is focused, outside changes to `value` do not overwrite the
// draft; once it is blurred the draft follows `value` again (after a reload,
// a copied configuration, or a removed row shifting positions).
//
// Options:
// - commitOnEnter (default true): Enter commits. Use false for textareas.
// - normalize(draft) -> { value, display? } | null: tidy the draft when it is
//   committed. `value` is written, `display` (default String(value)) replaces
//   the draft text. Return null to discard the draft and show `value` again.
// - toDraft(value): text shown for a stored value (default String(value ?? '')).
// - isEqual(draft, value): skip the commit when true (default draft === value
//   after toDraft).
//
// `commit` may return false to reject the value (for example a validation
// problem shown next to the field); the draft is kept and is committed again
// on the next blur or Enter.
export function useBlurCommittedDraft(value, commit, {
  commitOnEnter = true,
  normalize,
  toDraft = (stored) => (stored === null || stored === undefined ? '' : String(stored)),
  isEqual,
} = {}) {
  const storedDraft = toDraft(value);
  const [draft, setDraftState] = useState(storedDraft);
  const draftRef = useRef(storedDraft);
  const dirtyRef = useRef(false);
  const focusedRef = useRef(false);

  const setDraft = (next) => {
    draftRef.current = next;
    setDraftState(next);
  };

  useEffect(() => {
    if (!focusedRef.current) {
      dirtyRef.current = false;
      setDraft(storedDraft);
    }
  }, [storedDraft]);

  const commitDraftRef = useRef(null);
  commitDraftRef.current = () => {
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    const currentDraft = draftRef.current;
    let nextValue = currentDraft;
    if (normalize) {
      const result = normalize(currentDraft);
      if (!result) {
        setDraft(storedDraft);
        return;
      }
      nextValue = result.value;
      const display = result.display ?? toDraft(result.value);
      if (display !== currentDraft) setDraft(display);
    }
    const unchanged = isEqual
      ? isEqual(nextValue, value)
      : toDraft(nextValue) === storedDraft;
    if (!unchanged && commit(nextValue) === false) dirtyRef.current = true;
  };

  // Save an unsaved draft if the field unmounts.
  useEffect(() => () => commitDraftRef.current(), []);

  return {
    draft,
    setDraft,
    inputProps: {
      value: draft,
      onFocus: () => { focusedRef.current = true; },
      onChange: (event) => {
        dirtyRef.current = true;
        setDraft(event.target.value);
      },
      onBlur: () => {
        focusedRef.current = false;
        commitDraftRef.current();
      },
      onKeyDown: commitOnEnter
        ? (event) => { if (event.key === 'Enter') commitDraftRef.current(); }
        : undefined,
    },
  };
}
