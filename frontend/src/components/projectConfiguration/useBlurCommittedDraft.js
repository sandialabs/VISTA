import { useEffect, useRef, useState } from 'react';

// Local draft for a text field that is written to config only when the field
// loses focus (or on Enter for single-line fields), matching the Data
// Sensitivity marking text box. Writing to config is what triggers validation
// and autosave, so nothing is saved while the user is still typing.
//
// While the field is focused, outside changes to `value` do not overwrite the
// draft; once it is blurred the draft follows `value` again (for example after
// a reload, a copied configuration, or a removed row shifting positions).
export function useBlurCommittedDraft(value, commit, { commitOnEnter = true } = {}) {
  const [draft, setDraft] = useState(value);
  const focusedRef = useRef(false);
  useEffect(() => {
    if (!focusedRef.current) setDraft(value);
  }, [value]);

  const commitDraft = () => {
    if (draft !== value) commit(draft);
  };

  return {
    draft,
    setDraft,
    inputProps: {
      value: draft,
      onFocus: () => { focusedRef.current = true; },
      onChange: (event) => setDraft(event.target.value),
      onBlur: () => {
        focusedRef.current = false;
        commitDraft();
      },
      onKeyDown: commitOnEnter
        ? (event) => { if (event.key === 'Enter') commitDraft(); }
        : undefined,
    },
  };
}
