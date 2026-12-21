# forge-error-display Specification

## Purpose

Classifies why a forge is unreachable into a small, coarse set of
actionable categories, and shows a friendly reason with the raw
technical detail available on demand, instead of a raw error string as
the primary text.

## Requirements

### Requirement: An unreachable forge shows a friendly, actionable reason

The system SHALL classify a forge-health error into one of a small set of
kinds (unreachable, unauthorized, not found, rate limited, unknown), and
show a friendly, kind-specific headline as the primary visible text
instead of the raw error string.

#### Scenario: A transient outage

- **WHEN** a forge cannot be reached at all (connection failure, timeout)
- **THEN** the dashboard shows a headline explaining the forge is
  temporarily unreachable and mentions the refresh button as a way to
  retry immediately

#### Scenario: A bad or revoked token

- **WHEN** a forge rejects a request as unauthorized or forbidden
- **THEN** the dashboard shows a headline directing the user to
  reconnect the account in Settings

#### Scenario: A wrong instance URL

- **WHEN** a forge request resolves to a not-found response
- **THEN** the dashboard shows a headline directing the user to check
  the instance URL in Settings

#### Scenario: Rate limit exhaustion

- **WHEN** a forge reports its rate limit is exhausted
- **THEN** the dashboard shows a headline stating the rate limit was
  exceeded

#### Scenario: A spent budget has no banner of its own

- **WHEN** a forge's request budget is spent or running low
- **THEN** no rate limit banner is drawn; the live status names the
  condition, and its details say when the budget resets, why the forge
  limits requests, and what still works

#### Scenario: The status stays in view while the list scrolls

- **WHEN** a list card is scrolled
- **THEN** only the card header stays at the top of the screen, and it
  is released on a screen 480px tall or less and while the stacked bulk
  buttons make it tall, so enlarged text still reflows

#### Scenario: An unrecognized failure

- **WHEN** a forge error doesn't match any of the above kinds
- **THEN** the dashboard shows a generic headline naming the forge,
  rather than guessing at a specific cause

### Requirement: The raw technical error stays available on demand

The system SHALL keep the original, raw error message available behind a
disclosure the user can open, rather than discarding it or showing it as
the primary text.

#### Scenario: Opening the details

- **WHEN** a user opens the details disclosure on an unreachable forge
- **THEN** the raw technical error message is shown, exactly as the
  system would have shown it before this change

#### Scenario: Details stay closed by default

- **WHEN** the dashboard first renders an unreachable forge
- **THEN** the disclosure is collapsed and the raw error text is not
  visible until the user opens it

### Requirement: Classification degrades safely when the signal is ambiguous

The system SHALL fall back to the unknown kind rather than reporting an
incorrect specific kind when the underlying signal doesn't clearly match
one of the other kinds.

#### Scenario: An unrecognized status code or error shape

- **WHEN** a forge client's error doesn't carry a status code or signal
  the system recognizes
- **THEN** the error is classified as unknown rather than guessed at

### Requirement: A start-up gap is not drawn as an outage

The system SHALL mark a forge `starting`, with no error kind, while the rows
shown for it are the ones a previous run saved and no fetch from the forge has
answered in time since the app started, until `ForgeFailureThreshold` (3) passes
in a row have gone unanswered. While a forge is `starting` the dashboard SHALL
say the app is starting up and show when the data is from, and SHALL NOT draw an
unreachable chip, headline or banner for that forge. The first refresh that
reaches the forge replaces the mark with its real reachability.

#### Scenario: Opening the page right after a restart

- **WHEN** the page loads before the first refresh has finished and the
  forges carry the saved rows
- **THEN** each forge chip says it is starting up, a line says "Starting up,
  showing data from" the saved time, and no forge is called unreachable

#### Scenario: A first fetch that hangs

- **WHEN** the first fetch passes its deadline, or a pass is skipped because
  it is still running, and fewer than `ForgeFailureThreshold` passes in a row
  have gone unanswered
- **THEN** the forge stays `starting`, with no error kind, and is not called
  unreachable

#### Scenario: A first fetch that keeps going unanswered

- **WHEN** `ForgeFailureThreshold` passes in a row have gone unanswered,
  counting deadline and skipped passes together
- **THEN** the forge is no longer `starting`, its health carries the
  `unreachable` error kind and no cause, the saved rows stay, and the
  live status details say it is unreachable

#### Scenario: A good read after the outage

- **WHEN** a later fetch answers in time
- **THEN** the health carries no error and no cause, and the live control reads
  "Live"

#### Scenario: A forge that is really down at start-up

- **WHEN** the first refresh reports a forge as failing
- **THEN** the live status details say it is unreachable, as for any outage, and no chip is
  drawn for that forge unless it is also rate limited

#### Scenario: The first refresh finishes

- **WHEN** the first refresh answers for a forge
- **THEN** the starting notice and the forge's "starting up" chip clear, and
  its real reachability shows

#### Scenario: Saved main-branch rows after a restart

- **WHEN** the Main branches page shows rows saved by the last run for a
  forge that is starting
- **THEN** a notice says the app is starting up and the rows are the saved
  ones, and the "forge can't be read" notice is not shown for them

### Requirement: A slow forge's held rows say how old they are

While a forge's cause is `slow`, its health SHALL carry `rowsReadAt` and SHALL
NOT carry `staleSince` because of that cause. `rowsReadAt` is the time of the
last full read that answered, including one that could not read some
repositories, or, where webhook refreshes made every repository current after a
failed full refresh or a restart, the time of the last of those. Single rows MAY
be older or newer than it. The pages with forge health chips SHALL show "Slow
to answer, showing data from" that age. A forge with no such cause SHALL have
neither the field nor the line.

#### Scenario: A held pass

- **WHEN** a pass misses its deadline, or is skipped, and the rows are held
- **THEN** the health carries `rowsReadAt` and a line reads "Slow to answer,
  showing data from" that age, with no row action locked because of it

#### Scenario: A good read after a held pass

- **WHEN** a later pass answers in time
- **THEN** the health carries no `rowsReadAt` and the line is gone

### Requirement: A stale forge says how much of it is old

While a forge's health carries `staleSince`, it SHALL also carry
`staleRepoCount`, how many of its repositories still show an earlier answer,
and `freshestReadAt`, whichever is newer of `staleSince` and the last read of a whole
repository since. A forge without `staleSince` SHALL have neither, and so SHALL
a forge whose last answer held no repositories: the two are both present or both
absent. A `freshestReadAt` later than `staleSince` SHALL NOT be read as current
data unless `staleRepoCount` is below the repository count. Neither SHALL carry
error text.

#### Scenario: Webhooks refresh some repositories while full reads fail

- **WHEN** a forge's full read fails and a webhook refresh then reads one of its
  three repositories
- **THEN** its health carries `staleRepoCount` 2 and a `freshestReadAt` after
  `staleSince`

#### Scenario: A forge that last answered with no repositories fails

- **WHEN** a forge whose last good read held no repositories fails its next read
- **THEN** its health carries `staleSince` and neither `staleRepoCount` nor
  `freshestReadAt`

#### Scenario: A scoped read lands before a full failure

- **WHEN** a webhook refresh reads one of three repositories and the next full
  read fails
- **THEN** `staleRepoCount` is 3 and `freshestReadAt` is not before
  `staleSince`, and no repository is current

#### Scenario: Every repository is current again

- **WHEN** the last old repository is read
- **THEN** `staleSince`, `staleRepoCount` and `freshestReadAt` are all gone

### Requirement: A person's refresh leaves a slow read running

A refresh a person asked for, including the catch-up when the board is opened
after an idle spell, SHALL stop waiting for a forge at the user deadline and
SHALL NOT cancel its read before the scheduled deadline. While that read runs,
the forge SHALL keep the rows it had, not be asked again, and have no pass
counted as missed, and SHALL be reachable with cause `slow`. A forge that was
unreachable or `starting` before the read began is the exception: it SHALL stay
as it was, with its actions off, until a read succeeds. A queued action on it
SHALL be held meanwhile, for up to an hour after it first came due.
The outcome SHALL be applied when it arrives. A forge never read before has no
rows and no `rowsReadAt` meanwhile, and its missing rows SHALL NOT be treated as
closed or gone: no saved choice is forgotten, no queued action is skipped and
its actions stay off.

#### Scenario: An unreachable forge is read again

- **WHEN** an unreachable forge's next read is still running at the user deadline
- **THEN** it stays unreachable with its error, and a queued action stays queued
  for up to an hour after it first came due

#### Scenario: An unreachable forge's next read fails too

- **WHEN** that read fails, or is silent past the scheduled deadline
- **THEN** the forge stays unreachable, with no failures held back as slow

#### Scenario: A queued action while the first read is slow

- **WHEN** a queued action is due and its forge has never been read
- **THEN** the action stays queued and is tried again, for up to an hour after
  it first came due

#### Scenario: An answer between the two deadlines

- **WHEN** a forge answers after the user deadline and within the scheduled one
- **THEN** its rows appear without another refresh and the cause goes

#### Scenario: Silence past the scheduled deadline

- **WHEN** a forge has not answered by the scheduled deadline
- **THEN** the read is cancelled and counts as a missed pass, shown as any other
  miss is

### Requirement: A queued action is not decided from a slow forge's held rows

A queued action that is due on a forge whose cause is `slow` SHALL NOT be run,
skipped or failed from the rows the forge is holding. It SHALL stay queued and
be tried again, and fail only under the same give-up time as a forge that does
not answer. The read made for a due action SHALL wait for a forge until the
scheduled deadline, unless a person is waiting on the same read. Row actions a
person uses on a slow forge SHALL stay as they are.

#### Scenario: Due while the read is running or was missed

- **WHEN** a queued action is due and its forge's read is still running, or was
  missed
- **THEN** the action stays queued and is tried again

#### Scenario: The forge answers within the retry window

- **WHEN** a later try gets an answer from the forge
- **THEN** the action is decided from the new rows

#### Scenario: No read succeeds in time

- **WHEN** no read has succeeded and the give-up time has passed
- **THEN** the action fails, saying the forge did not answer

### Requirement: A queued action is not decided from rows kept over a failed read

A due queued action SHALL NOT be run, skipped or failed from rows the latest
read did not return: those of a forge whose failed or missed read is held back,
those of a repository whose pull requests could not be read, and those of a
failed GitHub App installation. It SHALL stay queued and be tried again, and
fail under the same give-up time as a forge that does not answer, saying why. A
repository the snapshot does not list while an installation has failed SHALL be
treated as not read. A failure to read only issues or the default branch SHALL
NOT hold the action. Row actions a person uses SHALL stay as they are.

#### Scenario: Due while a server error is held back

- **WHEN** a queued action is due and its forge's server error is not shown yet
- **THEN** the action stays queued and is tried again

#### Scenario: Due on a repository that was not read

- **WHEN** a queued action is due and its repository's pull requests, or its
  installation, could not be read
- **THEN** the action stays queued and is tried again

#### Scenario: No fresh read in time

- **WHEN** the repository still cannot be read once the give-up time has passed
- **THEN** the action fails, saying the repository couldn't be read

### Requirement: Main branches announces a slow or starting forge

The Main branches page, which draws no forge chip, SHALL state in a polite live
region, naming the forge, that a forge is slow to answer or starting up when
that forge's health gains that `cause`. It SHALL NOT state it again while the
cause is unchanged, and SHALL say nothing while no forge has a cause.

#### Scenario: A forge turns slow

- **WHEN** a later read gives a forge `cause: "slow"` or `cause: "starting"`
- **THEN** the live region says once that the named forge is slow to answer or
  starting up

#### Scenario: The same state on the next read

- **WHEN** later reads carry the same cause
- **THEN** the live region is not rewritten

#### Scenario: A first load with no cause

- **WHEN** the page loads and no forge has a cause
- **THEN** the live region stays empty
