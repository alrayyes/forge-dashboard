# Use an API token

A script can sign in the way a browser does without a passkey prompt. Create a
personal API token, then send it as a Bearer credential.

## Create one

Open **Settings**, then **Integrations**, and find the "API tokens"
card. Give the token a label and generate it.

The card shows the token once. Only its hash is stored, so if you lose it,
generate a new one. Keep it out of addresses and logs.

The same box can copy the Claude Code command with the token in it. See
[Connect an AI client](connect-an-ai-client.md).

## Use it

Send it in the `Authorization` header to any endpoint the dashboard's own pages
call:

```sh
curl -H "Authorization: Bearer fdb_<the-generated-token>" \
  http://localhost:8080/api/v1/dashboard
```

## What needs a signed-in browser

Some things take a session cookie only and answer a token with 403. Do them in
the app:

- adding, renaming or removing a passkey
- creating or revoking an API token
- saving the forge settings (`PUT /api/v1/settings`)
- connecting or disconnecting GitHub or Forgejo
- showing or hiding a GitHub App installation on the board
- choosing which forge accounts may sign in to the dashboard
- reading or saving the filters of the web interface

A token can still read the passkey list, the token list and the settings, and
change the theme and the time zone. Each filter save is logged with its user
agent, so a filter that changed by itself can be traced to the client that
wrote it.

## Review and revoke

The card lists every live token with its label, created date and last-used date.
**Revoke** stops a token authenticating at once.

## Other uses

The same token works for AI clients. See
[Connect an AI client](connect-an-ai-client.md).
