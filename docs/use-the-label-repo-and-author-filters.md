# Use the label, repo and author filters

The three filters work the same way. Each is a button that opens a group of
checkboxes, and the list shows what matches **any** ticked value. Ticking
"bug" and "security" lists everything with either. Matching any means every
choice on offer still leads to a non-empty list.

The button names one pick or counts several ("2 labels", "2 repos", "2
authors"). A **Clear** button under the choices empties it. Tab and Space tick
and clear a box, Escape closes the group and returns focus to the button, and
each change is announced once with the number of results. A pick holds up to 20
values.

## Labels

A label on a row does the same as its checkbox: click it to add it to the pick,
click again to remove it. Each choice is drawn as the chip a row shows, in the
label's colour. When a name has different colours in different repos on the
page, its chip is neutral rather than claim one repo's colour. On a phone each
ticked label also shows as a chip under the search.

## Repositories

A repo is listed with its forge, under a heading per forge when more than one
forge has a repo on screen, so one name on two forges stays two choices. A
single picked repo is named with its forge in the button: "acme/web (Forgejo)".

## Authors

An author is listed the same way. One login on two forges is two people, and a
pick matches only that forge's pull requests and issues. An author matches on
the whole login, in any case, so a saved `ann` no longer shows `annabel`. A
partial login saved by hand, such as `ren` for `renovate[bot]`, isn't offered.
It's named under the filter bar with a **Clear** button, and it's dropped once
you change the author control.

Each repo shows its logo and each author their avatar, the same size and in
the same ring as on a row. When there's no image, or it doesn't load, the first
letter stands in. Images show only over HTTPS,
and the server fetches them.

## The choices narrow each other

Ticking a repo drops an author who has nothing in it. A ticked label that a
later filter leaves nothing for is cleared, and the others stay. Pick the
control you care about most last, or tick the other one again afterwards.

A page that doesn't offer a saved repo, author or label leaves it saved and
says so. Insights shows the same two controls.
