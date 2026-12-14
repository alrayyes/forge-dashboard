# app-navigation Specification

## Purpose

Defines the signed-in shell's persistent navigation: which routes are
reachable, how the current page is shown, and how
sign-out works, across both the desktop header chrome and a mobile bottom
tab bar.

## Requirements

### Requirement: Mobile bottom tab bar

On a narrow viewport, the signed-in shell SHALL provide a bottom tab bar
giving one-tap access to Branches, Pull requests, Bots and Releases (each
only with content), and a More sheet holding Issues (when Releases has the
bar slot), Insights, Help and Settings, so primary navigation never wraps or
crowds the header. With no releases, Issues keeps the bar slot Releases would
take. From 820px wide the header carries a help icon beside Settings
instead. Narrower screens have the footer link, and a phone the More sheet's
Help row. Every page's footer links to Help beside Disclaimer and Privacy.

#### Scenario: Bottom tab bar shown at mobile width

- **WHEN** a signed-in user views any `(app)` page at a viewport narrow
  enough to trigger the mobile layout
- **THEN** a bottom tab bar with Branches, Pull requests, Bots, Releases and
  More is visible (Issues in place of Releases when there are none), and the
  header no longer wraps its nav links onto a second line

#### Scenario: Releases takes the Issues slot

- **WHEN** the account has releases
- **THEN** the bar shows Releases and More, the More sheet lists Issues, and
  the bar never has more than five tabs

### Requirement: Current page indication

Exactly one navigation control — in the header or the bottom tab bar,
whichever is showing — SHALL indicate the current page at any time.

#### Scenario: Active tab matches the current route

- **WHEN** the current page is one of Branches, Pull requests, Insights,
  Webhooks, or Settings
- **THEN** the corresponding navigation control carries the current-page
  indicator (`aria-current="page"` and its visual state), and no other
  control does

#### Scenario: Help is current

- **WHEN** the current page is Help or one of its docs
- **THEN** from 820px wide the header's help icon is the one header control
  with the current-page indicator; from 761px to 819px the header has no help
  icon, so no header control is current and the footer's Help link is the
  marker; on a phone no bar control is current: More is deliberately not lit,
  and the Help row in the More sheet and the footer's Help link are the markers

### Requirement: No admin navigation

The navigation SHALL NOT offer an Admin link on any surface (header or
bottom tab bar), since the instance has one owner and no admin area.

#### Scenario: Signed-in session

- **WHEN** a signed-in user views any `(app)` page
- **THEN** no visible navigation control links to Admin

### Requirement: Sign-out

Activating the sign-out control SHALL end the session and return the
user to the login page, from any navigation surface that exposes it.

#### Scenario: Sign out from the header

- **WHEN** a signed-in user activates the sign-out control
- **THEN** their session ends and they are returned to `/login.html`

### Requirement: Accessible navigation

Every navigation control, on both the header and the bottom tab bar,
SHALL be reachable by keyboard and pass an automated accessibility scan
at WCAG 2.1 AA.

#### Scenario: Automated accessibility scan

- **WHEN** an axe-core scan runs against an `(app)` page at a mobile
  viewport with the bottom tab bar visible
- **THEN** the scan reports zero violations
