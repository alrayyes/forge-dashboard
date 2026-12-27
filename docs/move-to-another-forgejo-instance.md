# Move to another Forgejo instance

A choice you made about `owner/repo` belongs to the instance you made it on.
When the dashboard saves a different Forgejo address, from a sign-in or from
Settings, with or without a disconnect first, it deletes these for Forgejo:

- armed auto-merges and queued actions
- ignored repositories
- branch auto-update, for repositories and for single pull requests
- rebase-bot settings
- hidden pull requests
- the times webhook deliveries last arrived
- the list of published releases it keeps
- the scheduled workflow failures it keeps
- the access lines under **Needs you**, hidden ones included
- what it last saw of deploy keys and collaborators, so the first read there
  [announces nothing](review-new-access.md)

So nothing armed or queued on one instance acts on a repository of the same name
on another. Going back doesn't restore them. GitHub's choices aren't touched.

## What counts as another instance

The same instance keeps its choices, whichever account you use. Capitals in the
scheme and host, the default port and a trailing slash make no difference.
Another host, scheme, port or path is another instance.

## You are asked first

Settings and the setup page check what is stored. Signing in or saving an
address for another instance says what goes, and **Cancel** keeps it. The same
instance asks nothing. The check reads again at that moment, so a change since
the page loaded counts.

## Work already under way

Auto-merge and queued actions are matched to the instance they were made on, and
a hook check that ran for the old instance doesn't count against a repository of
the same name on the new one. A branch auto-update pass already running at the
moment of the move can still read what was saved after it.

## Webhooks

The webhook token and secret stay the same, so a hook still set up on the old
instance can send deliveries. They're ignored when they provably come from
another instance (see [Fix a webhook that isn't updating](fix-a-webhook-that-isnt-updating.md)).

## After an upgrade

An upgrade takes the address saved at that moment as the owner of the choices
you already have. If Forgejo was disconnected then, nothing says where they were
made, and your next Forgejo connection deletes them.
