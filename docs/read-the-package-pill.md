# Read the package pill

A small pill beside a repo's release tag names a kind of package published for
that version: npm, container and so on. Press it to open the package.

- A release with no package shows no pill.
- After two kinds, the rest are counted as **+2** and so on.
- The pill names the kind only. Your screen reader reads the package's name and
  version too.

## What it needs

The pills come from the webhook of either forge. On GitHub, tick **Packages** in
the event list. On Forgejo the dashboard adds **Package** for you. There is no
extra permission. A package published before the webhook was set up shows after
the next release. A package version the forge says was deleted loses its pill. On
Forgejo a package that no repository holds has no pill.

See [Which events the webhook listens
for](which-events-the-webhook-listens-for.md).
