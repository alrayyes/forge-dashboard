# When a forge can't be reached

When a forge stops answering, the dashboard keeps the last data it read and
says how old it is. Actions on that forge's pull requests wait until it
answers again. You don't need to reload.

## Rows from that forge

Each pull request row from the forge carries an **Earlier data** marker.
Above the list, one notice says why. It reads, for example, "{forge} isn't
answering yet, so rows marked Earlier data may be an earlier answer from 10m
ago, and no action can run on them until it does." With more than one forge
down, the notice names them all.

Pills on a marked row say only "This is an earlier answer" and how long ago.
The marker holds the full reason.

After a restart the notice says instead that the dashboard is starting up
and the rows are saved until the forge answers.

When the forge answers again, the notice and markers go, actions come back,
and "{forge} is reachable again, actions available" says so. Paused rows keep
markers and locked actions until they update.

## The Forge status dialog

The live status in the toolbar opens **Forge status**. Each forge gets its own
heading and a state in words:

- **Not reachable**: nothing answered.
- **Degraded**: the forge answered with a server error.
- **Token rejected**: the forge refused the sign-in.
- **Wrong URL**: the forge's address in Settings is wrong.
- **Sign-in expired**: your sign-in with the forge has run out or was revoked.

Under the state, the dialog says what to do next, then "Showing data from" and
how long ago:

- For an outage it says "Retrying automatically." The dashboard keeps asking
  on its own.
- For a rejected sign-in it says "Reconnect the account in Settings."
- For a wrong address it says "Check the instance URL in Settings."
- For an expired sign-in it says to sign in again, and offers the button
  **Sign in**.

## Retry and the status page

Only an outage offers **Retry**, named "Retry" with the forge's name after it.
It asks that forge again straight away. A rejected token or a wrong address
has no Retry, because trying again can't fix them.

A forge that has a status page gets a link to it, "{forge} status page", while
it's down. A rejected token or a wrong address gets none.

When the forge's own status page reports an incident, the dialog repeats it:
"{forge} reports an incident:" and the incident, then "Affects:" and the parts
of the forge the dashboard uses. If it reports trouble with those parts and no
incident, the line reads "{forge} reports trouble with:" and the parts.

## What's older

The dialog also counts how many repositories show older data: "All 3
repositories show older data.", or "2 repositories show older data." when only
some do. When some repositories are current it adds "The freshest read was"
and the time.

Open **Last failed refresh** to see what was asked, how it failed and when the
rows were last read.
