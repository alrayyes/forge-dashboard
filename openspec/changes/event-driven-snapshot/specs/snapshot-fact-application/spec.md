# Spec Delta

## Purpose

How data from refreshes and facts changes the snapshot: what is replaced, what
is kept, what is removed and for how long.

## ADDED Requirements

### Requirement: Reads change the snapshot through the one apply path

The system SHALL change the snapshot with what was read from a forge only
through one apply path: full, repository-scoped and late-finishing reads, and
the CI poll's batched reads of single pull requests. Moving reads onto it SHALL
NOT change what the resulting snapshot holds.

#### Scenario: Complete read

- **WHEN** a read of a scope succeeds completely
- **THEN** the stored rows of that scope are replaced and rows the read no
  longer lists are removed

Each read is ordered by when it began. It SHALL NOT overwrite what a read that
began after it wrote. A repository a full read listed only in part is the
exception: older reads of it still apply, except to the pull requests a poll
answered for.

#### Scenario: Read that overtakes another

- **WHEN** a full read finishes after a repository-scoped read that started
  later
- **THEN** the later-started read's rows for that repository are kept

#### Scenario: Older scoped read

- **WHEN** a repository-scoped read finishes after a full read of its forge that
  started later and read that repository
- **THEN** the scoped read changes nothing

#### Scenario: Poll of single pull requests

- **WHEN** the CI poll answers for some pull requests of a repository
- **THEN** each answered one is replaced and each closed one leaves, and the
  repository's other pull requests, issues and main branch stay

#### Scenario: Poll older than another read

- **WHEN** a full or repository-scoped read of that repository that began after
  the poll has already been applied
- **THEN** the poll changes nothing there

#### Scenario: Poll older than another poll

- **WHEN** a poll that began later has answered for a pull request
- **THEN** the older poll changes nothing about that pull request

#### Scenario: Poll during an older repository-scoped read

- **WHEN** a poll that began after a repository-scoped read began is applied
  before that read lands
- **THEN** each pull request the poll answered for stays as the poll left it,
  open or gone, and everything else the scoped read read applies
- **AND** a full read that began before the poll and lands later leaves those
  answers too

#### Scenario: Repository a full read could not list

- **WHEN** a full read could not list a repository after a poll answered there
- **THEN** an older poll or scoped read landing before the forge's next full
  read still changes nothing about the pull requests that poll answered for

#### Scenario: Poll during an older full read

- **WHEN** a poll that began after a full read began is applied before that
  read finishes
- **THEN** each pull request the poll answered for stays as the poll left it,
  open or gone, and everything else the full read read in that repository
  applies

### Requirement: A read removes only inside what it read completely

A failed, partial or skipped read SHALL NOT remove anything it did not read.
After a full read, kept rows SHALL be marked as
old for a repository whose list failed, and for a forge that could not be read
or was held back for budget, except after the forge's own server error or a
missed pass while fewer than three have happened in a row. A
repository-scoped read that fails to list either pull requests or issues SHALL
change nothing.

#### Scenario: One list of a repository fails in a full read

- **WHEN** a full read gets a repository's issues but not its pull requests
- **THEN** the stored pull requests of that repository stay, the issues are
  replaced and the repository is marked stale

#### Scenario: One list fails in a scoped read

- **WHEN** a repository-scoped read fails to list either pull requests or issues
- **THEN** nothing changes

#### Scenario: Forge read fails

- **WHEN** a forge cannot be read, other than in the case below
- **THEN** all its stored rows stay and say how old they are

#### Scenario: Short server error or missed pass

- **WHEN** a forge answers with its own server error, or misses a pass, fewer
  than three times in a row after a good read
- **THEN** its rows stay unmarked, and after a missed pass the forge says it is
  slow and when the rows were read

#### Scenario: Repository skipped

- **WHEN** a read skips a repository as unchanged, or holds back for lack of
  budget
- **THEN** nothing stored for what it did not read is removed

### Requirement: A fact reaches every stored row its keys name

A fact SHALL name a repository and, as the change needs, a number, a branch or a
commit. Apply SHALL find every stored row the change reaches through those keys,
as the scenarios below list. A stored commit identifier cut to seven characters
SHALL still match.

#### Scenario: Check or status of a commit

- **WHEN** a fact reports a check or status for a commit
- **THEN** every pull request with that head commit is reached, and the main
  branch row if the commit is its tip

#### Scenario: Push to a branch

- **WHEN** a fact reports a push to a branch
- **THEN** every pull request with it as base is reached, and every pull request
  with it as head whose head is in that repository
- **AND** the main branch row is reached only if the branch is the default
  branch

#### Scenario: Pull request changed

- **WHEN** a fact reports a change to a pull request
- **THEN** its row, its stack neighbours and its issue links are reached

#### Scenario: Pull request merged

- **WHEN** a fact reports a merge
- **THEN** the pull request, the base's main branch row, other pull requests on
  that base, retargeted children and the issues it closes are reached

#### Scenario: Review or thread

- **WHEN** a fact reports a review or a review thread
- **THEN** that pull request's review state, counts and mergeability are reached

#### Scenario: Comment

- **WHEN** a fact reports a comment
- **THEN** the issue or pull request the fact names is reached

#### Scenario: Issue changed

- **WHEN** a fact reports a change to an issue
- **THEN** the issue row is reached, and every pull request that closes,
  mentions or references it

#### Scenario: Release or advisory alert

- **WHEN** a fact reports a release or an advisory alert
- **THEN** the repository's main branch row is reached

#### Scenario: Branch rule

- **WHEN** a fact reports a change to a branch rule
- **THEN** the pull requests on a matching base are reached

#### Scenario: Repository

- **WHEN** a fact reports a change to a repository itself
- **THEN** every row of that repository is reached

### Requirement: A fact does not invent rows or values

A fact that reaches no stored row SHALL NOT create one. Apply SHALL hold a check
for an unknown commit and report any other unknown item as needing a fetch.
Mergeability, being behind and overall CI state SHALL NOT be set from a fact
that does not carry complete data for them; apply SHALL report them as needing a
fetch.

#### Scenario: No row matches

- **WHEN** a fact's keys reach no stored row
- **THEN** no row is created, and the check is held or the item is reported for
  fetching

#### Scenario: Derived value in doubt

- **WHEN** a fact may have changed whether a pull request can merge
- **THEN** the stored value is not set from the fact and is reported for
  fetching

### Requirement: A removed item stays removed within a bound

A merged or closed pull request or issue SHALL be removed with what is stored
about it. A read SHALL NOT bring it back until a read that began after the
removal and listed its repository's items of that kind stops listing it, or the
settle window passes, and a reopen SHALL lift the hold. A read that did not list
the repository's items of that kind, or that began before the removal, SHALL NOT
drop the hold inside the window. A read left behind that began before the
removal SHALL NOT bring the item back even after the window, and the hold SHALL
be kept past the window only while such a read of its forge is still behind.

#### Scenario: Read still lists a merged pull request

- **WHEN** a read lists a pull request that was removed inside the settle window
- **THEN** the pull request stays off the snapshot

#### Scenario: Read did not cover it

- **WHEN** a failed, partial or skipped read, or a poll of single pull requests,
  does not list a removed pull request
- **THEN** the hold stays

#### Scenario: Read begun before the removal

- **WHEN** a read that began before the removal lands without listing the item,
  inside the settle window
- **THEN** the hold stays

#### Scenario: Read no longer lists it

- **WHEN** a read that began after the removal and listed the repository's items
  no longer lists the item and no read of its forge is still behind
- **THEN** the held removal is dropped

#### Scenario: Read left behind no longer lists it

- **WHEN** a read left behind that began after the removal is applied, listed
  the repository's items and no longer lists the item, and no other read of its
  forge is still behind
- **THEN** the held removal is dropped, whether or not a newer pass has begun
  since

#### Scenario: Another read is still behind

- **WHEN** a read that began after the removal lands inside the settle window
  without listing the item while another read of its forge is still behind
- **THEN** the hold stays

#### Scenario: Window passes

- **WHEN** a read that began after the removal lands after the settle window has
  passed, whether or not a read of its forge is still behind
- **THEN** it may list the item again

#### Scenario: Read begun before the removal lands after the window

- **WHEN** a read that began before the removal was left behind and lands after
  the settle window has passed, still listing the item
- **THEN** the item stays off the snapshot

#### Scenario: Nothing begun before the removal is left

- **WHEN** a read lands after the settle window has passed and no read of its
  forge that began before the removal is still behind
- **THEN** the held removal is dropped

### Requirement: A proven archive takes its repository off

A fact that archives a listed repository SHALL, once the record proves archives
reliable for its forge, take that repository's rows off the snapshot and start
no fetch. A read begun before the delivery SHALL NOT bring them back; a later
one that still lists the repository decides once the settle window has passed.
An unarchive SHALL end the hold. Until proven, the fact SHALL change no row and
the delivery SHALL fetch what it fetched before.

#### Scenario: Proven archive

- **WHEN** a proven archive of a listed repository arrives
- **THEN** its rows leave the snapshot and nothing is fetched

#### Scenario: Not yet proven

- **WHEN** an archive arrives and its forge's archives are not proven
- **THEN** the rows stay and a full refresh starts

### Requirement: What is held for later is bounded

A fact held because it reaches no row yet SHALL be dropped once a complete read
of its repository that started after it arrived does not name its commit, and
after one day at the latest. When a repository is no longer tracked, none of its
rows and no held fact of it SHALL remain.

#### Scenario: Later read does not name the commit

- **WHEN** a complete read that started after a held check arrived does not name
  its commit
- **THEN** the held check is dropped

#### Scenario: A day passes

- **WHEN** a held fact is one day old
- **THEN** it is dropped

#### Scenario: Repository untracked

- **WHEN** a repository stops being tracked
- **THEN** none of its rows and no held fact of it remains, while the user's
  choices for it are kept

### Requirement: A saved snapshot of another shape is not read

The system SHALL discard a saved snapshot whose shape version differs from the
running one, and fetch the data again. A change to the saved shape SHALL change
the version.

#### Scenario: Older shape at start

- **WHEN** the server starts and the saved snapshot has an older shape
- **THEN** the saved rows are discarded and refetched

### Requirement: Applying does no input or output

Apply SHALL take stored state and a fact or a read, and return what changed and
what needs fetching. It SHALL NOT call a forge, a store or a clock; the time it
needs SHALL be given to it as a value.

#### Scenario: Tested with plain values

- **WHEN** apply is tested
- **THEN** the tests need only plain values, with no fake forge, store or clock

### Requirement: A ruleset states only the up-to-date requirement it adds

A ruleset fact SHALL state that a branch must be up to date only when the
ruleset is active, asks for strict status checks, excludes no branch and names
that branch outright or as the default branch. It SHALL NOT state that a branch
need not be. Ruleset comparisons SHALL be counted apart from protection rules.
A later delivery of a rule or ruleset that no longer states a requirement SHALL
take back the statement no read has compared yet.

#### Scenario: Ruleset deleted before a read

- **WHEN** a ruleset that required an up to date branch is deleted before a read
  compared it
- **THEN** nothing is counted for it

### Requirement: A proven release, advisory or rule fact marks what it reaches doubtful

A release, removed release, advisory or branch rule fact that states the tag,
severity or requirement a read is compared with SHALL, once the record proves
its kind reliable for its forge, mark the rows it reaches as being rechecked
and have them fetched: the repository's main branch row for a release or an
advisory, the pull requests on the rule's base for a rule. It SHALL NOT set
any other value of those rows, except that a published release which is the one
kept for its repository, and not in doubt, SHALL be shown on the main branch
row from the delivery, and those rows SHALL NOT be fetched for it. A kind not proven SHALL be shown nowhere, and
the delivery SHALL fetch what it fetched before. A fact that states nothing
compared, such as a draft, a closed alert or a wildcard rule, SHALL mark
nothing. A kind is proven on twenty agreeing comparisons and none that differed.

#### Scenario: Proven release

- **WHEN** a proven published release arrives, the one kept for its repository
  and not in doubt
- **THEN** the main branch row shows it as the latest release and nothing is
  fetched for it

#### Scenario: Not yet proven

- **WHEN** an advisory fact arrives and its kind is not proven
- **THEN** no row is marked and the main branch is fetched as before

### Requirement: A proven reopened thread is shown

A review thread opened again SHALL, once the record proves that forge's
reopened threads reliable, mark its pull request as being rechecked and have it
fetched, and SHALL give a row that counts no open thread a count of one. It
SHALL NOT raise a count already above zero. The count SHALL hold against a read
begun before the delivery, until a thread of that pull request is resolved. A
row whose forge reports no thread count SHALL get none.

#### Scenario: Proven reopened thread

- **WHEN** a proven reopened thread arrives for a pull request that counts no
  open thread
- **THEN** its row counts one, is marked as being rechecked and is fetched

#### Scenario: Not yet proven

- **WHEN** a reopened thread arrives and reopened threads are not proven
- **THEN** no count is set and the pull request is fetched as before
