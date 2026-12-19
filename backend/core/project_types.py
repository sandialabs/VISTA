"""Central project type constants for VISTA.

The canonical values are persisted/API contract values. User-facing deployment labels
are centralized in ``frontend/src/projectTypes.js`` (PT1 = "Image").
"""

PROJECT_TYPES = ("PT1",)
DEFAULT_PROJECT_TYPE = PROJECT_TYPES[0]
PROJECT_TYPE_PATTERN = r"^(PT1)$"

# Retired project type codes and the supported type they now map to. Used when
# reading legacy rows or importing archives created before the type was removed.
LEGACY_PROJECT_TYPE_ALIASES = {"PT2": "PT1"}

# Retired project types that have no replacement. They cannot be created,
# selected, or imported. A stored row that still has one (the database
# migration refuses to run while any exist) reads back with its stored code so
# the API never rewrites or hides it.
UNSUPPORTED_PROJECT_TYPES = ("PT3",)
UNSUPPORTED_PROJECT_TYPE_DETAIL = "CT (PT3) projects are no longer supported"
# Values a project response may carry: supported types plus stored retired
# types that have no replacement.
READ_PROJECT_TYPE_PATTERN = r"^(PT1|PT3)$"

PROJECT_TYPE_LABELS = {"PT1": "Image"}


def map_legacy_project_type(project_type):
    """Map a retired project type code to its replacement; pass others through."""
    if isinstance(project_type, str):
        normalized = project_type.strip().upper()
        return LEGACY_PROJECT_TYPE_ALIASES.get(normalized, normalized)
    return project_type


def is_unsupported_project_type(project_type) -> bool:
    """Return True for a retired project type without a replacement (PT3)."""
    return (
        isinstance(project_type, str)
        and project_type.strip().upper() in UNSUPPORTED_PROJECT_TYPES
    )


def normalize_project_type(project_type: str | None) -> str:
    """Return a supported project type code, mapping retired and unknown values."""
    normalized = map_legacy_project_type(str(project_type or DEFAULT_PROJECT_TYPE))
    return normalized if normalized in PROJECT_TYPES else DEFAULT_PROJECT_TYPE


def project_type_for_read(project_type):
    """Map a stored project type to the code shown in API responses.

    Retired (PT2), mis-cased, padded, or unknown stored values must never make
    a response fail validation, so they read as a supported type. Unsupported
    retired types (PT3) read back as their canonical stored code.
    """
    if project_type is None:
        return project_type
    if is_unsupported_project_type(project_type):
        return project_type.strip().upper()
    return normalize_project_type(project_type)


def project_type_label(project_type: str | None) -> str:
    """User-facing label for a project type code."""
    return PROJECT_TYPE_LABELS[normalize_project_type(project_type)]
