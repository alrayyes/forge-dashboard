# Defaults for every repository

**Auto-update** and **Rebase bots** each have one default, off on a new
install. A repository with no choice of its own follows it, including one the
dashboard sees for the first time later.

## Keep a repository's own choice

Turning a repository's switch away from the default gives it a choice of its
own, which a later change to the default leaves alone. Turning it back to match
the default drops that choice, so the repository follows the default again.

A default never turns anything on for a repository whose pull requests you
ignore. Where **Rebase bots** is locked, because Dependabot needs a linked
account, a repository that follows the default stays off until the lock lifts.

## If you set up repositories before

If you had repositories switched on before there were defaults, none of them
changes. Once every connected forge has been read in full, each default takes
the value most of your repositories have (a tie means off), and the rest keep
theirs as their own choice, ignored or
locked ones included. A default can then be on, and repositories added
later get it.

## Set a default

There is no screen for the defaults yet. Set one with
`PUT /api/v1/repos/defaults` or the `set_repo_default` MCP tool.

Moving to another Forgejo instance forgets the choices made for its
repositories. The defaults stay and apply to the new ones.
