"""Closed theme input and deterministic palette resolution (WCAG relative luminance)."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Hex = Annotated[str, Field(pattern=r"^#[0-9A-Fa-f]{6}$")]
CanonicalHex = Annotated[str, Field(pattern=r"^#[0-9A-F]{6}$")]
Font = Literal["inter", "system", "noto", "source-serif", "mono"]
Scale = Literal[100, 112, 125, 150, 175, 200]


class ThemeBase(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    font: Font
    text_scale: Scale

    @field_validator("text_scale", mode="before")
    @classmethod
    def exact_scale(cls, value):
        if type(value) is not int:
            raise ValueError("Text scale must be an integer preset.")
        return value


class PresetTheme(ThemeBase):
    mode: Literal["dark", "light"]


class CustomTheme(ThemeBase):
    mode: Literal["custom"]
    bg: Hex
    surface: Hex
    surface2: Hex
    fg: Hex
    accent: Hex


ThemeInput = Annotated[PresetTheme | CustomTheme, Field(discriminator="mode")]
PRESETS = {
    "dark": {
        "bg": "#10151D",
        "surface": "#18212D",
        "surface2": "#202B3A",
        "fg": "#F0F4FA",
        "accent": "#A6D2FF",
    },
    "light": {
        "bg": "#FFFFFF",
        "surface": "#F5F7FA",
        "surface2": "#E8EDF3",
        "fg": "#172435",
        "accent": "#174B8D",
    },
}
SURFACES = ("bg", "surface", "surface2")
CANDIDATES = {
    "dark": {
        "muted": "#B8C6D7",
        "info": "#9ED6FF",
        "success": "#9AE5B0",
        "warning": "#FFDA92",
        "danger": "#FFB3B8",
    },
    "light": {
        "muted": "#495A70",
        "info": "#18568D",
        "success": "#1B6535",
        "warning": "#755306",
        "danger": "#A82938",
    },
}


def luminance(color: str) -> float:
    channels = [int(color[index : index + 2], 16) / 255 for index in (1, 3, 5)]
    linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return sum(c * weight for c, weight in zip(linear, (0.2126, 0.7152, 0.0722), strict=True))


def contrast(a: str, b: str) -> float:
    low, high = sorted((luminance(a), luminance(b)))
    return (high + 0.05) / (low + 0.05)


def _resolved(raw: PresetTheme | CustomTheme) -> dict:
    palette = (
        {key: getattr(raw, key).upper() for key in (*SURFACES, "fg", "accent")}
        if isinstance(raw, CustomTheme)
        else PRESETS[raw.mode].copy()
    )

    def readable(color: str, minimum: float = 4.5) -> bool:
        return all(contrast(color, palette[surface]) >= minimum for surface in SURFACES)

    if not readable(palette["fg"]) or not readable(palette["accent"]):
        raise ValueError("Foreground and accent need contrast of 4.5 against all three surfaces.")
    candidates = CANDIDATES["light" if luminance(palette["bg"]) >= 0.5 else "dark"]
    for key, candidate in candidates.items():
        palette[key] = candidate if readable(candidate) else palette["fg"]
    palette["line"] = palette["accent"]  # >=4.5 on every surface; exceeds 3:1 non-text minimum
    palette["accent_fg"] = max(("#000000", "#FFFFFF"), key=lambda color: contrast(color, palette["accent"]))
    if contrast(palette["accent_fg"], palette["accent"]) < 4.5:
        raise ValueError("Accent needs a readable text foreground.")
    return {
        **palette,
        "mode": raw.mode,
        "font": raw.font,
        "text_scale": raw.text_scale,
        "palette_version": 1,
    }


class Theme(ThemeBase):
    palette_version: Literal[1]
    mode: Literal["dark", "light", "custom"]
    bg: CanonicalHex
    surface: CanonicalHex
    surface2: CanonicalHex
    fg: CanonicalHex
    accent: CanonicalHex
    muted: CanonicalHex
    accent_fg: CanonicalHex
    info: CanonicalHex
    success: CanonicalHex
    warning: CanonicalHex
    danger: CanonicalHex
    line: CanonicalHex

    @field_validator("palette_version", mode="before")
    @classmethod
    def exact_version(cls, value):
        if type(value) is not int:
            raise ValueError("Invalid palette version.")
        return value

    def input_theme(self) -> PresetTheme | CustomTheme:
        base = {"mode": self.mode, "font": self.font, "text_scale": self.text_scale}
        if self.mode == "custom":
            return CustomTheme.model_validate(
                {**base, **{key: getattr(self, key) for key in (*SURFACES, "fg", "accent")}}
            )
        return PresetTheme.model_validate(base)

    @model_validator(mode="after")
    def canonical(self):
        if self.model_dump() != _resolved(self.input_theme()):
            raise ValueError("Stored palette differs from deterministic resolution.")
        return self


def resolve_theme(raw: PresetTheme | CustomTheme) -> Theme:
    return Theme.model_validate(_resolved(raw))
