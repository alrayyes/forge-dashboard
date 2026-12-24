# Read the shipped-in pill

A pill reading **Shipped in v1.4.0** on an issue or pull request row, and in its
pop-up, says which release carried it. Press it to open that release's notes in
the release dialog, with an **Open on forge** link. Hold a modifier key (Ctrl,
Shift or the Command key) while you press it, middle-click it, or choose "open
in new tab" to go straight to the release on the forge instead. When you press
it inside an issue or pull request pop-up, that pop-up closes first, and
closing the release returns you to where you were.

- The dashboard reads each release's notes. A release that names the issue or
  pull request, as a link or as `#12` or `owner/repo#12`, counts as
  shipping it. See [How references and mentions are
read](how-references-and-mentions-are-read.md).
- An item no release names shows no pill, and no gap where one would be.
- If several releases name it, such as a fix backported to an older line, the
  row shows the earliest and counts the rest: **+2**. Hover the pill to read
  their versions. The pop-up shows one pill for each release.
- A tag with no leading letter, such as `2.0.0`, reads as **v2.0.0**.

**The dashboard estimates this.** No forge field links an issue to
a release, so a release that only mentions an item counts too, and one that
leaves it out doesn't.

## What it needs

Releases come from the webhook of either forge, so the pill fills in as
releases arrive. A release published before the webhook was set up shows after
its next refresh. The pill follows the page's next refresh, not a live update:
a release published a moment ago may take until then to appear.
