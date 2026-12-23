"""Project data sensitivity marking (banner shown on every project page)."""

import re

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    field_validator,
    model_validator,
)

DATA_SENSITIVITY_TEXT_MAX_LENGTH = 200
DEFAULT_DATA_SENSITIVITY_COLOR = "#007A33"
_HEX_COLOR = re.compile(r"^#[0-9A-Fa-f]{6}$")


def default_data_sensitivity() -> dict:
    """Return the default (disabled) data sensitivity marking."""
    return {"enabled": False, "text": "", "color": DEFAULT_DATA_SENSITIVITY_COLOR}


class InspectionProjectDataSensitivityConfig(BaseModel):
    """Marking text and banner color for projects holding sensitive data."""

    model_config = ConfigDict(extra="forbid")

    enabled: StrictBool = False
    text: str = Field(default="", max_length=DATA_SENSITIVITY_TEXT_MAX_LENGTH)
    color: str = Field(default=DEFAULT_DATA_SENSITIVITY_COLOR)

    @field_validator("text", mode="before")
    @classmethod
    def strip_text(cls, value):
        """Trim surrounding whitespace from the marking text."""
        return value.strip() if isinstance(value, str) else value

    @field_validator("text")
    @classmethod
    def reject_control_characters(cls, value: str) -> str:
        """Reject control characters (PostgreSQL text cannot hold NUL)."""
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
            raise ValueError("must not contain control characters")
        return value

    @field_validator("color", mode="before")
    @classmethod
    def normalize_color(cls, value):
        """Accept #RRGGBB colors and store them in upper case."""
        if not isinstance(value, str) or not _HEX_COLOR.match(value.strip()):
            raise ValueError("color must be a hex color like #RRGGBB")
        return value.strip().upper()

    @model_validator(mode="after")
    def require_text_when_enabled(self):
        """Require marking text whenever the marking is enabled."""
        if self.enabled and not self.text:
            raise ValueError("marking text is required when the marking is enabled")
        return self

    def model_post_init(self, __context) -> None:
        """Persist every field so stored markings keep a stable shape."""
        # The configuration is dumped with exclude_unset.
        self.model_fields_set.update({"enabled", "text", "color"})
