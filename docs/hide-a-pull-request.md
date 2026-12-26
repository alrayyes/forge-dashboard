# Hide a pull request

A pull request you can't or won't act on yet can be hidden. Open its pop-up, then
the **More actions** menu beside the close button, and pick **Hide this pull
request** or **Hide for 7 days**. The pop-up closes so the status message and its
**Undo** are within reach.

The pull request leaves the list, the counts and Insights at once. There's no
confirm step, since it's reversible. Nothing is sent to the forge. A failed hide
shows as a line in the pop-up.

A Dependabot or Renovate pull request has no Hide buttons, and the Bots
page has no **N hidden**. Close those instead. A forge that's rate limited or
unreachable draws no controls on its rows, so Hide is absent there until it
answers.

## Undo and restore

The status message says `Hid PR #123 'title'.` with an **Undo** button. It stays
until the next message, and the same restore is in the list below.

The list header always says **N hidden**, in plain text at 0. Once anything is
hidden it's a button that switches the hidden pull requests on and off. It says
its state: pressed, it's filled and carries a tick. Switched on, the hidden pull
requests appear as one group above the main list under a **Hidden (N)** heading.

- The group follows the page's sort and active filters. Its N counts the pull
  requests they let through, while the button's N counts every hidden one.
- Each row is drawn like a normal row, always with its forge named. A "Hidden"
  chip with a crossed-out eye comes first among its labels. A timed hide adds
  when it comes back: "Hidden · back in 6 days".
- The normal list follows under an **Open (N)** heading.
- **Restore** is an outlined button in the row's action column.
- The row count, **Update all** and the other bulk actions never count or
  touch the group.
- With none hidden, neither the button nor the group shows.

## What a hidden row shows

The row shows what the server holds, so its CI and merge state can be old, and
opening the list asks no forge for anything. It leaves out what needs live
state: the linked-issue pills, the attribute chips, the status block, a waiting
chip, a stack's header and every action but **Restore**.

Press a hidden pull request to read it in the pop-up. It stays hidden. The pop-up
says so and has **Restore this pull request** in place of the other actions.
Restoring from there closes it and moves focus to the restored row.

## When it comes back

A hide for days ends by itself. A hide is forgotten once the pull request is no
longer open, while its forge answers.
