# Design reference

The pictures these notes name are no longer kept in the repository.

These screens come from the Stitch project "Forge Dashboard UI Audit"
(id `564147752128938905`). They live here because Stitch image links
are signed and expire.

The design system is "Forge Engine Visual Language", using Geist, Inter, and
JetBrains Mono. Indigo marks GitHub and orange marks Forgejo.

These screens predate removing the More actions menu. Where one draws a More
actions button or an open menu, the dashboard now draws only the primary
action on the row and keeps every other action in the pop-up's footer.

- `dashboard-before.png`: the baseline dashboard.
- `dashboard-after.png`: the redesigned dashboard the tickets build.
- `dashboard-merge-states.png`: the Merge button waiting on CI, blocked and
  ready, with Close only in the overflow menu.
- `dashboard-bot-rebase.png`: a Dependabot update request from queued to
  picked up.
- `dashboard-stable-feed.png`: rows that stay put, with an updates bar
  and a stable sort.
- `dashboard-forgejo-auto-merge.png`: auto-merge on Forgejo, handled by
  this app.
- `dashboard-inline-feedback.png`: feedback on the row, a toast stack
  and an activity panel instead of a top banner.
- `dashboard-pr-kinds.png`: release and dependency pull requests told apart with
  chips, filter pills and a group-by-kind view.

The design is dark only. The app keeps its light theme.

- `dashboard-rate-limit.png`: a rate-limited forge with actions that can't be
  used and no Retry, next to a transient error that does offer Try again.
- `dashboard-rate-limit-readonly.png`: the Stitch answer to a request for a
  read-only rate-limit mode. It largely repeats the rate-limit screen and
  does not draw the banner, queue or paused refresh that were asked for.
- `dashboard-inline-confirm.png`: an armed Merge with Confirm, Cancel, and a
  hint to cancel by pressing the escape key or clicking away.
- `screen-mobile-pr-cards.png`: two pull request cards at phone width, in four
  tiers: the repo, the title with labels and times, a strip of status pills
  kept apart from the buttons, and an action row with one 44px primary action
  and a 44px More actions button. The second card shows a failure panel under
  the actions. `crop-mobile-pr-card.png` is that card.
- `screen-mobile-pr-cards-five-states.png`: the same card in five states
  (failing, passing, blocked, GitHub, a long wrapping title), with the
  primary action following the state. Stitch drew both screens on a wide
  canvas, but the content is a phone layout.

The mobile card screens offer a Retry button on an already-merged failure and
show the raw forge error under a disclosure labelled Details. The app does
neither: that failure can't pass by retrying, and the raw text stays in the
server log. The tickets' criteria win over those two details.

- `screen-pr-detail-dialog.png`: a pull request opened in a pop-up sized to its
  content, over the dimmed list: the title, status pills, branch and checks,
  labels, a failure line, and every action in the footer. Merge is greyed out
  with an info icon that opens the blocked reason. `crop-pr-detail-dialog.png`
  is the pop-up alone. Stitch project "Forge Dashboard UI Audit"
  (`564147752128938905`), screen `4ef3db25112f48d8ab758be286a7c8bd`. It is the
  design for the pull request pop-up and the greyed-out Merge button.

- `screen-dependabot-ack.png`: a Dependabot request to bring a branch up to
  date, in four states (requested, acknowledged by Dependabot's thumbs-up, no
  reply after about ten minutes, done) and the acknowledged row in the list.
  `crop-dependabot-ack-states.png` is the four states and
  `crop-dependabot-ack-row.png` the row. Stitch project "Forge Dashboard UI
  Audit" (`564147752128938905`), screen `2a2e5152e22e47d1af61540a14e50a69`. It's
  the design for the Dependabot update request. The banner, "State Lock" and
  "Worker Task" labels and stage numbers are review chrome and don't ship.

- `screen-releases-light.png` and `screen-releases-dark.png`: a page for release
  pull requests only, in both themes. Rows are grouped by repo with the
  version large in a fixed-width face, a changelog summary, CI and merge pills,
  a "What's in this release" list, and Merge, Update branch, and a More menu. It
  also draws the empty, loading and rate-limited states.
  `crop-releases-behind-row.png` is the Behind row, with the plain-words reason
  next to Update branch. Stitch project "Forge Dashboard UI Audit"
  (`564147752128938905`), screens `9f255af3c7674e40af6cd00b3a6e3823` (light) and
  `164a64303e3046dea0eff04607122151` (dark). It's the design for the releases
  page. The "Trigger Manual Cut", "Pipeline Rules", "Force changelog scan" and
  "Retry Endpoint" buttons, the hotkeys bar, the queue, and latency figures and
  the "Component State" panels are Stitch's own additions: they aren't in the
  ticket and don't ship.

- `screen-main-branches-light.png`, `screen-main-branches-dark.png` and
  `screen-main-branches-mobile.png`: a page with the CI status of every repo's
  default branch, in light, dark, and at 390px. Rows carry status, branch, latest
  commit, failing workflow and age; filter pills with counts, a forge toggle and
  search sit ahead of them, and a failed row shows its failing job and last log
  lines. `crop-main-branches-filter-bar.png` is the header and filter bar and
  `crop-main-branches-failing-row.png` a failed row. Stitch project "Forge
  Dashboard UI Audit" (`564147752128938905`), screens
  `0011e2f09e594d16871f5e7aa4d2af70` (light), `94f04efcc8654316a921472cfbb2e7e1`
  (dark) and `57560cd0bdea420f92350ea3fee104cd` (phone). It's the design for the
  main branches page. The header chips, "Delight Preview", the two cards at the
  foot, the stability figures, the progress percentage, Cancel, Force sync, the
  raw-log buttons and the phone's bottom tab bar are Stitch's own additions:
  they aren't in the ticket and don't ship.

- `screen-waiting-states-light.png`, `screen-waiting-states-dark.png` and
  `screen-waiting-states-mobile.png`: one status chip in a pull request row's
  action area for every wait, in light, dark and at 390px: a bot update, an
  Update branch, armed auto-merge, an action queued for a rate limit reset, a
  merge in progress, then Settled and Still waiting. The row never changes
  height. `crop-waiting-chips.png` is the chips on their own. Stitch project
  "Forge Dashboard UI Audit" (`564147752128938905`), screens
  `f231531e0fa24a46a9eaacc36ba8dbfe` (light), `de83d97b0cac412d90be8021301a354c`
  (dark) and `2b083d7f858a4dd3b33d29ab0819079c` (phone). It's the design for the
  waiting chips. The progress percentage and estimate, the header chips,
  "Highlight Pending", the "Timeout" CI pill, the worker names, and the
  "Ergonomic Rules" panel are Stitch's own additions: they aren't in the ticket
  and don't ship.

- `screen-ci-pill-actions.png`: four pull request rows in a full-width list
  where the CI pill is the button that opens the pipeline, with a hover label, a
  focus ring and a chevron, and the separate "View pipeline" button is gone. A
  row with one extra action (Close) shows it directly. A row with two or more
  extra actions keeps the More actions menu, drawn open on the second row.
  `crop-ci-pill-actions-rows.png` is the first two rows. Stitch project "Forge
  Dashboard UI Audit" (`564147752128938905`), screen
  `d9f335e35872473abec7a73468b3ce83`. It's the design for the CI pill as a
  button. The open menu covers the Dependabot row's actions and part of the
  draft row's Close, and the hover label sits over the header; both are Stitch
  drawing slips, not design. The notification bell, Group by repo toggle and
  footer text aren't in the ticket and don't ship. -
  `screen-pipeline-sheet-mobile.png`: the pipeline as a bottom sheet on a phone,
  opened from the CI pill: the failing check with its error, the passing checks,
  Rerun failed checks and Close. Screen `c8c48a12ec30434f949a43b7f7a125c4`. It
  doesn't draw the cards behind it, so it does not show the single-action rule
  on a phone. The bottom tab bar and the "Live" chip aren't in the ticket and
  don't ship.

- `screen-error-pages.png`: the Stitch candidate for the 404 and 500 pages, a
  "Runtime Exception Simulator" with a status chip, headline, a sentence, Back
  to pull requests, three next-step cards and recovery notes.
  `crop-error-page-head.png` is the head block, the part to build. Stitch
  project "Forge Dashboard UI Audit" (`564147752128938905`), screen
  `993566920566427190fa5e956129caa1`. It's the design for the error pages. Most
  of it doesn't ship: the status tabs, trace and network panel, diagnostic JSON,
  stack trace, host names, session key and recovery notes all show internals,
  which an error page must not (rules/error-pages.md).

- `1473-pipeline-states/`: state indicators for the pipeline checks panel, so
  Queued, Skipped, and Cancelled stop looking alike. `matrix.png` is
  the six states, `variants.png` the two layouts, `pipeline-states-full.png`
  the whole screen. Stitch project "Forge Dashboard UI Audit"
  (`564147752128938905`), screen `53cfc94d10a04ad7bd2383f2e3de0614`. Variant A
  (glyph inside a tinted pill) is the one to build. Running stays amber, not
  Stitch's blue, which sits too close to its Queued blue. Its contrast ratios,
  "eye travel latency" and spec labels are invented and don't ship.

- `943-pr-dialog/`: what opens from a pull request row: the
  description, comments, avatars and thumbs up and down reactions, and
  release notes on a release pull request. `dialog-regular-dark-full.png` is
  the regular pull request in dark, `dialog-release-light.png` the release
  variant and `dialog-bot-light.png` the bot variant (both cut from
  `dialog-release-and-bot-light-full.png`), `dialog-phone-dark.png` the 360px
  sheet. Stitch project "Forge Dashboard UI Audit" (`564147752128938905`),
  screens `5659e54743a44235be3113479d1f0800`, `81ddc704677e457f9617172e8a2fd5aa`
  and `a52d240ecebb462caa1dc4e884a1234a`. Build the structure: avatar and
  login on each comment, reaction pills with who gave them in hover text, the
  grouped release notes, one column for a bot pull request with its notes
  collapsed, and a sticky bar of actions on a phone. Don't build the invented
  parts: the Live chip, the bottom tab bar, "CI Logs", "GPG Signed Commits",
  "Maintainer", the "Bot Command Interface" box, the "Approve & Merge
  Dependency" button, the add-reaction button, the "Design Architecture Spec"
  and "States Preview Drawer" panels, the made-up figures and contrast claims.

- `1563-status-grammar/`: state, outcome and attribute told apart on a row.
  `taxonomy-and-lifecycle.png` is the three tiers and the Queued,
  Running, Failed sequence in one fixed slot. `pr-rows-desktop.png` is the rows,
  `dialog-header-and-nav-pill.png` the pop-up header and the nav pill, and
  `phone-card.png` the 360px card. `status-grammar-full.png` is the whole
  screen. Stitch project "Forge Dashboard UI Audit" (`564147752128938905`),
  screen `9729161c2e2a44cbabf05bba5675f927`. Variant A is the one to build: a
  pill in a fixed CI slot, and quiet outlined attribute chips in their own
  group. Running stays amber and Queued keeps the hourglass from
  `1473-pipeline-states/`. The
  nav pill groups the outcomes, then the running state after a thin divider.
  Not built, because the app has no such data or status: "Standby", queue
  position, run durations, exit codes, "(3/8)" progress, a run id, a worker
  name, "Signed Commits", "2 Approvals", "Fast-Forward ready", the latency
  and sync chips, the display-mode and colour-check toggles, and the contrast
  claims.

- `settings-groups/`: the settings split into five groups, one visible at a
  time. `settings-behaviour-desktop.png`, `settings-connections-desktop.png`
  and `settings-integrations-security-desktop.png` are the desktop screens,
  with a group list on the left. `settings-display-mobile.png` and
  `settings-behaviour-mobile.png` are the 360px screens, with pill tabs.
  `settings-group-list-desktop.png`, `settings-group-tabs-mobile.png`,
  `settings-behaviour-desktop-issues-card.png` and
  `settings-token-disclosure-open.png` are crops of the group list, the tab
  row, the ignored-title rows and the open token help. Stitch project
  "Forge Dashboard UI Audit" (`564147752128938905`), screens
  `656d4ba45c2241f6a434a78536025db1` (Behaviour),
  `6511c9d18b5f4514a8a1701889cea89b` (Connections),
  `3fb87c53e96843d98f115f3abc7ed822` (Integrations and security),
  `ad18f5d5b42d4a3c82949a6948835ac8` (Display, phone) and
  `516148d48167453cbb0091d68136472a` (Behaviour, phone). The prompt asked for
  a five-group layout with the group list on desktop, pill tabs on a phone,
  a disclosure for the long token help, a "hides N issues" chip per pattern
  and red-outline destructive buttons, with every existing setting kept and
  none added.

  Build the groups in this order (Display, Connections, Behaviour, and
  Integrations and security). Mark the current group by more than
  colour, as the accent bar and bold label do here. Put the chip beside each
  ignored pattern, and say "hides no issues" for zero, not "hides 0 issues".
  Outline destructive buttons in red, and use pill tabs on a phone. Keep
  "What does this token need?" closed by default. That comes from the
  prompt's rule, not from the design: both disclosures on the Connections
  screen are drawn open, and their chevrons disagree (down on GitHub, up on
  Forgejo). No screen shows the closed state, so use one convention, open
  is up.

  Buttons that save: the build keeps each card's present behaviour. The app
  saves the theme on click, so Display gets no "Save theme" button, and a
  card that saves on change gets none either. Stitch draws "Save theme",
  "Save time zone" and "Save density settings" on the Display phone screen
  and three per-card Saves on Behaviour; add none that the app lacks.

  Defects not to copy:
  - The fifth group has three spellings: "Security" (Behaviour desktop and
    the group-list crop), "Integrations & Security" (Connections) and
    "Integrations & security" (Integrations). The build uses "Integrations
    and security", with "and", not "&".
  - The phone tab row cuts the current tab off mid-word on Behaviour with no
    cue that it scrolls, hides the fifth group entirely, and on Display
    clips the fourth pill to its icon. The build must show a scroll cue or
    wrap.
  - Only the current pill has an icon.
  - The pills are about 40px high, under the prompt's own 44px target.
  - On a phone the chip reads "hides 3" without "issues", and the pattern is
    truncated.
  - The delete icons on a phone are icon-only, so they need an accessible
    name.
  - Small grey helper text on pale blue looks low in contrast. Nobody
    measured it.
  - Only light screens exist and no focus state is drawn, though the prompt
    asked for dark and focus rings.

  Not built, because the app has no such data or feature:
  - the second left sidebar ("General Settings", "Repository Rules", "Access
    Tokens", "Audit Logs"), the global-scope chip, the cluster chip in the
    top bar and the engine version card with its sync status;
  - version chips, the sync daemon line, "Synced nodes", "Bridge status",
    the "Audit posture" meter and the zero-trust agent chip;
  - the Density card, the 24-hour clock toggle and the phone preview row;
  - per-card service tags such as "git-pr-v2", the "Policy Match 100%" chip
    and the encryption-promise banner;
  - figures and status lines: the request quota, "Last verified",
    `mTLS Enforced`, the token expiry, the latency line, "Last ping", the
    "Active" and "Encrypted" badges, the repository coverage count, and the
    polling interval line (the phone screen says 30 seconds where desktop says
    45 seconds, so Stitch contradicts itself);
  - the "FIDO2 LEVEL 2" and "CURRENT SESSION" tags;
  - the bottom tab bar on a phone, and the rotate-keys and test-delivery
    buttons.

## The info mark

The circled i (ⓘ) means one thing: a button that opens a short explanation of
what the reader is looking at. `InfoButton` draws it, and nothing else may.

- It opens on click, tap, Enter or Space, and closes on Escape or a press
  outside. The text is announced when it opens.
- Never on hover. A hover-only explanation can't be reached by keyboard or
  touch.
- Never for a status, a warning or a link to docs. Those use their own marks
  or visible text.
- Its target is 24px, and 44px on a phone.

A test fails if the mark appears in the web source outside the component.

## Hover on buttons and filters

Controls that act react to the pointer. Their rest looks don't change.

- A filled action (Merge, Resolve, or the primary action in a dialog) moves
  18% toward `--ink`. Light gets darker, dark gets lighter, and the text keeps
  at least 4.5:1. A button with a fill of its own, such as confirm, cancel or
  a secondary action, keeps it.
- Update all, Rerun all and Rebase all take a 22% accent tint and
  `--accent-text`. A selected filter pill keeps its state tint, so what it
  says at rest stays true under the pointer.
- Every boxed button and pill that acts gets one 2px ring in
  `--control-border` around its whole shape, 1px outside it, and no colour of
  its own changes. On the CI pill and a ref chip the ring follows the drawn
  capsule. Nothing inside a ringed control underlines, at rest or under the
  pointer. A text link underlines and gets no ring.
- Keyboard focus keeps its own 2px `--accent` outline, which wins over the hover
  ring. In forced colours, where both rings take a system colour, the hover ring
  is 1px wide.
- A field (a text box or a sort select) is not a button: its edge darkens and it
  gets no ring.
- A changed fill or edge fades in over 120 ms, ease-out; the ring appears at
  once. Letting go is instant, so a state change under a resting pointer never
  shows a half-faded colour. Under `prefers-reduced-motion: reduce` the hover
  is instant too.
- A control that is switched off or locked, the confirm and cancel step, and
  the Auto-merge and Auto-update switches (which keep their own wash) don't
  take those fills and edges. All but the switched-off and locked ones still get
  the ring.

`web/src/lib/control-hover.component.ts` measures the fills in both themes at
390px, 768px and 1280px,
`web/src/lib/features/rows/hover-ring.component.ts` the ring, and the contrast
tests pin the colours.

## What a search matched

A search marks what made each row match, so the reader can see why the row is
there. It holds for every search box.

- Each match sits in a `<mark>`: `--warning-bg` behind, `--ink` text and a 2px
  `--warning` underline. No weight change, so marking moves nothing.
- The marks follow the matcher. Numbers match from their start, so `41` marks
  412 and not 1410, and every occurrence in a title is marked. One function
  per search both matches and marks.
- 200 ms after the last letter the marks flash once: 45% `--warning` mixed into
  `--surface` and a 2px `--warning` ring, settling over 450 ms, ease-out. The
  text colour never moves, and a live update doesn't flash again. Under
  `prefers-reduced-motion: reduce` there is no flash. Forced colours use `Mark`
  and `MarkText`.
- A match is never hidden. A title, branch or author name whose matches all sit
  past the cut shows whole, and so does a repository name a phone cuts short. A
  linked issue behind "+N", or a failed job behind "+N more", moves in among the
  shown ones. A Help result's snippet adds a short piece for a search word its
  first one misses. A milestone's description shows whole, and a stacked pull
  request's lines open when another of the stack matches and the row itself
  doesn't.
- On a filled milestone chip the mark sits above the fill.
- The marks stay until the search is cleared. Focus stays in the box, and the
  result count is the only announcement.

## Dialog chrome

Every dialog is a native `<dialog>` opened with `showModal()`. Escape closes
it, the page behind it is inert, and focus goes back to what opened it.

- **Panels** (Security alerts, Milestone, Pipeline checks, Pull request
  details, Audit event, Forge status, More, the log and image viewers, the
  Filters sheets) put a close X in the top-right corner of the header. Milestone,
  Pipeline checks, Forge status, More, the shared Filters sheet and the wide log
  dialog draw it with `DialogHeader.svelte` (`web/src/lib/ui/`): pass a title
  and an id, and put a subtitle or a state chip in its snippets. The rest keep
  their own header and give the button the `dialog-close` class from
  `web/src/style.css`, which the component uses too: a 44px square
  at every width, a rounded corner of 8px, the control
  border and a sunken surface, with a 16px stroke icon. Name it "Close", or
  "Close" plus what it closes where the page has more than one. A panel closes
  on the X, on Escape and on a click on the backdrop.
- **Headings** are one `h2` at 1rem and weight 600, and name the dialog.
  `DialogHeader` sets that, so a dialog that uses it styles nothing of its own
  beyond the header's padding and rule.
- **Confirms** (Rebase all, Rerun failed checks, Update all) ask a question and
  have no X. They close through Cancel or Escape, and a click outside does
  nothing, so a stray click can't answer for you.

`web/src/lib/dialog-contract.component.ts` opens the panels at 390px, 768px and
1280px and checks the above. `web/src/lib/dialog-registry.test.ts` reads the
source of every dialog, confirms and sheets included, so a new dialog that skips
the shared close control fails it too.
