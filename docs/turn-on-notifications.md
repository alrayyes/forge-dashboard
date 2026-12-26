# Turn on notifications

Notifications tell you about things that need you while the board is closed: a
main branch going red, a review request, a new security alert, a run waiting
for approval, a scheduled run that fails. Each device has a switch.

## Turn them on

1. Open **Settings**, then **Notifications**.
2. Press **Notifications on this device**. Your browser asks if the board may
   send notifications. Choose **Allow**.
3. Press **Send a test**.

The board asks only when you press the switch. Press again to stop.

## Choose what you hear about

Under **Tell me when**, each switch saves as you press it:

- **A main branch goes red.** One notice when it stops passing, none while it
  stays red.
- **It's green again.** Off by default. When on, the green notice replaces the
  red one.
- **Someone requests your review.**
- **A new security alert opens.** Not for alerts already open. A dependency
  alert gives the repository, the count and the severity when known. A GitHub
  secret or code scanning alert arrives by webhook and names the repository,
  never the secret.
- **A run waits for approval.**
- **A scheduled run fails.** On by default. One notice when a workflow starts
  failing, none again until it has passed. A
  [hidden line](failed-scheduled-runs-under-needs-you.md), or a repository whose
  pull requests you ignore, sends nothing. Neither does a failure the board
  already knew about when you upgraded.

These choices cover every device. A notice names the repository and what
happened, never a commit, pull request or alert title. Tap it for that
repository on **Branches**, with its alerts or pipeline open if that's the
news, or the pull request to review.

**The dashboard estimates this.** It compares one read with the next, so a
change that reverts in between can be missed. A webhook redelivered after a
restart notifies again.

## On an iPhone or iPad

Both only notify from a web app on the Home Screen.

1. In Safari, choose Share, then **Add to Home Screen**.
2. Open Forge Board from the Home Screen and sign in. It signs in separately
   from Safari.
3. Go to **Settings**, then **Notifications**, and turn them on there.

## If the browser is blocking them

After **Block**, the browser won't ask again. Allow notifications in its site
settings, usually from the icon left of the address, then press the switch. The
card shows the steps.

## If nothing arrives

- **Send a test** fails: turn the switch off and on again.
- **Couldn't turn notifications on**: the server didn't save the device. Press
  the switch again.
- **Your browser couldn't register this device with its push service**: the
  browser refused the registration, not the server. The line under it names the
  error. Chromium browsers need Google's push service, which isn't available
  without Google Play Services; Firefox on Android uses its own. Press the
  switch again, check the browser allows notifications for the board, or try
  another browser. On an iPhone, open the board from the Home Screen.
- **Twenty devices already have notifications on**: that's the most the board
  keeps. Turn the switch off on a device you no longer use, then try again.
- **This browser can't show notifications**: use a current Chrome, Edge,
  Firefox or Safari.
- Notices stop on a device you haven't used for a long time: turn the switch on
  again there.
- System settings can silence browsers.
