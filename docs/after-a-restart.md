# After a restart

A restarted server starts from the snapshot its last run saved, so the board
shows those rows at once. This page covers what you see until the first live
read finishes.

## Saved rows, then fresh ones

The saved rows show with their forge reading **Starting up** and a stale time,
until a fetch from that forge answers in time. A fetch that fails, or three
passes in a row with no answer, shows the forge as unreachable. Saved Forgejo
rows come back only for the instance and credential they were read with, so
after either changes, Forgejo's rows wait for the first read.

While the server restarts, a banner says **Restarting. Back in a moment.** Once
it's back, the banner reads **Starting up. Back in a moment.** and stays until
the first reads of the forges are done. A banner for an unreachable forge
waits for that, since those first reads are what's in progress.

## With nothing saved

On a first install or a new database, the first snapshot is empty. Until the
first refresh ends, Pull requests, Releases, Bots, Issues and Branches show
placeholder rows and one polite line naming their subject, such as "Loading
your pull requests…". Insights and Settings' Repositories say "Loading your
insights…" and "Loading your repositories…" to a screen reader only.

- The navigation shows a dash where a count would be.
- After about ten seconds the line says the first refresh can take a while.
- The placeholder doesn't animate under reduced motion.
- The page asks again every 2 seconds, so rows appear soon after the refresh
  ends, not 30 seconds later.
- A warm server that answers in 200 ms shows none of this. A failed first
  request drops the placeholders.

An unreachable forge still shows in the forge health banner.

## A new version

The page asks the server for its status when the stream drops, when a read
fails, when the tab becomes visible and every minute while it's visible. When
the release differs from the one your page loaded with, a prompt reads "A new
version is available: 1.2.2 becomes 1.2.3." with a **Reload** button, and a
**What changed** list when both releases are known. An unknown or `dev` build
isn't named.

The page never reloads by itself, so an open dialog or an unsaved Settings
change stays as it is.
