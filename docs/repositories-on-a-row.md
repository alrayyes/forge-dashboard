# Repositories on a row

## Logos

A row, and the Repositories page, show a repository's own logo before its name
when it has one. On Forgejo, that's the avatar set on the repository. On GitHub,
it's the custom social preview image from the repository's settings, cropped
to a small square. The card GitHub generates for a repository with no image is never
shown, and neither is the owner's avatar.

The server fetches the image. On Forgejo it works only for an image on the same
host and scheme as the saved instance, or on Gravatar or Libravatar.

On the Repositories page, a repository with no usable logo shows its initial in
the same 16px box, so names line up. On a row the name is shown alone, since
there's no room for the box. On a phone, the Repositories page leaves both out.

## Forge mark

Every row that names a repository, and the Audit log's target, leads with its
forge's mark. A screen reader hears the forge's name. A forge with no mark
keeps its name.

## Long repository names

The page is at most 1400px wide, centred, so a row's status stays near its name
on a wide screen. A repository name of 34 characters, owner included, is cut in
the repository column. The column is 180px on pull request, Releases and Bots
rows and 280px on issue rows.

A row missing its comment counts or its action can widen the column to fit the
longest name in the list, up to 376px. Stacked pull requests make it 56px wider
and take that from the titles. A stacked row's indent comes out of the same
column, so a deep row shows as much of its name as any other.

A name that's cut ends in an ellipsis. Hover it to see the whole `owner/name`. A
name that fits has no hover text. Clicking it opens the pull request.

## Fields the filters have settled

A row leaves out a field the filters have already made the same on every row.
This holds on Pull requests, Issues and a group's heading. Releases and Bots
follow it, except that a Bots row always has its forge mark, because the mark
says where a merge goes. The Audit log follows it too.

- **Forge mark:** shown while the rows in the list come from more than one forge.
  With one forge in the rows, or the Forge filter on one, the rows have no mark.
- **Repository name:** left off when the repo filter has exactly one repo ticked,
  and when the list is grouped by repo. The logo goes with it.
- **Author:** left off when the author filter has exactly one author ticked.

When a row has no repository name and no forge mark, the title takes their space
on a screen wider than a phone. Activity narrows when no row has an author.

A field left off isn't lost. The filter that settled it still shows the pick, and
a screen reader finds it there.
