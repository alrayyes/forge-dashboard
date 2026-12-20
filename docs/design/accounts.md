# How accounts, sign-in and credentials work

Reference for anyone changing how the dashboard signs people in and holds forge
credentials. The Help pages
[Sign in with a passkey](../sign-in-with-a-passkey.md),
[When sign-in says to wait](../when-sign-in-says-to-wait.md),
[Set up your board](../set-up-your-board.md),
[Connect GitHub](../connect-github.md),
[Connect Forgejo](../connect-forgejo.md),
[Disconnect a forge](../disconnect-a-forge.md),
[Move to another Forgejo instance](../move-to-another-forgejo-instance.md),
[Sign in with a forge account](../sign-in-with-a-forge-account.md),
[Use an API token](../use-an-api-token.md) and
[Connect an AI client](../connect-an-ai-client.md)
say what to do. This page keeps the headers, endpoints and edge cases behind
them. Help does not ship it.

## Authentication

Forge Dashboard is an internal tool, not a public site, so it keeps out of
search engines. Every response carries `X-Robots-Tag: noindex, nofollow`, the
HTML shell has a matching `<meta name="robots">` tag, and `robots.txt` allows
crawling on purpose: a crawler that can't fetch a page never reads its
`noindex`. The real barrier is the passkey login below.

Every response also carries `Content-Security-Policy: img-src 'self'`.
Avatars, repository logos and images in descriptions all come through this
server, so your browser refuses to load an image from anywhere else.

A Forgejo avatar is taken from your saved instance, or from `gravatar.com`,
`secure.gravatar.com`, `seccdn.libravatar.org` or `cdn.libravatar.org`, whether
the forge links there or its own avatar link redirects there over HTTPS, unless
the server runs with `FEDERATED_AVATARS=off`. One on
any other host is refused, and the author shows an initial. Settings says so
inside
the Forgejo card: an amber note, "Avatars from another host were skipped:
`host`. Initials are shown instead.", with every skipped host listed in
a code font (up to eight, "other hosts" when there are several), never one line
per avatar. The server remembers a host while its avatars keep being asked for
and forgets it about ten minutes after the last one, so the note clears on its
own once nothing is skipped. A restart clears it too. It's in
`forgejoSkippedAvatarHosts` on `GET /api/v1/settings`.

The first visit registers a passkey and becomes the instance's only user —
no password anywhere, and no separate account system. Neither registering nor
signing in asks for a username: the server names the account, and the sign-in
button starts the passkey prompt straight away. The sign-in names no passkey,
so the browser offers whichever one it has saved for the site, and every new
passkey is registered as a discoverable one (a resident key) for that reason.
A passkey from a password manager or a phone is already discoverable, and one
registered back when a username was asked for keeps working. `POST
/api/v1/auth/register/begin` and `.../finish` run the WebAuthn registration
ceremony, `.../login/begin`/`.../finish` run the login ceremony, and a
signed session cookie (`HttpOnly`, `SameSite=Lax`, `Secure` whenever the
request arrived over HTTPS) is what actually gates `/` and
`/api/v1/dashboard` afterward.

A signed-out visit to a page, or a session that ends while you're on one, goes
to the sign-in page with that page's path and query in `?next=`. The card says
which page you'll return to. Only the dashboard's own pages are followed;
anything else in `next` leads to the front page. Signing out sets no `next`.
If you're already signed in, the sign-in page sends you straight on, and signing
in leaves it out of the back history.
The only `#section` carried over is Settings' `#connections`.

If the session ends while you're at a forge connecting it, the forge's redirect
lands on the sign-in page too. The card says the connection wasn't saved, and
signing in leads back to Connections or setup, to start again. Neither the
forge's `code` nor its `state` is put in the address.

- **Registration closes for good once a passkey exists.** No environment
  variable to set or get wrong, and no reliance on a deployment's own
  network boundary either: `Service.BeginRegistration` checks server-side
  whether any user already holds a passkey and answers 403
  `registration is closed` if so. The login page only shows the registration
  button on an instance with no users. More passkeys for the same account are
  added from Settings, signed in.
- **Passkeys can be renamed.** Settings lists each passkey by name, with a
  Rename button next to Remove, so a password manager and a security key can
  be told apart. A name is trimmed and 1 to 64 characters, whether it is
  given when adding a passkey or when renaming one, and is always shown as
  plain text. A passkey that never had a name is listed by the date it was
  added. For one with no stored record at all, from before names existed,
  that date is the account's creation time. The API route is
  `PATCH /api/v1/auth/credentials/{id}`.
- **A security key may hold a passkey that sign-in can't use.** Registered
  before sign-in dropped the username, a key such as a YubiKey stored a
  credential that isn't discoverable, which the browser can't offer without
  being told its ID. Sign in on a device with a saved passkey, then add the
  key again from Settings: it is now registered as a discoverable passkey.
  If the old key was the only passkey, no device offers one, and the way back
  in is `forge-dashboard reset-passkeys` below.
  The login page points to this after a second failed prompt in a row, since
  the browser reports a cancelled prompt and a missing passkey the same way.
- **Losing every passkey is fixed from the host, not the browser.** There's
  no email or SMS channel here to build a self-service recovery flow on, so
  the operator runs `forge-dashboard reset-passkeys`, which clears the
  owner's passkeys and reopens registration. Settings and the webhook token
  are kept.
- **`RP_ID`** / **`RP_ORIGIN`** configure the WebAuthn relying party.
  They default to `localhost` / `http://localhost:8080` for a local run;
  a real deployment **must** set both to its real domain, or every
  passkey registered against the default refuses to work there — a
  passkey is cryptographically bound to the origin it was created for,
  not something this service can paper over after the fact.

### Rate limit

The sign-in and registration endpoints take requests from anyone, and each
`begin` call parks a ceremony or a sign-in attempt on the server. So they are
limited per client address: `POST /api/v1/auth/register/begin`, `.../finish`,
`login/begin`, `.../finish`, `oauth/{forge}/begin` and the callback that
finishes a [forge sign-in](#signing-in-with-a-connected-forge-account) share
one allowance of 10 requests at once, then one more every 6 seconds. Past it
the server answers `429` with a `Retry-After` header in seconds, and the login
page says to wait that long. The callback is a page load, so it redirects to
the login page with `error=rate_limited` instead, and that attempt is over.
Signing in takes two requests, so an owner with an address of their own doesn't
reach it. Connecting a forge from a signed-in browser isn't counted.

One address can't use up the server's room for unfinished sign-ins. A passkey
ceremony lasts five minutes, in which one address makes at most 60 requests,
fewer than the 100 the server holds. A forge sign-in attempt lasts ten, so one
address also holds at most 20 of the 100 attempts a forge has; its next one
replaces its own oldest, never anyone else's. Several addresses together can
still fill either.

The limit is on the address, not the account: sign-in names no user, and a
limit per account would let a stranger lock the owner out. The address is the
connection's own. Behind a reverse proxy that is the proxy, so the service reads
the client from the proxy's `X-Forwarded-For` instead, from the right end,
skipping every address listed in `TRUSTED_PROXIES`, a server setting.
It believes that header only from those
proxies, and only the entries they wrote. An IPv6 client counts by its /64.

The proxy must forward the client's address in `X-Forwarded-For`. Most do by
default; some need a setting that adds the header. When a trusted proxy sends
none (or only addresses of trusted proxies), nothing tells the visitors apart.
Those requests then share one bucket, twice the size of a single address's
(20 at once, then one every 6 seconds), and are refused with `429` and
`Retry-After` like any other. Over five minutes that is at most 70 requests,
fewer than the 100 pending ceremonies, so this bucket alone can't fill the
passkey store. Its visitors also share one address's 20 forge sign-in attempts,
so a newer one can replace the owner's. The bucket can be used up, and then the
owner gets `429` for a while.
One address that does forward adds up to 60 more in the same five minutes, so
the shared bucket and such addresses together can exceed 100, as two addresses
always could. The server logs a warning once, naming the peer.

Running `docker run -p 8080:8080` with the default settings is this case: the
container sees the Docker gateway address, which is in the default trusted
ranges, and no `X-Forwarded-For`. Every visitor shares the one bucket. To get
a limit per address, put a proxy that forwards the client address in front. If
the service is reached with no proxy and the real client address does reach it,
set `TRUSTED_PROXIES=none` so each visitor counts by its own address. Behind
published Docker ports the real address is often lost, and then there is one
shared bucket either way.

Account lockout and CAPTCHA are not part of this.

### API tokens

A script can authenticate the same way a signed-in browser does, without
a WebAuthn ceremony of its own to perform: generate a personal API token
from Settings' "API tokens" card, then send it as a Bearer credential —

```sh
curl -H "Authorization: Bearer fdb_<the-generated-token>" \
  http://localhost:8080/api/v1/dashboard
```

against any endpoint the frontend itself calls, `RequireAuth` accepts
either credential (session cookie or a live token) the same way. The one
exception is the saved filters of the web UI
(`/api/v1/settings/filter-state`): that is the browser's own state, so it
takes a session cookie only and answers a
token with 403. Each save is logged with the user agent, so a filter
that changed by itself can be traced to the client that wrote it. The raw
value is shown exactly once, right after generating it — only its hash
is stored, so losing it means generating a new one, same as any other
bearer credential. Settings lists every live token (label, created date,
last-used date) with a one-click **Revoke** that stops it authenticating
immediately.

#### Use with an AI client

The same token works on the MCP endpoint, so an AI client can read your pull
requests. Settings' "API tokens" card has a "Use with an AI client" section
with the address for the page you are on and a copy button. The address
is your dashboard's own origin plus `/api/v1/mcp`:

```text
https://<your-dashboard-host>/api/v1/mcp
```

The client sends the token as a header on every request, the same one the
`curl` example uses:

```text
Authorization: Bearer <token>
```

Generate the token first (the card shows it once) and keep it out of the
address: it goes in the header only.

- **Claude Code**: run

  ```sh
  claude mcp add -s user --transport http forge-dashboard \
    https://<your-dashboard-host>/api/v1/mcp \
    --header "Authorization: Bearer <token>"
  ```

  `-s user` (short for `--scope user`) installs it for you in every project.
  To install it for one project only, drop the flag. Check it with
  `claude mcp list` or `/mcp`. Claude Code saves the entry without testing
  the token, so a wrong one shows up there, not when you add it.
  See the [Claude Code MCP docs](https://code.claude.com/docs/en/mcp).

- **Claude on the web and Claude Desktop**: open Customize, then Connectors,
  then Add custom connector, and paste the address. Choose "No sign in",
  since this endpoint uses the token and not OAuth, and put the header under
  "Request headers". Claude connects from the cloud, not from your machine, so the
  dashboard has to be reachable from the internet on port 443. Free plans are
  limited to one custom connector. On Team and Enterprise plans only an
  Owner can add one, under Organization settings, then Connectors, and members
  then connect to it from Customize, then Connectors. See
  [custom connectors using remote MCP](https://support.claude.com/en/articles/11175166).

The endpoint offers these tools:

| Tool                              | What it returns or does                                                      |
| --------------------------------- | ---------------------------------------------------------------------------- |
| `get_dashboard`                   | Your pull requests, as `GET /api/v1/dashboard`.                              |
| `get_main_branches`               | Default-branch CI status and open dependency advisories.                     |
| `get_pull_request_details`        | A pull request's description, comments, reactions, and line comment count.   |
| `get_issue_details`               | An issue's description, comments and reactions.                              |
| `get_release_details`             | A published release's title and notes.                                       |
| `list_releases`                   | Every published release and pre-release, filtered, sorted and paged.         |
| `get_pull_request_checks`         | A pull request's individual CI checks.                                       |
| `get_main_branch_checks`          | The jobs of a default branch's newest pipeline.                              |
| `get_repository_advisories`       | A GitHub repository's open dependency advisories in full.                    |
| `get_check_log`                   | One CI job's output, the last 256 KiB at most.                               |
| `list_queued_actions`             | Actions waiting on a rate-limited forge, and the recently done.              |
| `get_version`                     | The running server's release tag.                                            |
| `get_forge_api_stats`             | The forge request counters and budgets.                                      |
| `get_webhook_fact_stats`          | How often reads agreed and differed with webhook deliveries.                 |
| `get_server_events`               | What the server did, the newest page first, or about one repository.         |
| `get_server_event_facets`         | How many events each filter of the list would keep, with the others applied. |
| `get_settings`                    | Your settings. The webhook token and secret stay out.                        |
| `set_pull_request_auto_update`    | Turns automatic branch update on or off for one pull request.                |
| `request_pull_request_bot_rebase` | Asks Dependabot or Renovate to rebase, or Dependabot to recreate.            |
| `cancel_pull_request_bot_rebase`  | Takes back a rebase asked of Renovate.                                       |

Three tools write. `set_pull_request_auto_update` changes only this app's own
setting. The two bot rebase tools write to the forge, and take the same checks
and refusal codes as the buttons do. Several of the reads spend forge request
budget.

## First-login setup

A signed-in board with nothing linked sends every page to `/setup`, "Set up
your board". It has one block per forge and one is enough. Continue opens once
a forge has repositories to show, or is still counting them, and Sign out is
always there, even when the page cannot load its details.

- **GitHub**: authorize with GitHub, install the App on your account or an
  organization you belong to, then see the repositories it can reach. If an
  organization owner has to approve the installation, GitHub sends you back
  without naming the account, so the page says one is waiting and asks you to
  press **Check again** once they approve. Settings says the same when the
  installation was started there. The notice is temporary, so a reload drops it.
  Use **Check again** after any step done on GitHub: it saves an installation
  approved since. The installation link needs `GITHUB_APP_SLUG`
  set on the server.
- **Forgejo**: register an OAuth app on your own Forgejo (Settings,
  Applications), leave **Confidential client** off, set the redirect URI
  the page shows, then paste the instance address and the app's Client ID. The
  Client ID is public. Nothing on this page takes a token.
- **Already installed**: signing in saves the installations your account
  already has, so there is nothing to install again.
- **A suspended installation** is marked **Suspended** and doesn't count, so
  step 2 stays open until you have one that isn't. Lift the suspension on
  GitHub.
- **When GitHub can't list your installations**, the page says so and offers
  **Check again**. It shows none as connected. One stored as suspended reads
  **Suspended when last checked**.
- **When it fails**, the page names the cause. A wrong Client ID or a redirect
  URI that does not match what the page shows are the usual causes on Forgejo:
  fix the app on Forgejo, then try again. If GitHub signed you in but your
  installations couldn't be read or saved, you stay signed in, and **Check
  again** reads them and saves them. After a server restart, sign in again
  instead.
- **Installations that appear later**: when a read of the page lists one that
  isn't saved, such as one an organization owner just approved, it's saved. An
  installation you removed here stays removed until you sign in again.
- **Why the board is not empty on upgrade**: a board that already reads a
  saved token, a username, or an installation is never sent here.

The page reads `GET /api/v1/setup`, which states facts only. It says of each
GitHub installation whether GitHub has it suspended. When GitHub can't be asked,
it lists the saved installations as the server last stored them. Which step is
current and whether Continue is open are worked out in the browser. A sign-in
started here lands back on `/setup`, with `?error=<code>` after a failure. The
App's Setup URL lands here too while the board is still in first-time setup,
with `?install=requested` after an installation request. A board that has
finished setup, meaning it has an installation saved or Forgejo linked, lands on
Settings instead, so installing the App or changing its repositories on GitHub
never walks you through setup again.

A sign-in can also be started to end on the Settings page: send
`"returnTo": "settings"` when starting it
(`POST /api/v1/connections/forgejo` or `.../github`). It then lands on
`/settings.html#connections`, or after a failure on
`/settings.html?error=<code>&forge=<forge>#connections`, where `<forge>` is
`github` or `forgejo`. The only values are `setup`, the default, and
`settings`; it is not a URL, and anything else is refused. The server remembers
it with the pending sign-in and ignores whatever the callback URL says, so an
expired or already used sign-in ends on `/setup?error=<code>`.

## Connecting from Settings

**Settings, Connections** shows on each forge's card whether you're signed in,
and signs you in from there. You don't need the setup page for it.

- **GitHub**: **Connect GitHub** takes you to GitHub and back. It needs the
  deployment's GitHub App sign-in, set up by the operator;
  without it the card says so. Before you sign in, the card lists the
  three steps with **Sign in with GitHub** next. If you're signed in and the App
  isn't installed, the card lists the steps, notes that a saved token isn't in
  use while you're signed in, and links to **Install the app on GitHub** (with a
  saved installation ID, a plain **Install the app** link and no list). While an
  owner has to approve, the step says so and there's no install link. Once it is
  installed, the link is **Add or change repositories on GitHub**. Both open in
  the same tab. GitHub always comes back
  to `/setup` from there, so the browser notes that Settings started it and
  `/setup` sends you back. A browser that blocks session storage stays on
  `/setup`. Signing in saves the installations your account already has. If
  they can't be read, **Check again** retries and saves them, and the card says
  if they still can't. After a server restart, sign in again instead. **Check
  again**, or reopening the card, also saves an installation GitHub lists for
  the first time, such as one just approved, and leaves one you removed alone. A
  suspended installation reads **Suspended** and isn't listed as installed:
  lift the suspension on GitHub, then open the setup page or **Check again**: the
  next read GitHub answers lifts it, with no new sign-in. While GitHub can't be
  asked, the card lists no installation as connected, and one stored as
  suspended reads **Suspended when last checked**.
- **Forgejo**: type the instance address and the Client ID of an app you
  register there, as on the setup page, then **Connect Forgejo**. Where the
  deployment has its own Forgejo client, the
  Client ID can stay empty. While an account is connected the **Instance URL**
  field is read-only: disconnect to use a different instance.
- **Sign in again**: a connected card offers it, and you needn't disconnect
  first. The old link stays until the new one is saved. On GitHub, it needs the
  GitHub App sign-in, as connecting does. On Forgejo it goes to the same
  instance, with the Client ID saved for it or the deployment's own, so there is
  nothing to type.
- **A sign-in the forge rejected** is named on the card. When GitHub or the
  Forgejo instance refuses the saved refresh token (revoked, expired or access
  removed), the card's status line says the forge rejected the saved sign-in
  and to use **Sign in again**. A forge that is only unreachable or busy doesn't
  trigger it. A new sign-in clears the line.
- **A failed sign-in** is named on the card of the forge it was for.
- A forge that reads with a saved token or App installation says so, and still
  offers the sign-in.

These buttons don't save the rest of the form, and each of them leaves the
page, as the installation links do. With changes in **Connections** or
**Behaviour** that aren't saved, the card says they'll be discarded and waits
for **Continue**; **Cancel** or Escape keeps you there. The GitHub card also
asks when you've typed in the Forgejo card's **Instance address** or **Client
ID**, which **Save** doesn't keep. The Forgejo card asks before signing in to
another instance than the one your pasted token is saved for, since linking
[removes that token](#forgejo). A link you open in another tab isn't held back.

**Save** keeps what you entered even when the dashboard can't use it yet. If it
can't read the saved settings to rebuild its connections (a timeout, a database
error or a decryption error), it answers with an error saying the settings are
saved but not in effect, logs the reason, and keeps whatever connection it had
before. Save again to retry.

**Disconnect** is on a card as soon as anything is saved for that forge: a
sign-in, a token, a username, an App installation or an instance address. It
says what it [removes](#disconnecting) and asks you to confirm, there on the
card; **Cancel** or Escape backs out. On Forgejo the confirmation also says
that Forge Board can't revoke the access you granted.

- Disconnecting can take a while when the forge is slow. The button stays busy,
  **Save** asks you to wait until it's done, and the other forge's sign-in and
  **Disconnect** buttons wait too, as both forges' do while a Save is running.
- If no answer comes back, the card reads your settings again and says what's
  still saved. The server may still be at it, so the next **Save** checks again
  first. If it can't check, or something has changed since, it saves nothing
  and says so.
- The form's fields for that forge are emptied, so a later **Save** can't put
  anything back. The same goes for a removal that shows up later, whichever
  button turned it up. Edits elsewhere in the form stay unsaved.
- If GitHub can't confirm that it revoked the grant, the card says the link was
  removed all the same, and where to revoke the App yourself: GitHub's
  **Settings, Applications, Authorized GitHub Apps**.
- Disconnecting the last forge the board reads opens the
  [setup page](#first-login-setup), with that warning on it if it applies. A
  browser that blocks session storage stays on Settings when there is a warning
  to show.

## Credentials

Set from the Settings page (`/settings.html`, linked from the dashboard
header) once you're signed in — nothing forge-related is configured by
the process itself. The page has five groups (Display, Connections,
Behaviour, Integrations and security, Repositories), one shown at a time; the
group is in the URL hash, so `/settings.html#connections` opens Connections.

Each forge takes either a token (sees private repos
too) or a bare username (public repos only, no credential at all) —
never both purposes at once. A token always wins over a username if you
set both, and leaving a token field blank on save keeps whatever was
saved before, so updating your username doesn't mean re-pasting the
token too.

Connections shows **Save** and **Discard** only while a field differs from what
is saved, and the bar names those fields. **Discard** puts the saved values back
and sends nothing. On a phone (760px and below) the bar stays in view just
above the bottom tab bar while you scroll through the cards.

The fields stay open while a save runs. A field you change during that time keeps
your newer value when the save succeeds, and counts as unsaved. The other fields
show what the server saved.

The server decides whether a save is valid (for example a Forgejo token or username
with no instance URL, or a bad installation ID). A refused save answers 400 with
the reason and the name of the field (`field`), and the page shows that reason
and puts focus on that input. The page holds no copy of those rules.

### GitHub

- **Token**: a personal access token with read access to the
  repositories you want tracked, plus write access to their webhooks if
  you want the dashboard to create its own webhooks, and
  optionally Dependabot alerts (read) for the Branches page's advisories. The
  exact scope, classic and fine-grained, lives in Settings' own
  "What does this token need?" help under the token field — one place, kept
  current with what the
  app actually requests, rather than a second copy here that can drift
  out of sync with it.
- **Username only** (token left blank): shows that account's public
  repositories, fully unauthenticated — the same data anyone gets
  landing on `github.com/<username>?tab=repositories`. Verified live
  against a real 105-public-repo account. GitHub caps unauthenticated API
  calls far lower than token calls (see
  [Why a forge limits your requests](../why-the-forge-limits-your-requests.md)),
  so this mode only sees everything on an account small enough to fit that
  budget. A token is what a bigger account needs.
- **GitHub App installation** (operator opt-in): if this deployment has
  a GitHub App configured, a field next to the token lets you connect
  an installation instead — its own independent rate-limit budget
  rather than your account's shared one. Setup is in
  [Create a GitHub App from
Settings](../create-a-github-app-from-settings.md), and
  [Why a forge limits your requests](../why-the-forge-limits-your-requests.md)
  explains the budgets.
- **Linked account** (operator opt-in): if this deployment has the GitHub
  App's OAuth client configured, you can link your GitHub account.
  The user token renews
  itself and is stored encrypted. It is never in `GET /api/v1/settings`, which
  reports `githubOAuthConfigured`, `githubOAuthConnected` and the account's
  `githubLogin`. When GitHub rejects the saved refresh token, it also reports
  `githubOAuthNeedsSignIn: true` until you sign in again; a GitHub that is
  only unreachable or rate limited doesn't set it. The board asks you to sign
  in when the token was rejected, and otherwise says what failed. A
  `token_refresh` server event records it. Signing in again replaces
  the link without disconnecting first. Disconnect asks GitHub to revoke the
  App's grant, so the access and refresh token stop working at once, then
  removes
  [everything saved for GitHub](#disconnecting). If GitHub can't be reached
  or refuses, everything is still removed, the answer says the grant was not
  revoked, and nothing is retried: revoke it by hand under GitHub's Settings,
  Applications, Authorized GitHub Apps. Each repo is read through the
  installation's token and narrowed to the ones your account can read; with no
  installation the linked account reads them itself.
  Each saved installation can be hidden from the board without removing it
  (`PUT /api/v1/settings/installations/{id}`, **Show on board**). It applies at
  once, reads skip a hidden installation, and a suspension that lifts doesn't
  show it again.
  Typing the ID of a hidden saved installation into the settings ID field leaves
  it hidden.
  Installations are kept one per row. The ID field holds the first enabled and
  shown one.
  Clearing it and saving removes that row only, and the field then shows the
  next enabled one, if there is one. Signing in saves the ones the account
  already has, and a second account or org can be added through the App's Setup
  URL, both without pasting an ID. A setup read (**Check again**) saves one
  GitHub lists for the first time. The existing installation
  ID is carried over as the first row when you upgrade. Every enabled row is
  read with its own installation token and the results are merged. Finishing
  the Setup URL page starts reading the new installation at once, with no
  restart. Running it again for an installation you already have changes
  nothing but its account name: a suspended or disabled one stays that way.
  Signing in, or a setup read once GitHub no longer lists it as suspended,
  lifts the suspension, and so does GitHub's `unsuspend` webhook. Installation
  webhooks, where they
  reach the dashboard, keep the rows
  current: an installation removed on GitHub drops its row, and a suspended one
  is skipped until the suspension is lifted.
  A new installation is added from the webhook only when GitHub lists it for
  the linked account, so only installations the owner made or allowed reach the
  board.

### Forgejo

- **Token**: `Settings → Applications → Generate New Token`. Same
  "see Settings' own field hint" pointer the GitHub token entry gives
  — it lists every scope, including `read:user`, easy to miss since it isn't
  clearly related to repos, but `GET /user/repos` (how repository
  discovery works) refuses a token without it: confirmed live against a
  real instance, `403 token does not have at least one of required
scope(s): [read:user]`, before it was added to the token.
- **Linked account** (operator opt-in): if this deployment has a Forgejo
  OAuth client configured, you can link your account instead of pasting a token.
  The access token renews itself and
  wins over a pasted token while the account is linked. Disconnect removes
  [everything saved for Forgejo](#disconnecting). Forgejo has no token
  revocation endpoint, so Disconnect only deletes the dashboard's copy: the
  grant stays valid at the instance until you remove it under Settings,
  Applications, Authorized OAuth2 Applications. Tokens are stored encrypted and
  are never in
  `GET /api/v1/settings`, which only reports `forgejoOAuthConfigured` and
  `forgejoOAuthConnected`. When the instance rejects the saved refresh token it
  also reports `forgejoOAuthNeedsSignIn: true` until you sign in again; an
  instance that is only unreachable or failing doesn't set it. The board asks
  you to sign in when the token was rejected, and otherwise says what failed.
  A renewal that fails is recorded as a `token_refresh`
  server event. Signing in again replaces the link without
  disconnecting first. Saving settings can't change the instance URL while
  linked; signing in to another instance moves the link there and
  [drops the choices made on the old one](#moving-to-another-forgejo-instance).
  A pasted token saved for a different instance is cleared when you link, since
  it was issued for another host.
- **Username only** (token left blank, instance URL still set): shows
  that account's public repositories on the configured instance,
  unauthenticated — same trade-off as GitHub's username mode. Verified
  against a real Forgejo instance's `GET /users/<username>/repos`.

### Disconnecting

Disconnect (`DELETE /api/v1/connections/github` or
`DELETE /api/v1/connections/forgejo`) removes everything saved for that forge,
however it was set up: the linked account, a pasted token and the username, for
GitHub every App installation, and for Forgejo the instance address and the
Client ID you gave. There is no fallback to an earlier credential. The
dashboard stops reading that forge at once, and a sign-in you started before
can't be finished. The other forge isn't touched.

Nothing is deleted on the forge itself. The GitHub App stays installed, a
Forgejo grant stays valid until you remove it there, and webhooks stay on their
repositories. The dashboard keeps its webhook token and secret, which both
forges share, and your per-repository choices (ignored repositories,
auto-update and so on), so they apply again if you reconnect. On Forgejo that
holds for [the same instance](#moving-to-another-forgejo-instance) only. Remove
the hooks by hand if you aren't coming back.

### Moving to another Forgejo instance

A choice made about `owner/repo` belongs to the instance you made it on. When
the dashboard saves a different Forgejo address, from a sign-in or from
Settings, with or without a disconnect first, it deletes these for Forgejo:

- armed auto-merges and queued actions
- ignored repositories
- branch auto-update, for repositories and for single pull requests
- rebase-bot settings
- hidden pull requests
- the times webhook deliveries last arrived

So nothing armed or queued on one instance acts on a repository of the same name
on another. Going back doesn't restore them. GitHub's choices aren't touched.

Work already under way for the old instance leaves the choices on the new one
alone: auto-merge and queued actions are matched to the instance they were made
on, and a hook check that ran for the old instance doesn't count against a
repository of the same name on the new one. Branch auto-update and the other
choices listed above are cleared at the move, but a pass already running at that
moment can still read what was saved after it.

The webhook token and secret stay the same, so a hook still set up on the old
instance can send deliveries. They're ignored when they provably come from
another instance; see [Fix a webhook that isn't updating](../fix-a-webhook-that-isnt-updating.md).

The same instance keeps them all, whichever account you use. Capitals in the
scheme and host, the default port and a trailing slash make no difference.
Another host, scheme, port or path is another instance.

`GET /api/v1/setup` says in `forgejo.choices` whether any of these are stored,
linked or not, and for which instance. That instance is empty when the server
doesn't know it, and saving any address then deletes them.

Settings and the setup page use it to ask first. Signing in or saving an
address for another instance says what goes, and Cancel keeps it. The same
instance asks nothing. The page reads `forgejo.choices` again at that moment, so
a change since it loaded counts.

An upgrade takes the address saved at that moment as the owner of the choices
you already have. If Forgejo was disconnected then, nothing says where they were
made, and your next Forgejo connection deletes them.

## Signing in with a connected forge account

A connected GitHub or Forgejo account can also open the dashboard, once you
allow it. The setting is per forge and off for every new link:
`PUT /api/v1/connections/{forge}/sign-in` with `{"enabled": true}`, from a
signed-in browser session. A personal API token is refused with 403, since the
setting widens who can get in.

Settings, Connections has the same switch as a checkbox on each connected
forge's card, "Allow signing in to the dashboard with this GitHub (or Forgejo)
account". It saves
as soon as it is pressed, apart from the Save button. `GET /api/v1/settings`
and `GET /api/v1/settings/summary` report it as `githubSignInEnabled` and
`forgejoSignInEnabled`, both absent while off.

Turning it on needs the account id recorded when the forge was linked. A link
from before that was recorded answers 409; connect the forge again. Linking the
forge again switches the setting back off. The login page lists only the forges
that are on, through `GET /api/v1/auth/methods`.

Turning the last forge sign-in off while no passkey is registered answers 409,
since nothing else would let you in. Register a passkey first.

`POST /api/v1/auth/oauth/{forge}/begin` starts a sign-in and returns the forge's
consent page. It sets a ten-minute `__Host-fd_login` cookie, and only the
browser holding it can finish that attempt. A forge that isn't on offer answers
404 `not_available`, and at most 100 sign-ins wait at once, 20 of them from one
address. The forge sends the browser back to the same callback a connection
uses, and the state says which it is. A sign-in needs no session. It checks the
cookie and reads whose account signed in. On GitHub, it saves nothing. On
Forgejo, when the account and instance are the connected ones, the sign-in's
token pair replaces the connection's, because Forgejo
retires the old refresh token at every
sign-in. When that is the account you linked and allowed, a session starts and
the browser goes on to the page it asked for. Otherwise it lands on the login
page with the reason in the URL, and no session starts. A link the forge has
rejected (a revoked or expired token) never stops the sign-in: you just proved
who you are there, so a session starts, and you can't be locked out. The browser
goes to Settings instead of the page it asked for, with `?error=needs_reconnect`,
and the connection's card says the saved connection was rejected and to use
**Sign in again**. A Forgejo sign-in on the linked account replaces the link
itself, so only a GitHub link is left to reconnect.

### The issuer on the callback

[RFC 9207](https://www.rfc-editor.org/rfc/rfc9207) lets an authorization server
add the `iss` parameter to the callback, so a client that talks to more than one
server can tell whose answer it got. The callback compares `iss` to the instance
the sign-in began on, before it exchanges the code. A mismatch ends the attempt
and lands on the login page as `not_linked`, the same sentence as any other
mismatch, and no session starts. A callback with no `iss` signs in as before:
only a value that is there is checked.

What is confirmed about each forge, and what isn't. **No real callback has
been captured from either forge.** Everything below comes from documentation
and source code, so treat it as likely, not proven:

- **Forgejo: no `iss` on the authorization response, from the source.** Its
  redirect is built from `state` and `code` only (`GenerateRedirectURI` in
  `models/auth/oauth2.go`), its discovery document at
  `/.well-known/openid-configuration` doesn't set
  `authorization_response_iss_parameter_supported`, and its docs show a callback
  of `?code=...&state=...`. If a version starts sending one, it would most likely
  match the `issuer` in that document, the instance's address. Whether that has
  a trailing slash is **unconfirmed**: Gitea and Forgejo build the issuer from
  the instance's `AppURL` setting, which normally ends in a slash, and the
  public instance read here showed none. The check accepts both forms.
- **GitHub: no `iss`, from its documentation.** Its OAuth docs describe a
  callback of `code` and `state` only. GitHub's issuer value is **unconfirmed**,
  so the check does nothing for a GitHub sign-in: it won't refuse a value it
  can't compare to anything known. The attempt's state still binds a GitHub
  callback to the browser and forge that started it.

To confirm either, sign in with that forge and then read the `forge_sign_in`
event with the code `done` in the audit log. Its `attrs.issuer` is the `iss`
the callback carried, `none` when it carried none, or `other` when it wasn't a
plain web address. Only trust a `done` event: it takes the owner's own sign-in.

Under the passkey button the login page draws one "Sign in with {forge}" button
for each forge on that list, below an "or" divider. The server sends each
forge's label and icon, and the page keeps no list of its own. With none on
offer, the card is the passkey card alone. A button posts to
`POST /api/v1/auth/oauth/{forge}/begin` with the page the visitor was heading
for as `next`, then goes to the address that comes back. A 429 shows the wait
from `Retry-After`; any other failure says the forge's sign-in isn't available
and to use a passkey.

When a sign-in fails on the forge's side, the page opens with `?error=<code>`
and `forge=<forge>`, and shows one sentence for the code in an alert that takes
focus: `access_denied`, `invalid_state`, `not_linked`, `not_available`,
`no_account`, `exchange_failed`, `account_unreadable`, `forge_unreachable`,
`rate_limited` or `internal`. The `not_linked` sentence is the same for every
mismatch and never names the account that tried. `forge_unreachable` means the
forge didn't answer, or answered with a server error. `needs_reconnect` isn't
one of these: it never refuses a sign-in, and goes to Settings, as above.

A session started this way is a forge session, and it can't change how you sign
in. Adding a passkey (`POST /api/v1/auth/credentials/begin` and `.../finish`)
and disconnecting a forge (`DELETE /api/v1/connections/{forge}`) answer 403 with
`code: passkey_required`, so a stolen forge session can neither make itself
permanent nor cut you off. Sign in with a passkey to do either. A personal API
token isn't a session and is not affected. Settings reads the session's `kind` from
`GET /api/v1/auth/session` and shows
Add passkey and Disconnect locked in a forge session, with the reason "sign in
with a passkey to do this"; a refusal that still arrives shows the same message.
Every other action works as in a
passkey session. Sessions that were open before the
dashboard recorded how they began count as passkey sessions.
