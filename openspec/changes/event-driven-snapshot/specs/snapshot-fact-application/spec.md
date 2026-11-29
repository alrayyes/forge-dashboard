# Spec Delta

## Purpose

How data from refreshes and facts changes the snapshot: what is replaced, what
is kept, what is removed and for how long.

## ADDED Requirements

### Requirement: A refresh changes the snapshot through the one apply path

The system SHALL change the snapshot with what a refresh read only through one
apply path, for full, repository-scoped and late-finishing reads alike. Moving
refreshes onto it SHALL NOT change what the resulting snapshot holds.

#### Scenario: Complete read

- **WHEN** a read of a scope succeeds completely
- **THEN** the stored rows of that scope are replaced and rows the read no
  longer lists are removed, as before the apply path existed

#### Scenario: Read that overtakes another

- **WHEN** a full read finishes after a repository-scoped read that started
  later
- **THEN** the later-started read's rows for that repository are kept

#### Scenario: Older scoped read

- **WHEN** a repository-scoped read finishes after a full read of its forge that
  started later and read that repository
- **THEN** the scoped read changes nothing

### Requirement: A read removes only inside what it read completely

A failed, partial or skipped read SHALL NOT remove anything it did not read.
Rows kept that way SHALL keep or gain the marks that say they are old, as they
do today.

#### Scenario: One list of a repository fails

- **WHEN** a read gets a repository's issues but not its pull requests
- **THEN** the stored pull requests of that repository stay, the issues are
  replaced and the repository is marked stale

#### Scenario: Forge read fails

- **WHEN** a forge cannot be read
- **THEN** all its stored rows stay and say how old they are

#### Scenario: Repository skipped

- **WHEN** a read skips a repository as unchanged, or holds back for lack of
  budget
- **THEN** nothing stored for what it did not read is removed

### Requirement: A fact reaches every stored row its keys name

A fact SHALL name a repository and, as the change needs, a number, a branch or a
commit. Apply SHALL find every stored row those keys reach, following the
design's table "One event can change several rows".

#### Scenario: Commit

- **WHEN** a fact names a commit
- **THEN** every pull request with that head commit is reached, and the main
  branch row if the commit is its tip

#### Scenario: Branch

- **WHEN** a fact names a branch
- **THEN** its main branch row is reached, and every pull request with it as
  base or head

#### Scenario: Number

- **WHEN** a fact names a pull request or issue number
- **THEN** that row is reached, with the rows the design's table links to it

#### Scenario: No row matches

- **WHEN** a fact's keys reach no stored row
- **THEN** no row is created from it

### Requirement: A removed item stays removed within a bound

A merged or closed pull request or issue SHALL be removed with what is stored
about it. A read SHALL NOT bring it back until a complete read of its scope
stops listing it or the settle window passes, and a reopen SHALL lift the hold.

#### Scenario: Read still lists a merged pull request

- **WHEN** a read lists a pull request that was removed inside the settle window
- **THEN** the pull request stays off the snapshot

#### Scenario: Read no longer lists it

- **WHEN** a complete read of the scope no longer lists the item and no read of
  it is still behind
- **THEN** the held removal is dropped

#### Scenario: Window passes

- **WHEN** the settle window has passed
- **THEN** the held removal is dropped

### Requirement: What is held for later is bounded

A fact held because it reaches no row yet SHALL be dropped once a complete read
of its repository that started after it arrived does not name its commit, and
after one day at the latest. A repository no longer tracked SHALL take its rows
and held facts with it.

#### Scenario: Later read does not name the commit

- **WHEN** a complete read that started after a held check arrived does not name
  its commit
- **THEN** the held check is dropped

#### Scenario: A day passes

- **WHEN** a held fact is one day old
- **THEN** it is dropped

#### Scenario: Repository untracked

- **WHEN** a repository stops being tracked
- **THEN** nothing stored or held for it remains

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
