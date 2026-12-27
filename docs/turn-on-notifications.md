# Turn on notifications

## Turn them on

1. Open **Settings**, then **Notifications**.
2. Press **Notifications on this device**. Choose **Allow** when asked.
3. Press **Send a test**.

Press again to stop.

## Choose what you hear about

**Tell me when** saves at once, for every device:

- **A main branch goes red.** Once while it stays red.
- **It's green again.** Off by default. Replaces the red notice.
- **Someone requests your review.**
- **A new security alert opens.** Not for open ones. A dependency
  alert gives the count and the severity when known. A GitHub secret or code
  scanning alert names the repository, never the secret.
- **A run waits for approval.** A held run or a waiting deployment,
  once; opens its checks. GitHub Apps need a
  [linked account](sign-in-with-a-forge-account.md) for deployments.
- **[An access token expires soon](expiring-access-tokens-under-needs-you.md).**
- **A scheduled run fails.** Once until it passes. Nothing for a
  [hidden line](failed-scheduled-runs-under-needs-you.md), an ignored
  repository or a failure recorded before upgrading.
- **A self-hosted runner goes offline.** Once until it’s back.
- **A push mirror starts failing** (Forgejo). Once per failure.
- **A deployment fails.** Once until it succeeds.
- **Included Actions use runs low.** Organizations under 20%, monthly.
- **Changes are requested on your pull request.**
- **Checks fail on your pull request.** Once until they pass.
- **Your pull request gets a merge conflict.**
- **It drops out of the [merge queue](use-a-merge-queue.md)** (GitHub).
- **Someone [mentions or assigns you](mentions-and-review-requests-under-needs-you.md#notifications)**
  (Forgejo).
- **A vulnerability is reported privately** (GitHub).
- **[Access grows](review-new-access.md).** A new deploy key or collaborator, or
  a repository made public.

The four about your pull request skip drafts, dependency updates, hidden pull
requests, and anything already open. On GitHub, they need a linked account.

Runners, mirrors, mentions and reports are checked every 15 minutes, Forgejo
access hourly. Runners, mirrors, deployments and reports stay quiet when hidden
under **Needs you** or ignored for pull requests; all but reports also when
broken before start-up.

A notice names the repository and what happened, never a title. Tap it for the
pull request, a line under **Needs you**, or the repository on **Branches**.

**The dashboard estimates this.** It compares reads, so a quickly reverted
change can be missed. A webhook redelivered after a restart notifies again,
except scheduled runs, approvals, deployments, reports and access.

## On an iPhone or iPad

Both notify only from Home Screen apps.

1. In Safari, choose Share, **Add to Home Screen**.
2. Open it and sign in.
3. Turn notifications on.

## If the browser is blocking them

After **Block**, browsers won't ask again. Allow notifications in its site
settings, beside the address, then press the switch.

## If nothing arrives

- **Send a test** fails: turn the switch off and on.
- **Couldn't turn notifications on**: retry.
- **Your browser couldn't register this device with its push service**: the
  line under it names the error. Chromium browsers need Google Play Services;
  Firefox on Android doesn't.
- **Twenty devices already have notifications on**: turn an unused one off.
- **This browser can't show notifications**: use a current Chrome, Edge,
  Firefox or Safari.
- Long-unused devices stop: switch them on again.
- System settings can silence browsers.
