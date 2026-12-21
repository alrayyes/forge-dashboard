# Read the package pill

A small pill beside a repo's release tag names a kind of package published for
that version: npm, container and so on. Press it to open the package.

- A release with no package shows no pill.
- After two kinds, the rest are counted as **+2** and so on.
- The pill names the kind only. Your screen reader reads the package's name and
  version too.

## What it needs

The pills come from GitHub's webhook, so tick the **Packages** event. There is
no extra permission. A package published before the webhook was set up shows
after the next release. Forgejo repos show no pill yet.

See [Which events the webhook listens
for](which-events-the-webhook-listens-for.md).
