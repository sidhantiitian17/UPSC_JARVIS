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
    mode: Literal["dark", "black", "light"]


class CustomTheme(ThemeBase):
    mode: Literal["custom"]
    bg: Hex
    surface: Hex
    surface2: Hex
    fg: Hex
    accent: Hex


ThemeInput = Annotated[PresetTheme | CustomTheme, Field(discriminator="mode")]
# The owner's three looks: Graphite, Graphite in complete black, and Kaanch. main.css and design/tokens.ts
# hold the same values.
PRESETS = {
    "dark": {
        "bg": "#1D1E21",
        "surface": "#27292D",
        "surface2": "#303338",
        "fg": "#ECEEF0",
        "muted": "#A9AEB5",
        "accent": "#F0A544",
        "accent_fg": "#17181A",
        "info": "#8AB9FF",
        "success": "#6CC79A",
        "warning": "#E8C25A",
        "danger": "#FF9C94",
        "line": "#3C3F45",
    },
    "black": {
        "bg": "#000000",
        "surface": "#141517",
        "surface2": "#1E2023",
        "fg": "#ECEEF0",
        "muted": "#9A9FA6",
        "accent": "#F0A544",
        "accent_fg": "#17181A",
        "info": "#8AB9FF",
        "success": "#6CC79A",
        "warning": "#E8C25A",
        "danger": "#FF9C94",
        "line": "#2C2E32",
    },
    "light": {
        "bg": "#DFE8EF",
        "surface": "#F8FBFC",
        "surface2": "#D3DEE6",
        "fg": "#10232E",
        "muted": "#3D5361",
        "accent": "#1A6447",
        "accent_fg": "#FFFFFF",
        "info": "#1D5591",
        "success": "#17613F",
        "warning": "#6F4A08",
        "danger": "#A3262C",
        "line": "#B9C8D2",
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


def _custom(raw: CustomTheme) -> dict:
    palette = {key: getattr(raw, key).upper() for key in (*SURFACES, "fg", "accent")}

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
    return palette


def _resolved(raw: PresetTheme | CustomTheme) -> dict:
    return {
        **(_custom(raw) if isinstance(raw, CustomTheme) else PRESETS[raw.mode]),
        "mode": raw.mode,
        "font": raw.font,
        "text_scale": raw.text_scale,
        "palette_version": 2,
    }


class Theme(ThemeBase):
    palette_version: Literal[2]
    mode: Literal["dark", "black", "light", "custom"]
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


def upgraded(saved: dict, *, keep_own: bool) -> dict:
    """A look saved by version 1. Its two palettes are gone, so it becomes Graphite, the app's own look.

    `keep_own` keeps the owner's own colours, for the step that "undo" goes back to."""
    base = {"font": saved["font"], "text_scale": saved["text_scale"]}
    if keep_own and saved["mode"] == "custom":
        own = {key: saved[key] for key in (*SURFACES, "fg", "accent")}
        return _resolved(CustomTheme.model_validate({**base, "mode": "custom", **own}))
    return _resolved(PresetTheme.model_validate({**base, "mode": "dark"}))
