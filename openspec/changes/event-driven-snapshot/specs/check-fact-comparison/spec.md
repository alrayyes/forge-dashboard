# Spec Delta

## Purpose

How check events are held as facts, compared with later reads, and shown once
the record proves them reliable.

## ADDED Requirements

### Requirement: A check delivery becomes a forge-neutral check fact

A forge's adapter SHALL turn a check delivery into a fact keyed by commit,
source (app or workflow), check name, the event that started the run, and run.
The fact SHALL carry the attempt and how far the check got, and SHALL NOT carry
a payload shape or an event name. A field the delivery does not say SHALL stay
empty. A body that cannot carry a whole fact SHALL give none.

For now only GitHub `check_run` and `status` deliveries are translated into
facts. A `check_run` delivery does not carry the starting event, so it is filled in from a
`workflow_run` delivery of the same repository and run, whichever of the two
arrives first. It stays empty while no such delivery has been seen. What
started a run is bounded by age and count like the facts.
A check that belongs to no run, such as another app's, is told apart from its
rerun by the forge's id for the check, and a rerun with a greater id replaces
the earlier one.
A commit status belongs to no run either. Each post of one has its own id, and
the greater id replaces the earlier post. A status fact SHALL be compared only
with a status a read lists, never with a check run of the same name.

#### Scenario: Commit status

- **WHEN** a signed delivery reports a commit status
- **THEN** the fact names the commit, the status's context and how far it got

#### Scenario: Workflow job

- **WHEN** a signed delivery reports a job of a workflow run
- **THEN** the fact names the commit, the check, the run and its attempt, and
  its status and conclusion

#### Scenario: Run delivery after its checks

- **WHEN** a delivery about a workflow run names what started it after the
  run's check facts arrived
- **THEN** those facts carry the starting event, as if it had arrived first

#### Scenario: Body too thin

- **WHEN** a delivery names no check, no commit or a state it does not know
- **THEN** no fact is made and the delivery is fetched as before

### Requirement: Facts are the same whatever the order or number of deliveries

For one key, a later attempt SHALL replace an earlier one, and within an attempt
the state SHALL only move forward. Delivering the same fact again SHALL change
nothing. The facts held after any order of deliveries, repeats included, SHALL
equal those after one in-order delivery. Facts SHALL be bounded by age and
count.

#### Scenario: Out of order

- **WHEN** a later state arrives before an earlier one
- **THEN** the later state stays

### Requirement: Facts are compared with later reads

Facts a day old SHALL NOT be compared. A read of the checks of a pull request SHALL be compared with the facts held for
its head commit that arrived before the read began. A disagreement SHALL be
recorded with the field and the kind of fact. Only a difference in the same run
attempt SHALL count as a disagreement of the same version; others SHALL be told
apart. A fact that is behind the read SHALL NOT count. A read with an unknown or
empty status SHALL be skipped. A read or a fact that finished with no conclusion SHALL be skipped for
the conclusion: it says nothing to compare. Conclusions SHALL be compared as
words, so one both name, such as `neutral` or `action_required`, SHALL NOT be
a disagreement. What a read returns, and
every row and message, SHALL be unchanged by the facts, except as the
requirement on trusted facts below allows. A read that says the same status word
as the fact it is compared with, and for a finished check the same conclusion,
both given, SHALL be counted as an agreement, per forge and kind. A fact SHALL
be counted at most once however many reads meet it; a fact that moves on is a
new one.

#### Scenario: Fact ahead of the read

- **WHEN** a fact says a check completed and a read that began later says it is
  in progress
- **THEN** a disagreement on `status` is recorded and the read is returned as it
  was

### Requirement: A kind of check fact is trusted only on recorded evidence

A forge's check facts SHALL be trusted once at least twenty comparisons of them
with later reads have agreed and none that described the same run attempt has
differed, counting over the life of the connection. A difference between other
attempts SHALL NOT count against them. Until then, and after any such
difference, they SHALL be untrusted. The record is saved, so a restart
keeps it, and another connection starts from zero. No other kind of fact is
trusted by this rule. No comparisons had been recorded when this was written, so
no kind started trusted. Commit status facts SHALL NOT count either way: their
disagreements are recorded, but they are no evidence about check runs.

#### Scenario: Enough agreement

- **WHEN** twenty reads have agreed with a forge's check facts and none has
  differed
- **THEN** that forge's check facts are trusted

#### Scenario: One disagreement

- **WHEN** a read describes the same run attempt differently from a fact
- **THEN** that forge's check facts are untrusted, restarts included, until the
  connection or the comparison rule changes

### Requirement: A trusted check fact marks the rows it makes doubtful

When a trusted check fact reaches a stored pull request by its head commit, the
row SHALL say it is being rechecked, and the checks, CI state and merge state it
shows SHALL stay as read and SHALL NOT be guessed from the fact. The pull
request SHALL be fetched, by itself and not with its repository. A main branch
row whose tip the fact names SHALL say the same, keep its status and counts as
read, and have its branch fetched. Only a read of that row ends its mark. A pass that skipped the
repository did not read its rows and SHALL NOT end a mark. The mark SHALL
end when a read that began after the fact arrived replaces the row, and after
five minutes after the first fact at the latest, however many further facts
arrive. A further fact SHALL renew which read answers it. An older read landing later SHALL NOT end it. An
untrusted fact, an unknown event and a fact that reaches no row SHALL behave as
they did before this requirement.

#### Scenario: Trusted fact reaches a row

- **WHEN** a trusted check fact names the head commit of a stored pull request
- **THEN** the row says it is being rechecked and the pull request is fetched

#### Scenario: Trusted fact reaches a main branch

- **WHEN** a trusted check fact names the tip of a repository's main branch row
- **THEN** the row says it is being rechecked, its status and counts stay as
  read, and the branch is fetched

#### Scenario: Untrusted fact

- **WHEN** an untrusted check fact names that commit
- **THEN** no row is marked and the delivery is handled as before

#### Scenario: Older read lands

- **WHEN** a read that began before the fact arrived replaces the row
- **THEN** the row still says it is being rechecked

#### Scenario: Newer read lands

- **WHEN** a read that began after the fact arrived replaces the row
- **THEN** the mark is gone

### Requirement: A Forgejo run delivery marks rows only once proven

Forgejo sends no delivery per check, only one when a whole run ends. Each SHALL
be compared with a later read of that run and counted as a comparison of that
forge's check facts, under the same trust rule. Once trusted, a run delivery
SHALL mark the rows at its commit as a trusted check fact does. It SHALL set
nothing else on a row, and SHALL NOT change what is fetched. A run delivery of a
forge that sends check deliveries SHALL mark nothing.

#### Scenario: Proven run delivery

- **WHEN** Forgejo's check facts are trusted and a run delivery names the head
  commit of a stored pull request
- **THEN** the row says it is being rechecked and shows what it showed before,
  until a read replaces it

#### Scenario: Proven run delivery for a main branch

- **WHEN** Forgejo's check facts are trusted and a run delivery names the tip of
  a repository's main branch row
- **THEN** the row says it is being rechecked and keeps its status and counts,
  until a read replaces it

#### Scenario: Unproven run delivery

- **WHEN** the record holds nineteen agreements or any difference
- **THEN** no row is marked and the repository is fetched as before
