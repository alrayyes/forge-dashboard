# Check advisories on Forgejo

Forgejo has no security alerts of its own. The dashboard builds the advisories
for a Forgejo row from the repo's lock files instead. It's off by default,
as it sends data to a third party.

**The dashboard estimates this.** It can only find what is
pinned in the lock files listed below, and what OSV knows about. A clean result
isn't proof that a repo is safe.

## What gets sent

The dashboard lists the file tree of the default branch, reads the lock files,
and asks [OSV](https://google.github.io/osv.dev/post-v1-querybatch/) which of the
pinned packages have known advisories. **The package names and versions in those
files go to `api.osv.dev`**, for private repos too. Nothing else is sent: no
repo name, address or token.

Packages that clearly aren't public stay home, such as ones from a private
registry, a git address or a workspace. But a private package on the public npm
registry, a private Go module on another host and any Composer package are still
sent by name.

## Turn it on

Set `OSV_ADVISORIES=on`. A value other than `on` or
`off` logs a warning and leaves it off. While it's off, every Forgejo row is
unknown, with the reason that it isn't enabled.

## Which files are read

- `package-lock.json` and `bun.lock` (npm)
- `composer.lock` (Packagist)
- `poetry.lock` and `uv.lock` (PyPI)
- `Cargo.lock` (crates.io)
- `go.mod` (Go)

Files in subdirectories are read too, and their packages are counted together.
A package in two files is asked about once. Files under `node_modules`,
`vendor` and `testdata` are skipped, and so is the binary `bun.lockb`.

## What the count means

The count is of distinct advisories: one flaw under two ids counts once. The
severity is the highest the database states. With none stated, it comes from the
CVSS base score: under 4.0 is low, 4.0 to 6.9 medium, 7.0 to 8.9 high and 9.0 or
more critical.

A repo is **unknown**, never zero, when it has no lock file the dashboard reads.
The same goes for a lock file over 8 megabytes or one that doesn't parse, more
than 20 lock files, more than 3000 packages, more than 300 matching advisories,
or a file tree too big to list.

When only some packages were left out, the row is marked partly checked. The
pill says "At least 3 advisories, high", and no advisories says "None found, partly
checked". Read that as "not proven clean". A filter puts it under **Unknown**.

## Cost and freshness

One refresh of a repo reads the file tree and each lock file once, then asks
OSV. See [Why a forge limits your requests](why-the-forge-limits-your-requests.md).
Answers are kept for 15 minutes, and **Refresh now** reads them again. A failed
read keeps the last answer for up to a day and retries after 5 minutes, then 10,
up to 30 while OSV stays down.

If a read failed and other Forgejo rows have an answer, the failed row gets a
grey dash. With none answered, one notice names the cause.

Next: [Read the advisory dialog](read-the-advisory-dialog.md).
