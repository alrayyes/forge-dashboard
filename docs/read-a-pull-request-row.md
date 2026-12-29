# Read a pull request row

Each row shows its check results without a hover.

## Checks

A row's left edge repeats its state in colour.

A Failing pill's cross sits in a turning arc until the run ends, as does a
Queued pill's hourglass once a check has passed. Reduced motion stops both.

Under the CI pill (beside it on a phone) a row shows a glyph and a number for
each state that has checks, most urgent first: failed, running, waiting, passed
and skipped. Waiting covers queued jobs and checks nothing has reported yet.
Held, cancelled, unknown and not started checks have no count; the pill says those.

The counts don't name checks. Click them, or the pill, to open the pipeline
dialog. By keyboard, use the pill. A screen
reader hears "Checks: 3 failed, 8 passed". Main branches and bot rows draw them
too.

## Open the row

Click anywhere on a row to open its pop-up. The title is the button. The CI pill,
the labels and the row's own buttons stay clickable. See [Open a pull request
pop-up](open-a-pull-request-pop-up.md).

## Who and when

One narrow cell holds who the row is from and when. The avatar and name sit on
top, with one dated line below.

- The line says "updated 6m ago" while the list is sorted by Last activity or
  Repository, and "opened 3 days ago" when it's sorted by Created.
- Past 30 days it shows the date instead.
- Hover the line, or Tab to it, for both exact times. Escape hides the tip. Touch
  tips close by themselves after a few seconds.
- A bot account such as `dependabot[bot]` shows its name and a small "bot" tag.
- The narrow layout, below the phone card, drops the cell, avatar included.
  Up to 1024px wide, rows also put the repository above the title.

The avatar and name are one link to the author's page on the forge, in a new
tab. A deleted account ("ghost") shows the name without a link. Clicking the
link never opens the pop-up. The Issues and Bots lists work the same way.

## Avatars

This server fetches the forge's HTTPS avatar, so your browser never contacts the
forge. On Forgejo it works only for an image on the
same host and scheme as the saved instance, or on Gravatar or Libravatar. Any
other host, a missing image or one that can't load shows the author's initial
on a neutral circle. A screen reader hears the name once.

A locked Merge, Update branch, Rerun failed, Close pull request or bot rebase
button has an info button beside it. Tap it, or press Enter or Space, to read
why. Escape closes it.

## On a phone

The row's buttons, Merge when offered, are the card's last tier, after a
divider, each 44 pixels tall. A greyed Merge stays there, explained by the
**Draft** label or a note above it. A confirmed conflict shows its warning and
a **Resolve** link to the forge instead. An **Update branch**
button is 44 pixels tall too (30 pixels on a desktop).
