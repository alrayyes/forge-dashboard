# UI audit, November 2026

The pictures these notes name are no longer kept in the repository.

Screens behind the UI audit tickets. `before-*` are real captures of this app
(light theme; 390px phone, 820px wide). `stitch/` are Google Stitch designs
from project `14084734886395562922` ("Forge Board UI Audit 2026-11"). Stitch
invents features and compliance claims, so each ticket records what was adopted
and what was rejected. The designs are a reference for layout, not a spec.

`before-label-wrap/` and `after-label-wrap/` show a 77-character label chip in
the pull request details dialog at 320px, on the CSS as it was and as it is
after the fix that wraps long label names.

`before-landscape/` and `after-landscape/` show the four list pages on a
phone held sideways, at 844×390 and 667×375, and before and after the chrome
folds up to leave room for a list row on the first screen.

`before-update-all-strip/` and `after-update-all-strip/` show the Update all
strip on the Pull requests page at 1280px and 390px, light and dark, before and
after the sentence and the listed chip are left out. The board header counts
the rows.

`before-nav-pill/` and `after-nav-pill/` show the navigation pills in the header
and on the phone tab bar, light and dark, before and after the total is left out
when it only repeats the one count beside it (2 running of 2 draws "2 running").

`before-forced-colors-toggles/` and `after-forced-colors-toggles/` show the
auto-merge segment (in the phone Filters sheet at 390px, inline at 1280px) and
the severity filters in the Dependency advisories dialog, cropped to the
control, with Chromium's forced colours emulation on. They show the fix that
gave a pressed segment button and a pressed severity filter a thicker
border, so the pressed one is no longer told apart by colour alone.

The "after" side is current main. The "before" side is the same main build with
only the two forced-colours rules for `.segment button[aria-pressed="true"]`
and `.adv-filter[aria-pressed="true"]` deleted, so nothing else differs. These
are emulation shots: Chromium doesn't repaint system colours the way Windows
High Contrast does, so they show the non-colour mark, not the real palette.
Pause live updates has no shot: it is no longer a pressed-state button, and
swaps its label between Pause and Resume, which forced colours keep.

`before-pill-count/` and `after-pill-count/` show the Main branches filter bar
(`All 2` active) at 390px, 820px and 1280px, light and dark, on the code before
and after the active pill's count was made readable (ticket 3317). In light the
count went from 4.04:1 (white at .85 opacity on `#0e7c86`) to 6.4:1 (opaque
white on `#0c6972`); dark is unchanged.

`before-root-font-size/` and `after-root-font-size/` show Pull requests, Issues,
Settings and Branches at a 200% root font size (the largest common browser text
setting) at 1280px, and Branches with no repositories at 320px (ticket 3398).
Both sets come from the same current main, so the layout is identical and only
the text sizing differs. "After" is main as it is. "Before" is main with the two
rem commits (tickets 3592 and 3611) reverted; the revert conflicted in
`style.css`, so it was finished by hand, converting the remaining text sizes
back to pixels. Before, text stays at its pixel size while only native controls
grow; after, body, row and label text is twice its size. The icon buttons in the
header stay fixed on purpose. The shots use a fixed date and UTC, with demo data
only. The phone shot is at 200% because at 400% the page heading is also
clipped, and at both sizes the bottom tab bar labels overlap; both are tracked
in ticket 3816.

`before-trigger-arrow/` and `after-trigger-arrow/` show the Pull requests filter
bar at 1280px in forced colours (Chromium's `forcedColors: 'active'` emulation,
not a real Windows High Contrast session), light and dark. "Before" is the
current code with the forced-colours block from PR 3553 removed by hand; "after"
is the current code. The repo, Authors and Labels pick triggers gain the arrow
the selects already had (ticket 3442). The 390px filter sheet is covered
separately below (ticket 3821).

`before-filter-sheet-arrows/` and `after-filter-sheet-arrows/` show the phone
Filters sheet on Pull requests at 390px in forced colours, light and dark,
cropped to the Sort, Group, repo, Authors, Labels, Created and Updated controls.
It is Chromium's `forcedColors: 'active'` emulation, not a real Windows High
Contrast session. "After" is current main. "Before" is the same build with only
the `.filter-sheet` selectors added for ticket 3821 removed from the
forced-colours rules, which until then matched `.filter-bar` only. Before, none
of the seven controls shows an arrow; after, the selects show the native arrow
and the three pick triggers show the drawn one. The shots use UTC and demo data.

Stitch designs for moving the bulk actions into the card header (ticket 3755):

- `stitch/bulk-actions-header-desktop-1280.png`: Update all as an outlined
  button in the header's right-hand group, between the live control and the
  count, nothing under the header.
- `stitch/bulk-actions-header-phone-390-two-actions.png`: Update all and
  Rerun failed checks as two stacked full-width 44px outlined buttons under
  the live control and count row.
- `stitch/bulk-actions-header-phone-390-one-action.png`: the same header with
  Update all only.
- `stitch/bulk-actions-header-in-progress-desktop-1280.png`: the in-progress
  label "Updating 2 of 4" in the same slot (the slot is a little wider than
  in the idle design; build it at the idle width).
- `stitch/bulk-actions-dialog-desktop-1280.png`: the confirmation dialog with
  the scope in its title, "Update 2 pull requests?".

Stitch designs for the image viewer in the pull request dialog (ticket 3414), light
theme only:

- `stitch/image-lightbox-desktop-1280.png`: a dialog over a full-height scrim
  with the alt text as the title, an "Open original in new tab" link and a Close
  button of at least 44px in the top bar, and the image scaled to fit, uncropped.
- `stitch/image-lightbox-phone-390.png`: the same on a phone, with the title
  allowed to wrap to two lines and the link as its own 48px row at the bottom.
  Stitch drew the phone column inside a wider canvas, so the image is cropped
  to the column.

Adopted: the top bar contents, the contained image, the full-height scrim.
Rejected: nothing. The sample content in the stills is placeholder only, and the
viewer chrome adds no invented features. Not designed: a height cap and loading
skeleton (ticket 3468), the dark theme, and focus trap, inert page and scroll
lock (to be shown in the spec, not a still).

## Result count on the list pages

A tweak to one element, so it skipped Stitch. The count in the board header
("4 open", or "Showing 2 of 4" when a filter narrows the list) was 12.5px grey
fixed-width text, the lowest-contrast ink in the header. The number is now
1.25rem at weight 600 in `--ink`, and the surrounding words are 0.875rem in
`--ink-2`, in the body face. The fixed-width face went because at the new size
it pushed the header's controls onto a second line at 820px. The words and the
position are unchanged, and the count is still not a live region: a filter
change announces its result count through the existing status region. Before
and after captures (desktop light and dark, phone light, and the filtered
state on desktop) are on the ticket.
