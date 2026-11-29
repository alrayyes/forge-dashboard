## REMOVED Requirements

### Requirement: A webhook-triggered refresh is unaffected by the background poll's interval

**Reason**: It promises an immediate refresh, which the webhook debounce, the
per-repository minimum interval and the budget reserve no longer give.

**Migration**: Replaced by "A webhook delivery refreshes independently of the
background poll".

## ADDED Requirements

### Requirement: A webhook delivery refreshes independently of the background poll

The system SHALL schedule a refresh for a verified webhook delivery regardless
of how long remains until the next scheduled background poll. A refresh of one
repository MAY wait for the webhook debounce, the minimum interval between that
repository's refreshes, or the forge budget. A delivery that names no repository
SHALL start a full refresh at once.

#### Scenario: Webhook refresh does not wait for the poll

- **WHEN** a signature-verified delivery names a repository
- **THEN** that repository is refreshed after the debounce and its limits,
  independent of the background poll's schedule

#### Scenario: Delivery names no repository

- **WHEN** a signature-verified delivery names no repository
- **THEN** a full refresh starts at once
