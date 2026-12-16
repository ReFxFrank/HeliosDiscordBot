# Dashboard style (clean modern, lily pond touches)

The dashboard uses neutral dark greys, flat cards with 1px borders, one accent
(lily-pad green) and readable type. Tokens live in `apps/web/app/globals.css`.
Look at `/dev-preview` (below) before and after changing a page.

## Preview without login

```
node apps/web/scripts/dev-preview.mjs     # → http://localhost:3107/dev-preview
```

Or start the `dashboard-preview` entry in `.claude/launch.json`. It runs
`next dev` with dummy env vars (no database, Redis or Discord needed). The
route returns 404 unless `DASHBOARD_PREVIEW=1` and `NODE_ENV` isn't
production. Options: `?sidebar=twitch`, `?setup=1` (quick setup card),
`?empty=1` (empty moderation list).

The public streamer homepage ("/" when `HOMEPAGE_CHANNEL` is set) has its own
fixture preview at `/dev-preview/home` (`?state=live|offline|unknown`,
`?clips=0`, `?pages=0`, `?rewards=1`, `?empty=1`) and its editor at
`/dev-preview/home/editor`. The homepage does not use these tokens: it has its
own light cream palette, scoped under `.hp` in `components/home/home.css`.

## Tokens

Use them as `bg-[var(--color-surface)]` (the codebase's existing style) or as
the named utilities (`bg-surface`, `text-fg-muted`, `border-line`).

| Token | Value | Use |
| --- | --- | --- |
| `--color-base` | #0c0d0f | page background (`:root`, not a utility) |
| `--color-base-elevated` | #131416 | sidebar, popovers, menus (`:root`) |
| `--color-surface` | #16171a | cards |
| `--color-surface-raised` | #1d1e22 | hover rows, chips, active tab |
| `--color-surface-sunken` | #101113 | inputs, wells inside cards |
| `--color-line-soft` / `--color-line` / `--color-line-strong` | #1f2024 / #27282d / #36383e | dividers / borders / hover borders |
| `--color-fg` | #ededef | headings, primary text |
| `--color-fg-secondary` | #c0c3c9 | body copy, values |
| `--color-fg-muted` | #9c9fa7 | descriptions, labels |
| `--color-fg-subtle` | #83868e | meta, timestamps, resting icons |
| `--color-fg-faint` | #5f626a | placeholders, disabled only |
| `--color-accent` | #5fcf86 | accent text, icons, focus |
| `--color-accent-hover` | #80dca0 | hover on accent text |
| `--color-accent-strong` (+ `-hover`) | #1d7a4b | fills behind white text |
| `--color-accent-soft` / `--color-accent-line` | green at 12% / 32% | tinted backgrounds / borders |
| `--color-success` `warning` `danger` `info` | #4cc38a #e8a23b #f26d6d #62aef2 | states |
| `--color-discord` / `--color-twitch` | #5865f2 / #9146ff | platform marks |

`--color-brand`, `--color-brand-bright` and `--color-brand-strong` are aliases
of accent, accent-hover and accent-strong; don't use them in new code.

Type: `text-2xs` 12px (the floor), `text-xs` 13px, `text-sm` 15px (body),
`text-base` 16px, up to `text-3xl` 30px. Radius: `rounded-lg` 8px,
`rounded-xl` 10px, `rounded-2xl` 12px (cards). No gradients, glows, blur or
`backdrop-blur`.

## Components

- `Card` (`components/ui/glass-card.tsx`; `GlassCard` and the `.glass` class
  are the same flat card). Utilities on it win (`p-0`, a warning border).
- `Button` / `buttonClass(variant, size)` (`ui/button.tsx`): `primary`,
  `secondary`, `ghost`, `danger`; sizes `sm`, `md`. Use `buttonClass` on links.
- `Badge` (`ui/badge.tsx`): tones `neutral`, `accent`, `success`, `warning`,
  `danger`, `info`; `dot`.
- `inputClass`, `Field`, `SaveBar` (`ui/form.tsx`), `Switch` (lily-pad knob),
  `SettingsSection`, `EntitySelect`.
- `PageHeader` (`ui/page-header.tsx`): eyebrow, title, description, actions;
  `motif` adds the faint lily pads (landing pages only).
- `EmptyState` (`ui/empty-state.tsx`): frog-on-a-pad drawing (`art="frog"`),
  pad only (`art="pad"`) or none; `compact`, `bordered`, `action`.
- `LilyPadMark` / `BrandMark variant="lily"` (`ui/brand-mark.tsx`).

Layout: pages render full width beside the sidebar. Give long forms and text a
`max-w-3xl` column; keep grids and tables full width.

## Roll-out mapping (old class → new class)

Every dashboard page now uses the new classes, and the temporary legacy bridge
in `globals.css` (which remapped old `text-white/…`, `border-white/…` and tiny
`text-[9–11px]` classes onto the tokens) has been removed. Old classes no longer
get remapped, so use the table below for any old code you bring over. Plain
`text-white` / `text-white/…` is still right in OBS overlays and in Discord
look-alike previews, which keep their own colours.

| Old | New |
| --- | --- |
| `text-white`, `text-white/90`, `/85`, `/95` | `text-[var(--color-fg)]` |
| `text-white/80`, `/75`, `/70`, `/65` | `text-[var(--color-fg-secondary)]` |
| `text-white/60`, `/55`, `/50`, `/45`, `/40` | `text-[var(--color-fg-muted)]` |
| `text-white/35`, `/30`, `/25`, `/20` | `text-[var(--color-fg-subtle)]` |
| `placeholder:text-white/30`, `/25` | `placeholder:text-[var(--color-fg-faint)]` |
| `hover:text-white/80`…`/90`, `hover:text-white` | `hover:text-[var(--color-fg)]` |
| `border-white/5`, `border-white/[0.06]`, `/[0.07]`, `divide-white/5` | `border-[var(--color-line-soft)]` / `divide-[var(--color-line-soft)]` |
| `border-white/10`, `ring-white/10`, `divide-white/10` | `border-[var(--color-line)]` (ring/divide likewise) |
| `border-white/15`, `/20`, `hover:border-white/20` | `border-[var(--color-line-strong)]` |
| `bg-white/[0.02]`, `/[0.03]` (inputs, wells) | `bg-[var(--color-surface-sunken)]` |
| `bg-white/[0.04]`, `/[0.05]`, `/[0.06]`, `bg-white/5`, `hover:bg-white/[0.04…0.06]` | `bg-[var(--color-surface-raised)]` (hover likewise) |
| `bg-white/10`, `/15` (tracks, chips) | `bg-[var(--color-surface-raised)]` + `inset-ring inset-ring-[var(--color-line)]` |
| `glass rounded-2xl …` div | `<Card className="…">` (or keep `glass`; same look) |
| `bg-[var(--color-brand-strong)] … text-white` button | `buttonClass('primary')` |
| `border border-white/10 … text-white/70` button | `buttonClass('secondary')` (or `'ghost'`) |
| `text-[var(--color-brand-bright)]`, `text-[var(--color-brand)]` | `text-[var(--color-accent)]` |
| `bg-[var(--color-brand)]/10…/20` tints | `bg-[var(--color-accent-soft)]` |
| `border-[var(--color-brand)]/25…/40` | `border-[var(--color-accent-line)]` |
| `text-[9px]`, `text-[10px]`, `text-[11px]` | `text-2xs` (12px) or `text-xs` |
| `uppercase tracking-[0.15em]` tiny section labels | `text-xs font-medium text-[var(--color-fg-subtle)]`, sentence case |
| `bg-[var(--color-base-elevated)]` popovers | unchanged; border `--color-line`, shadow `shadow-[0_16px_40px_-16px_rgb(0_0_0/0.8)]` |
| `shadow-[0_0_…_var(--color-…)]` glows, `blur-2xl/3xl` washes, gradient backgrounds, `backdrop-blur` | remove |
| `text-gradient` | `text-[var(--color-accent)]` |
| "Nothing here yet" `<p className="text-white/40">` | `<EmptyState title="…" description="…" />` |

Notes: `text-base` is a font size only (the page colour is deliberately not a
theme colour, so it can't clash). Don't use colour utilities on top of an
accent fill other than white.
