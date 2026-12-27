# Design

> Design contract for implementation. Strategy and rationale: `docs/04-UX-STRATEGY.md`. Values below are a starting point; verify WCAG AA contrast when implementing WU-P01-002 and adjust.

## Visual Theme & Atmosphere
Three looks, chosen by the owner on 27 December 2026 (specs/premium-looks.feature). There are no others; the first two palettes of the app are gone.

- **Graphite** (`mode: dark`): soft dark grey, near-white primary button, amber accent. The app opens in it.
- **Graphite, black** (`mode: black`): the same, on a completely black page.
- **Kaanch** (`mode: light`): the academy by day behind milk-glass panels, deep green accent. Light only.

Quiet and premium: few lines, a calm side panel that carries the window buttons, one filled button per screen. The owner's pictures (UPSC emblem, academy photos) are motivation, never decoration over text: large on Today, a band at the top of every other screen that scrolls away with the page, none with a book or web page open, on a single question or in distraction-free mode. In Kaanch the page below the band stands on one sheet of milk glass. They are read from the owner's PC and never committed; every look is complete without them. Gamification is subtle and adult: progress bars, XP, a small companion. No cartoonish confetti. Density: comfortable, reading-friendly.

## Color Palette & Roles
The values live in `design/tokens.ts`, `assets/main.css` and the sidecar's `brain/ui_theme.py`; tests keep the three equal and measure 4.5:1 for every text and status colour on every surface.

| Role | Graphite | Graphite, black | Kaanch | Use |
|---|---|---|---|---|
| `bg` | `#1D1E21` | `#000000` | `#DFE8EF` | App background |
| `surface` | `#27292D` | `#141517` | `#F8FBFC` | Cards, panels |
| `surface-2` | `#303338` | `#1E2023` | `#D3DEE6` | Raised, hover, fields |
| `text` | `#ECEEF0` | `#ECEEF0` | `#10232E` | Primary text |
| `text-muted` | `#A9AEB5` | `#9A9FA6` | `#3D5361` | Secondary text |
| `accent` | `#F0A544` | `#F0A544` | `#1A6447` | Progress, XP, marks |
| `accent-fg` (text on accent) | `#17181A` | `#17181A` | `#FFFFFF` | Text on an accent fill |
| `info` | `#8AB9FF` | `#8AB9FF` | `#1D5591` | Links, focus ring |
| `success` / Green tag | `#6CC79A` | `#6CC79A` | `#17613F` | Pass, confident ✓ |
| `warning` / Amber tag | `#E8C25A` | `#E8C25A` | `#6F4A08` | 50-50, caution ◐ |
| `danger` / Red tag | `#FF9C94` | `#FF9C94` | `#A3262C` | Fail, guess ✕ |
| `line` | `#3C3F45` | `#2C2E32` | `#B9C8D2` | Dividers, card edges |

`main.css` adds four that follow from these and are not part of a saved theme: `primary` (the filled button), `side` (side panel), `control` (secondary buttons) and `paper` (the page colour of "Dark pages").
Unknowns: final brand name/logo (none yet). Confidence tags always pair color with an icon.

## Typography Rules
- UI: Inter. Hindi: Noto Sans Devanagari (must render cleanly everywhere). Long-form notes/answers: Source Serif 4.
- Scale (px): 12 / 14 / 16 (body) / 20 / 24 / 32. Line-height 1.5 for body, 1.3 for headings.
- Reader text is user-resizable; never below 14px in app chrome.

## Component Styling
- Base: shadcn/ui + Tailwind, tokens above as CSS variables.
- Buttons: one primary (`primary` fill) per screen; secondary = `control` fill; destructive = danger outline.
- Cards: `surface`, 12px radius, 1px subtle border, no heavy shadows in dark mode.
- Progress: rings for daily/weekly, bars for syllabus nodes; label always shows `% verified`.
- Quiz option: large hit area, keyboard 1–4, confidence tag row (G/A/R) beneath.
- Inputs: visible focus ring (`info`), error text with icon.
- States: every list/table has empty, loading, error states (friendly, one next action).

## Layout Principles
- 4px spacing grid; sidebar (collapsible) + main + optional right panel (AI/notes).
- One primary action per screen ("Next block").
- Reader screen: reading area dominates; controls fade during focus.
- Gate screen: full-window, no navigation (focus).

## Responsive Behavior
- Desktop only. The window has no system title bar: `look/window-buttons.tsx` draws close, minimise and full size, and the top edge drags the window. Minimum window 1100×700. Sidebar collapses under 1200px. Split-view needs ≥ 1300px (else tabbed).
- Touch targets ≥ 40px (for touchscreen laptops).

## Do's and Don'ts
- Do show source (book + page) next to any AI-derived fact.
- Do keep pet language supportive (see `docs/04-UX-STRATEGY.md` §9).
- Do honour `prefers-reduced-motion`.
- Don't use color as the only signal.
- Don't show "predicted marks"; use "practice score (range)".
- Don't add streak-loss alarms or public rankings.
- Don't render AI output as HTML without sanitizing.

## Agent Prompt Guide
- "Use tokens from `agents/project/DESIGN.md`; Graphite is the default look; check all three looks; shadcn components; no new colors."
- "Every new screen: empty/loading/error states and keyboard access."
- "Any number shown as progress must state what it measures (e.g., '62% verified')."
