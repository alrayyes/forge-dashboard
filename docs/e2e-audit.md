# E2E audit: which specs could run below the browser

Read-only audit of every `tests/*.spec.ts` against `main`. No spec
was edited, moved, or deleted. The per-spec table is
[`e2e-audit/spec-classes.csv`](e2e-audit/spec-classes.csv).
[`e2e-audit/classify.py`](e2e-audit/classify.py) regenerates it. The spec and
test totals are not written here, so no pull request edits them: they are the
row count and the `tests` column sum of that CSV, and the script prints them.

## Regenerating the table

The CSV is output, never edited by hand. From the repository root:

```sh
python3 docs/e2e-audit/classify.py . docs/e2e-audit/spec-classes.csv
```

The script reads `tests/*.spec.ts`, `tests/e2e-durations.json`, the unit tests
in `web/src/lib` and the Go tests under `internal/`. Change a spec, a duration
or one of those tests and the CSV is out of date. `scripts/e2e-audit-csv.test.ts`
reruns the script and fails on any difference, in `bun run test:unit` and so in
the pre-push hook and CI, so the next slice regenerates the table in the same
pull request that changes the spec. Regenerate again after rebasing onto a
`main` that changed specs: two pull requests that each regenerate can both pass
and still leave `main` red until the next regeneration.

The one input a scan cannot find is a lower test proven red by hand, such as a
story. List it in
[`e2e-audit/lower-annotations.json`](e2e-audit/lower-annotations.json) under the
spec's file name and it appears in the `lower` column.

## Method

- Duration is the per-spec figure in `tests/e2e-durations.json`, in seconds,
  as a CI run on `main` records it with two workers per shard. It sums to about
  4,250 s over 383 specs. One spec has no recorded
  duration yet and counts as 0; the CSV leaves the cell empty.
- Classes: **A** browser-only (layout, CSS, focus, keyboard, axe, viewport);
  **B** UI over logic a Go test covers; **C** UI over wording or state a unit or
  component test could cover; **D** fully covered below. A spec takes A when
  half or more of its tests use a browser-only API, or when listed by hand
  (`mono-figures`). The rest default to C. B is a hand-picked list of three specs,
  and D is set by hand from the two deleted specs, since neither is detected.
  Mixed specs get their dominant class.
- The token scan only sees assertions written in the spec body. Browser
  assertions held in a helper are missed, so such a spec reads as C when it is
  A. `mono-figures` is the known case and is set to A by hand; others may exist.
- "Est. movable" is an upper bound: spec duration times the share of its tests
  with no browser-only token. Time is assumed proportional to test count. It is
  not a measured saving.
- Most specs mock `/api/v1/dashboard` with `page.route`, so they check the UI
  over canned state. `web/` keeps its unit tests in `web/src/lib` (pure
  functions or fake DOM) and its component tests in `*.component.ts` files,
  which mount a Svelte component in a real browser (`bun run test:components`).
  Class C moves to one of the two.
- A class D claim needs a mutation of the code under test that turns the lower
  test red. Name matching alone never earns D.

## Result

| Class                           | Specs | Summed duration |
| ------------------------------- | ----- | --------------- |
| A browser-only                  | 212   | 2,387 s         |
| B Go covers the logic           | 3     | 21 s            |
| C needs a lib or component test | 168   | 1,841 s         |
| D fully covered below           | 0     | 0 s             |

D is empty today. The two specs that qualified (`filter-save-order`,
`filter-mixed-case`) were deleted earlier with their own mutation proof. The
upper bound over classes B and C is about 1,863 s of the 4,250 s run, and almost
none of it is safe to cut until the lower test exists. The order that keeps
coverage is: write the lower test, prove it red under a mutation, then trim the
spec.

## Evidence per spec group

### Partly covered below (mutation run for this audit)

Each mutation was applied to the code under test, the named lower test file was
run, and the change was reverted.

| Spec                    | Lower test                                 | Mutation                                                     | Result      |
| ----------------------- | ------------------------------------------ | ------------------------------------------------------------ | ----------- |
| `first-refresh-loading` | `web/src/lib/data/first-refresh.test.ts`   | `firstRefreshLoading` returns false before the first settle  | 1 fail, red |
| `rerun-all`             | `web/src/lib/rerun-all.test.ts`            | `showRerunAll` returns false while busy                      | 2 fail, red |
| `cancel-run`            | `web/src/lib/dialogs/cancel-run.test.ts`   | `cancelText` bare label changed                              | 1 fail, red |
| `settings-groups`       | `web/src/lib/data/settings-groups.test.ts` | `groupFromHash` fallback returns an anchor and the direct id | 1 fail, red |
| `wait-chip`             | `web/src/lib/wait-chip.test.ts`            | `settlesOnRow` stops listing `bot-rebase`                    | 1 fail, red |

The lower tests are sensitive to the logic they cover. Each spec
keeps its layout, keyboard, axe and state-machine tests, so none becomes class
D; only the tests that restate the same wording or predicate can go. The
`wait-chip` lower test pins `settlesOnRow`: dropping any of
the three kinds, or adding `merge`, turns it red. The only spec tests that
restated its wording were the two that read a green GitHub and a green Forgejo
auto-merge chip; they are gone, and changing either branch of `autoMergeChip`
turns two lib tests red.

### UI over logic Go covers (class B)

Six specs started here: `webhooks`, `settings-field-errors`,
`filter-persistence`, `main-branches-server-copy`, `filter-late-copy` and
`filter-newer-wins`. Each Go test below was run red under a mutation of the
server code it covers, and the change was reverted.

`filter-late-copy` has since gone. Each control now calls a function in
`web/src/lib/filter-wiring.ts`, and its unit test goes red when the call that
marks the key as touched is removed.

| Server logic                                                                           | Go test                                                                                                 | Mutation                                                                   | Result            |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------- |
| Webhook signature check                                                                | `TestGitHubWebhook_*_Refused`, `TestForgejoWebhook_*_Refused`                                           | check skipped                                                              | 6 fail, red       |
| Webhook names a repo, so only that repo is refreshed                                   | `TestGitHubWebhook_PayloadNamesARepo_TriggersOnlyAScopedRefresh`                                        | scoped path never taken                                                    | 1 fail, red       |
| Webhook triggers a refresh                                                             | `TestGitHubWebhook_ValidSignature_TriggersRefreshAndReturns204`, `TestForgejoWebhook_*_TriggersRefresh` | `RefreshNow` not called                                                    | 5 fail, red       |
| Refresh reaches the open stream                                                        | `TestDashboardStream_PushesASnapshotWhenAWebhookTriggersARefresh`                                       | stream ends before writing the snapshot                                    | 1 fail, red       |
| An unreachable forge stays in the snapshot                                             | `TestAggregator_Refresh_OneSourceUnreachable_OthersStillReported`                                       | unreachable health dropped                                                 | 1 fail, red       |
| A scoped refresh adds the new issue, keeps the repo's others, leaves other repos alone | `TestAggregator_RefreshRepo_ANewIssueJoinsTheReposOwnAndLeavesOtherReposAlone` (new)                    | new issues not merged; old ones also kept; other repos dropped             | 1 fail each, red  |
| Forgejo issue rows carry title, link, and repo                                         | `TestListOpenIssues_UsesTypeIssuesFilter` (asserts widened)                                             | title dropped; link dropped                                                | 1 fail each, red  |
| A refused Forgejo URL names `forgejoUrl`                                               | `TestSettingsPut_ForgejoURL_RefusesCredentialsAndOddURLsNamingTheField` (message asserted)              | ftp scheme allowed; field name left out of the message                     | 1 fail each, red  |
| An over-long field names itself in the message                                         | `TestRequestFields_AStringOverItsBoundIsRefusedWithAFieldError` (message asserted)                      | message loses the name; username bound dropped; rebase label bound dropped | 1 fail each, red  |
| Filter state round-trips                                                               | `TestFilterStatePut_ThenGet_RoundTrips` and the rest of `TestFilterState*`                              | save not stored; read answers `{}`                                         | 7 and 6 fail, red |
| A pick over the limits is refused                                                      | `TestFilterStatePut_Pick`                                                                               | validation off                                                             | 1 fail, red       |
| An older revision does not replace a newer saved copy                                  | `TestFilterStatePut_OlderRevisionThanSaved_*`                                                           | every revision accepted                                                    | 2 fail, red       |
| The page keeps a newer cookie over an older copy                                       | `web/src/lib/filters-newer-wins.test.ts`                                                                | cookie-newer rule dropped                                                  | 1 fail, red       |

`webhooks` (both tests) and `filter-newer-wins` are fully covered by the table and,
for the banner wording, by the existing banner tests. Both were deleted.
Together they ran 4.3 s.

The other four specs remain. Their server side is a store that keeps the filter
state as written, covered in the table, and what each test asserts is the page's
own behaviour: the cookie against the copy, a pick kept through a detour, an
edit that beats a copy still loading, the error wired to its field. A server
mutation does not turn those red, and no lower test pins them yet. They keep
class B in the CSV until one does.

### UI over state a component test could cover (class C)

165 specs, 1,793 s. No lower test exists for most. Where a lib test partly matches
(`dashboard`, `settings`), the CSV names it.
Confidence is low wherever no lower test was found.

### Browser-only (class A)

197 specs, 2,249 s. One that checks a single component moves to a component
test, which runs in a real browser too; one that needs the live page stays. Some
still carry state-only tests beside the layout ones; the upper bound counts
those.

## Specs worth moving first

Ranked by estimated movable seconds, class A excluded. The table is the first
audit's, with durations recorded on one worker; the CSV holds today's figures.

| #   | Spec                        | Duration | Tests | Browser-only | Est. movable | Lower test, or the missing one                          |
| --- | --------------------------- | -------- | ----- | ------------ | ------------ | ------------------------------------------------------- |
| 1   | `dashboard`                 | 38.8 s   | 100   | 15           | 33.0 s       | `dashboard-read` partly; missing: row and state tests   |
| 2   | `cancel-run`                | 24.5 s   | 22    | 7            | 16.7 s       | `cancel-run.test.ts` (proven); missing: dialog wording  |
| 3   | `settings`                  | 21.5 s   | 49    | 11           | 16.7 s       | Go settings tests for server rules; missing: form state |
| 4   | `settings-groups`           | 27.7 s   | 22    | 10           | 15.1 s       | `settings-groups.test.ts` (proven, hash routing only)   |
| 5   | `webhooks-page` (deleted)   | 17.4 s   | 58    | 8            | 15.0 s       | Missing: page state tests                               |
| 6   | `main-branches-page`        | 24.9 s   | 41    | 19           | 13.4 s       | `main-branch-snapshot-runs` partly; missing: page state |
| 7   | `wait-chip`                 | 19.6 s   | 19    | 6            | 13.4 s       | `wait-chip.test.ts` (proven)                            |
| 8   | `copy-failure`              | 15.0 s   | 16    | 3            | 12.2 s       | `CopyDetails` stories (proven); missing: row wiring     |
| 9   | `label-multi-select`        | 14.1 s   | 26    | 5            | 11.4 s       | Missing: selection state                                |
| 10  | `pull-request-checks`       | 18.1 s   | 41    | 15           | 11.4 s       | Missing: checks list state                              |
| 11  | `repo-author-multi-select`  | 14.6 s   | 24    | 6            | 11.0 s       | Missing: selection state                                |
| 12  | `changelog`                 | 17.5 s   | 20    | 9            | 9.6 s        | `changelog-notes.test.ts` partly; missing: page state   |
| 13  | `first-refresh-first-paint` | 10.0 s   | 15    | 2            | 8.7 s        | `first-refresh.test.ts` (proven); missing: banner state |
| 14  | `pr-dialog-actions`         | 15.7 s   | 30    | 14           | 8.4 s        | Missing: actions enabled                                |
| 15  | `queued-action-feedback`    | 11.9 s   | 13    | 4            | 8.3 s        | Missing: feedback state                                 |

`filter-every-control` is a real navigation and cookie journey, and the token
scan cannot see that. It loops four read-backs over every control. Fewer rounds,
with the server round-trip in a Go test and cookie serialisation in a lib test,
would have cut most of its 29.8 s. It has since been cut to about 8 s; see the
follow-ups.

## Follow-ups

One ticket per group, each doing moves with its own mutation proof:

- Component test harness, so class C has somewhere to go. Done. Storybook
  `play` functions run in Chromium under Vitest (`bun run test:components`,
  see [the catalogue](storybook.md)). The first
  move was three `nav-branches-pills` tests (the pill markup, the approval
  count, a zero not drawn): about 0.80 s of e2e test time became about 0.15 s
  of story time, and removing `aria-hidden` from the pill turns the story red.
  The table above is the state before that move; the CSV row for
  `nav-branches-pills` is updated.
- The move of `linked-pill-progress`: the spec is deleted whole. The glyph on
  an issue row and the pill on the details of a pull request and of an issue
  need only a stand-in server and stream, so all of its cases are in
  `web/src/lib/page/linked-pill-progress.component.ts`, which mounts the real
  page.
- The second move, from `first-refresh-loading`: four tests that checked the
  status line's wording and live region and the nav pills' dash and plain link
  name. They are now `play` functions on the `FirstRefreshStatus` and `NavPills`
  stories (the ten-second wording, the empty line present before it has text
  and then changing in place, the dash hidden from assistive tech). About 0.65 s
  of e2e test time became about 0.03 s of story time. Each assertion was proven
  red by breaking the component: the slow wording, the loading wording,
  `aria-live`, the live region dropped while idle, `aria-hidden` on the dash, and
  the dash replaced by a 0. The CSV row for `first-refresh-loading` is updated.
- The move of `pager-stepper`: the spec is deleted whole. The phone stepper,
  the announcements and the axe scans read only what a stand-in server
  answers, so all of its tests are in
  `web/src/lib/page/pager-stepper.component.ts`, which mounts the real
  Dashboard.
- The third move, from `forge-health-budgets`: the toolbar's forge health was
  drawn inside `Dashboard.svelte`, so it is now its own `ForgeHealth` component
  and has stories. Two tests that checked the budget text's label (a single
  REST budget, and a Forgejo forge's own short name) are `play` functions on
  those stories. About 0.29 s of e2e test time became about 0.02 s of story
  time. Each assertion was proven red by breaking the component: the Forgejo
  short name, `aria-live="off"` on a budget, the overview threshold, the kind in
  the label, the unreachable-forge guard, and the `rate_limited` cause line.
  The other tests in the spec stay, since they read the page's banner or its
  live region. The CSV row for `forge-health-budgets` is updated.
- The move of `issue-dialog-live`: the spec is deleted whole. A dialog
  patched in place reads only what a stand-in server and stream send, so all of
  its cases are in `web/src/lib/page/issue-dialog-live.component.ts`, which
  mounts the real pages.
- The fourth move, from `error-pages` and `insights-webhooks-read-failure`:
  the dashboard's error page and the read-failure alert already had stories,
  so no component changed. `error-pages` lost the two "Try again" tests, which
  are now `play` functions on the `ErrorPage` stories, and its journey test
  gave up the status chip, the way home and the four section links to the same
  stories. It keeps the title, the headline (so the built `404.html` and
  `500.html` are known to carry the component), axe at two widths, the layout
  overflow check and the no-internals check. `insights-webhooks-read-failure`
  gave up the Retry focus outline to the `ReadFailureAlert` stories, which also
  pin the alert role, the message, the Retry name and click, and the empty
  state. The 44px phone target stays in e2e, since it needs a 390px viewport
  that a story can't set. The wording tests stay: they check that a failed
  read reaches the alert. About 5.9 s of e2e test time (16 test runs) became
  about 4.6 s (14), and the stories take about 0.1 s. Each assertion was proven
  red by breaking the component: the 404 and 500 headlines, the status chip,
  the home link, a section link, Try again shown on a 404, dropped on a 500 or
  pointing elsewhere, the alert role, the Retry label, its click, the alert
  shown when empty, a page's own message, and the Retry focus outline. The CSV
  rows for both specs are updated.
- The move of `label-chip-one-line`: the spec is deleted whole. The chip,
  title and row sizes and the axe rules read only what a stand-in server
  answers, so all of its cases are in
  `web/src/lib/page/label-chip-one-line.component.ts`, which mounts the real
  Dashboard.
- The fifth move, from `main-branch-advisories`: the Branches page's two
  advisories notices (GitHub and Forgejo) were built inside the page, so they
  are now `AdvisoriesNotice.svelte` with nine stories (each cause, for each
  forge). The refusal test is gone, the rate-limit test shrank to the check that
  the shared cause reaches the notice, and the wording, link and no-permission
  checks in the two "every answer unknown" tests are `play` functions. The
  counts, the absent pills and cues, axe in both themes and the overflow checks
  stay, since they read the page. The banner's CSS moved to `style.css` so a
  story draws it. About 7.8 s of e2e test time (14 test runs) became about 6.8 s
  (13). Each assertion was proven red by breaking the component: the grant
  link's condition, the Forgejo link's wording and its target. The CSV row for
  `main-branch-advisories` is updated.
- The move of `pick-row-click`: the spec is deleted whole. A click on a
  choice row and the panel closing after it need only a stand-in server, so all
  of its cases are in `web/src/lib/page/pick-row-click.component.ts`, which
  mounts the real page.
- The move of `long-label-dialog`: the spec is deleted whole. The fit of a
  long label name in the details of a pull request and of an issue, and the
  look of their chips, need only a stand-in server, so all of its cases are in
  `web/src/lib/page/long-label-dialog.component.ts`, which mounts the real page.
- The move of `settings-counts-after-save` and `settings-ignore-counts`: both
  specs are deleted whole. The ignored title counts and their re-reads need only
  a stand-in server, so their cases are in
  `web/src/routes/(app)/settings/settings-counts-after-save.component.ts` and
  `settings-ignore-counts.component.ts`, which mount the real Settings page.
- The sixth move, from `copy-failure`: the Copy button beside a failed action
  is already a function of the failure details and the class it is given, so
  no component changed. `CopyDetails.stories.svelte` draws the real
  `copyButton` in the three places the page puts it (a row's failure line, a
  toast and the pipeline panel's rerun failure). The "Copied, then Copy again"
  test is gone (it waited out the two-second timer), and the clipboard-refused
  test shrank to the check that a row's Copy reaches the details box. The
  button's label, name and type, the JSON it writes, the revert after two
  seconds, and the box's name, `readonly`, rows, value, selection and place
  (after a row's line, inside a toast or the panel) are `play` functions, for a
  refused clipboard and for none at all. The journeys that read the clipboard
  through a real failure stay, since they check what the page puts in the
  details. About 14.6 s of e2e test time (22 runs) became about 11.6 s (21),
  and the seven stories take about 0.1 s. Each assertion was proven red by
  breaking the button: its label, name, type and class, the Copied wording, the
  two-second delay, the revert, the indentation and the text written, the box's
  `readonly`, name, rows, class, value, selection and place in each of the
  three hosts, the box being reused, and the synchronous and asynchronous
  clipboard failures not reaching the box. Moving focus to the box is not
  separable, since `select()` focuses it, so the story pins the end state. The
  CSV row for `copy-failure` is updated. The journeys have since moved to
  `web/src/lib/page/copy-failure.component.ts` and the spec is gone.
- The seventh move, from `pipeline-run-output`: `CheckRunOutput` already had
  stories for its shapes, and they now hold the words too. The cut note's
  sentence and job link, the missing output's sentence and link, the refused
  read's plain sentence (never the forge's own words) and link, and a new
  "Rate limited" story with no link are `play` functions, down to the link's
  name, `href`, `target`, `rel` and new-tab mark and the note's and error's
  size and colour. The rate-limit test and the missing-output test are gone.
  The cut and refused tests shrank to their axe runs and the refused row's
  Copy output button and absent icon buttons, since those read the dialog. The
  other tests are untouched. About 22.0 s of e2e test time (60 runs)
  became about 20.6 s (58). Both are measured here, summing the per-test
  durations on one worker with the machine idle, so they are not comparable
  with the CI figures in `tests/e2e-durations.json`. At the time of that move
  the est. movable was 10.1 s (20.6 times the movable share), an upper bound and
  not a saving. The
  new stories take about 0.1 s. Each assertion was proven red by breaking
  the component, `run-log.ts` or the style sheet (see the pull request for the
  list). The CSV row for `pipeline-run-output` is updated.
- The move of `phone-action-bar`: the spec is deleted whole. The height, line
  and width of a row's action bar need only a stand-in server, so all of its
  cases are in `web/src/lib/page/phone-action-bar.component.ts`, which mounts
  the real page.
- The eighth move, from `live-control`: the control itself had no story, so
  `LiveControl.stories.svelte` has seven. They check the group's name and role,
  the status word and its decorative dot, the updated time (and its absence
  before a first snapshot), the order of status, time, Pause and refresh, each
  button's id, type, label and visible word, Resume's name, the refreshing
  state (`aria-disabled` rather than `disabled`, the class, focus kept, a press
  ignored), the page-owned pause and resume cycle, and axe in both themes, live
  and paused. The Branches "leads the header" test is gone, since its Pause and
  Resume wiring is also exercised by the paused-page test below it, and each
  card's first test now only checks that the control leads its header and
  carries a time. The 44px targets and the page-wide axe runs at 360, 390 and
  1280px stay, as does everything that needs a snapshot or a stream. The
  saving is small and the measurement says so: on one worker with the machine
  idle (load under 5), the spec took 12.7 s over 28 runs before and 13.1 s over
  27 runs after, which is noise. The removed test took about 0.17 s, the
  rewritten card tests changed by less than 0.03 s each. At the time of that
  move the row read 13.148 s with some tests browser-only, so its est.
  movable was 8.8 s (13.148 times the movable share), an upper bound and not a
  saving. The row had no duration before, so it read 0.0. Each assertion was
  proven red by breaking the component or `live-control.ts` on a scratch copy
  (see the pull request for the list).
- The ninth move, from `footer-consistency`: `Footer` already had stories
  for its version states, so no component changed. They are now `play`
  functions: the four links and their order, the GitHub link's `href`,
  `target`, `rel` and decorative mark, the version, Disclaimer and Privacy
  `href`s, nothing marked current on the home page, the dev label's wording,
  the one link marked `aria-current="page"` on the disclaimer, privacy and
  changelog pages, the current link's 2px underline, and axe in both themes.
  The "dev build" test is gone (a story on `/disclaimer.html` holds the same
  assertions, and the error-pages test still reads the real dev label), and the
  360px test gave up its underline check. The page-by-page footer checks, the
  real error pages, the layout match across pages and axe with the overflow
  check stay, since they read real pages. On one worker the spec took 5.3 s
  over 7 runs before and 4.3 s over 6 after. The eight stories take about 0.1
  s each. Each assertion was proven red by breaking the component or its style
  rule (see the pull request for the list). The CSV row for
  `footer-consistency` is updated.
- The move of `title-filter-clear`: the spec is deleted whole. The clear
  button, Escape, the tab order and its axe scans need only a stand-in server,
  so all of its cases are in `web/src/lib/page/title-filter-clear.component.ts`,
  which mounts the real page.
- The tenth move, from `pipeline-run-output`: `PipelineDialog` already had
  stories, so no component changed. Four new ones draw what a row offers
  beside its name: "GitHub queued and running" (a queued or running GitHub job
  has no Show output, only Open on GitHub or Watch on GitHub, and a finished
  one has Show output), "Forgejo running" (Show output stays, since Forgejo
  streams a log), "Forgejo queued" (Open on Forgejo, never GitHub) and "Links
  that leave the dashboard" (each link's name with its new-tab warning, one
  decorative icon, `target`, `rel`, a check with no job id keeping its plain
  Open check page link, and the run link in the footer). The five e2e tests that
  held these are gone. The remaining tests read the page's copy flows and stay.
  On one worker the spec took 26.9 s over 60 runs before and 24.4 s over 55
  after, on a machine with a load of about 7, so the saving is indicative. At the
  time of that move the est. movable was 11.7 s (24.4 times the movable
  share), an upper bound and not a saving. The regenerated CSV reads the CI
  durations and the current test count instead. Each assertion was proven red
  by breaking the code: the Watch wording, the forge's name in the link, a
  running GitHub job and a queued job getting Show output, Forgejo losing Show
  output while running, the link's `target`, the new-tab warning on the run link
  and the icon.
- The move of `hidden-list-rows`: the spec is deleted whole. A hidden row's
  structure, its Restore button and the reads opening the list makes need only
  a stand-in server, so all of its cases are in
  `web/src/lib/page/hidden-list-rows.component.ts`, which mounts the real page.
- The eleventh move, from `related-band`: `RelatedBand` already had stories,
  and the pill builders they draw are the ones the pull request and issue
  dialog use, so no component changed. Five new stories hold what five groups of
  tests checked: the accessible name of each pill in a pull request's Closes,
  Refs, and Mentions rows (a Refs pill for a repository the dashboard does not
  track names the forge and the new tab), the Closed by and Referenced by
  labels and the Referenced by pill's name, a Mentioned by row of five that has
  no toggle and counts items, a row of
  seven that folds to six with a "+1 more" toggle, and the toggle opened and
  folded with Enter and Space (its text, `aria-expanded` and accessible name).
  Each story also checks that no line of its own sits under a row. Five tests
  are gone (the pill names, the Mentioned by hint loop, the Referenced by row,
  the Referenced by name and the fold by keyboard). The hint loop ran one test
  at six row sizes; the stories keep the boundary (five and seven) and the rest
  ran the same code. The tests that read the page stay: the band's place
  between the title and the description, the closing pill name with a draft and
  its pipeline, the click-through, the refresh patching, the tooltips, the
  contrast and the axe runs. On one worker with a load of about 9.4, the spec
  took 15.5 s over 35 runs before and 14.2 s over 26 after, so the saving is
  indicative. The five stories take about 0.1 s each. Each assertion was proven
  red by breaking the code: the forge wording and the Closes wording of a pill's
  name, the Referenced by label, the "+N more" and "Show fewer" text, the fold
  limit, `aria-expanded`, the toggle's accessible name and a hint line added
  to a row. The CSV row for `related-band` is updated.
- The twelfth move, from `pipeline-run-output` again: `CheckRunOutput` already
  had stories for its notes and errors, so no component changed. Four new ones
  hold what four tests checked: the status line after Copy output on a cut log
  (which part was copied and where the rest is) and on an empty output
  ("Nothing was copied."), the field to copy by hand when the browser refuses
  every route (its text, its focus and the Ctrl+C line), and opening the output
  with Enter, focusing it and hiding it again. The clipboard is faked per story
  and put back afterwards. The four tests are gone. The copy flows that read the
  page (the row's two Copy buttons, rerun, closing the dialog mid-read) stay, as
  does the first test, which keeps the axe run of the dialog. Each assertion was
  proven red by breaking the code: the three status wordings, and the output's
  `tabindex`.
- The move of `list-column-tightness`: the spec is deleted whole. The column
  tracks follow the rows and the width of the page, so all of its cases are in
  `web/src/lib/page/list-column-tightness.component.ts`, which mounts the real
  page.
- The thirteenth move, from `nav-empty-links`: the navigation lives in the app
  layout, which has no stories, so the rule that decides whether a link is drawn
  moved into `navLinkShown` and a unit test holds it. A link is drawn once its
  count is known and above zero, and the page you are on keeps its own. The same
  test runs a snapshot with no `countsByKind` through `nextNavCounts` and the rule:
  with none ever known no count link is drawn, and with counts known the links
  stay, minus the ones at zero. Two tests are gone (a snapshot that never carries
  `navCounts`, and a later one that drops them). The other tests stay, since
  they check the page drawing the links, the first refresh gating them on a list
  page, the poll timing, and the axe runs. Each case was proven red by breaking
  the code: a zero that draws, a current page that loses its link, an unknown
  count that draws and a snapshot with no counts that drops the known ones.
- The fourteenth move, from `pr-dialog-actions`: the dialog footer is built by
  the page's own row builders in an 11,000-line component, so a story can't hold
  it. The order rule moved into `footerOrder` and a unit test holds it: the
  primary action first, the others in their own order, the row's extras, and
  Close last, with an action the row did not build leaving no gap. One test is
  gone (no primary, the others keep their order). The rest stay, since they
  check real buttons, requests, focus, live regions, the sticky footer and axe.
  Each rule was proven red by breaking it: a primary that is not first, Close
  ahead of the extras, a null cell kept, and the others reversed.
- The fifteenth move, from `merge-wait-chip`: the wait chip is built by
  `buildWaitChip` from a `Chip` that `mergeWaitChip` and `autoMergeChip` make,
  so no component changed. `wait-chip.component.ts` draws the real chip in a
  row's status cell and checks what the page tests read off it: the words of
  each wait (Waiting for CI, Checking for conflicts, Status unknown, Still
  waiting, Auto-merge on), no button inside the chip, the tooltip as its
  accessible description, no `title`, the tooltip shut until keyboard focus
  opens it, no offer of auto-merge in a tooltip for a row that cannot arm, the
  chip as one tab stop that is not a locked control, and axe on each chip in
  both colour schemes, with the tooltip shut and open. The scheme-and-width
  matrix (thirteen checks in six projects, 78 runs) became nine wiring checks
  at 1280px (does the row draw the chip for the server's offer, with the row's
  own button beside it), the three row-height checks at 1280, 1024 and 390px
  (a layout check that doesn't change with the scheme), and an axe run of the page
  per scheme at 1280 and 390px over a page with waiting, unknown, and armed
  rows. The tooltip test is gone and the accessible description checks left
  the page tests. The page tests for the unlock announcement, the bot row and
  the Still waiting clock stay, since they read the live page. On one worker
  with the machine idle, the spec took 29.8 s over 94 runs before and 12.4 s
  over 38 after; the new tests take about 0.5 s. Each assertion was proven red
  by breaking the code: the chip's `aria-describedby`, a `title` on the chip,
  the focus rule in `style.css`, the arming hint shown to a row that cannot
  arm, the chip taken out of the tab order, the armed word, and a low-contrast
  colour and background for the chip in both schemes. The CSV row for
  `merge-wait-chip` is updated.
- The sixteenth move, from `filter-bar-single-row`: the sort and grouping
  selects and the Created and Updated filters were drawn inline in
  `Dashboard.svelte`, so they are now `SortSelect`, `GroupSelect` and
  `DateFilters` components, and the rule that shows or hides them moved into
  `drawListControls`. `list-controls.component.ts` mounts the real markup under
  the app's stylesheet and holds what the page showed: all four controls over
  many rows, none over one row or none, a set Created filter kept so it can be
  undone, a saved sort and grouping kept while the select is gone, each option
  offered only where it makes a difference, focus handed on when the select
  that holds it hides, no alert in the bar, and axe over many, one and zero
  rows in the light and dark themes. Fifteen runs are gone: the many-rows,
  set-Created, zero-rows, no-alert, three option-offered and trimmed-bar axe
  tests, the one-row label filter test (the pick-filter loop at the end of the
  spec reads it on every page), and six of the nine axe tests (light and
  dark). The
  forced-colours axe runs stay, since the component run cannot emulate that
  mode, and so do the tests that click a pill or the sheet and read the rows
  and focus on the page. On one worker the spec went from about 40.0 s to
  about 34.8 s locally; `tests/e2e-durations.json` refreshes the next time a
  green `main` run is recorded. Each rule was proven red by breaking the code:
  focus not handed on, a set date filter dropped, the Repository sort always
  offered, an unoffered saved choice shown, the group select always drawn, the
  sort drawn over one row, a select that never hides, and the group and date
  selects without a name (axe).
- The seventeenth move, from `pr-list-columns`: the page's own row component
  already drew every cell, so no component changed.
  `web/src/lib/features/rows/list-columns.component.ts` draws the rows in the
  app's `.wrap` and list region at each list width and reads what the page
  tests read: every column starts at the same x on rows that fill the same
  columns, nothing overlaps or scrolls sideways, titles keep 200px, and axe is
  clean in the light and dark themes. It also holds the release rows with
  differing status areas, stacked rows, the empty-column rows (the author closer
  to the arrow as columns empty, the repository whole, a long title wrapping to
  a second line), rows beside a long CI pill, and the repository column that
  takes what its longest name needs. Sixty-two runs are gone: the 48-run matrix
  of two lists, two schemes and four widths is now one run per list in the page
  (pull requests in light at 1280px, bots in dark at 1920px), the release
  matrix is one run, the stacked run is at 1280px only, and the empty-column
  describe keeps its two live-update tests at 1280px. The row height records,
  the live updates, the late font, the long pill that changes in place and the
  resize stay, since they read the stream, the page's own fit or a real
  resize. On one worker the spec went from about 72 s over 94 runs to about
  17 s over 32 locally; `tests/e2e-durations.json` refreshes the next time a
  green `main` run is recorded. Each rule was proven red by breaking the code:
  the rows and then the status cell no longer sharing the list's columns, a repo
  track that takes the title under its floor, the fit of the repository length
  off, and a low-contrast author colour (axe).
- The eighteenth move, from `settings-repositories-offered-filters`: the
  section already drew everything, so no component changed.
  `web/src/lib/features/settings/RepositoriesSection.component.ts` mounts `RepositoriesSection`
  with the app's styles at 390px and 1280px and holds what the page tests
  read: no group is drawn that cannot change the list, the groups follow a
  toggled row and go with it, focus lands on a pressed pill, the search box or
  the first row when what held it leaves the bar, a row stays put through a
  toggle, the Ignore menu and a pending or failed write, the blank room goes
  with the next filter change, and axe is clean in both themes. The 60 runs
  became 4: one run per width in light for the groups, one at 390px for the
  toggled control on a page that scrolls, and the tall window at 1280×1440. They
  stay since they read the Settings page's own height and scroll. On one worker
  the spec took about 55 s on a green `main` run over 60 runs and about 3 s over
  4 locally, and the component tests take about 6 s; `tests/e2e-durations.json`
  refreshes the next time a green `main` run is recorded. Each rule was proven
  red by breaking the code: a group drawn that cannot change the list, the
  scroll after a write dropped, the room kept past a filter change, no focus
  placed when a control leaves, no search fallback for it, a toggled row not
  kept, and an unnamed sort select (axe). The status line held in place is
  proven at 390px only, where a failure wraps to a second line; at 1280px it
  fits on one and nothing moves.
- The nineteenth move, from `advisories-dialog-cached-list`: the dialog
  already drew everything, so no component changed.
  `web/src/lib/features/main-branches/AdvisoriesDialog.component.ts` mounts
  `AdvisoriesDialog` with the app's styles at the four sizes the no-jump rule is
  held at (1280×800, 375×800, 1366×600 and 375×667) and holds what the page
  tests read: the header says the count and severity before the list arrives and
  does not move when it does, a kept list shows no loading line, a refresh with
  the same content leaves the DOM, scroll and boxes alone, changed content keeps
  the row being read where it was, a failed refresh and an aged-out list say
  they are older in room that was held, the list has room to scroll at each
  height, the header follows the list after a refresh, and axe is clean. The 32
  runs became 4: the header test and the kept-list test at 1280×800 and 375×667,
  since they read the Branches page's own row handing the dialog its count,
  severity and `listReadAt`. Each rule was proven red by breaking the code: the
  header drawn from the list only, a kept list treated as cold, the reading
  position not put back, the room for the older line dropped (at both widths),
  the older note dropped on open, a dialog taller than the window, and the list
  cleared while a refresh is out. The same-content refresh is not proven for its
  `sameContent` guard: without it the keyed list still draws the same DOM, so no
  test can see the difference.
- The twentieth move, from `inline-feedback`: no component changed.
  `web/src/lib/feedback-toasts.component.ts` mounts the feedback layer on a
  store, in the markup `Dashboard.svelte` gives it, with the app's styles, and
  holds the toast stack and the row's own state: a success toast with its
  reference, message, Show row and dismiss, its six seconds and the hover and
  focus that hold it, an error toast that stays and the Failed line with Retry
  that waits behind it, at most three toasts newest first, Show row scrolling
  to the row and focusing it, one polite live region that never speaks the
  countdown, focus handed to Refresh when the toast that had it goes, and the
  swipe (a third of the width either way, a short one springing back, a
  cancelled one, mouse ignored, a second touch during the slide-out, reduced
  motion, the timer held while a finger is down), the `touch-action` and axe at
  390px in both themes. The 35 runs became 17. What stays reads the live board:
  the click that starts an action, the snapshot and forced refresh that
  follow it, a landed update, the top banner, Show row moving the page or
  clearing the filter or finding the row gone, the reduced-motion sheet, and
  the page layout. On one worker the spec took about 38 s on a green `main`
  run and about 18 s over 17 runs locally, and the component tests take about
  2 s; `tests/e2e-durations.json` refreshes the next time a green `main` run is
  recorded. Each rule was proven red by breaking the code: the six seconds, the
  hover and the focus holds, a fourth toast shown, the row line shown beside
  its error toast, Show row's scroll and its focus, no focus handed to
  Refresh, a mouse that swipes, the threshold, a cancel that dismisses, the
  timer not held during a drag, a second gesture during the slide-out, reduced
  motion ignored, `touch-action` dropped, a live region on the toast, a
  countdown that is not hidden or does not tick, and a toast with no contrast
  (axe).
- trim the proven partial overlaps: `first-refresh-loading`, `rerun-all`,
  `cancel-run`, `settings-groups` (done: six tests that only restated
  a lib predicate or wording are gone, and the durations in
  `tests/e2e-durations.json` refresh the next time a green `main` run is
  recorded).
- pin `settlesOnRow` in `wait-chip.test.ts`, then trim `wait-chip` (done: two
  tests that only restated `autoMergeChip` wording are gone, and the duration
  in `tests/e2e-durations.json` refreshes the next time a green `main` run is
  recorded).
- prove the class B specs with Go mutations, then trim them (done: `webhooks`
  and `filter-newer-wins` are deleted, the rest stay for the reason in the class
  B section).
- cut `filter-every-control` rounds and move its round-trip and cookie checks
  down (done: twelve pull request rounds and three on Issues and Webhooks became
  two, one and one, each read back by a client navigation, a cookie-only reload
  and a server-copy-only reload, instead of five ways. The spec went from about
  30 s to about 8 s of test time on one worker; `tests/e2e-durations.json` holds
  the local figure until a green `main` run records one. The cookie half is
  `web/src/lib/filters-cookie-roundtrip.test.ts`: every pill, and every group
  and key a control saves, comes back from the cookie. The server half is
  `TestFilterStatePut_ThenGet_RoundTripsEveryGroupAndKey` in
  `internal/api/filter_state_test.go`. Each was proven red by breaking the code
  it covers: the forge pill saved under the wrong group, the issue, webhooks or
  pull request group not read back, the cookie value not URL-encoded, an off box
  read back as on, and the server returning empty values as `0` or dropping the
  webhooks group).
- trim `dashboard` (partly done): the "CI pill wording beside the Merge
  button" test is gone. It only read the word `Failed` on a failing row, which
  `row-status-grammar.spec.ts` ("a run turns into its result in the same box")
  and `ci-pill-fill.spec.ts` (the failed-pill tests, now
  `web/src/routes/(app)/pull-requests/dashboard-ci-pill-fill.component.ts`) read
  too. Changing the word in `Dashboard.svelte` turns all three red. The
  durations in `tests/e2e-durations.json` refresh the next time a green `main`
  run is recorded. Still open on `dashboard`: the presence-only test and the two
  axe scans.
- record a duration for the 17 specs that have none, so they rank (done: the
  file was refreshed from a green `main` run, which gave all of them and the
  specs added since an entry. Only specs newer than that run are missing, and
  the next refresh adds them).
- A later move, of four specs on the Releases, Bots, Deployments and Main
  branches pages: `releases-rows`, `behind-chip`, `deployment-run-checks` and
  `pill-prefetch` are deleted. Each has a component test of the same name,
  in `web/src/lib/page` bar `deployment-run-checks` in `web/src/routes/(app)`,
  which mounts the page over a stubbed API. `releases-rows` got
  its own file rather than joining `ReleasesBoard-look`, as these are the
  waiting pull request rows. The tests keep their widths, themes, forced colours
  and axe runs. `pill-prefetch` also moves the pointer away before each
  Main branches load, since one browser page serves the whole file.
- A later move, of four specs on the Settings page:
  `settings-field-buttons-inside`, `settings-save-gap` and
  `repositories-filter-box-fit` are deleted, and `repositories-table-reflow` is
  trimmed. `web/src/routes/(app)/settings/settings-page.component.ts` mounts the
  page itself over a stubbed API, so no component changed. The stubs answer as a
  fresh server with an encryption key and no saved app does, with one passkey,
  and a request with no stub fails the test. It keeps their widths, text sizes,
  themes, and axe runs, but without the app chrome around the page: the header,
  the footer, and the mobile bottom nav. The trimmed spec reads the real page
  with that chrome for sideways scroll and axe on `#repositories` only, at 320px
  and 768px with 175% text, in both themes; the bottom nav shows at 320px of
  those two. The chrome is no longer checked by these tests at 390px or 1280px,
  at 100% text, or on the Connections, Behaviour, and other Settings groups.
  `settings-field-buttons-inside` mocked nothing and was in the `@smoke` set,
  which no longer reads those fields against the real server. The recorded CI
  durations of the four summed to 128.9 s. The component file took 32 to 70 s
  locally, depending on load, and the trimmed spec 4.6 s, also locally. Each
  rule was proven red by breaking the style sheet or `reserve-buttons.ts`.
- The twenty-first and twenty-second moves, from `activity-cell` and
  `settings-repositories-auto-update-message`: no component changed.
  `web/src/lib/features/rows/activity-cell.component.ts` draws the rows with
  the Pull requests and Issues lists themselves, under the app's styles, in a
  board it builds, and holds the one Activity cell, its width, the title's
  width, the row's height, the bot tag and the link's name, the date's tip by
  keyboard, hover and Escape, the tip staying whole on the first and last rows
  at three widths, and axe in both themes. What stays in the spec is the sort
  select dating the rows, and the last row's tip on each page's own board at
  390px: 50 runs became 4.
  `web/src/lib/features/settings/RepositoriesSection-auto-update.component.ts`
  mounts the section in a card over a stubbed API and holds every message the
  deleted spec read, at 390px and 1280px in both themes, with its axe runs. It
  has no app chrome around it, so these states are no longer scanned or checked
  for sideways scroll with the page's header, footer and bottom nav. On one
  worker the two specs took 27.0 s over 50 runs and 28.6 s over 37 runs locally;
  the trimmed spec takes 8.0 s, and the two component files about 11 s together.
  `tests/e2e-durations.json` refreshes the next time a green `main` run is
  recorded. Each rule was proven red by breaking the code: the cell's width, a
  tall row, the cell hidden on a phone, the tip opening downward or closed to
  the pointer, Escape ignored, a date out of the tab order, a time missing from
  the tip, no bot tag, a renamed author link, faint text (axe), the forge's
  words in a message, the wrong request path, no cap on skipped repos, no trim,
  a trim that splits a character, no error style, the one-repo and all-repos
  wording, the no-reason fallback, no wrapping and no live region.
- The move of `branches-load-failure`, `main-branches-empty-400` and
  `main-branches-clear-filters`: the three specs are deleted whole. The failed
  read's banner, the empty states at 400% text and the filter bar need only a
  stand-in server, so all of their cases are in
  `web/src/routes/(app)/branches-page.component.ts`, which mounts the real page.
- The twenty-third move, from `advisories-dialog-close-position`: the spec is
  deleted whole.
  `web/src/lib/features/main-branches/AdvisoriesDialog-close.component.ts`
  mounts the dialog under the app's styles and holds the X in the top-right
  corner, level with the title and at least 44 pixels wide on a phone, while the
  list loads, on the list and on the detail, at 320, 390, 820 and 1280 pixels
  wide. It also holds the focus order (the open-on-forge link, then the X; Back
  focused on the detail), the footer Close and axe on the list and the detail.
  The spec's 4.19 s CI figure is gone from `tests/e2e-durations.json`. The rule
  was proven red by pushing the X down 80 pixels: all eight tests failed.

- The twenty-fourth move, from `branches-skeleton-contrast`: `ListSkeleton`
  already had stories, so no component changed.
  `web/src/lib/ui/ListSkeleton.component.ts` draws it in the app's `board` and
  `list-region` under the app's styles and holds what the spec read: every
  colour a bar takes across the shimmer clears 1.03:1 against the board in both
  themes, and so does the plain fill, plus an axe run in each theme. Every list
  page draws this one component in the same region, so the spec's second step,
  comparing the Branches page with the list pages, has nothing left to compare.
  The run cannot emulate reduced motion, so the plain-fill case sets the fill
  the reduced-motion rule leaves by hand: it guards the token, not that rule.
  The spec took about 3.1 s over three runs; the component file takes under
  1 s. `tests/e2e-durations.json` lost the entry. Each rule was proven red by
  breaking the style sheet: shimmer stops set to the board's colour (both
  themes) and the light `--neutral-bg` set to white (shimmer and plain fill).
  The axe run did not turn red under either, since the bars are `aria-hidden`.
- The twenty-fifth to twenty-seventh moves, from
  `advisories-dialog-button-border`, `advisory-chip-fit` and
  `advisory-detail-scroll-share`: all three specs are deleted whole, and no
  component changed.
  `web/src/lib/features/main-branches/AdvisoriesDialog-look.component.ts` mounts
  the dialog under the app's styles and holds what they read: every control
  carries the standard border and clears 3:1 (light and dark, 1280 and 390
  pixels), the pressed pill's accent tint and its 3-pixel border under forced
  colours, the 32-pixel severity pills with a count and a 44-pixel hit area on a
  phone, the provider chip's decorative border, a long package name inside its
  row with the ecosystem kept (320 to 1280 pixels), the detail's scroll area at
  half a small phone, the footer gone from the detail, Back and the X at 44
  pixels, and the focus order. axe does not check colour contrast inside an open
  modal dialog, so the file runs that rule over a copy of the dialog drawn
  non-modal and fails if the rule found no text to check. The specs' 29.7 s of
  CI figures are gone from `tests/e2e-durations.json`. Each rule was proven red
  by breaking the code: the X and footer Close borders, the package chip's
  wrapping, the pill height, the forced-colours border, the provider chip's
  border, the height of the phone dialog, a footer drawn on the detail, the X's
  phone width, and a faint Close label (contrast).
- The move of `pr-details-description-scroll`: the spec is deleted.
  `web/src/lib/features/details/pr-details-description-scroll.component.ts`
  holds its tests over the pull requests page for both a wide window and the
  phone sheet. The phone-sheet tests passed in the spec only with a mock that
  left out `autoUpdate`, which the server always sends. The mock states it now,
  and the sheet's scroll area gets a tab stop whatever the Auto-update switch
  inside it does.
- The twenty-eighth to thirtieth moves, from `author-link-focus-ring`,
  `pipeline-dialog-footer` and `pipeline-dialog-name`: all three specs are
  deleted whole, and no component changed.
  `web/src/lib/features/rows/author-link-focus-ring.component.ts` draws the
  page's own list under the app's styles and reads the focused author link: a
  solid ring of 2 pixels or more that reaches no further than the link's box,
  so every clipping ancestor holds it, at 390 and 1280 pixels in both themes,
  with the ring clearing 3:1, the row not moving when focus leaves, axe, and
  the cell still hidden at 768 and 820 pixels.
  `web/src/lib/dialogs/PipelineDialog-look.component.ts` mounts the pipeline dialog
  with a stubbed job list on the stream and holds the name of the dialog, the run
  link's footer (on screen in five sizes, both themes and 4 or 40 checks, at
  200% root font, 44 pixels high and outlined, the safe-area inset, last in tab
  order, the run link's wording and address) and axe. axe does not check colour
  contrast inside an open modal dialog, so that file runs the rule over
  a copy of the dialog drawn non-modal and fails if the rule found no text, and
  it computes the run link's text and border ratios itself. Each rule was
  proven red by breaking the code: the ring's offset, colour and removal, the
  three rules that drop the author cell, the scrolling body above the footer, its
  safe-area padding, the button's height, border, width and colour, and the
  `aria-labelledby` on the dialog.
- The move of `checks-incomplete-pill`: the spec is deleted whole, and no
  component changed. `web/src/lib/page/checks-incomplete-pill.component.ts` holds
  its tests on the harness of `pipeline-run-output-harness.ts`, which mounts
  the real page, and sets the desktop and phone sizes with `setViewportSize`.
  The app's header and footer are no longer around the page.
- The move of `main-branch-snapshot-runs` and `main-branches-stream`: both specs
  are deleted and their seven tests are in
  `web/src/routes/(app)/branches-page-snapshot.component.ts`, which mounts the Main
  branches page over a stand-in server and a dashboard stream the test drives.
  The folds stay unit tested in
  `web/src/lib/main-branch-snapshot-runs.test.ts`. The app's header and footer
  are no longer around the page, so axe and the overflow check cover the page
  alone. The mocks now state every field the schema requires.
- The move of `bot-rebase-all`: the spec is deleted whole.
  `web/src/lib/features/bulk-actions/bot-rebase-all.component.ts` mounts the
  real Dashboard's Bots view over a stand-in server and holds all its tests.
  Only the app's header and footer are no longer around the page, so the axe
  and sideways-scroll checks cover the page alone.
  `bot-rebase-all-left-out` is a separate spec and stays in Playwright.
- The move of `checking-for-conflicts`: the spec is deleted whole, and no
  component changed. `web/src/lib/checking-for-conflicts.component.ts` holds
  its tests, both themes and all three widths, on the harness of
  `pipeline-run-output-harness.ts`, which mounts the real page. The app's
  header and footer are no longer around the page, so axe covers the page
  alone.
- The move of `pr-filter-pill`: the spec is deleted whole. The pill's size,
  labels, counts, hit area and axe scans need only a stand-in server, so all of
  its cases are in `web/src/lib/page/pr-filter-pill.component.ts`, which mounts
  the real page.
- The move of `row-auto-update-switch`: the spec is deleted whole, and no
  component changed.
  `web/src/lib/features/actions/row-auto-update-switch.component.ts` holds its
  tests on the harness of `pipeline-run-output-harness.ts`, which mounts the
  pull requests page, and finds a row by its title itself. The board read that
  follows a save is mocked with the saved choice in it. The app's header and
  footer are no longer around the page.
- The move of `unreachable-fresh-read`: the spec is deleted whole, and no
  component changed. `web/src/lib/page/unreachable-fresh-read.component.ts` holds
  both tests on the harness of `pipeline-run-output-harness.ts`, which mounts
  the real page. The app's header and footer are no longer around the page.
- The move of `linked-pull-request-pipeline`: the spec is deleted whole, and no
  component changed.
  `web/src/lib/page/linked-pull-request-pipeline.component.ts` holds its tests
  with their bodies as they were, on the harness of
  `pipeline-run-output-harness.ts`, which now mounts the Issues page and reads
  `useInnerText`. Only the app's header and footer are no longer around the
  page, so the sideways-scroll and axe checks cover the page alone.
- The move of `rate-limit-actions`: the spec is deleted whole, and no
  component changed. `web/src/lib/page/rate-limit-actions.component.ts` holds its
  test on the harness of `pipeline-run-output-harness.ts`, which mounts the
  real page. The app's header and footer are no longer around the page.
- The move of `redundant-row-fields`: the spec is deleted whole, and no
  scenario stayed in e2e. `features/rows/redundant-row-fields.component.ts`
  runs its tests with their bodies as they were, on the same harness, which now
  takes a `toBeInViewport` ratio. The logo loads as an image, so the image proxy
  is answered at the browser rather than at `window.fetch`. The app's header and
  footer are no longer around the page.
- The move of `list-date-columns-root-font-size`: the spec is deleted whole.
  The tracks at a large root font need only a stand-in server, so all of its
  cases are in `web/src/lib/page/list-date-columns-root-font-size.component.ts`,
  which mounts the real page.
- The move of `filter-dropped-pick-notice`: the spec is deleted whole, and no
  component changed. `web/src/lib/page/filter-dropped-pick-notice.component.ts`
  holds both tests on the harness of `pipeline-run-output-harness.ts`, which
  mounts the real page, and writes the saved pick to `document.cookie`. The
  app's header and footer are no longer around the page, so axe covers the
  page alone.
- The move of `pull-request-status-area`: the spec is deleted whole, and no
  component changed. `web/src/lib/page/pull-request-status-area.component.ts`
  holds its tests with their bodies as they were, on the same harness, and finds
  a row by its title itself, since the harness has no `filter({ has })`. Only
  the app's header and footer are no longer around the page, so the axe check
  covers the page alone.
- The move of the rest of `settings-ignore-issues`: the two tests that reload
  the page are in
  `web/src/routes/(app)/settings/settings-ignore-issues.component.ts`, and the
  spec is deleted. A reload there mounts the page again, which reads the
  settings from the stand-in server as the reload did.
- The move of `dashboard-error-banner`: the spec is deleted whole, and no
  component changed. `web/src/lib/page/dashboard-error-banner.component.ts` holds
  its tests on the harness of `pipeline-run-output-harness.ts`, which mounts
  the real page over a read that fails, then answers. The app's header and
  footer are no longer around the page.
- The move of `segment-single-choice`: all of its tests are in
  `web/src/routes/(app)/segment-single-choice.component.ts`, which mounts the
  real pages inside the real layout, and the spec is deleted. Nothing stays in
  e2e. Its mocks now state every field the schema requires.
- The move of `main-branch-pill-layout`: the spec is deleted and its tests are
  in `web/src/routes/(app)/branches-row-look.component.ts`. The failing-glyph
  test now draws the row with no counts it names, where the spec looked for a
  row its list didn't hold. The app's header and footer are no longer around the
  page, so the overflow check covers the page alone.
- The move of `main-branches-forge-mark`: the spec is deleted and its four tests
  are in `web/src/routes/(app)/main-branches-forge-mark.component.ts`, which now
  loads the stylesheet. The app's header and footer are no longer around the
  page, so axe and the overflow check cover the page alone.
- The move of `main-branches-choices`: the spec is deleted and its eight tests
  are in `web/src/routes/(app)/branches-empty-pills.component.ts`, over a
  stand-in server that keeps the saved filters, so the reload test mounts the
  page again over them. The count test mounts the real layout for the header's
  count. The extra forge of the third-forge test is handed over as the held
  dashboard read, since `api/openapi.yaml` names only the two shipped forges.
  The other tests mount the page alone, so axe covers the page alone.
- The move of `settings-github-app`: the spec is deleted whole, and no
  component changed. `web/src/routes/(app)/settings-github-app.component.ts`
  holds its tests on the harness of `pipeline-run-output-harness.ts`, with the
  Settings page inside the real layout at the address's hash. A request the spec
  watched with `page.on` is read by a route that falls back to the one that
  answers.
- The move of `long-label-card`: the spec is deleted whole (7.533 seconds
  recorded in e2e). It only ever asked a mocked server, so its tests are
  `web/src/lib/page/dashboard-long-label-card.component.ts`, on the harness
  of `pipeline-run-output-harness.ts`, with what they share in
  `moved-spec-server.ts`. The app's header is no longer around the page.
- The move of `struck-reference-numbers` and `insights-webhooks-pending`:
  both specs are deleted whole. Release history is
  `changelog-struck-references.component.ts`, Main branches rows are
  `branches-struck-references.component.ts` and Insights' pending read is
  `insights-pending.component.ts`, which stands in for the layout's read.
- The move of the six Settings, Repositories list specs
  (`settings-repositories*.spec.ts` bar the offered filters): 92.7 seconds
  recorded in e2e. They only ever asked a mocked server, so they are
  `web/src/routes/(app)/settings/settings-repositories*.component.ts`, on the
  harness of `pipeline-run-output-harness.ts`, with what they share in
  `settings-repositories-harness.ts`. A reload mounts the page again over the
  stand-in server. The app's header is no longer around the page.
- The move of `polling-only`: the spec keeps one test, "Show only these
  narrows the list and the chip counts, not the header", because it reads the
  app header's running count and a component test has no layout. The other
  eight Settings tests are in `settings-repositories-polling.component.ts`
  and the Branches ones in `branches-polling-only.component.ts`.
- The move of `revoke-button-phone`: the spec is deleted whole. It is
  `revoke-button-phone.component.ts`, which mounts Settings and Account over
  mocked token and passkey lists, where the spec made them on the server.
- The move of `update-branch-request`: the spec is deleted whole (5.629
  seconds recorded in e2e). It only ever asked a mocked server, so its tests
  are `web/src/lib/page/dashboard-update-branch-request.component.ts`,
  on the harness of `pipeline-run-output-harness.ts`, with what they share
  in `moved-spec-server.ts`. The app's header is no longer around the page.
- The move of `conflict-not-confirmed-reason`: the spec is deleted whole
  (4.931 seconds recorded in e2e). It only ever asked a mocked server, so
  its tests are
  `web/src/lib/page/dashboard-conflict-not-confirmed-reason.component.ts`,
  on the harness of `pipeline-run-output-harness.ts`, with what they share
  in `moved-spec-server.ts`. The app's header is no longer around the page.
- The move of `conflict-row-warning-only`: the spec is deleted whole (15.929
  seconds recorded in e2e). It only ever asked a mocked server, so its
  tests are
  `web/src/lib/page/dashboard-conflict-row-warning-only.component.ts`, on
  the harness of `pipeline-run-output-harness.ts`, with what they share in
  `moved-spec-server.ts`. The app's header is no longer around the page.
- The move of `focusout-closers`: the spec is deleted whole (4.892 seconds
  recorded in e2e). It only ever asked a mocked server, so its tests are
  `web/src/lib/page/dashboard-focusout-closers.component.ts`, on the harness
  of `pipeline-run-output-harness.ts`, with what they share in
  `moved-spec-server.ts`. The app's header is no longer around the page.
- The move of `needs-you-list-event`: the spec is deleted. It only ever
  asked a mocked server and a stand-in stream, so its test is now part of
  `web/src/lib/needs-you-page.component.ts`. The app's header is no longer
  around the page.
- The move of `refresh-queue-focus`: the spec is deleted whole (4.653
  seconds recorded in e2e). It only ever asked a mocked server, so its
  tests are `web/src/lib/page/dashboard-refresh-queue-focus.component.ts`,
  on the harness of `pipeline-run-output-harness.ts`, with what they share
  in `moved-spec-server.ts`. The app's header is no longer around the page.
- The move of `stopped-blocked-reason`: the spec is deleted whole (11.468
  seconds recorded in e2e). It only ever asked a mocked server, so its
  tests are
  `web/src/lib/page/dashboard-stopped-blocked-reason.component.ts`, on the
  harness of `pipeline-run-output-harness.ts`, with what they share in
  `moved-spec-server.ts`. The app's header is no longer around the page.
- The move of `auto-merge-busy-retry`: the spec is deleted whole (3.421
  seconds recorded in e2e). It only ever asked a mocked server, so its tests
  are `web/src/lib/page/dashboard-auto-merge-busy-retry.component.ts`, on
  the harness of `pipeline-run-output-harness.ts`, with what they share in
  `moved-spec-server.ts`. The app's header is no longer around the page.
- The move of `filter-pill-count-contrast`: the spec is deleted whole (5.253
  seconds recorded in e2e). It only ever asked a mocked server, so its six
  cases are in
  `web/src/routes/(app)/branches-filter-pill-contrast.component.ts`, which
  mounts the real Main branches page. The app's header and footer are no longer
  around the page, so the colour-contrast scan covers the page alone.
- The move of `result-count`: the spec is deleted whole (7.661 seconds
  recorded in e2e). It only ever asked a mocked server, so its tests are
  `web/src/lib/page/dashboard-result-count.component.ts`, on the harness of
  `pipeline-run-output-harness.ts`, with what they share in
  `moved-spec-server.ts`. The app's header and navigation are no longer
  around the page, so the colour contrast run and the sideways scroll checks
  no longer take them in.
- The move of `pr-details-title-code`: the spec is deleted whole (6.614 seconds
  recorded in e2e). It only ever asked a mocked server, so its tests are
  `web/src/lib/dialogs/PullRequestDetailsDialog-title-code.component.ts`, which
  draws the dialog itself. Opening it from a row is no longer part of them.
- The move of two tests from `filter-held-pick-note` (part): the
  300-character value and where focus goes after a Clear are in
  `web/src/lib/features/filters/held-picks.component.ts`, on the note alone,
  so the width check no longer runs inside a whole page. The other seven
  tests stay in the spec. They read the saved copy back from the server, or
  run axe over the page.
- The move of `one-line-wait`: the spec is deleted whole (11.664 seconds
  recorded in e2e). It only asked a mocked server for the rows, so its tests
  are `web/src/lib/page/dashboard-one-line-wait.component.ts`, on the harness
  of `pipeline-run-output-harness.ts`, with what they share in
  `moved-spec-server.ts`. The app's header is no longer around the page, and
  the re-read after an Update branch is held open instead of reaching a real
  server.
- The move of `pagination-focus`: the spec is deleted whole (1.803 seconds
  recorded in e2e). It only ever asked a mocked server, so its two tests are
  in `web/src/lib/page/pagination.component.ts`, which mounts the real
  Dashboard. The app's header is no longer around the page.
- The move of `dependabot-ack`: the spec is deleted whole (7.396 seconds
  recorded in e2e). It only ever asked a mocked server, so its tests are
  `web/src/lib/page/dashboard-dependabot-ack.component.ts`, which mounts the
  real Bots page on the harness of `pipeline-run-output-harness.ts`. A reload
  there mounts the page again. The app's header is no longer around the page.
- The move of `label-filter-chips`: the spec is deleted whole (9.479 seconds
  recorded in e2e). It only ever asked a mocked server, so its ten tests are
  `web/src/lib/label-filter-chips.component.ts`, which mounts the real Pull
  requests page. The app's header and footer are no longer around the page, so
  the axe runs scan the page alone. The malformed colour its mock needs is now
  the one entry it has in `tests/mock-spec-component-baseline.json`.
- The move of `forge-mark-rows`: the spec is deleted whole (3.901 seconds
  recorded in e2e). It only ever asked a mocked server, so its tests are
  `web/src/lib/page/forge-mark-rows.component.ts`, which mounts the real
  pages on the harness of `pipeline-run-output-harness.ts`, the Audit log
  now among them. The app's header and footer are no longer around the page,
  so axe and the sideways scroll check cover the page alone.
- The move of `load-failure-copy`: the spec is deleted whole (8.577 seconds
  recorded in e2e). It only ever asked a mocked server, so its tests are
  `web/src/lib/dialogs/load-failure-copy.component.ts`, which draws the
  pipeline dialog and the pull request dialog itself. Opening either from a row,
  and the footer reading the app version, are no longer part of them. The test
  `the footer hands the app version to Copy` in
  `web/src/lib/shell/Footer.component.ts` covers the footer.
- The move of `armed-wait-reason`: the spec is deleted whole (4.019 seconds
  recorded in e2e). It only ever asked a mocked server, so its tests are
  `web/src/lib/page/armed-wait-reason.component.ts`, which mounts the real
  Pull requests page. The app's header and footer are no longer around it, so
  the axe runs and the sideways scroll check cover the page alone. Its mock
  now says what the API says, so it adds no baseline entry.

## Mocks match the spec

Moving more checks under the browser only helps while the mocks the remaining
specs use say what the API says. Every mocked `/api/` response is validated
against `api/openapi.yaml` as the spec runs (`tests/mock-spec/`, wired in by
`tests/validated-playwright.ts`), so the guarantee covers each mock a spec
exercises and needs no change to a spec. It is a wrapper on `page.route` and
`context.route`, not a static pass over the fixtures: specs build bodies inline
and from helpers, so only the call knows the final body. The mismatches found
when it was added sit in `tests/mock-spec-baseline.json`, per spec file and
per problem (operation, status, property and keyword), and the list can only
shrink: a new problem fails the test, and the CI `e2e` job fails on an entry a
spec no longer produces. `tests/mock-spec-guard.spec.ts` proves the check is on
in a real run.

What the check does not see, so a green run isn't read as more than it is:

- A mock no test reaches, and mocks fulfilled while a test is tearing down.
- A response whose status the spec documents without JSON content (a 204): any
  body passes. A media type the spec doesn't document as JSON is never checked.
- The `Content-Type` header of the mock is not compared with the spec's.
- Request bodies and query parameters are not checked, only responses.
- A 5xx, because a spec injects those as faults. Images and event streams too.
- `routeWebSocket`, `routeFromHAR`, the `request` fixture and a browser started
  with `chromium.launch` or `connectOverCDP` bypass the wrapper.
- A check that throws leaves its response unchecked; the test carries a
  `mock-spec-error` annotation and the run stays green.

The component tests run the same validator over what their `window.fetch`
mocks answer (`web/mock-spec-guard.ts`), with their own baseline,
`tests/mock-spec-component-baseline.json`.
