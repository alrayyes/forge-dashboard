# When a forge can't be reached

When a forge stops answering, the dashboard keeps the last data it read and
says how old it is. Actions on that forge's pull requests wait until it
answers again. You don't need to reload.

## Rows from that forge

Each pull request row from the forge shows one chip, **Waiting for the
forge**, with **Earlier data**. A row with a queued action keeps that action's
chip and **Cancel**, and the chip says **Earlier data**. A notice above the
list says why, for example "{forge} isn't answering yet, so rows marked
Earlier data may be an earlier answer from 10m ago, and no action can run on
them until it does." It names every forge that's down.

Pills on these rows say only "This is an earlier answer" and how long ago.
Hover or focus the chip for the reason.

After a restart the notice says instead that the dashboard is starting up
and the rows are saved until the forge answers. After a settings change, the
notice says instead that the dashboard is reading the forge again.

Once the forge answers, these go, actions return, and "{forge} is
reachable again, actions available" says so. Paused rows keep them until they
update.

## The Forge status dialog

The live status in the toolbar opens **Forge status**. Each forge gets its own
heading and a state in words:

- **Not reachable**: nothing answered.
- **Degraded**: the forge answered with a server error.
- **Token rejected**: the forge refused the sign-in.
- **Wrong URL**: the forge's address in Settings is wrong.
- **Sign-in expired**: your sign-in with the forge has run out or was revoked.

Below the state, it says what to do next, then "Showing data from" and
how long ago:

- For an outage it says "Retrying automatically." The dashboard keeps asking
  on its own.
- For a rejected sign-in it says "Reconnect the account in Settings."
- For a wrong address it says "Check the instance URL in Settings."
- For an expired sign-in it says to sign in again, and offers the button
  **Sign in**.

## Retry and the status page

Only an outage offers **Retry**, named "Retry" with the forge's name after it.
It asks that forge again at once. A rejected token or a wrong address
has no Retry, because trying again can't fix them.

A down forge with a status page gets a "{forge} status page" link, unless its
token or address is wrong.

If the forge's status page reports an incident, the dialog repeats it:
"{forge} reports an incident:" and the incident, then "Affects:" and the parts
the dashboard uses. With trouble but no incident, it reads "{forge} reports
trouble with:" and the parts.

## What's older

The dialog also counts how many repositories show older data: "All 3
repositories show older data.", or "2 repositories show older data." when only
some do, followed by "The freshest read was" and the time.

Open **Last failed refresh** to see what was asked, how it failed and when the
rows were last read.
