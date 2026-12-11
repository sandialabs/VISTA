import React from 'react';
import { describeChange } from '../preview/PreviewPanel';
import { LINK_KEYS } from './projectOperations';

const RELATION = { parent: 'parent', child: 'child' };
const OTHER_SIDE = { parent: 'child', child: 'parent' };

function linkText(link) {
  const name = link.project_name || link.project_id;
  const mine = RELATION[link.relation];
  const theirs = OTHER_SIDE[link.relation];
  if (link.action === 'add') return `Links ${name} as a ${mine}; this project is added as its ${theirs}.`;
  if (link.action === 'repair') return `Repairs a one-sided link: ${name} gets this project as its ${theirs}.`;
  if (link.action === 'remove') return `Removes the ${mine} link to ${name} on both sides.`;
  return `${name} is already linked that way; nothing changes.`;
}

// Link lists hold project IDs; show names instead.
function named(key, change, nameOf) {
  if (!LINK_KEYS.has(key) || !nameOf) return change;
  const swap = (value) => (Array.isArray(value) ? value.map(nameOf) : value);
  return Object.fromEntries(Object.entries(change).map(([side, value]) => [side, swap(value)]));
}

function ChangeList({ changes, label, nameOf }) {
  return (
    <ul className="mm-project-changes" aria-label={label}>
      {changes.map((entry) => (
        <li key={`${entry.project_id}:${entry.key}`}>
          {label !== 'Changes to this project' && <strong>{entry.project_name}: </strong>}
          {describeChange(entry.key, named(entry.key, entry.change, nameOf))}
        </li>
      ))}
    </ul>
  );
}

/** What a project change does here, on linked projects, and per link. */
export default function ProjectPreviewPanel({ result, nameOf }) {
  if (!result) return null;
  return (
    <div className="mm-preview">
      {result.links.length > 0 && (
        <ul className="mm-project-links" aria-label="Link checks">
          {result.links.map((link) => (
            <li key={link.project_id} className={link.error ? 'mm-link-error' : ''}>
              {link.error
                ? <span role="alert"><strong>{link.project_name || link.project_id}:</strong> {link.error}</span>
                : linkText(link)}
            </li>
          ))}
        </ul>
      )}
      <h4>This project</h4>
      {result.changes.length === 0
        ? <p className="muted">No change to this project's metadata.</p>
        : <ChangeList changes={result.changes} label="Changes to this project" nameOf={nameOf} />}
      {result.linked_changes.length > 0 && (
        <>
          <h4>Linked projects</h4>
          <ChangeList changes={result.linked_changes} label="Changes to linked projects" nameOf={nameOf} />
        </>
      )}
      {result.conflicts.length > 0 && (
        <ul className="mm-conflict" aria-label="Notes">
          {result.conflicts.map((text) => <li key={text}>{text}</li>)}
        </ul>
      )}
      {result.blocking && (
        <p className="error-message" role="alert">Fix the problems above before confirming; nothing has been changed.</p>
      )}
    </div>
  );
}
