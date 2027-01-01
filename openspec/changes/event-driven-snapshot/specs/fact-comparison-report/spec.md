# Spec Delta

## Purpose

How the owner reads what the comparisons of webhook facts with later reads have
found, to decide what to show from deliveries.

## ADDED Requirements

### Requirement: The comparisons are reported per forge and kind

The signed-in owner SHALL be able to read, over HTTP and through an MCP tool
that returns the same body, how many comparisons of each forge's facts of each
kind agreed and how many differed, and how often each field differed. The
counts SHALL be those of the connections in use, and the report SHALL say when
the oldest of them began. A restart, and a settings save that leaves a
connection as it was, SHALL NOT clear them.

#### Scenario: Agreed and differed

- **WHEN** reads have agreed with some of a kind's facts and differed from
  others
- **THEN** the kind reports both numbers and each field that differed

#### Scenario: Server restarted

- **WHEN** the server restarts after comparisons were made
- **THEN** the same counts are reported and trust is as it was

#### Scenario: Connection replaced

- **WHEN** a forge's connection is replaced or removed
- **THEN** no count made with the old one is reported or trusted

#### Scenario: Comparison rule changed

- **WHEN** a release changes how a kind is compared
- **THEN** the counts of that kind start from zero

#### Scenario: Settings saved

- **WHEN** the owner saves settings after comparisons were made
- **THEN** they are still reported

### Requirement: Each comparison is counted as its own tier counts it

A comment compared with an
issue SHALL be counted apart from one compared with a pull request. A check
fact SHALL be counted as agreeing once however many reads meet it, and only a
difference in the same run attempt SHALL count as differing. A subset kept only
to decide trust SHALL NOT be reported as a kind of its own. The report SHALL
NOT change what is trusted.

#### Scenario: Comment on an issue

- **WHEN** a read agrees with a comment on an issue
- **THEN** it is counted as an issue comment, not as a pull request's

### Requirement: A push reports the records its trust rests on

The push row of a forge SHALL also state how many pushes compared with a pull
request's head, and how many compared with a pull request's base commit, agreed
and differed. Each SHALL be left out until one such comparison was made. Neither
SHALL be a kind of its own.

#### Scenario: Pushes compared with pull requests

- **WHEN** pushes have been compared with pull request heads and base commits
- **THEN** the push row states both counts beside its own

### Requirement: A kind never compared is absent

A forge and kind with no comparison SHALL be left out of the report. It SHALL
NOT be listed as agreeing.

#### Scenario: Nothing compared yet

- **WHEN** the server has compared nothing
- **THEN** the report lists no kind

### Requirement: Only the owner reads it, from memory

The report SHALL be refused without a session or API token. An instance has one
user, so every comparison is that user's own. Answering SHALL read memory only:
it SHALL NOT call a forge, nor start a refresh.

#### Scenario: Signed out

- **WHEN** a request carries no session or token
- **THEN** it is refused
