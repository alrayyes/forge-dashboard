## Context

See the proposal. Releases are continuous, so every pull request has to ship on
its own. Business rules already live behind the API
([ADR 0001](../../../docs/adr/0001-business-rules-live-behind-the-api.md)), and
forges already report capabilities as data (#3969, #3972, #4073).

## Goals

- A feature can be changed by reading its own folder, the data layer and the
  shared UI.
- Each pull request leaves the app releasable.

## Non-Goals

- A separate frontend repository or service.
- Faster CI.
- Redesigning screens.
- A file size limit.

## Decisions

### Order

1. The test-layer change (#5180), all of it.
2. Generated API types.
3. The data store, then components with their styles and tests, one area at a
   time.
4. The forge-agnostic contract, one fact at a time.
5. Settings, the details dialog and `filters.ts`.

### Types

`openapi-typescript` generates from `api/openapi.yaml`. The output is not
committed. The published SDK is not used: it lags the server by a release.
Version 7.13.0 declares a peer of TypeScript 5 while the repo pins 6.0.3. Tried
on 6.0.3, it generates from this contract and the output type-checks, so it
stays. The type check generates the file; the build does not need it, because
type imports are erased. A change to `api/` runs the web checks.

### Data store

- One handler takes both poll responses and stream messages and writes one
  store.
- The store is a class using `$state` and `$state.raw`. No state library.
- Polling stays, at the interval the server advises.
- The latest data, the shown data and row actions are kept apart. The page holds
  back updates while an action runs, a menu or dialog is open, updates are
  paused or the pointer rests on the list. That stays.
- The store covers what `initDashboard` loads. Branches, Insights and the
  navigation counts keep their own feeds.
- `initDashboard` goes by pieces, each a module that has no page in it.
  WebMCP registration is the first (`registerWebMCPTools`); the late drafts
  choice and the time zone redraw are next (`page-subscriptions.ts`), then the
  "/" key for the title search (`title-search-shortcut.ts`), then the document
  click and Escape handlers that close the Recreate menu and an armed confirm
  step (`dismiss-handlers.ts`), then the pause on an armed step's countdown
  while the pointer or focus is on it (`confirm-pause.ts`), then the loop the
  header's bulk actions share (`bulk-run.ts`). The name is gone
  when the last piece is out.

A store alone does not stop focus loss. Keyed row components, which come next,
update rows in place.

### Layers

```
web/src/routes  -->  web/src/lib/features/<name>  -->  web/src/lib/data
                                |                      web/src/lib/ui
                                +-------------------->
```

Imports only go downward. A feature has one entry file and does not import
another feature. `data` and `ui` import no feature and no route, `data` imports
nothing from `ui`, and `ui` takes no data from `data`; types are fine. Files not
yet moved are not covered, and a moved file may import them until they move.
Where a rule would force worse code, relax it and say why in its configuration.

### Import-rule tool

A [GritQL plugin](https://biomejs.dev/linter/plugins/) for Biome,
`scripts/biome/import-layers.grit`, which `biome check` runs over `web/src` with
no dependency beyond Biome. It first ran as ESLint with
[eslint-plugin-boundaries](https://www.jsboundaries.dev/docs/rules/dependencies/),
`svelte-eslint-parser` and the TypeScript resolver, at the cost of five
development dependencies and a second linter in the hooks and CI; the plugin
replaced it once it caught every violation the test holds. Each tool was tried
on this repo with deliberate violations:

- The plugin matches the AST nodes of a module source, a type-position
  `import('…')`, a dynamic `import()` and `require()`, in script blocks of
  `.svelte` and in `.ts`, through `#lib/` and relative paths, and tells
  `import type` from the rest. It reads a specifier as written, where ESLint
  resolved it, so a rule is a pattern over the folder names in the path. Biome
  doesn't parse the expressions in markup, so a test walks the tree for a
  dynamic import there.
- ESLint caught every one: both script blocks and markup of `.svelte`, type-only
  and `import()` forms
  ([dependency nodes](https://www.jsboundaries.dev/docs/setup/settings/)),
  through `#lib/` and relative paths. It costs five development dependencies and
  about half a second.
- dependency-cruiser needs one dependency, but it reads `.svelte` through the
  Svelte compiler's output
  ([source](https://github.com/sverweij/dependency-cruiser/blob/main/src/extract/transpile/svelte-wrap.mjs)),
  so a type-only import of a feature from a component went unseen.
- Biome 2.6.8's
  [`noRestrictedImports`](https://biomejs.dev/linter/rules/no-restricted-imports/)
  adds nothing, but it matches the specifier's text, not the file it names, has
  no way to allow only types, missed `import('…').Type`, and needs its
  [experimental Svelte support](https://biomejs.dev/internals/language-support/).

`import { type X }` counts as a value import, since the import itself can stay in
the output.

With the first feature came two more: a feature imports no other feature and no
route, and every file reaches a feature through its `index.ts` only. The second
one covers files that haven't moved, so the command lints all of `web/src`.

The layer rule doesn't see `import.meta.glob` or a root-relative specifier, and a
file loose in `lib/features` is in no feature. The plugin bans the first two and
`scripts/import-layers.test.ts` the third. The plugin's header lists what stays
unchecked.

### Styles

A style moves with the component that uses it. The global stylesheet keeps
colours, spacing, theme, fonts, element defaults and styles for rendered HTML.
A look shared by several features becomes a shared component. A class is deleted
only when no markup, DOM-building code or rendered HTML names it. Story
screenshots do not show the assembled page, so a style move compares page
screenshots taken before and after.

A moved rule keeps its specificity, written `:global(.name):where(*)`: Svelte
still scopes it, and a layout rule in the global stylesheet still beats it. It
does not keep its place in the cascade. Component CSS comes after `style.css`,
so a global rule of the same specificity that used to come later and win now
loses. Before a rule moves, check that no later rule of its specificity matches
the same element and sets the same property. The Repository cell's rules had
none.

### The details dialog

It splits into `features/details`: header, description, comments and image
viewer, one part to a pull request. The image viewer goes first, as it shares no
state with the rest. The dialog catches a plain click on an embedded image and
hands the link to the viewer, which owns its own `<dialog>`, the image it shows
and the focus it gives back on close; the dialog calls its `close` when it
closes itself, as the viewer must not outlive it. A modified click keeps the
link's own behaviour. The styles move with the markup.

The header goes second. Of the three parts left it has the least state: the
dialog works out the title, the state word, the byline and the reference text,
and the header only draws them, so it is a component of props and one `onClose`
callback. The filer's failed-avatar flag is bound back, as the dialog clears it
on every open. The merge glyph stays a snippet in the dialog, which hands it
over, as a test ties that markup to `MERGE_GLYPH`. The description and the
comments share the loaded details, the rendered HTML, the reaction pills and
the focus landing, so they come after.

The description and the comments go last, in one pull request, as the pills and
the markdown styles are theirs both. `DetailsSection` holds the heading and the
spacing, `DetailsMarkdown` the rendered text with its styles, and
`DetailsReactions` the pills. The dialog still owns the rendered HTML, the
reaction list on show (Escape dismisses it before closing) and the failed
avatars, and hands them down; the focus landing stays in the dialog, which only
passes the landed comment's id.

### Banners and forge health

They move into `features/forge-health`, one part to a pull request. The
toolbar's health goes first: the chips and the live region, whose text is now
derived from the forges the chips draw. Then the unreachable banner: the page
hands it the forges that are down, as a new list every second so that the age
counts, and whether to add the line about rows marked as earlier data. It stays
one element while its words change, so focus stays on Retry, and it has a fixed
place above the earlier-data notice. Then that notice: the page hands it the
forges the banner doesn't cover, also as a new list every second, and whether
the banner already carries the sentence. It is drawn anew only when it has
something else to say, as before. Then the rate limit banner: the page hands it
the alerts, as a new list every second so that the countdown counts. It too is
drawn anew only when what is spoken changes, so a count or the countdown moves in
place. Last, the error banner: the page hands it the words and what Retry does, as
a new object each time, so it is drawn anew and said again even for the same
words, and it has no Retry when the page gives nothing to retry. The banners'
places are fixed: unreachable forge, earlier data, rate limit, then the error
banner, nearest the list. The page flushes straight after it says any of these,
since the board measures in the same turn. The timer that lifts the locks at the
reset time stays with the page, whose row actions it unlocks.

### Rows

Pull request and issue rows move bottom up, into `features/rows`. The Main
branches page already draws its rows with a keyed `{#each}`. A finished part is a
component that the hand-built row mounts into itself, and the board unmounts it
once the row is gone. Each slice is one pull request:

1. Author, Created and Updated cells.
2. Repository cell.
3. Title cell: open button, label chips, release version and note.
4. Linked and closing issue pills, and the stack lines. Three pull requests:
   the stack lines first, which only rows draw. The details dialog's Related
   band shares the pills, so those go to `lib/ui`: the rows draw them with the
   `lib/ui` components first, then the band does and the hand-built pill code
   goes. A row's pills stay as drawn until the board draws the row again. The
   band's take each new draw's words, attributes and badge, but keep their tip
   text and listeners from the first draw.
5. CI pill, attribute chips, merge state and review pills. The details dialog
   draws some of these too, so what it shares goes to `lib/ui`.
   Several pull requests: the comment pill first, which only rows draw, then the
   merge state, which the dialog header draws too, and then the attribute chips,
   which the header and the Main branches page draw. The CI pill last: rows,
   the header, a closing pill's badge and the Main branches page draw it, and a
   new model replaces what is inside the pill, never the pill.
6. Status cell, wait chip slot and action bar. The actions stay imperative until
   their own area moves, and are put into the component's slot.
   Several pull requests: the cell and the bar first, then what is inside the
   status block, which the details dialog draws too, so it is in `lib/ui`.
7. The whole row as one component, notes included. The per-part mounts go.
   Three pull requests: the issue row first, which has no actions and nothing
   that is moved once drawn; then the pull request row's cells; then the nodes
   the board places in them.
8. The list as a keyed `{#each}`, stacks, group headings and pages included.
   Clearing the container and replacing single rows go, and with them the code
   that finds focus again afterwards.
   Several pull requests: first what the list holds, as data
   (`list-layout.ts`), which the board draws by hand. Next the page buttons
   (`ListPager.svelte`), which find their own focus. Then the group headings
   (`GroupHeading.svelte`), which the board still draws one at a time. Then the
   stacks (`StackGroup.svelte`), drawn the same way, with the board's rows put
   into them. Then the list component, the issue list first (`IssueList.svelte`),
   which has no actions, stacks or moved nodes. The pull request list is last
   (`PullList.svelte`). After it the lists keep the focus themselves, and the
   board's code that finds focus again shrinks to what the board builds by
   hand.

A keyed list keeps a row's element across a draw, and so the focus in what stays
in it. The board draws it from code that is not Svelte's and reads the rows in
the same turn, so a later draw calls `flushSync()` once for the whole list, and
reports a fault from elsewhere on the page instead of letting it stop the board
(#5265). A row that joins or leaves a stack changes lists, and is drawn anew.

A row the keyed list moves keeps its element, but moving it takes the focus off
what is in it. So each list notes the focus before a draw and, where the draw
dropped it to the body, gives it back: to the same element, or in a row drawn
anew to the one with its id, the link going where it went, or the row itself
(`keep-focus.ts`). The pull request row's controls are built by the board anew on
every draw, so the board still finds focus on one of them again
(`keepFocusAcross`), by its words or the slot it fills, and falls back to the
row's title button. That goes when the row actions become components (task
3.2).

`placeNotes` moves nodes between the title cell, the status cell, the row and a
band under it, as the width changes. The row component draws them (the stack
block, the attribute chip cluster, the status area and the band), and
`place-notes.ts` moves the same nodes. It takes hold of them as the row is
filled. None is where Svelte finds the start or end of what to take down: each is
inside an element that stays, or alone in its own block. Before a kept row is
drawn again, every moved node goes back where it was drawn and everything the
board put into the row comes out, so Svelte updates the row as it left it. A cell
the nodes move into keeps the slots they are placed against, and has no `{#each}`
as the only content of an element they go into, since Svelte can empty such an
element whole.

Row actions follow, one control per pull request. A control the row draws is
said by the board as plain values and a request to make. The queue button is the
first; the details dialog's footer draws it too, as it does Merge and Close
(below), from the same offer. It
keeps `data-focus-slot`, marked as its own so a draw doesn't take it off,
because the Cancel it swaps with is still built by the board, which finds the
focus across that swap. The Renovate rebase request and its cancel are the
second, one component in the action bar or the status block's fix slot. Where
the two trade places in one slot, the element and the focus on it stay. Across
slots the board still finds the focus, by `data-focus-slot`. Update branch is
the third, last in the bar or in the fix slot. The request no longer writes into
the button it came from: whoever drew that button marks it pending. Close is the
fourth, first in the bar where the server makes it the row's one control. Its
confirm step is still built by the board, which focuses it when the press
swaps the two. Merge is the fifth, first in the bar where it is the row's one
control or is locked with none. It draws its own confirm step, with Cancel and
the countdown, and takes the focus from the press that arms it. The board still
says when the step ends, and finds the focus again when it is cancelled. The
details dialog's footer draws the same component from the same offer
(`footer-buttons.ts`), in a node it places. It does the same for Close and the
queue button. A locked Close in the footer carries a `note`, as Merge does, so
its reason is printed beside it where a hover bubble would be clipped.
The Dependabot control is the sixth, in the Renovate control's place: the
rebase button, the toggle and the menu that holds recreate, and the confirm step
that stands in for them all once recreate is armed. The board still decides
which command can be asked for and which menu is open, and finds the focus on
the confirm, the toggle and the menu's item by id. The details dialog's footer
draws the same component (`footer-buttons.ts`), but lists Rebase and Recreate as
two buttons, so each is a `single` offer with no menu to open, from the same
decision. A locked one prints its reason, and the confirm step is the row's own.

### Forge-agnostic

Outside connection settings and setup, no code decides behaviour or wording from
a forge's name; the API sends the fact. A fact the server doesn't know is sent
and shown as unknown, never as "no". The tables in `forges.ts` move to API data.
No generic form described by the backend.

Prose that names the products stays: the privacy and disclaimer pages, the
project link in the footer and the tool descriptions for agents. The check looks for forge identifiers and product names in code, strings and
markup, and lists these exceptions and the connection and
setup folders.

### Filters

Delete `migratePill`, `migrateCiStatus`, `migrateQuickPill` and
`migrateBareAuthors`, with `takeAuthorOverflow`, `takeMigratedStatus` and
`takeMigratedAuthor`. Keep guards against bad data, including
`dropUnknownClosing`. Old keys are currently carried along when read, so reading must drop them rather than save them back. The same goes for an old
bare author login under the current `author` key, which is otherwise held aside
and saved again. This is a behaviour change
and gets its own pull request, separate from splitting the file.

`filters.ts` is split by job, one pull request per job, each moving its code
and leaving the old tests unchanged. The title rule (`title-rule.ts`, the
Issues page's regex guard) goes first, since it needs nothing else in the file.
The stable-row order and diff (`data/stable-rows.ts`) go next. They sit in
`data/` rather than the feature folder because the row holds and the rows
feature use them too, and the layer rules keep those out of a feature.
The row's filter fields (`data/filterable-item.ts`) and what the quick filters,
the auto-merge and refs choices and the Blocked chip read from them
(`data/row-matching.ts`) follow, for the same reason: the row chips and the row
actions use them. The pill groups and their labels (`pill-groups.ts`) and the
state's shape (`shared-filter-state.ts`) go into `features/filters`, since only
the filter bar and the persistence still in `filters.ts` read them. The repo
helpers (`data/repo-ref.ts`) go to `data/`, since the dashboard store and the
rows feature read them. What a set of filters lets through (`matching.ts`) and
the choices the bar offers (`offers.ts`) follow into `features/filters`. What
was left in `filters.ts` was the cookie, the server copy and the picks held
aside: they share the old-format migrations, `savedCopy` and the module state
(the known revision, the page counter, the held picks), so they move as one unit
(`persistence.ts`), byte for byte, migrations included. Task 5.1 then deleted
the migrations. `dropRetiredKeys` drops the old `pr.status` and `pr.quick` on
read, and `withoutBareLogins` drops a bare author login, so none is saved back.
The held-pick note for an author with no forge went with them. `filters.ts`
re-exports what moved, so callers and tests keep their imports. It is now nothing but
re-exports: task 5.1 or a follow-up decides when it goes.

### Filter bar

It moves into `features/filters`, one part to a pull request. The note under the
bar for saved picks the page doesn't offer goes first (`HeldPicks.svelte`): the
page hands it the picks still held, and it keeps a line as long as its pick is
held, so a screen reader hears only what changed. Its Clear buttons find the
focus again themselves: the next Clear, or the note. The Insights page draws it
with the same component. The Auto-merge choice (`AutoMergeSegment.svelte`) is
next, then the title search (`TitleSearch.svelte`): the box, its slash hint, its
clear button and its list of titles, drawn as markup only while the page still
fills and wires them. The phone's chips for what is filtered follow
(`ActiveFilters.svelte`, with `active-filters.ts` for what each says and
clears): the page hands them over only when what they show changes, so a refresh
doesn't replace one under a finger, and a chip that stays keeps its element and
the focus. The bar's other controls follow, one part at a time;
they are still the page's.

The bulk actions (task 3.2) started the same way, with `BulkButtons.svelte` and
`BulkDialogs.svelte` drawn as markup the page wired by id. Update all's
confirm was the first to be a component of its own (`UpdateAllDialog.svelte`):
the page hands it the rows on offer and gets back the ones listed and the ones
unticked. Rebase all's (`RebaseAllDialog.svelte`) and Rerun's
(`RerunAllDialog.svelte`) followed: the page hands them the sorted rows, and
tells Rerun's which of its three faces to show. Each takes its styles with it,
and those two share a frame (`ConfirmDialog.svelte`). The forge badge the lists
share with the rows is in `lib/ui`.
Last, the header buttons and the runs left the page: `createBulkActions` holds
the rows, the plans, the rerun checks and each run, and `BulkButtons.svelte`
draws what it is told and answers a press. The page passes the rows' state and
each row's own action. The dialogs' status lines are still written by id.

### Hiding a pull request

Part of the row actions area, but it has its own markup and state, so it is its
own feature, `features/hidden-pulls`: `HiddenToggle.svelte` in the board's
header, `HiddenPanel.svelte` for the status line and the list, and one
`HiddenPulls` state they both draw. A change is flushed at once, since a
successful hide focuses the Undo in the same turn. A new message and a newly read
list are drawn anew, as the hand-built ones were. The footer's Hide buttons stay
with the page, which knows when a forge's rows are read-only.

### Moves

Two pull requests per area, as #5180 sets out: move the code with its old tests
unchanged, then move the tests down.

The declarations in `Dashboard.svelte` that used no state of the page or of
`initDashboard` moved in one pass: the wire and row state types to `data`, the
DOM helpers to `ui/dom.ts`, and the rest to `features/actions`, `details`,
`filters`, `pipeline`, `queue` and `rows`. The maps and objects that change stay
in the page.

### Collisions

- Open pull requests touching `Dashboard.svelte` merge before the first
  extraction.
- Settings waits for #5069, which removes fields from it, and which is gated on
  a manual test.
- Refactor tickets go first. A serious bug (a wrong or repeated action, lost
  data, an unusable page) jumps the queue. Other bugs and features in the area
  being moved wait. Backend and CI work carries on. The hold starts with the
  first extraction.

## Risks

- A big refactor next to continuous releases -> small pull requests, one area
  each, behaviour unchanged.
- The import rule or forge check produces false alarms -> relax with a stated
  reason.
