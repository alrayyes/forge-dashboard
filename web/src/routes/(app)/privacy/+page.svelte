<script lang="ts">
  import TextPage from "#lib/shell/TextPage.svelte";
</script>

<svelte:head>
  <title>Privacy — Forge Board</title>
  <meta
    name="description"
    content="What Forge Board stores, seals, logs and sends to other services."
  />
</svelte:head>

<TextPage title="Privacy" updated="2026-12-25">
  <p>
    This describes what forge-dashboard's own code stores or sends anywhere, not
    the policy of a company running it for you — this repository has no hosted
    instance of its own to describe. If you're using someone else's instance,
    ask them for their own answer to this page's questions.
  </p>

  <h2>Signing in</h2>
  <p>
    You sign in with a passkey (WebAuthn) or, where the operator has turned it
    on, with your GitHub or Forgejo account. No password is ever stored or
    transmitted, by this app or to it. A successful sign-in sets a session
    cookie, <span class="mono">forge_dashboard_session</span>, marked
    <span class="mono">HttpOnly</span>
    and
    <span class="mono">SameSite=Lax</span>, and
    <span class="mono">Secure</span> when you reach the app over HTTPS. It lasts 30
    days. It's read by this app's own backend only, never sent to a third party. The
    server keeps the session in its database until it expires or you sign out.
  </p>
  <p>
    Signing in with a forge account sets one more cookie,
    <span class="mono">__Host-fd_login</span>, for the length of that attempt.
    See <a href="/help/sign-in-with-a-passkey">Sign in with a passkey</a> and
    <a href="/help/sign-in-with-a-forge-account">
      Sign in with a forge account
    </a>
    in Help.
  </p>
  <p>
    For each passkey the server keeps its public key and the name you give it;
    the private key stays on your device. It also keeps your username and
    display name.
  </p>

  <h2>API tokens and MCP</h2>
  <p>
    An API token you create is kept only as a hash, with its name and when it
    was made, expires and was last used. The same token signs an MCP client in.
    The server records each MCP tool call as an event with the tool's name, who
    called it, how long it took and whether it worked, never the arguments. See
    <a href="/help/use-an-api-token">Use an API token</a> and
    <a href="/help/connect-an-ai-client">Connect an AI client</a> in Help.
  </p>

  <h2>Notifications</h2>
  <p>
    Nothing here happens until you turn notifications on in Settings. For each
    device the server then keeps the address its browser's push service gave it
    and two keys, not encrypted at rest, plus one set of choices shared by every
    device. The signing key the server makes for itself is encrypted at rest. A
    device is forgotten when you turn notifications off on it, or when its push
    service says the address is gone.
  </p>
  <p>
    Each notice goes to the push service run by the browser's maker, such as
    Google, Mozilla or Apple, encrypted for your device, so the service can't
    read it. It does see the device's address, when a notice is sent, the
    server's IP address and the address the dashboard is served at (<span
      class="mono"
    >
      RP_ORIGIN
    </span>). A notice names a repository, branch or pull request number and
    says what happened, and can show on your lock screen. See
    <a href="/help/turn-on-notifications">Turn on notifications</a> in Help.
  </p>

  <h2>What your browser keeps</h2>
  <p>
    Besides the session cookie, cookies remember your theme (<span class="mono">
      forge-board-theme
    </span>) and your filter and sort choices (<span class="mono">
      forge-board-filters
    </span>) for a year, and
    <span class="mono">forge-board-theme-pending</span> for 60 seconds while a theme
    change saves. The server keeps a copy of those too. Local storage remembers which
    auto-merges you've already been told about and whether the related panel is open.
    Session storage holds the results of your actions, the last navigation counts
    and where to return after connecting a forge, until the tab closes.
  </p>

  <h2>Forge credentials</h2>
  <p>
    When you sign in to a forge with OAuth, the tokens it grants are encrypted
    at rest and used only to call that forge's own API on your behalf. When you
    press a button they can merge, merge a stack, update a branch, rebase or
    recreate a bot pull request, rerun or cancel a run, turn on auto-merge,
    close, reopen, delete a source branch or comment. They're also used without
    a press: after a refresh the dashboard creates and edits its webhooks on
    repositories you can administer, and auto-merge, auto-update and rebase
    bots, once you turn them on, carry on until you turn them off. A token is
    never sent anywhere except the forge it belongs to.
  </p>
  <p>
    Dependabot commands go out with your linked GitHub account's token, which is
    encrypted at rest. The client secret, private key and webhook secret of a
    GitHub App saved in the board are encrypted at rest too.
  </p>
  <p>
    Sealing uses AES-256-GCM with the operator's
    <span class="mono">ENCRYPTION_KEY</span>. Whoever holds both the database
    file and that key can open every sealed credential.
  </p>

  <h2>Webhook credentials</h2>
  <p>
    The webhook token (identifies you in a webhook URL) and secret (verifies a
    delivery's signature) are stored, but not encrypted at rest, since neither
    is a third-party credential the way a forge token is — see
    <a href="/help/how-the-dashboard-looks-after-its-webhooks">
      How the dashboard looks after its webhooks
    </a>
    in Help for what they're for. The body of a delivery isn't stored. The server
    keeps when it last heard from each repository and counts of what it learned.
  </p>

  <h2>What the server keeps</h2>
  <p>
    So a restart doesn't start from nothing, the database holds a saved copy of
    each repository's pull requests and runs, the last dialog read for each
    item, release summaries, cached forge responses, queued actions, hidden pull
    requests and auto-merge choices. Comment threads, descriptions and held
    releases that arrive by webhook, and advisory lists with their titles, stay
    in memory and go with a restart. See
    <a href="/help/after-a-restart">After a restart</a> in Help.
  </p>

  <h2>Logs an operator can read</h2>
  <p>
    The Request log holds the last 10,000 requests the server made to your
    forges: time, forge, method, address (which can name a repository), result
    and rate limit.
  </p>
  <p>
    The Audit log lists server events: the route, method, status, duration, the
    account (or <span class="mono">anonymous</span>) and the forge, repository
    and number involved. It keeps no header, address, token or request body. By
    default it holds 7 days and 100,000 rows. The operator sets that with
    <span class="mono">SERVER_EVENTS_RETENTION</span> and
    <span class="mono">SERVER_EVENTS_MAX_ROWS</span>.
  </p>
  <p>
    An operator can read the database, including the two logs above and the
    cached data, and the server's own log (which records a browser's
    <span class="mono">User-Agent</span> when you save a filter).
  </p>

  <h2>Third-party services</h2>
  <ul>
    <li>
      The fonts and images are served by this app itself, so a page makes no
      request to any other host. Once you turn notifications on, your browser
      also talks to its maker's push service.
    </li>
    <li>
      The server fetches avatars, logos and images embedded in forge
      descriptions and comments from the forge's own hosts, and sends the
      forge's token only to its own host.
    </li>
    <li>
      The server fetches avatars from Gravatar and Libravatar when a forge gives
      such an address or redirects to one. They receive the avatar hash in the
      address, and the server's IP address and
      <span class="mono">User-Agent</span>. The operator can turn this off with
      <span class="mono">FEDERATED_AVATARS=off</span>.
    </li>
    <li>
      When GitHub can't be reached, the server reads GitHub's public status
      page, <span class="mono">www.githubstatus.com</span>, which sees the
      server's IP address and <span class="mono">User-Agent</span>. There's no
      setting to turn that off.
    </li>
    <li>
      If the operator turns on OSV advisories (off by default, with
      <span class="mono">OSV_ADVISORIES=on</span>), the server sends package
      names and versions from Forgejo lock files to
      <span class="mono">api.osv.dev</span>. See
      <a href="/help/check-advisories-on-forgejo">
        Check advisories on Forgejo
      </a>
      in Help.
    </li>
    <li>The code includes no analytics, tracking or telemetry.</li>
  </ul>

  <h2>What's not covered here</h2>
  <p>
    This page is about forge-dashboard's own code. It says nothing about
    GitHub's or Forgejo's own privacy practices for the data this app reads from
    them — that's between you and whichever forge you've connected.
  </p>
</TextPage>
