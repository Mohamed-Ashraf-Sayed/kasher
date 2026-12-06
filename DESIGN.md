# VERO — design notes

Direction «أتيليه» (2026-12-06). The shop's own mark is a black wordmark on its receipts and tags, so the system is black and white with one accent.

- **Colour** — tokens in `apps/web/src/app/globals.css`. Ink `#131416` for the side rail, primary buttons, selection and links. Canvas `#f3f3f1`, white surfaces, hairlines `#e7e7e3`. One accent, camel: `camel` `#8f611f` as text on white, `camel-bright` `#d6a65c` on the ink rail (active marker, counters), `chart` `#b5803a` for the highlighted data point. Red, green and amber are states only.
- **Type** — Cairo everywhere, weights 400–800. No letter-spacing on Arabic. Figures use `.num` (tabular).
- **Shape** — controls 8px, panels 12px, dialogs 14px. Panels sit on the canvas by a 1px hairline (`shadow-xs`), not a drop shadow; only dialogs and menus lift.
- **Shell** — ink rail 248px full height, 56px white top bar with a bottom hairline, content padded 24px. Screens fit the window; long lists scroll inside their panel.
- **Signature** — the row of stitches (`.stitch`): under the rail's brand and on the login. The login's hang tag is the only illustration. Do not add a second flourish.
- The token names `denim` / `selvedge` are kept from the first design: `denim` is the primary (now ink), `selvedge` is the alert red.
- Turbopack can keep serving an old `globals.css` after a branch switch or stash; change the file's content (or clear `.next/dev`) if tokens look stale.
