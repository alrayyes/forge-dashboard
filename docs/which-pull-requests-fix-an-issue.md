# Which pull requests fix an issue

An issue's row shows the open pull requests that point at it, at no extra
request to the forge.

## The three relations

A pull request has one relation to an issue, the strongest it qualifies for:
closes, then references, then mentions.

- **Closed by** (closes). The description has a closing keyword such as
  "closes" or "fixes", and the pull request aims at its repo's default branch.
  It counts even as a draft, or one you hid. It doesn't count in a repo whose
  pull requests you ignore.
- **Refs** (references). The description uses `Refs`, `Related to`, `See` or
  `Part of`. A `Closes` aimed at another branch falls under mentions, not
  here.
- **Mentioned by** (mentions). Any other link to the issue: a plain `#12` or a
  URL.

A pull request that closes the issue appears only as **Closed by**, even if it
also says `Refs #12`. One that references it appears only as **Refs**, even
if it also links `#12`.

When a pull request merges or closes, its pill goes with the next refresh.

**The dashboard estimates this.** On GitHub, **Closed by**
follows the forge's own closing links. On Forgejo, and for **Refs** and
**Mentioned by**, it reads the pull request's text, since the forge states no
such relation. A link made only in a comment or commit is missed.

## Where each one shows

- **On the row**: **Closed by** once, then the numbers of the pull requests,
  then **Refs** once and its numbers. A row shows three numbers in all and a
  "+N" button opens the pop-up at its Related list. Mentions aren't on the row.
- **In the pop-up**: the Related band lists all three, under **Closed by**,
  **Referenced by** and **Mentioned by**. It shows six and a "+N more" toggle
  that folds back. See [Read an issue's pop-up](read-an-issue-pop-up.md).

Each pill shows the pull request icon. A pill's bold word says how the pull
request is linked. A draft of either kind
has a dashed border. A long repo name is cut short. The tooltip says "References
this issue, does not close it" for a **Refs** pill, leading with the pull
request's title when known. The same text shows under the pill when it has
keyboard focus, and Escape hides it.

Settings repeats this under **Behaviour**, in the Issues card.

## Open a pull request from a pill

A plain click opens that pull request's pop-up in place, on the page you're
on. The address and history don't change. A middle or modified click opens its
page in a new tab.

- A pull request the board lists opens with its actions.
- A draft while **Show drafts** is off, or one you hid, opens read only. A
  hidden one only offers to restore it.
- A merged or closed one opens read only.

The pop-up follows the board while it's open, and only what changed is
redrawn, so scroll, focus and open folds stay. For how a pull request's own
text is read, see [How references and
mentions are read](how-references-and-mentions-are-read.md).
