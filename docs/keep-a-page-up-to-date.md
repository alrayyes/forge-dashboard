# Keep a whole page up to date

There are two settings on top of the
[per-repository and per-pull-request switches](update-branches-automatically.md),
one for the Pull requests page and one for the Bots page. Neither has a switch in
the browser yet: set them with `PUT /api/v1/pull-requests/auto-update/pages` or
the `set_page_auto_update` MCP tool, with `page` as `pullRequests` or `bots`.

While a page's setting is on, every pull request on that page that falls behind
is updated, or its bot is asked to rebase it. That includes new ones, ones your
filters hide, ones in repositories where Auto-update is off and ones you
switched off yourself. Drafts, release-please pull requests, ignored
repositories and Dependabot pull requests on a forge that refuses
`@dependabot` commands are still left alone. Turning the setting on starts at
once, without waiting for the next refresh. Turning it off leaves your
repository and pull request choices as they were.

If a Dependabot pull request's checks are still failing once Dependabot has
pushed the rebase, it is asked to recreate it.
