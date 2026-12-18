---
name: "Smart RAG Tutor — Design System"
description: "Dark-first, NotebookLM-inspired three-panel AI workspace for PDF textbook Q&A and topic-based MCQ quizzes."
---

## Overview

Smart RAG Tutor is a focused, dark-first AI learning workspace designed for university and high-school students studying directly from uploaded PDF textbooks. Inspired by Google NotebookLM's calm three-panel architecture, the interface pairs a deep near-black canvas (`#101113`) with subtle charcoal surface tiers (`#191A1D`, `#202125`, `#25262A`) and restrained periwinkle-blue (`#628BFF`) and soft-violet (`#A18BFA`) accents.

The design style is **Minimalist Technical SaaS**:
- **Clarity over ornament:** No decorative gradients, no neon glow blobs, and no heavy drop shadows. Hierarchy comes from tonal surface stepping, hairline `#303136` borders, and crisp typographic contrast.
- **Strict product focus:** Every surface and control serves only two core workflows—Textbook-based AI Chat (with short/long answer modes and source citations) and Topic-based MCQ Quiz Generation—plus PDF export actions for answers, conversations, quizzes, and results.

## Colors

The palette is intentionally dark-first to reduce eye strain during long study sessions. Surface elevation steps outward from the `#101113` main canvas to `#191A1D` primary panels, `#202125` secondary containers, and `#25262A` interactive cards.

- **Primary (`#628BFF`):** Reserved for primary calls to action, active textbook selection indicators, and primary chat/submit controls. Paired with deep navy `on-primary` (`#00174B`) for high-contrast legibility on filled buttons, and `primary-container` (`#1D2742`) for subtle active states.
- **Secondary (`#A18BFA`):** Used sparingly for quiz generation accents, topic tags, and secondary AI actions.
- **Semantic Status:** `success` (`#36C98F`) indicates indexed textbooks, correct MCQ answers, and passing scores; `error` (`#F16C76`) indicates failed uploads, incorrect MCQ selections, and destructive confirmations.

```yaml
colors:
  surface: "#101113"
  on-surface: "#F5F5F6"
  on-surface-variant: "#A3A3AA"
  muted: "#737780"
  panel-primary: "#191A1D"
  panel-secondary: "#202125"
  card: "#25262A"
  card-hover: "#2C2D33"
  border-subtle: "#303136"
  border-strong: "#45464E"
  primary: "#628BFF"
  on-primary: "#00174B"
  primary-container: "#1D2742"
  on-primary-container: "#DBE1FF"
  secondary: "#A18BFA"
  on-secondary: "#1E0061"
  secondary-container: "#292340"
  on-secondary-container: "#E7DEFF"
  success: "#36C98F"
  on-success: "#002919"
  success-container: "#142B22"
  on-success-container: "#8CF0C5"
  error: "#F16C76"
  on-error: "#410002"
  error-container: "#381B1F"
  on-error-container: "#FFDAD6"
  warning: "#F19626"
  on-warning: "#2C1600"
```

## Typography

**Inter** handles all interface headings, navigation, chat responses, and quiz questions for maximum legibility at 13px–16px. **Spline Sans Mono** is used for page citation chips (`p. 142`), chunk counts, and tabular quiz scores.

```yaml
typography:
  display-md:
    fontFamily: "Inter"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 36px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: "Inter"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.3px
  headline-md:
    fontFamily: "Inter"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.2px
  title-md:
    fontFamily: "Inter"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.1px
  title-sm:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Inter"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "Spline Sans Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

The desktop workspace uses a **Three-Panel App Shell** inspired by NotebookLM:
- **Top Header (`56px` height):** App brand mark, active textbook breadcrumb, and global PDF export / help actions.
- **Left Sidebar (`272px` fixed width on desktop):** Student's PDF textbook library, upload button, processing status, and primary mode navigation.
- **Center Workspace (`flex-1`, `min-w-0`):** Dominant focal area hosting either the Textbook AI Chat stream (max-width `760px` centered reading column) or the Topic-based MCQ Quiz view.
- **Right Sidebar (`288px` fixed width on desktop):** Contextual learning tools—Quick Quiz Generator configuration and PDF Export actions for the current conversation or quiz.

On tablet and mobile viewports, sidebars collapse into slide-over drawers while preserving the center workspace. Spacing follows a strict `4px` / `8px` grid.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  panel-pad: 16px
  section: 32px
```

## Elevation & Depth

Depth is communicated through **Tonal Layers + Hairline Outlines** rather than drop shadows:
- Base canvas sits at `#101113` (`surface`).
- Sidebars and primary workspace frames sit at `#191A1D` (`panel-primary`) separated by `1px solid #303136` (`border-subtle`).
- Interactive cards, chat input containers, and quiz configuration panels sit at `#202125` (`panel-secondary`) or `#25262A` (`card`) with `1px solid #303136` borders.
- Modals and dropdown menus use `#25262A` with a crisp `1px solid #45464E` border and a subtle dark ambient shadow (`0 16px 40px rgba(0, 0, 0, 0.45)`).

## Shapes

Corners are softly rounded to feel approachable yet structured:
- `sm` (`6px`): Source citation chips, small badges, icon buttons.
- `DEFAULT` (`8px`): Standard buttons, inputs, select fields, sidebar nav items.
- `md` (`12px`): Textbook cards, AI response containers, MCQ option rows.
- `lg` (`16px`): Main chat composer, quiz summary cards, modal dialogs, outer panel containers.
- `full` (`9999px`): Answer mode segmented pills, status dots, user avatar.

```yaml
rounded:
  sm: 6px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp, purposeful, and respects `prefers-reduced-motion`:
- Hover and focus transitions on buttons, textbook cards, and MCQ options complete in `120ms`.
- Chat messages and quiz cards enter with a subtle `180ms` opacity and `4px` upward settle.
- Modals and drawers enter over `220ms` with an ease-out deceleration curve.
- Only `transform`, `opacity`, and color properties are animated—never layout dimensions.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  message-enter:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

- **Tone of voice:** Clear, encouraging, and academic without being stiff. Explanations use plain language ("In simple terms...") while preserving textbook accuracy.
- **Capitalisation:** Sentence case for headings, buttons, and labels (`Upload textbook PDF`, `Generate MCQ quiz`, `Download conversation PDF`).
- **Terminology:** Always use **Textbook** (not "source" or "document"), **AI Tutor** (not "bot"), **MCQ Quiz** (not "test" or "exam"), and **Citation** (for page/chapter references).
- **Action labels:** Verb-first outcomes (`Export Answer PDF`, `Start 10-Question Quiz`, `Upload PDF`).
- **Numbers & citations:** Page numbers and quiz scores use tabular monospace formatting (`p. 142`, `8 / 10 · 80%`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-input`, `chip-with-icon`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Modal** → `@components/modal.html` — `modal-standard`, `modal-alert`, `modal-drawer`
