"""Pydantic schemas for inspection workspace state and project configuration."""

# ruff: noqa: D101,D102,D202,E501

import math
import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, StrictBool, field_validator, model_validator

from schemas.data_sensitivity import InspectionProjectDataSensitivityConfig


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


class InspectionProjectDisplaySettingsConfig(BaseModel):
    inspection_tile_max_columns: int = Field(default=8, ge=1, le=64, strict=True)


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
    # Retired sections (process_settings, phase_settings, project_owner,
    # current_user, ui_sections, serial_number_scheme) are ignored on input so
    # older clients and backups still validate; see
    # services.inspection.workspace.RETIRED_CONFIGURATION_KEYS.
    image_modalities: list[InspectionProjectModalityConfig] = Field(
        default_factory=list
    )
    part_views: list[InspectionProjectPartViewConfig] = Field(default_factory=list)
    defect_types: list[InspectionProjectDefectTypeConfig] = Field(default_factory=list)
    display_settings: InspectionProjectDisplaySettingsConfig = Field(
        default_factory=InspectionProjectDisplaySettingsConfig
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
    calibration: InspectionProjectCalibrationConfig | None = None
    calibration_settings: InspectionProjectCalibrationSettingsConfig = Field(
        default_factory=InspectionProjectCalibrationSettingsConfig
    )
    ncr_configuration: InspectionProjectNcrConfiguration = Field(
        default_factory=InspectionProjectNcrConfiguration
    )
    data_sensitivity: InspectionProjectDataSensitivityConfig = Field(
        default_factory=InspectionProjectDataSensitivityConfig
    )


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
