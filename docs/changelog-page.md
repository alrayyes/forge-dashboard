# The changelog page

The version in the footer links to `/changelog.html`, which needs a session like
the dashboard does, and so does its data, `/changelog.json` and
`/changelog-older.json`: the newest entry is
the running version, so a signed-out visitor is sent to sign in and gets neither
from them. The release tag alone is also public on `/api/v1/status`. The login
page's footer shows no version. The page lists the releases in
`CHANGELOG.md`, newest first, 20 at a time with a button for the older ones, and
makes no request to GitHub. The web build turns `CHANGELOG.md` into two
same-origin files (`scripts/changelog-json.ts`, build outputs that aren't
committed): `/changelog.json` with the newest 20 releases and the total (plus,
when none of those is on GitHub, the address of the newest older GitHub
release, which names the project), and
`/changelog-older.json` with the rest. Opening the page reads only the first;
the second is read the first time you ask for older releases, and if that fails
the page says so and the button tries again. It therefore lists exactly the
releases the running version was built from, so the footer version and the
newest entry agree. The notes are Markdown, drawn with the same renderer
as pull request descriptions. A leading scope such as `web` shows as a chip in
plain words ("Web app"), and the commit hash links are left out. A section's
dependency entries fold into one "N dependency updates" entry, which drops
those entries' own item links and any lines that continue them. A "BREAKING
CHANGES" section, and a dependency line that says BREAKING, is never folded.
Raw HTML stays text, and only `http(s)` and `mailto` links are links. A
heading in a release's notes becomes level three, so the release title is the
only `h2` in its card, and a line starting with two hashes that isn't a
release heading stays in the notes. A card
shows a release's first 100 entries, with a button for the rest, so one huge
release can't flood the page. A link labelled with a pull request number or a
commit hash is set in the mono face. A pull request or issue number there
(`#12`, `owner/repo#12`, or a link to an item's page on GitHub) opens that
item's dialog where you are, read-only, with no actions. The page tracks no
repositories, so the dialog asks the forge as it opens and shows it is loading.
If the forge can't answer (no access, a rate limit, missing), the dialog says so
and its footer links to the item on the forge. Escape, the close button and the
backdrop return focus to the link, and Enter on the focused link opens the
dialog. A modified or middle click follows the link to the forge in a new tab.
A number whose item is closed or merged is struck through, with its underline
kept so it still reads as a link, and a screen reader says the number, then
"merged" or "closed". The page asks the dashboard once for the numbers on the releases
shown (and once more for those a later page or an expanded card adds), never one
request for each number. The dashboard answers only from what it already holds,
so an item it knows nothing about, an open one, and every number when the
request fails are drawn plain, never as closed.
A reference resolves against the repository it names, so `other/repo#9` is
never read as the project's own. Every reference is read-only here, whether or
not its repository is tracked. A release whose address isn't a GitHub release
keeps plain forge links. The footer reads the running binary, so it lags the
published release until the deployment updates.
The page used to live at
`/releases.html`. That address now serves the
[Releases page](use-the-releases-and-bots-pages.md), with no redirect, so an old
bookmark or a browser that cached the earlier 301 needs `/changelog.html` typed
once.
