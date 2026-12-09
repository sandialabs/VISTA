"""Pydantic schemas for inspection workspace state and project configuration."""

# ruff: noqa: D101,D102,D202,E501

import math
import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, StrictBool, field_validator, model_validator


class InspectionWorkspaceStatePayload(BaseModel):
    state: dict[str, Any] = Field(default_factory=dict)


class InspectionWorkspaceStateResponse(BaseModel):
    project_id: uuid.UUID
    user_email: str
    state: dict[str, Any] = Field(default_factory=dict)
    updated_at: datetime | None = None


class InspectionProjectModalityConfig(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    label: str = Field(..., min_length=1, max_length=128)
    calibration_required: bool = False
    example_image_uploaded: bool = False


class InspectionProjectPartViewConfig(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    label: str = Field(..., min_length=1, max_length=128)
    required_modalities: list[str] = Field(default_factory=list)
    source: str = Field(default="manual", pattern=r"^(manual|auto)$")


class InspectionProjectDefectTypeConfig(BaseModel):
    name: str = Field(..., min_length=1, max_length=128)
    color: str = Field(default="#ef4444", min_length=4, max_length=16)
    definition: str | None = Field(default=None, max_length=2000)


class InspectionProjectProcessSettingsConfig(BaseModel):
    require_disposition_on_submit: bool = True
    require_measurement_for_critical: bool = False
    require_second_reviewer_for_reject: bool = False
    configurable_hotkeys: dict[str, str] = Field(
        default_factory=lambda: {
            "accept_classification": "a",
            "reject_classification": "r",
            "toggle_shortcut_help": "h",
        }
    )

    @field_validator("configurable_hotkeys")
    @classmethod
    def validate_configurable_hotkeys(cls, value: dict[str, str]) -> dict[str, str]:
        required_keys = {
            "accept_classification",
            "reject_classification",
            "toggle_shortcut_help",
        }
        if not required_keys.issubset(value.keys()):
            missing = ", ".join(sorted(required_keys - set(value.keys())))
            raise ValueError(f"configurable_hotkeys missing required keys: {missing}")
        normalized: dict[str, str] = {}
        for binding, hotkey in value.items():
            if not isinstance(hotkey, str):
                raise ValueError(f"Hotkey for '{binding}' must be a string")
            trimmed = hotkey.strip().lower()
            if len(trimmed) != 1 or not trimmed.isalnum():
                raise ValueError(
                    f"Hotkey for '{binding}' must be a single alphanumeric character"
                )
            normalized[binding] = trimmed
        if len(set(normalized.values())) != len(normalized):
            raise ValueError("configurable_hotkeys must use unique key bindings")
        return normalized


class InspectionProjectPt33DGuidesConfig(BaseModel):
    crosshair_transparency_percent: int = Field(default=50, ge=0, le=100, strict=True)
    crosshair_line_width_px: float = Field(
        default=1.25,
        ge=0.5,
        le=6.0,
        strict=True,
        allow_inf_nan=False,
    )
    plane_outline_transparency_percent: int = Field(
        default=0, ge=0, le=100, strict=True
    )
    plane_outline_line_width_px: float = Field(
        default=1.25,
        ge=0.5,
        le=6.0,
        strict=True,
        allow_inf_nan=False,
    )

    @field_validator(
        "crosshair_transparency_percent",
        "plane_outline_transparency_percent",
        mode="before",
    )
    @classmethod
    def reject_non_finite_transparency(cls, value):
        if isinstance(value, float) and not math.isfinite(value):
            # FastAPI includes rejected values in its validation response.
            # Replace non-JSON-safe sentinels so malformed requests still
            # produce a serializable 422 rather than a response-time 500.
            return "non-finite"
        return value

    @field_validator(
        "crosshair_line_width_px", "plane_outline_line_width_px", mode="before"
    )
    @classmethod
    def accept_integer_line_widths(cls, value):
        # JSON has a single number type from a caller's perspective. Preserve
        # strict rejection of strings and booleans while accepting ordinary
        # integer-valued widths such as 1 or 2.
        if isinstance(value, int) and not isinstance(value, bool):
            return float(value)
        if isinstance(value, float) and not math.isfinite(value):
            # FastAPI includes the rejected input in its validation response.
            # Replace non-JSON-safe float sentinels before strict validation so
            # NaN/Infinity requests produce a serializable 422 response.
            return "non-finite"
        return value


class InspectionProjectDisplaySettingsConfig(BaseModel):
    default_colormap: str = Field(default="grayscale", min_length=1, max_length=64)
    anomaly_colormap: str = Field(default="viridis", min_length=1, max_length=64)
    grayscale_base_image: bool = True
    inspection_tile_max_columns: int = Field(default=8, ge=1, le=64, strict=True)
    pt3_3d_guides: InspectionProjectPt33DGuidesConfig = Field(
        default_factory=InspectionProjectPt33DGuidesConfig
    )


class InspectionProjectPhaseSettingsConfig(BaseModel):
    manual_phase_selection_enabled: bool = False
    manual_phase: str = Field(
        default="data_ingestion",
        pattern=r"^(data_ingestion|part_inspection|reporting)$",
    )


class InspectionProjectInterfaceLayoutConfig(BaseModel):
    default_model: dict[str, Any] | None = None


class InspectionProjectFileNamingEntryConfig(BaseModel):
    id: str = Field(default="other", max_length=128)
    label: str = Field(default="", max_length=255)
    abbreviation: str = Field(default="", max_length=64)


class InspectionProjectFileNamingSchemeConfig(BaseModel):
    use_filename_convention: bool = True
    hierarchy_levels: list[InspectionProjectFileNamingEntryConfig] = Field(
        default_factory=list
    )
    image_descriptors: list[InspectionProjectFileNamingEntryConfig] = Field(
        default_factory=list
    )


class InspectionProjectOwnerConfig(BaseModel):
    name: str = Field(default="", max_length=255)
    email: str = Field(default="", max_length=255)


class InspectionProjectCurrentUserConfig(BaseModel):
    username: str = Field(default="", max_length=255)
    sso_authenticated: bool = False


class InspectionProjectNsiproParserConfig(BaseModel):
    parser_id: str = Field(default="default", max_length=128)
    parser_version: str | None = Field(default=None, max_length=128)
    parser_hash: str | None = Field(default=None, max_length=255)
    strict_version_match: bool = False


class InspectionProjectMetadataParsersConfig(BaseModel):
    nsipro: InspectionProjectNsiproParserConfig = Field(
        default_factory=InspectionProjectNsiproParserConfig
    )


CALIBRATION_RULES_MAX_ENTRIES = 100
CALIBRATION_RULE_ID_MAX_LENGTH = 64
CALIBRATION_METADATA_KEY_MAX_LENGTH = 128
CALIBRATION_METADATA_VALUE_MAX_LENGTH = 256
# Scales outside this range are not physical image calibrations and would
# overflow stored millimetre values.
CALIBRATION_MIN_PIXELS_PER_MM = 1e-6
CALIBRATION_MAX_PIXELS_PER_MM = 1e6
CALIBRATION_RULE_ID_PATTERN = r"^[A-Za-z0-9._:-]+$"


def _coerce_calibration_scale(value):
    # JSON callers have a single number type in practice. Accept ordinary
    # integers while retaining strict rejection of booleans and strings.
    if isinstance(value, int) and not isinstance(value, bool):
        return float(value)
    if isinstance(value, float) and not math.isfinite(value):
        # Keep validation responses JSON serializable for NaN/Infinity.
        return "non-finite"
    return value


def _validate_equivalent_scales(pixels_per_mm: float, pixels_per_inch: float) -> None:
    if not (
        CALIBRATION_MIN_PIXELS_PER_MM <= pixels_per_mm <= CALIBRATION_MAX_PIXELS_PER_MM
    ):
        raise ValueError(
            "pixels_per_mm must be between "
            f"{CALIBRATION_MIN_PIXELS_PER_MM:g} and {CALIBRATION_MAX_PIXELS_PER_MM:g}"
        )
    expected_pixels_per_inch = pixels_per_mm * 25.4
    if not math.isfinite(expected_pixels_per_inch) or not math.isclose(
        pixels_per_inch,
        expected_pixels_per_inch,
        rel_tol=1e-9,
        abs_tol=0.0,
    ):
        raise ValueError("pixels_per_inch must equal pixels_per_mm multiplied by 25.4")


_MATCH_WHITESPACE = " \t\n\r\f\v"


def normalize_calibration_match_text(value: str) -> str:
    """Return the trimmed, case-insensitive form used to match calibration rules.

    Uses ``lower()`` and ASCII whitespace trimming so the result equals the
    frontend's ``trim().toLowerCase()`` for all accepted rule text.
    """
    return value.strip(_MATCH_WHITESPACE).lower()


def _has_disallowed_characters(value: str) -> bool:
    # C0/C1 controls, DEL, and BOM/zero-width characters are rejected so the
    # backend and frontend normalize rule text identically.
    return any(
        ord(ch) < 32 or 127 <= ord(ch) < 160 or ch in "\ufeff\u200b\u2028\u2029"
        for ch in value
    )


class InspectionProjectCalibrationRuleConfig(BaseModel):
    """A calibration applied to images whose metadata key equals a value."""

    id: str = Field(
        ...,
        min_length=1,
        max_length=CALIBRATION_RULE_ID_MAX_LENGTH,
        pattern=CALIBRATION_RULE_ID_PATTERN,
    )
    metadata_key: str = Field(
        ..., min_length=1, max_length=CALIBRATION_METADATA_KEY_MAX_LENGTH
    )
    metadata_value: str = Field(
        ..., min_length=1, max_length=CALIBRATION_METADATA_VALUE_MAX_LENGTH
    )
    pixels_per_mm: float = Field(gt=0, strict=True, allow_inf_nan=False)
    pixels_per_inch: float = Field(gt=0, strict=True, allow_inf_nan=False)
    unit: Literal["mm", "inches"]
    updated_at: datetime | None = None

    @field_validator("id", "metadata_key", "metadata_value", mode="before")
    @classmethod
    def strip_text(cls, value):
        return value.strip(_MATCH_WHITESPACE) if isinstance(value, str) else value

    @field_validator("metadata_key", "metadata_value")
    @classmethod
    def reject_control_characters(cls, value: str) -> str:
        if _has_disallowed_characters(value):
            raise ValueError("must not contain control or invisible characters")
        return value

    @field_validator("pixels_per_mm", "pixels_per_inch", mode="before")
    @classmethod
    def validate_calibration_scale(cls, value):
        return _coerce_calibration_scale(value)

    @model_validator(mode="after")
    def validate_equivalent_scales(self):
        _validate_equivalent_scales(self.pixels_per_mm, self.pixels_per_inch)
        return self


class InspectionProjectCalibrationConfig(BaseModel):
    """Simple project-wide calibration plus optional metadata-keyed rules.

    The simple calibration (``pixels_per_mm``/``pixels_per_inch``) is the
    fallback for images that match no rule. It may be omitted when at least one
    rule exists.
    """

    pixels_per_mm: float | None = Field(
        default=None, gt=0, strict=True, allow_inf_nan=False
    )
    pixels_per_inch: float | None = Field(
        default=None, gt=0, strict=True, allow_inf_nan=False
    )
    unit: Literal["mm", "inches"] | None = None
    updated_at: datetime | None = None
    rules: list[InspectionProjectCalibrationRuleConfig] = Field(
        default_factory=list, max_length=CALIBRATION_RULES_MAX_ENTRIES
    )

    @field_validator("pixels_per_mm", "pixels_per_inch", mode="before")
    @classmethod
    def validate_calibration_scale(cls, value):
        return _coerce_calibration_scale(value)

    @model_validator(mode="after")
    def validate_calibration(self):
        has_mm = self.pixels_per_mm is not None
        has_inch = self.pixels_per_inch is not None
        if has_mm != has_inch:
            raise ValueError(
                "pixels_per_mm and pixels_per_inch must be provided together"
            )
        if has_mm:
            if self.unit is None:
                raise ValueError("unit is required when a project calibration is set")
            _validate_equivalent_scales(self.pixels_per_mm, self.pixels_per_inch)
        elif self.unit is not None:
            raise ValueError(
                "unit requires pixels_per_mm and pixels_per_inch; omit unit when "
                "only advanced calibrations are configured"
            )
        elif not self.rules:
            raise ValueError(
                "calibration requires a project calibration or at least one rule; "
                "send null to clear calibration"
            )

        seen_ids: set[str] = set()
        seen_pairs: set[tuple[str, str]] = set()
        for rule in self.rules:
            if rule.id in seen_ids:
                raise ValueError(f"Calibration rule ids must be unique: {rule.id}")
            seen_ids.add(rule.id)
            pair = (
                normalize_calibration_match_text(rule.metadata_key),
                normalize_calibration_match_text(rule.metadata_value),
            )
            if pair in seen_pairs:
                raise ValueError(
                    "Calibration rules must use unique metadata key/value pairs "
                    f"(case-insensitive): {rule.metadata_key} = {rule.metadata_value}"
                )
            seen_pairs.add(pair)
        return self


class InspectionProjectCalibrationSettingsConfig(BaseModel):
    suppress_missing_calibration_warning: StrictBool = False


NCR_CODE_MAX_LENGTH = 64
NCR_CODE_DESCRIPTION_MAX_LENGTH = 255
NCR_CODE_LIST_MAX_ENTRIES = 500
UI_SECTIONS_MAX_ENTRIES = 500
UI_SECTION_KEY_MAX_LENGTH = 128


class InspectionProjectNcrCodeConfig(BaseModel):
    """One selectable NCR code (failure code or disposition code)."""

    code: str = Field(..., min_length=1, max_length=NCR_CODE_MAX_LENGTH)
    description: str = Field(default="", max_length=NCR_CODE_DESCRIPTION_MAX_LENGTH)

    @field_validator("code", "description", mode="before")
    @classmethod
    def strip_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("code", "description")
    @classmethod
    def reject_control_characters(cls, value: str) -> str:
        # Codes are copied onto NCR rows; PostgreSQL text cannot hold NUL.
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
            raise ValueError("must not contain control characters")
        return value

    def model_post_init(self, __context) -> None:
        # Config is dumped with exclude_unset; always persist the description
        # so stored entries have a stable shape.
        self.model_fields_set.add("description")


def _validate_unique_ncr_codes(
    entries: list[InspectionProjectNcrCodeConfig], label: str
) -> list[InspectionProjectNcrCodeConfig]:
    seen: set[str] = set()
    for entry in entries:
        key = entry.code.casefold()
        if key in seen:
            raise ValueError(f"{label} must be unique (case-insensitive): {entry.code}")
        seen.add(key)
    return entries


class InspectionProjectNcrConfiguration(BaseModel):
    """Selectable code lists used by nonconformance reports."""

    failure_codes: list[InspectionProjectNcrCodeConfig] = Field(
        default_factory=list, max_length=NCR_CODE_LIST_MAX_ENTRIES
    )
    disposition_codes: list[InspectionProjectNcrCodeConfig] = Field(
        default_factory=list, max_length=NCR_CODE_LIST_MAX_ENTRIES
    )

    @field_validator("failure_codes")
    @classmethod
    def validate_failure_codes(cls, value):
        return _validate_unique_ncr_codes(value, "Failure codes")

    @field_validator("disposition_codes")
    @classmethod
    def validate_disposition_codes(cls, value):
        return _validate_unique_ncr_codes(value, "Disposition codes")


class InspectionProjectConfiguration(BaseModel):
    image_modalities: list[InspectionProjectModalityConfig] = Field(
        default_factory=list
    )
    part_views: list[InspectionProjectPartViewConfig] = Field(default_factory=list)
    defect_types: list[InspectionProjectDefectTypeConfig] = Field(default_factory=list)
    process_settings: InspectionProjectProcessSettingsConfig = Field(
        default_factory=InspectionProjectProcessSettingsConfig
    )
    display_settings: InspectionProjectDisplaySettingsConfig = Field(
        default_factory=InspectionProjectDisplaySettingsConfig
    )
    phase_settings: InspectionProjectPhaseSettingsConfig = Field(
        default_factory=InspectionProjectPhaseSettingsConfig
    )
    interface_layout: InspectionProjectInterfaceLayoutConfig = Field(
        default_factory=InspectionProjectInterfaceLayoutConfig
    )
    metadata_parsers: InspectionProjectMetadataParsersConfig = Field(
        default_factory=InspectionProjectMetadataParsersConfig
    )
    file_naming_scheme: InspectionProjectFileNamingSchemeConfig = Field(
        default_factory=InspectionProjectFileNamingSchemeConfig
    )
    project_owner: InspectionProjectOwnerConfig = Field(
        default_factory=InspectionProjectOwnerConfig
    )
    current_user: InspectionProjectCurrentUserConfig = Field(
        default_factory=InspectionProjectCurrentUserConfig
    )
    calibration: InspectionProjectCalibrationConfig | None = None
    calibration_settings: InspectionProjectCalibrationSettingsConfig = Field(
        default_factory=InspectionProjectCalibrationSettingsConfig
    )
    ncr_configuration: InspectionProjectNcrConfiguration = Field(
        default_factory=InspectionProjectNcrConfiguration
    )
    # Visibility toggles written by the UI Configuration subtab. Without this
    # field Pydantic silently discarded the toggles on every save.
    ui_sections: dict[str, StrictBool] = Field(default_factory=dict)

    @field_validator("ui_sections")
    @classmethod
    def validate_ui_sections(cls, value: dict[str, bool]) -> dict[str, bool]:
        if len(value) > UI_SECTIONS_MAX_ENTRIES:
            raise ValueError(
                f"ui_sections supports at most {UI_SECTIONS_MAX_ENTRIES} entries"
            )
        for key in value:
            if not key or len(key) > UI_SECTION_KEY_MAX_LENGTH:
                raise ValueError(
                    f"ui_sections keys must be 1-{UI_SECTION_KEY_MAX_LENGTH} characters"
                )
        return value


class InspectionProjectConfigurationPayload(BaseModel):
    config: InspectionProjectConfiguration


class InspectionProjectConfigurationResponse(BaseModel):
    project_id: uuid.UUID
    config: InspectionProjectConfiguration
    updated_at: datetime | None = None


class InspectionProjectConfigurationCloneRequest(BaseModel):
    source_project_id: uuid.UUID


class InspectionProjectConfigurationCloneResponse(BaseModel):
    project_id: uuid.UUID
    source_project_id: uuid.UUID
    config: InspectionProjectConfiguration
    updated_at: datetime | None = None


class InspectionInterfaceLayoutDefaultPayload(BaseModel):
    layout_model: dict[str, Any]
