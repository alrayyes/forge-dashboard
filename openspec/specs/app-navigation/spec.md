# app-navigation Specification

## Purpose

Defines the signed-in shell's persistent navigation: which routes are
reachable, how the current page is shown, and how
sign-out works, across both the desktop header chrome and a mobile bottom
tab bar.

## Requirements

### Requirement: Mobile bottom tab bar

On a narrow viewport, the signed-in shell SHALL provide a bottom tab bar
giving one-tap access to Branches, Pull requests, Bots (only with content)
and Releases, and a More sheet holding Releases or Issues (whichever is off the
bar), Insights, Help and Settings, so primary navigation never wraps or
crowds the header. Releases has the bar slot while something is waiting.
Otherwise Issues keeps the slot, on the Releases page too, and Releases is the
first page row of the sheet. From 820px wide the header carries a help icon beside Settings
instead. Narrower screens have the footer link, and a phone the More sheet's
Help row. Every page's footer links to Help beside Disclaimer and Privacy.

#### Scenario: Bottom tab bar shown at mobile width

- **WHEN** a signed-in user views any `(app)` page at a viewport narrow
  enough to trigger the mobile layout
- **THEN** a bottom tab bar with Branches, Pull requests, Bots, Releases and
  More is visible (Issues in place of Releases when none is waiting), and the
  header no longer wraps its nav links onto a second line

#### Scenario: Releases takes the Issues slot

- **WHEN** a release is waiting
- **THEN** the bar shows Releases and More, the More sheet lists Issues, and
  the bar never has more than five tabs

#### Scenario: Nothing is waiting

- **WHEN** no release is waiting
- **THEN** Issues keeps the bar slot, the More sheet lists Releases as its first
  page row, and the bar never has more than five tabs

#### Scenario: Releases is the page and nothing is waiting

- **WHEN** no release is waiting and the current page is Releases
- **THEN** the bar shows Issues, the Releases row of the More sheet is marked as
  the current page, and More is shown as current

### Requirement: Releases link always shown

Once the navigation counts are known, the header SHALL show the Releases link
with no number when nothing is waiting. It SHALL NOT show it while the counts
are unknown, unless Releases is the current page.

#### Scenario: Nothing waiting

- **WHEN** the counts are known and no release is waiting
- **THEN** the header shows Releases with no number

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
