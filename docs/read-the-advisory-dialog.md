# Read the advisory dialog

A repo with open advisories on its default branch shows a pill on its row, such
as "3 advisories, critical". The word is the highest severity, so the tint (red
for high and critical, amber for medium, grey for low) is never the only
signal. A repo with none shows nothing.

A repo whose alerts couldn't be read is never shown as zero, because unknown
isn't an answer. Its row carries a small grey dash, read aloud as "Advisories
unknown". When every GitHub repo is unknown, one notice ahead of the list says
why. See [Fix advisories that can't be
read](fix-advisories-that-cant-be-read.md).

## The list

Press the pill to open the repo's advisories, the worst first, then the newest
first. Each row shows the severity, the title, the package and its ecosystem, whether
it's a runtime or development dependency, a direct or transitive one, and its
age. The **Show** pills ahead of the list narrow it.

## Leaked secrets, reports and code scanning

A leaked secret, a vulnerability report sent to you privately, or an open code
scanning alert joins the pill ("1 leaked secret, 2 code scanning alerts, 3
advisories"). The dialog, titled **Security alerts**, holds them all in one list,
most urgent first: leaked secrets, then by severity. A code scanning alert shows
its severity, rule and age, with an **Open** link, never its code. A report
shows a **Reported to you** badge, its severity if given, and its age. Press
its title to read it. Answer, accept or close it on GitHub with **Open on
GitHub**, as the dashboard can't. Neither a report's description nor a secret is
ever shown. See [Leaked secrets](leaked-secrets-under-needs-you.md).

## One advisory

Pick a row to read its detail:

- the GHSA and CVE ids, the package and the file;
- the vulnerable and patched versions;
- the severity score with its CVSS vector, the weaknesses and the exploit
  probability (EPSS) when GitHub states one;
- the description, with **Try again** if it fails, and the references.

**Back to alerts** returns to the same list, scroll position and row.
**Open on GitHub** goes to the alert. Escape or the close button closes it,
returning focus to the pill.

## How fresh it is

Each list is kept for 15 minutes. The dialog opens at once on that
list. Only an aged-out list, or **Refresh**, reads the forge again.

**Refresh** leaves the list on show while it reads. If the read fails or hits a
rate limit, the last good list stays, and a line above it says it couldn't
refresh and when that list was read.

## Forgejo rows

The pill on a Forgejo row opens the same dialog, filled from OSV. It leaves out
what OSV doesn't state, such as the exploit probability and whether a dependency
is direct. See [Check advisories on Forgejo](check-advisories-on-forgejo.md).

## For scripts

`GET /api/v1/main-branches/advisories?forge=github&fullName=owner/repo` returns
the same list, and the `get_repository_advisories` MCP tool reads it too. A list
that can't be read comes back as unknown with the reason, never as an empty one.
