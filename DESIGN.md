# VERO — design notes

Direction «أتيليه» (2026-12-06). The shop's own mark is a black wordmark on its receipts and tags, and the first pass was black and white; the layout stays, the colours are now Madar's.

- **Colour** — from the Madar identity since 2026-12-06 (user: «خليه بنفس الالوان مدار»), same values as the Madar ERP tokens. Tokens in `apps/web/src/app/globals.css`. Navy `#0b1e3d` for the side rail, the cashier bar and text; blue `#0066ff` (`denim`) for buttons, selection and links, `#0052cc` for blue text on white; canvas `#f7f8fa`, white surfaces, lines `#e3e7ee`. The old accent tokens (`camel`) now hold the lighter blues: `camel-bright` `#4d94ff` on navy. Green `#0a7b55`, red `#c2271c` and amber `#8a5a00` are states only. Black fills are gone: use `bg-denim` for a selected control and `bg-denim-deep` for a dark panel.
- **Type** — IBM Plex Sans Arabic everywhere since 2026-12-06 (weights 400–700), replacing Cairo: a neutral interface face whose open letters stay clear at small sizes. Body 15px, `text-sm` 14.5px, `text-xs` 13px, and nothing on screen under 12px; printed receipts and tags keep their own sizes. No letter-spacing on Arabic. Figures use `.num` (tabular).
- **Shape** — controls 8px, panels 12px, dialogs 14px. Panels sit on the canvas by a 1px hairline (`shadow-xs`), not a drop shadow; only dialogs and menus lift.
- **Shell** — ink rail 248px full height, 56px white top bar with a bottom hairline, content padded 24px. Screens fit the window; long lists scroll inside their panel.
- **Signature** — the row of stitches (`.stitch`): under the rail's brand and on the login. The login's hang tag is the only illustration. Do not add a second flourish.
- The token names `denim` / `selvedge` are kept from the first design: `denim` is the primary (now Madar blue), `selvedge` is the alert red.
- Turbopack can keep serving an old `globals.css` after a branch switch or stash; change the file's content (or clear `.next/dev`) if tokens look stale.
