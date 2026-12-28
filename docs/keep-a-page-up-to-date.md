# Keep a whole page up to date

There are two settings on top of the
[per-repository and per-pull-request switches](update-branches-automatically.md),
one for the Pull requests page and one for the Bots page.

## Turn it on and off

Press **Update all** (**Rebase all** on Bots), choose **Keep updating** (**Keep
rebasing**) and confirm. With nothing to do, the button reads **Auto-update
all…** (**Auto-rebase all…**). Either way, an **Auto-update all** (**Auto-rebase
all**) switch takes its place. Turn the switch off to get the button back.

While it is on, each row's **Auto-update** switch shows on and is locked, and a
line above the list says why. Rows it leaves alone keep their own switch. A
save the server refuses is said on the page, and the switch shows what is still
true.

You can also use `PUT /api/v1/pull-requests/auto-update/pages` or the
`set_page_auto_update` MCP tool, with `page` as `pullRequests` or `bots`.

## What it covers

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
