# Read the package pill

A small pill beside a repo's release tag names a kind of package published for
that version: npm, container and so on. The Branches page shows it beside
each repo's latest release, and the Releases page beside each release's
version. Each kind has the registry's logo
beside its name, such as the Docker whale for container. A kind with no logo
shows a small box. Press the pill to open the package.

- A release with no package shows no pill. A release pull request on the
  Releases page has a pill only once its version is published, so a row still
  waiting to merge shows none.
- After two kinds, the rest are counted as **+2** and so on.
- The pill names the kind only. Your screen reader reads the package's name and
  version too.

**The dashboard estimates this.** The forge reports the published
package, but not which release it belongs to. The dashboard matches its version
to the release tag, ignoring a leading `v`. A package numbered another way
shows no pill.

## What it needs

The pills come from the webhook of either forge. On GitHub, tick **Packages** in
the event list. On Forgejo the dashboard adds **Package** for you. There is no
extra permission. A package published before the webhook was set up shows after
the next release. A package version the forge says was deleted loses its pill. On
Forgejo a package that no repository holds has no pill.

See [Which events the webhook listens
for](which-events-the-webhook-listens-for.md).
