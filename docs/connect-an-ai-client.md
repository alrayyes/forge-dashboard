# Connect an AI client

The same API token works on the dashboard's MCP endpoint, so an AI client can
read your pull requests. Create the token first (see [Use an API
token](use-an-api-token.md)) and keep it out of the address. It goes in a header
only.

## The address

Settings, then Integrations, has a "Use with an AI client" section
with the address for the page you are on and a copy button. It is your
dashboard's own origin plus `/api/v1/mcp`:

```text
https://<your-dashboard-host>/api/v1/mcp
```

The client sends `Authorization: Bearer <token>` on every request.

## Add the connection

### Claude Code

Right after you generate a token, the box that shows it has a **Copy command
with token** button. It copies the command below with your token and address
filled in. The command stays in your shell history, so revoke the token in
Settings if it leaks.

```sh
claude mcp add -s user --transport http forge-dashboard \
  https://<your-dashboard-host>/api/v1/mcp \
  --header "Authorization: Bearer <token>"
```

`-s user` installs it for every project. Drop it to install for one project.
Check with `claude mcp list` or `/mcp`. Claude Code saves the entry without
testing the token, so a wrong one shows up there, not when you add it.

More in the [Claude Code docs](https://code.claude.com/docs/en/mcp).

### Claude on the web and Claude Desktop

1. Open Customize, then Connectors, then **Add custom connector**.
2. Paste the address and choose "No sign in", since this endpoint uses the token
   and not OAuth.
3. Put the header under "Request headers".

Claude connects from the cloud, so the dashboard has to be reachable from the
internet on port 443. Free plans allow one custom connector. On Team and
Enterprise plans only an Owner can add one, under Organization settings, then
Connectors. See the
[custom connectors guide](https://support.claude.com/en/articles/11175166).

## The tools

See [What an AI client can do](what-an-ai-client-can-do.md) for the tools and
which of them write.
