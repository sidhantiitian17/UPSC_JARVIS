"""How the app looks: one of its three looks, font and text size. Same as Settings, Experience mods."""

from __future__ import annotations

from typing import Literal

from pydantic import Field, model_validator

from jarvis.brain.agent.registry import Action, ActionError, Closed, Context, Outcome, Registry, Risk
from jarvis.brain.ui_mods import Confirm, ModConflict, Patch, Profile, View
from jarvis.brain.ui_theme import Font, PresetTheme, Scale


class Look(Closed):
    mode: Literal["dark", "black", "light", "default"] | None = Field(
        default=None,
        description="dark is Graphite, black is Graphite in complete black, light is Kaanch; "
        "default is the app's first look, use it alone",
    )
    font: Font | None = None
    text_size: Scale | None = Field(default=None, description="Percent")

    @model_validator(mode="after")
    def fits(self):
        extra = self.font is not None or self.text_size is not None
        if self.mode is None and not extra or self.mode == "default" and extra:
            raise ValueError("Choose a look.")
        return self


class Nothing(Closed):
    pass


def _view(ctx: Context) -> View:
    try:
        return ctx.state.mods.view(ctx.conn)
    except ModConflict:
        raise ActionError("The saved look cannot be read. Open Settings, Experience mods.") from None


def _words(profile: Profile) -> str:
    theme = profile.theme
    if theme is None:
        return "the app's first look (Graphite), Inter, text size 100%"
    name = {"dark": "Graphite", "black": "Graphite, black", "light": "Kaanch"}.get(theme.mode, "own colours")
    return f"{name}, {theme.font} font, text size {theme.text_scale}%"


def _save(ctx: Context, before: View, patch: Patch | None) -> View:
    """None goes one change back. The owner's request is the confirmation, and the log keeps an undo."""
    if before.pending is not None:
        raise ActionError("A look change already waits in Settings, Experience mods. Answer it first.")
    broker = ctx.state.mods
    try:
        kind = "undo" if patch is None else "patch"
        found = broker.propose(ctx.conn, before.revision, kind=kind, patch=patch)
    except ModConflict:
        words = (
            "There is no earlier look to go back to." if patch is None else "The app already looks like that."
        )
        raise ActionError(words) from None
    return broker.confirm(ctx.conn, Confirm(nonce=found.nonce, digest=found.digest, confirmed=True))


def _change(ctx: Context, before: View, patch: Patch | None) -> Outcome:
    after = _save(ctx, before, patch)
    old = before.profile
    whole = {
        **old.model_dump(mode="json", exclude={"theme"}),
        "theme": old.theme.input_theme().model_dump(mode="json") if old.theme else None,
    }
    return Outcome(
        f"The app now uses {_words(after.profile)}", undo={"before": whole, "revision": after.revision}
    )


def _set(ctx: Context, args: Look) -> Outcome:
    before = _view(ctx)
    if args.mode == "default":
        return _change(ctx, before, Patch(theme=None))
    now = before.profile.theme
    font = args.font or (now.font if now else "inter")
    size = args.text_size or (now.text_scale if now else 100)
    if args.mode is None and now is not None:
        # Keeps the owner's own colours.
        raw = now.input_theme().model_copy(update={"font": font, "text_scale": size})
    else:
        raw = PresetTheme(mode=args.mode or "dark", font=font, text_scale=size)
    return _change(ctx, before, Patch(theme=raw))


def _back(ctx: Context, _: Nothing) -> Outcome:
    return _change(ctx, _view(ctx), None)


def _undo(ctx: Context, saved: dict) -> Outcome:
    now = _view(ctx)
    if now.revision != saved["revision"]:
        raise ActionError("The look changed since then, so it was left alone.")
    after = _save(ctx, now, Patch.model_validate(saved["before"]))
    return Outcome(f"The app now uses {_words(after.profile)}")


def _show(ctx: Context, _: Nothing) -> Outcome:
    now = _view(ctx)
    return Outcome(
        f"The app uses {_words(now.profile)}",
        [f"look.undo can go one change back: {'yes' if now.can_undo else 'no'}"],
    )


def register(registry: Registry) -> None:
    for action in (
        Action(
            "look.show",
            "Read how the app looks",
            "The look (Graphite, black or Kaanch), font and text size now in use.",
            Risk.READ,
            Nothing,
            _show,
        ),
        Action(
            "look.update",
            "Change how the app looks",
            "Graphite (dark), complete black or Kaanch (light), font, and text size of the whole app. "
            "No mod is needed for these.",
            Risk.REVERSIBLE,
            Look,
            _set,
            undo=_undo,
        ),
        Action(
            "look.undo",
            "Go back to the earlier look",
            "Undo the last look change, also one made by a theme mod. Turning off or removing a theme "
            "mod does not change the colours; this does.",
            Risk.REVERSIBLE,
            Nothing,
            _back,
            undo=_undo,
        ),
    ):
        registry.add(action)
