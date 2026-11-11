# Nag Neutralizer bookmarklet

A second toolbar button to live alongside the `📗.md` chat exporter. One click
deactivates the junk a site puts between you and its content:

- full-viewport modal popups (adblock walls, subscribe boxes, cookie sheets)
- the dimming backdrop layers behind them
- transparent full-screen "click catcher" layers
- scroll locking (`overflow:hidden` or `position:fixed` tricks on html/body)
- paywall-style blur on article text
- text-selection blocking and `inert` interaction traps
- nytimes.com only: the paywall's fixed page-clipping box and its grey gradient
  dimmer (a site-specific entry; see "nytimes.com: the paywall gateway" below)

## Installation

1. Create a new bookmark in your browser (ideally next to `📗.md`)
2. Name it whatever you like (suggestion: `🧹nags`)
3. Copy the one-line `javascript:...` from `nag_neutralizer_bookmarklet_minified.txt`
4. Paste it as the URL/Location of the bookmark

## Want to test it first?

Same trick as the chat exporter (Chrome blocks pasting `javascript:` into the
address bar as anti-self-XSS):

1. Open `nag_neutralizer_bookmarklet_minified.txt` and copy the whole line
   EXCEPT the leading `j` (i.e. copy `avascript:(()=>{...`)
2. Type `j` in Chrome's address bar
3. Paste the rest after it, hit Enter

A small dark toast appears bottom-right reporting what was deactivated.
Clicking it again is safe (it re-scans; it never stacks duplicate watchers).

## Strategy: deactivate, never remove

Sites commonly run a MutationObserver watching for their nag being REMOVED from
the DOM, and re-insert it (often with a fresh randomized class name) the moment
it disappears. So this bookmarklet never calls `element.remove()`. Instead it:

1. **Hides in place** with inline `display:none / visibility:hidden /
   pointer-events:none`, each set with `!important` priority so no stylesheet
   rule or class toggle can win. The node stays in the DOM, so removal-watchers
   see nothing missing. Each treated node is tagged with a
   `data-nag-neutralizer` attribute so re-runs skip it.
2. **Fights back**: our own MutationObserver per neutralized element re-asserts
   the hiding styles if the page flips them; a watchdog on html/body re-unlocks
   scrolling if the page re-locks it; and for 30 seconds after any activity a
   1-second rescan catches freshly INSERTED replacement overlays (the observers
   handle changes to existing nodes; the rescan handles brand-new ones).
3. **Stands down gracefully**: when the 30s window closes with no retaliation,
   elements the page never fought for get their observers disconnected (no more
   busywork), but the `!important` inline styles stay pinned for the life of the
   page -- everything neutralized was actively blocking you at click time, so it
   never deserves to come back. (Live testing on TechCrunch proved that relaxing
   the priority lets a stylesheet rule with `!important` silently win `display`
   back.) Elements the page DID fight for keep their armed observers too. If a
   site script resurrects something by overwriting the whole `style` attribute
   after stand-down, one more click re-neutralizes it.

## What counts as a nag (the generic detector)

An element is neutralized when ALL of these hold:

- `position:fixed` or `position:absolute`, AND
- z-index >= 100, AND
- covers >= 60% of the viewport, AND
- it blocks pointer events OR visibly dims (opacity >= 0.05 with a
  non-transparent background), AND
- if its z-index is below 10000: its visible text is under 3500 chars (a huge
  low-z layer full of text is the page content wrapper itself, never a nag --
  overlays only ever hold a short message).

Separately, self-declared modals (`dialog[open]`, `[role=dialog]`,
`[aria-modal=true]`) are neutralized by role regardless of size (native
`<dialog>` is `close()`d first so its `::backdrop` stops painting), and any
element with a `blur()` filter over more than 300 chars of text is unblurred.

Scroll/interaction restoration on html/body covers: `overflow-y:hidden|clip`
(reset to `auto`), the `position:fixed; top:-scrollY` lock (reset to `static`
and the reading position restored from the negative top offset), plus
`user-select:none`, `pointer-events:none`, and `touch-action:none`.

## Multifunction dispatch (like the chat exporter)

The chat exporter branches per-site on `hostname` to pick an extraction
strategy. This bookmarklet is the inverse shape: a generic engine that handles
most sites, plus a `site_specific_nag_removal_actions_by_hostname_fragment`
dispatch table for sites needing bespoke extra steps. The matching actions run
at the start of EVERY pass (the click itself and each 1-second rescan), ahead of
the generic scan, so a site that rebuilds its lock after your click is caught
again, and a wrapper the action has un-fixed can never be hidden by the generic
scan together with the page it holds. An action may return a number (how many
blockers it newly neutralized); that number is added to the count in the toast.
Add an entry like:

```js
"example.com": () => { /* click the hidden consent-reject button, etc. */ }
```

`techcrunch.com` is present as a documented no-op: its Admiral adblock-wall
(two stacked max-z-index fixed layers: an `rgba(0,0,0,0.85)` dimmer at
z=2147483645 and a transparent flex click-catcher at z=2147483646, with a third
`rgba(0,0,0,0.4)` backdrop at z=2147483647) and its inline `overflow:hidden`
scroll lock on BOTH html and body are all caught by the generic engine
(verified live 2026-07-14; survived a 30s watch window with no retaliation).

## nytimes.com: the paywall gateway (added in v1.1.0)

The `nytimes.com` entry is the first dispatch entry that does real work.

On an article behind the metered paywall the subscription panel is only part of
the lock. Checked live on 2026-11-11, the generic engine hid the panel
(`#gateway-content`, a `role=dialog`) and removed the `inert` attributes, yet the
page stayed grey and would not scroll, because of two things the generic
detector cannot see. The entry handles both:

- **A fixed box holding the whole article.** The paywall moves the article
  (`main#site-content`) inside `div[data-testid=vi-gateway-container]`, a
  `position:fixed; inset:0; overflow:hidden` box. A fixed box adds nothing to
  the document height, so html and body are exactly one viewport tall (nothing
  to scroll) while the real page sits clipped inside the box (measured: the
  box's own scrollHeight was 3356 against a clientHeight of 1302). The box has
  `z-index:auto` (below the generic z-index gate) and it CONTAINS the article,
  so hiding it would hide the page itself. It is UN-FIXED instead:
  `position:static` and `overflow:visible`, both `!important` (`visible`, not
  `auto`, so that `position:sticky` headers keep working). A MutationObserver
  re-applies this if the page re-locks the box, and the same 30s window and
  stand-down rules as every other neutralized element apply.
- **A grey gradient layer.** A text-free `div` inside that box (absolute,
  `pointer-events:none`, `z-index:auto`) paints
  `background-image: linear-gradient(rgba(18, 18, 18, 0), rgba(18, 18, 18, 0.65) 538px)`
  over the page. The generic detector needs z-index >= 100 and measures
  dimming from `background-color` alone, never from `background-image`, so it
  never qualifies. The entry hides it (like any other overlay) when it is a
  direct child of the box, `fixed` or `absolute`, paints a gradient, covers
  >= 60% of the viewport and holds at most 50 characters of text.

A click on such a page reports 3 blockers: the box, the gradient layer and the
panel (the generic engine still handles the panel and the `inert` traps).

Why a site entry instead of widening the generic detector: "a fixed
full-viewport box that holds the page" and "a gradient-only layer" are shapes
that legitimate pages can also use (smooth-scroll wrappers, decorative
gradients), so detecting them on every site risks breaking pages that are fine.
If you need the same fix on another site, add an entry keyed on that site's own
selector.

Unlocking scroll only reveals text the page already holds; if the server sent
just a preview of an article, the rest cannot be shown (see Limitations).

## Files

- `nag_neutralizer_bookmarklet_source.js` - readable, commented source
- `create_nag_neutralizer_bookmarklet.js` - terser build script (same pattern
  and percent-encoding guard as `create_bookmarklet.js`; see `01_readme.md`
  for why `%` + two hex digits must never appear in a bookmarklet)
- `nag_neutralizer_bookmarklet_minified.txt` - the line you put on the toolbar

## Building after changes

```bash
node create_nag_neutralizer_bookmarklet.js
```

(or just `make`, which now builds both bookmarklets and syncs the folder).

## Limitations

- Overlays inside closed shadow roots or cross-origin iframes are unreachable
  from a bookmarklet.
- Sites that gate CONTENT server-side (only send you the article after payment)
  cannot be fixed client-side; this tool only defeats client-side nagging.
- If a site inserts nags later than 30s after your click, click again.
- The nytimes.com entry is keyed on NYT's own markup: the box is found by
  `data-testid=vi-gateway-container`, and the gradient layer only inside it. If
  NYT renames that test id the entry silently does nothing and the old symptom
  (grey page that will not scroll) returns until the selector is updated; the
  generic engine alone cannot fix it.
