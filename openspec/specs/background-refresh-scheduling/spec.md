# background-refresh-scheduling Specification

## Purpose

Governs how and when the background refresh loop polls a forge, so that steady-state API usage stays modest now that webhook-triggered refreshes carry most of the real-time update burden.

## Requirements

### Requirement: The background poll defaults to a reconciliation-appropriate interval

The system SHALL default the background refresh interval to no less than 15 minutes, while still honoring an explicit `REFRESH_INTERVAL` override to a shorter or longer value.

#### Scenario: Default interval is reconciliation-appropriate

- **WHEN** the server starts with no `REFRESH_INTERVAL` set
- **THEN** the background refresh loop's interval is at least 15 minutes

#### Scenario: An explicit override still applies

- **WHEN** `REFRESH_INTERVAL` is set to a specific value
- **THEN** the background refresh loop uses that value instead of the default

### Requirement: The first refresh starts when the process does

The system SHALL start the background refresh as the process starts, from the credentials saved in Settings, without waiting for a session or a request. It SHALL start nothing when no credentials are saved or they cannot be read, and a sign-in SHALL NOT rebuild a refresh that is already running. `/readyz` SHALL NOT wait for this refresh.

#### Scenario: A restart refreshes before anyone asks

- **WHEN** the server starts with credentials saved in Settings
- **THEN** the first refresh begins without any request

#### Scenario: Nothing saved starts nothing

- **WHEN** the server starts with no credentials saved
- **THEN** no refresh starts until settings are saved

#### Scenario: Readiness stays independent of the forges

- **WHEN** the boot refresh is still running against a slow forge
- **THEN** `/readyz` answers ready

### Requirement: A start catches up from the saved board

The system SHALL save what the change probe saw of each repository with that repository's saved rows. On the first scheduled refresh after a start it SHALL skip a repository the probe finds unmoved only when the saved board was read no more than an hour ago, the repository no more than three hours ago, by the same credential, its webhook is confirmed, and its saved pull request and main-branch CI have nothing left to finish. It SHALL NOT save the answer for a repository that was not read whole. A forge with no change probe SHALL be read in full.

#### Scenario: Nothing changed while the server was down

- **WHEN** the server restarts and no saved repository moved
- **THEN** the first refresh reads no repository's pull requests or issues

#### Scenario: One repository changed

- **WHEN** one repository was pushed to while the server was down
- **THEN** the first refresh reads that repository only

#### Scenario: CI was unfinished at shutdown

- **WHEN** a saved repository has running or failed CI
- **THEN** the first refresh reads that repository

#### Scenario: The saved board is old or missing

- **WHEN** the saved board is more than an hour old, or there is none
- **THEN** the first refresh reads every repository

### Requirement: A webhook-triggered refresh is unaffected by the background poll's interval

The system SHALL continue to trigger an immediate refresh on a verified webhook delivery regardless of how long remains until the next scheduled background poll.

#### Scenario: Webhook refresh still fires immediately

- **WHEN** a signature-verified webhook delivery arrives
- **THEN** an immediate refresh happens for the instance's dashboard, independent of the background poll's own schedule

### Requirement: A critically low rate-limit budget delays the next scheduled poll

The system SHALL delay the next scheduled background refresh, rather than firing it immediately, when the most recently observed rate-limit budget for that forge was critically low.

#### Scenario: Low remaining budget postpones the next poll

- **WHEN** the most recent refresh reported a critically low remaining rate-limit budget for a forge
- **THEN** the next scheduled poll for that forge is delayed rather than firing at its normal interval

#### Scenario: Delay never exceeds the budget's own reset time

- **WHEN** a poll is delayed due to a low remaining budget
- **THEN** the delay never extends meaningfully past that budget's own reported reset time

### Requirement: A forge held for its budget is read again soon after the reset

The system SHALL schedule the next background refresh for about 30 seconds after the reset when a forge is held for a spent budget or its reserve and that comes before the refresh would otherwise run. The early refresh SHALL obey the same idle rest and reserve hold as any other scheduled refresh.

#### Scenario: A reset sooner than the interval

- **WHEN** a forge is held and its budget resets sooner than the refresh interval
- **THEN** a background refresh runs about 30 seconds after the reset

#### Scenario: A refused forge recovers

- **WHEN** a forge whose last read was refused for its rate limit is read successfully after the reset
- **THEN** it is reachable and carries no error kind

#### Scenario: The new window is at the reserve

- **WHEN** the early refresh comes due and the forge's new window is known to be at the reserve
- **THEN** the forge is not called

#### Scenario: Nobody is using the dashboard

- **WHEN** the reset passes while the dashboard is idle and no automation is pending
- **THEN** no refresh runs

#### Scenario: Another forge is not slowed

- **WHEN** an early refresh is scheduled for one forge
- **THEN** a forge that is not limited is read no less often than before
