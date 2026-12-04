# Spec Delta

## Purpose

How check events are held as facts and compared with later reads before any of
them is shown.

## ADDED Requirements

### Requirement: A check delivery becomes a forge-neutral check fact

A forge's adapter SHALL turn a check delivery into a fact keyed by commit,
source (app or workflow), check name, the event that started the run, and run.
The fact SHALL carry the attempt and how far the check got, and SHALL NOT carry
a payload shape or an event name. A field the delivery does not say SHALL stay
empty. A body that cannot carry a whole fact SHALL give none.

For now only GitHub `check_run` deliveries are translated, and the starting
event of every GitHub fact is empty, because that delivery does not carry it.
A check that belongs to no run, such as another app's, is told apart from its
rerun by the forge's id for the check, and a rerun with a greater id replaces
the earlier one.

#### Scenario: Workflow job

- **WHEN** a signed delivery reports a job of a workflow run
- **THEN** the fact names the commit, the check, the run and its attempt, and
  its status and conclusion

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

### Requirement: Facts are compared with later reads and not shown

Facts a day old SHALL NOT be compared. A read of the checks of a pull request SHALL be compared with the facts held for
its head commit that arrived before the read began. A disagreement SHALL be
recorded with the field and the kind of fact. Only a difference in the same run
attempt SHALL count as a disagreement of the same version; others SHALL be told
apart. A fact that is behind the read SHALL NOT count. What a read returns, and
every row and message, SHALL be unchanged by the facts.

#### Scenario: Fact ahead of the read

- **WHEN** a fact says a check completed and a read that began later says it is
  in progress
- **THEN** a disagreement on `status` is recorded and the read is returned as it
  was
