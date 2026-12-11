"""Central project type constants for VISTA.

The canonical values are persisted/API contract values. User-facing deployment labels
are centralized in ``frontend/src/projectTypes.js`` (PT1 = "Image", PT3 = "CT").
"""

PROJECT_TYPES = ("PT1", "PT3")
DEFAULT_PROJECT_TYPE = PROJECT_TYPES[0]
PROJECT_TYPE_PATTERN = r"^(PT1|PT3)$"

# Retired project type codes and the supported type they now map to. Used when
# reading legacy rows or importing archives created before the type was removed.
LEGACY_PROJECT_TYPE_ALIASES = {"PT2": "PT1"}

PROJECT_TYPE_LABELS = {"PT1": "Image", "PT3": "CT"}


def map_legacy_project_type(project_type):
    """Map a retired project type code to its replacement; pass others through."""
    if isinstance(project_type, str):
        normalized = project_type.strip().upper()
        return LEGACY_PROJECT_TYPE_ALIASES.get(normalized, normalized)
    return project_type


def normalize_project_type(project_type: str | None) -> str:
    """Return a supported project type code, mapping retired and unknown values."""
    normalized = map_legacy_project_type(str(project_type or DEFAULT_PROJECT_TYPE))
    return normalized if normalized in PROJECT_TYPES else DEFAULT_PROJECT_TYPE


def project_type_for_read(project_type):
    """Map a stored project type to a supported code for API responses.

    Retired (PT2), mis-cased, padded, or unknown stored values must never make
    a response fail validation, so they read as a supported type.
    """
    if project_type is None:
        return project_type
    return normalize_project_type(project_type)


def project_type_label(project_type: str | None) -> str:
    """User-facing label for a project type code."""
    return PROJECT_TYPE_LABELS[normalize_project_type(project_type)]
