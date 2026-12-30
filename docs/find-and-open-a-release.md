# Find and open a release

The **Published** tab of the Releases page lists what your repositories have
released: the tag, the title when
it differs from the tag, **Latest** or **Pre-release**, the first line of the
notes and how long ago it came out, or the date once that's more than 30 days
back. Click a row, or press Enter on its tag, to
open the release. Closing it puts you back on the row. The list shows 25 to a
page, and you can pick 10, 25, 50 or 100. **Sort** orders it by newest or by
repository.

A new release appears on its own when the forge's webhook reports it. The page
also reads the list again every minute, and when you come back to the tab, for
the releases found by polling.

Those reads of its own wait while the **Live updates** switch is off, or while
your pointer or keyboard focus is on the list, so rows don't move under you. They
happen once you turn the switch on or leave the list, and the timer reads nothing
while the tab is hidden. **Refresh now** reads the list at once.

## Read a release

The top of the release's pop-up says who published it, as **Published by** with
their avatar and name, linked to their profile. A release with no known author
has no such line.

In the notes, `@name` links to that profile on the release's forge. Code, email
addresses, the text of a link and package names such as `@types/node` stay as
written.

Notes that end with a rule and the line "Released on GitLab as […] on a date by
@name." are shown without both. Any other wording shows as it is.

## Find a release

Both tabs have a search box that takes a repository, a version or a title. Press
`/` to reach it. **Filters** holds, on **Waiting**:

- **Forge**, when you have more than one.
- **Narrow to**: one repository.

On **Published** it holds:

- **Type**: All, Stable or Pre-release.
- **Forge**, when you have more than one.
- **Versions**: All, or **Latest only**.
- **Narrow to**: one repository, and how recently it was published.

A choice that would leave nothing is dimmed and says why when you press it.

Each tab keeps its own filters while the page is open. The shown tab's filters
and sort stay in the page's address, so a link or a reload brings them back.
They aren't remembered between visits, and nothing you picked on the Pull
requests page applies here.

## Follow a count from Insights

A count of release pull requests on Insights opens the **Waiting** tab with the
filters it had. A title, repository, author, label, **From** or CI filter only
applies to release pull requests, and draft ones are left out, as they were from
the count. A line under the filters says what the link asked for. Press **Clear
filters** to see every waiting release again.
