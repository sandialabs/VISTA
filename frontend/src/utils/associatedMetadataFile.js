// Associated metadata-file (.json) parsing helpers used by image uploads.

export const ASSOCIATED_METADATA_EXTENSIONS = ['.json'];
export const UNSUPPORTED_METADATA_FILE_MESSAGE = 'Unsupported metadata file type. Choose a .json file.';
// Metadata formats VISTA no longer reads. Such files dropped among images are
// neither uploaded as images nor parsed as metadata.
const RETIRED_METADATA_EXTENSIONS = ['.nsipro'];

export function getFileExtension(filename = '') {
  const normalized = String(filename).toLowerCase();
  const dotIndex = normalized.lastIndexOf('.');
  return dotIndex >= 0 ? normalized.slice(dotIndex) : '';
}

function safeMetadataReferenceName(filename = '') {
  return String(filename || 'metadata')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'metadata';
}

function stableStringHash(value = '') {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash) + value.charCodeAt(index);
    hash >>>= 0;
  }
  return hash.toString(16).padStart(8, '0');
}

// Associated .json files are parsed in the frontend before upload so users get
// immediate validation feedback. The backend remains authoritative: ingest
// dereferences associated_metadata_ref from project metadata.
export function parseAssociatedMetadataText(text, filename = '') {
  const extension = getFileExtension(filename);
  if (!ASSOCIATED_METADATA_EXTENSIONS.includes(extension)) {
    throw new Error(UNSUPPORTED_METADATA_FILE_MESSAGE);
  }

  const trimmed = String(text || '').trim();
  if (!trimmed) {
    throw new Error('Metadata file is empty.');
  }

  try {
    return { parser: 'json', metadata: JSON.parse(trimmed) };
  } catch (err) {
    throw new Error('Invalid JSON metadata file.');
  }
}

export function isAssociatedMetadataFile(file) {
  return ASSOCIATED_METADATA_EXTENSIONS.includes(getFileExtension(file?.name));
}

export function isRetiredMetadataFile(file) {
  return RETIRED_METADATA_EXTENSIONS.includes(getFileExtension(file?.name));
}

export function readAssociatedMetadataFileText(file) {
  if (file && typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Unable to read metadata file.'));
    reader.readAsText(file);
  });
}

export function buildAssociatedMetadataBundle(file, text, parsedResult) {
  const extension = getFileExtension(file?.name);
  const contentHash = stableStringHash(`${file?.name || ''}\n${text}`);
  const key = `associated_upload_metadata:${safeMetadataReferenceName(file?.name)}:${contentHash}`;
  return {
    key,
    value: {
      kind: 'associated_image_upload_metadata',
      filename: file?.name || 'metadata',
      file_type: extension.replace(/^\./, ''),
      parser: parsedResult.parser,
      warnings: Array.isArray(parsedResult.warnings) ? parsedResult.warnings : [],
      source_filename: parsedResult.source_filename || file?.name || 'metadata',
      content_hash: contentHash,
      size_bytes: typeof file?.size === 'number' ? file.size : text.length,
      metadata: parsedResult.metadata,
    },
  };
}

export function getAssociatedMetadataFields(recordMetadata) {
  const fields = {};
  if (recordMetadata?.associated_metadata_ref) {
    fields.associated_metadata_ref = recordMetadata.associated_metadata_ref;
  }
  if (recordMetadata?.associated_metadata && typeof recordMetadata.associated_metadata === 'object') {
    fields.associated_metadata = recordMetadata.associated_metadata;
  }
  return fields;
}

export function buildMetadataWithAssociatedReference(baseMetadata, associatedMetadataReference = null) {
  if (!associatedMetadataReference) return baseMetadata;
  return {
    ...(baseMetadata || {}),
    associated_metadata_ref: associatedMetadataReference.project_metadata_key,
    associated_metadata: associatedMetadataReference,
  };
}

export function buildAssociatedMetadataImageReference(bundle) {
  if (!bundle?.key || !bundle?.value) return null;
  return {
    reference_type: 'project_metadata',
    project_metadata_key: bundle.key,
    filename: bundle.value.filename,
    file_type: bundle.value.file_type,
    parser: bundle.value.parser,
    source_filename: bundle.value.source_filename || bundle.value.filename,
    content_hash: bundle.value.content_hash,
  };
}
