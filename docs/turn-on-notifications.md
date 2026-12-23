# Turn on notifications

Notifications tell you about the things that need you while the board is
closed: a main branch going red, a review request, a new security alert, a run
waiting for approval. Each device you want them on has its own switch.

## Turn them on

1. Open **Settings**, then **Notifications**.
2. Press **Notifications on this device**. Your browser asks if the board may
   send notifications. Choose **Allow**.
3. Press **Send a test**. A notice should arrive within a moment.

The board never asks until you press the switch. To stop, press the switch
again. That device stops getting notices at once.

## Choose what you hear about

Under **Tell me when**, each switch saves as you press it:

- **A main branch goes red.** One notice when it stops passing, and none while
  it stays red.
- **It's green again.** Off by default. When on, the green notice replaces the
  red one.
- **Someone requests your review.**
- **A new security alert opens.** Not for alerts that are already open, and
  not for the ones open when the board starts. Today it covers only dependency
  alerts. The notice gives the repository, how many opened and the severity
  when the board can tell.
- **A run waits for approval.**

These choices count for every device you turn on. A notice names the
repository and what happened, never the title of a commit, pull request or
alert. Tap it and the board opens.

## On an iPhone or iPad

An iPhone or iPad only sends notifications to a web app on the Home Screen.

1. In Safari, choose Share, then **Add to Home Screen**.
2. Open Forge Board from the Home Screen and sign in. It signs in separately
   from Safari.
3. Go to **Settings**, then **Notifications**, and turn them on there.

## If the browser is blocking them

If you chose **Block** once, the browser won't ask again. Allow notifications
for the board in the browser's site settings, usually from the icon left of the
address, then come back and press the switch. The card shows the steps for your
browser.

## If nothing arrives

- **Send a test** fails: turn the switch off and on again.
- The card says **Couldn't turn notifications on**: the server didn't save the
  device. Press the switch again.
- The card says **Your browser couldn't register this device with its push
  service**: the browser refused the push registration, not the server. The line
  under it names the error. Chromium browsers need Google's push service, which
  isn't available without Google Play Services; Firefox on Android uses its own.
  Press the switch again, check the browser allows notifications for the board,
  or try another browser. On an iPhone, open the board from the Home Screen.
- The card says **Twenty devices already have notifications on**: that is the
  most the board keeps. Turn the switch off on a device you no longer use, then
  try again.
- The card says **This browser can't show notifications**: use a current
  Chrome, Edge, Firefox or Safari.
- Notices stop on a device you haven't used for a long time: turn the switch
  on again there.
- Your system's own settings can also silence a browser. Check that
  notifications are allowed for it.
