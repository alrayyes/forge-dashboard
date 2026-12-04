# Spec Delta

## Purpose

What a webhook delivery of each event does, and what happens to one nothing
declares.

## ADDED Requirements

### Requirement: Every subscribed event has a declared handling

Each forge's adapter SHALL declare a handling for every event the dashboard
subscribes to, the app's events included: translated into facts, refetched, or
ignored. A translated or refetched handling SHALL name the kinds of row it can
move. An ignored one SHALL reach none and SHALL give a reason. The continuous
integration pipeline SHALL fail when a subscribed event has no handling.

#### Scenario: New subscription without a handling

- **WHEN** a change subscribes to an event and declares no handling for it
- **THEN** the pipeline fails

#### Scenario: Ignored without a reason

- **WHEN** a handling is declared ignored and gives no reason
- **THEN** the pipeline fails

### Requirement: Undeclared deliveries fetch as before

A delivery of an event, or of an action, that nothing declares SHALL be fetched
as a delivery whose body was not read: nothing its body appears to say may skip
or narrow that fetch. A change to the list of repositories that the adapter read
from it SHALL be kept. A delivery of the `installation` event with an unknown
action SHALL change no installation and fetch nothing, as it did before.

#### Scenario: Unknown action of a known event

- **WHEN** a delivery names a declared event with an action nothing declares
- **THEN** the repository it names is fetched in full

#### Scenario: Unknown event

- **WHEN** a delivery names an event nothing declares, with a body that does not
  change the list of repositories
- **THEN** the repository it names, or everything when it names none, is fetched
  in full, even where its body is shaped like one that is skipped or filtered

### Requirement: Undeclared deliveries are counted and logged

Each undeclared delivery SHALL be counted by forge, event and action. Each
different one SHALL be logged the first time, and again each time its count
reaches a power of ten, with the count. The number of different ones told apart
and the length of their names SHALL be bounded, further ones being counted and
logged together for each forge.

#### Scenario: Repeated delivery

- **WHEN** the same undeclared delivery arrives a second time
- **THEN** it is counted and not logged

#### Scenario: Frequent delivery

- **WHEN** the same undeclared delivery arrives for the tenth time
- **THEN** it is logged again with its count

### Requirement: Only adapters read deliveries

Only a forge's adapter SHALL read the event name and payload of a delivery. The
HTTP layer and the core SHALL act on the forge-neutral delivery the adapter
returns.

#### Scenario: A delivery arrives

- **WHEN** a signed delivery is received
- **THEN** the forge's adapter reads it before anything acts on it

### Requirement: Facts fetch the rows they reach

A delivery whose facts all reach rows the board holds, and that the source can
read alone, SHALL fetch those rows and nothing else, after the same debounce,
minimum interval and budget hold as a repository refetch. A delivery whose
facts can't be tied to such rows SHALL refetch the repository. A targeted fetch
that fails SHALL remove nothing and SHALL be followed by the repository
refetch.

#### Scenario: A review on one pull request

- **WHEN** a review is submitted on a pull request on the board
- **THEN** only that pull request is fetched

#### Scenario: An event that can't be tied to a row

- **WHEN** a delivery is about an issue, or a pull request not on the board
- **THEN** the repository is refetched

#### Scenario: A targeted fetch fails

- **WHEN** the fetch of one pull request fails
- **THEN** its row stays as it was and the repository is refetched
