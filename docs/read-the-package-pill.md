# Read the package pill

A small pill beside a repo's release tag names a kind of package published for
that version: npm, container and so on. The Branches page shows it beside
each repo's latest release, and the Releases page beside each release's
version. Each kind has the registry's logo
beside its name, such as the Docker whale for container. A kind with no logo
shows a small box. Press the pill to open the package. A pill whose package the
forge sent no address for isn't a link.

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

## PyPI and Packagist

GitHub Packages has no PyPI or Composer registry, so publishing to pypi.org or
Packagist sends no event. For a GitHub repository, a successful deployment to an
environment named `pypi` or `packagist` gives the release of that tag or commit
a pill reading `pypi` or `composer`.

**This is the dashboard's inference.** It can be wrong: the deployment may not
have published anything. A failed or pending deployment shows no pill, and only
the newest 50 deployments and 30 releases are looked at.

The pill opens the deployment's environment address when that is the package's
page on `pypi.org` or `packagist.org`, such as
`https://pypi.org/p/your-package`. Otherwise the dashboard reads the name at the
release's tag, from `project.name` in `pyproject.toml` or `name` in
`composer.json`, and links that package's page. With no valid name in the file at
the top of the repository, the pill isn't a link.

## What it needs

The other pills come from the webhook of either forge. On GitHub, tick
**Packages** in the event list. On Forgejo the dashboard adds **Package** for
you. There is no extra permission. A package published before the webhook was
set up shows after the next release. A package version the forge says was deleted
loses its pill. On Forgejo a package that no repository holds has no pill.

See [Which events the webhook listens
for](which-events-the-webhook-listens-for.md).
