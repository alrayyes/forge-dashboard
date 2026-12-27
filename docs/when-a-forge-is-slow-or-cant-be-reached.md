# When a forge is slow or can't be reached

The [live control](read-the-live-control.md) tells you which forge has the
problem. This page says what the board does meanwhile and when it recovers.

## Slow to answer

The schedule waits three minutes for a forge. A refresh you ask for waits one
minute: **Refresh now**, a sign-in, and the catch-up when you open the board
after nobody was looking. After that minute you get the board back, and the
read keeps going for the rest of the three. Its rows appear when it answers,
with no second refresh.

Until then the forge reads **Slow to answer** and keeps the rows it had. It
isn't asked again meanwhile, and none of this counts against the forge,
however often you press **Refresh now**.

A forge that was never read before shows no rows yet. That isn't read as
"nothing open". The pages keep their loading placeholders, your saved
auto-update choices are kept, and the forge's controls stay off until it
answers.

## Starting up and unreachable

A forge still starting up after a restart stays **Starting up**, and one being
read again after a settings change reads **Reading again**. One that was
unreachable stays unreachable, with its error shown and its controls off,
until a read succeeds.

A forge that has just answered wins over the restart wording. If the server
restarted a moment ago and a forge failed its full refresh but was read within
the last minute, the banner says its last full refresh failed, not that it's
starting up.

## Queued actions wait

An action queued for a slow or unreachable forge stays queued and is tried
again, for up to an hour after it first came due. Rows kept from an earlier
read never decide a queued action. The buttons on those rows still work for
you, and you can see how old the rows are.

The same holds for rows kept from a repository or GitHub App installation that
couldn't be read.

## When the full refresh fails but webhooks land

A failed full refresh keeps every repository's rows and marks each as last
read at the time of the last good refresh. A webhook still refreshes the one
repository it names, and that repository's mark clears.

The forge stays marked unreachable while any repository holds only carried-over
rows. Once webhooks have refreshed every repository, it reads as reachable
again and its error is gone. If a forge answered within a minute of the
snapshot, the details say "The last full refresh of GitHub failed" with the
time of the last complete read, not that it's unreachable.

## What to try

- Press **Retry** in the status details.
- For **Sign-in expired**, press **Sign in**. Retry would fail the same way.
- For **Token rejected** or **Wrong URL**, fix the connection in Settings. See
  [Fix a missing token permission](fix-a-missing-token-permission.md) for
  permissions.
- Press **Copy error details** to share the forge's facts. Addresses, host
  names, tokens and email addresses are replaced before anything is copied.
