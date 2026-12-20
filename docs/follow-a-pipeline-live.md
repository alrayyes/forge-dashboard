# Follow a pipeline live

The pipeline panel and your rows' CI pills follow the live stream, so you rarely
need **Refresh now**.

## The pipeline panel

The panel is one dialog on the pull request, bot and Main branches pages. While
it's open, a check's pill changes where it stands, in the order the panel
already shows. The server sends the job list when the panel opens and again for
each change, and nothing while nothing changes. A finished pipeline isn't read
again. A rerun starts a new attempt and sends the list once more. The panel
never polls the forge.

- A change to any check is announced politely once: "Checks updated: test is
  now Passed." or "Checks updated: 2 checks changed."
- If the stream is down, the panel says so and offers **Retry**. If the browser
  can't hold a stream open, the panel reads the list once and again on Retry.
- With updates paused, it says "Live updates are paused. These checks may be
  out of date." Turning updates on draws the held list.
- A redraw keeps keyboard focus on the same check, or moves it to the close
  button if that check is gone.

The panel reads a `neutral` conclusion as passed, `stale` and
`startup_failure` as failed, and a word it doesn't know as unknown.

## Why a queued job waits

A queued Forgejo job says why it hasn't started: "Waiting on earlier jobs." or
"Queued for a runner." A blocked job in a run that has failed never starts, so
it reads "Not started yet." and isn't counted as waiting. A failed run reads as
Failed without a spinner. A rerun's queued jobs wait again.

## Rows that are watched

On Pull requests, the page also watches the rows you can see, so their CI
pills follow the live jobs without a dialog open. The stream takes eight
watched subjects, and the panel keeps the eighth, so at most seven rows are
watched. Before the page knows which rows are in view, it watches the first
seven. Scrolling, filtering or paging changes which.

If the refresh says passed while the job list says running, a row's pill reads
Passed until a newer list or open dialog.

The Main branches page does the same, and the Issues page watches the pull
requests its rows draw a pill for. Releases and Bots watch nothing, so their
pills read the refresh. A row that isn't watched keeps the pill from the last
refresh. If the stream drops, a watched row reads the refresh instead, so it
never shows a pill the stream can't vouch for. The quick filters and the
auto-merge status always read the refresh.

## The rechecking cue

While the server is re-reading a pull request's checks, its CI pill keeps its
word, count and fill, draws a dashed track and a small refresh mark, and its
accessible name adds "The checks are being read again." The cue never says the
checks passed or failed, and it goes without a reload.
