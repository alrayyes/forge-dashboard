<script lang="ts">
  import { allowLeaving } from "#lib/data/settings-leave.js";
  import { tick } from "svelte";
  import type { Schema } from "#lib/data/api.js";
  import { suspendedLabel } from "./setup.js";
  import ConnectionButton from "./ConnectionButton.svelte";
  import GitHubAppCard from "./GitHubAppCard.svelte";
  import type { CardView } from "./github-app.js";
  import { offGitHub } from "./replacement.js";
  import InstallSteps from "./InstallSteps.svelte";
  import NotificationsBox from "./NotificationsBox.svelte";
  import PrimaryLink from "./PrimaryLink.svelte";
  import SetupDetailsFailed from "./SetupDetailsFailed.svelte";
  import SignInCheck from "./SignInCheck.svelte";
  import WarningNote from "./WarningNote.svelte";
  import {
    githubInstall,
    type SavedConnection,
    signInWarnings,
  } from "./state.js";

  // GitHub's part of Settings → Connections: the App and where it is
  // installed. The person's own sign-in is the Account page's (#8451).
  let {
    settings,
    facts,
    factsFailed = false,
    onretry,
    installRequested = false,
    installationsUnreadable = false,
    error = "",
    blocked = false,
    unsaved = [],
    typedForgejo = false,
    onbusy,
    onapp,
  }: {
    settings: SavedConnection &
      Pick<
        Schema<"SettingsResponse">,
        "githubOAuthConfigured" | "githubOAuthNeedsSignIn" | "githubLogin"
      >;
    // GET /api/v1/setup, null until it is read.
    facts: Schema<"SetupResponse"> | null;
    factsFailed?: boolean;
    // Reads the setup details again.
    onretry?: () => void | Promise<void>;
    // An install is still waiting on an organization owner.
    installRequested?: boolean;
    // The sign-in or install came back unable to read the installations.
    installationsUnreadable?: boolean;
    // Why the sign-in or install this page came back from failed.
    error?: string;
    // The page is writing, so nothing may leave it or change the App.
    blocked?: boolean;
    // The Settings groups holding changes that are not saved.
    unsaved?: string[];
    // Something is typed in the Forgejo sign-in fields, which leaving loses.
    typedForgejo?: boolean;
    // The App is being saved or removed.
    onbusy?: (busy: boolean) => void;
    // Passed to the app card: the app in effect, as it changes.
    onapp?: (view: CardView) => void;
  } = $props();

  let checked = $state(false);
  let checking = $state(false);
  let area = $state<HTMLElement>();

  // The button that asked can be gone once the answer is in, which would
  // drop focus on the body.
  async function retry() {
    checking = true;
    await onretry?.();
    checking = false;
    checked = true;
    await tick();
    if (document.activeElement === document.body) area?.focus();
  }

  let check = $state<SignInCheck>();
  const warnings = $derived(
    signInWarnings("GitHub", unsaved, undefined, typedForgejo),
  );

  async function followInstall(e: MouseEvent) {
    // With a modifier the link opens elsewhere, and this page stays.
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (!blocked && warnings.length === 0) return;
    e.preventDefault();
    if (blocked) return;
    const link = e.currentTarget as HTMLAnchorElement;
    if (!(await check?.ask(link))) return;
    allowLeaving();
    window.location.href = link.href;
  }

  let appBusy = $state(false);
  function busyWithApp(busy: boolean) {
    appBusy = busy;
    onbusy?.(busy);
  }

  // An app being replaced, with the old one already gone, is installed nowhere.
  let appGone = $state(false);
  function seeApp(view: CardView) {
    appGone = offGitHub(view.replacement);
    onapp?.(view);
  }

  const linked = $derived(settings.githubOAuthConnected);
  // githubLogin is empty when GitHub could not be asked just now.
  const login = $derived(settings.githubLogin || facts?.github.account || "");
  const install = $derived(
    facts ? githubInstall(facts.github, installRequested) : null,
  );
  const hasInstallations = $derived(
    !!install && install.accounts.length + install.suspended.length > 0,
  );
  // Waits for the setup details: a listing that has a saved installation by
  // now leaves nothing to say.
  const returnedUnreadable = $derived(
    installationsUnreadable &&
      !checked &&
      facts !== null &&
      (facts.github.installationsUnavailable ||
        !facts.github.installations.some((i) => i.saved)),
  );
  const unreadable = $derived(
    !factsFailed && (returnedUnreadable || install?.state === "unavailable"),
  );
  // A saved installation is used when GitHub lists none, so nothing is missing
  // then.
  const missing = $derived(
    (install?.state === "not-installed" || install?.state === "waiting") &&
      !factsFailed &&
      !unreadable &&
      settings.githubOAuthConfigured &&
      !settings.githubAppInstalled,
  );
  const hasSection = $derived(
    linked ||
      settings.githubOAuthConfigured ||
      settings.githubAppInstalled ||
      hasInstallations,
  );
  // Nothing under the app card, so its divider would end the card.
  const bare = $derived(
    !hasSection && !factsFailed && !unreadable && !installRequested,
  );
</script>

<!-- The app the board signs in through, above where it is installed. -->
<GitHubAppCard
  blocked={blocked || appBusy}
  onbusy={busyWithApp}
  onapp={seeApp}
/>

{#if error}
  <p class="problem" role="alert" tabindex="-1" {@attach (el) => el.focus()}>
    {error}
  </p>
{/if}

<div
  class={["installations", { bare: bare || appGone }]}
  hidden={appGone}
  tabindex="-1"
  bind:this={area}
>
  {#if hasSection}
    <h3>Installations</h3>
  {/if}

  {#if factsFailed}
    <SetupDetailsFailed forge="GitHub" onretry={retry} />
  {/if}

  {#if unreadable}
    <!-- Coming back from GitHub with it, this is the failed sign-in's message. -->
    <p
      class={returnedUnreadable ? "problem" : undefined}
      role={returnedUnreadable ? "alert" : undefined}
      tabindex="-1"
      {@attach returnedUnreadable && ((el: HTMLElement) => el.focus())}
    >
      Your installations could not be read from GitHub just now.
    </p>
    <p>
      <ConnectionButton
        label="Check again"
        busyLabel="Checking…"
        busy={checking}
        keepFocus
        onclick={retry}
      />
    </p>
    <!-- Here before it has anything to say, so that what it says is announced. -->
    <p class="checked" role="status">
      {checked && !checking
        ? "Checked again. They still could not be read."
        : ""}
    </p>
  {/if}

  <!-- Same tab, for every link to GitHub: the note that brings the person
     back lives in this one. -->
  {#snippet githubAnchor(url: string, label: string)}
    <a class="install-link" href={url} rel="external" onclick={followInstall}>
      {label}
    </a>
  {/snippet}
  {#snippet githubLink(url: string, label: string)}
    {#if url}
      <p>{@render githubAnchor(url, label)}</p>
    {/if}
  {/snippet}

  {#if install}
    {const unavailable = $derived(install.state === "unavailable")}
    {#if missing && linked}
      <InstallSteps
        waiting={install.state === "waiting"}
        url={install.url}
        onfollow={followInstall}
      />
    {:else if missing && !hasInstallations}
      <!-- Linking comes first: the server finds installations through it. -->
      <WarningNote title="The board has nothing to read yet">
        <p>
          Link your GitHub account first, so the board can find your
          installations. Then install the app here.
        </p>
        {#snippet actions()}
          <p>
            <a
              class="btn btn-secondary account-link"
              href="/account.html#linked-accounts"
            >
              Link GitHub in Account
            </a>
          </p>
        {/snippet}
      </WarningNote>
    {/if}
    {#if installRequested}
      <p>
        Waiting for an organization owner to approve the install. After they
        approve it, press Check again.
      </p>
      <!-- When GitHub can't be asked, the button for that is already here. -->
      {#if !unreadable}
        <p>
          <ConnectionButton
            label="Check again"
            busyLabel="Checking…"
            busy={checking}
            keepFocus
            onclick={retry}
          />
        </p>
        <p class="checked" role="status">
          {checked && !checking && !factsFailed
            ? "Checked again. Still waiting for approval."
            : ""}
        </p>
      {/if}
    {/if}
    {#snippet suspendedRows()}
      {#each install.suspended as { id, account } (id)}
        <li>
          <strong>{account}</strong>
          <span class="badge suspended">{suspendedLabel(unavailable)}</span>
        </li>
      {/each}
    {/snippet}
    {#snippet suspendedNote(names: boolean)}
      <WarningNote>
        {#if names}
          <strong>
            Suspended on {install.suspended.map((s) => s.account).join(", ")}.
          </strong>
        {/if}
        The board does not read a suspended installation. Unsuspend it on GitHub,
        then reload this page.
      </WarningNote>
    {/snippet}
    <!-- One suspended beside working ones joins their list, as in the ticket. -->
    {#if install.suspended.length > 0 && install.state !== "installed"}
      {#if !unavailable}
        <p>App suspended on</p>
      {/if}
      <ul class="installs">
        {@render suspendedRows()}
      </ul>
      {@render suspendedNote(false)}
    {/if}
    {#if install.state === "installed"}
      <p>App installed on</p>
      <ul class="installs">
        {#each install.accounts as { id, account } (id)}
          <li>
            <strong>{account}</strong>
            <span class="badge">Connected</span>
          </li>
        {/each}
        {@render suspendedRows()}
      </ul>
      {#if install.suspended.length > 0}
        {@render suspendedNote(true)}
      {/if}
      {#if install.url && install.suspended.length > 0}
        <p>
          {@render githubAnchor(
            install.url,
            "Add or change repositories on GitHub",
          )}
          <span aria-hidden="true">·</span>
          {@render githubAnchor(install.url, "Manage the app on GitHub")}
        </p>
      {:else}
        {@render githubLink(
          install.url,
          "Add or change repositories on GitHub",
        )}
      {/if}
    {:else if install.state === "suspended"}
      {#if install.url}
        <PrimaryLink href={install.url} onfollow={followInstall}>
          Manage the app on GitHub
        </PrimaryLink>
      {/if}
    {:else if linked && !unavailable && !missing}
      {#if install.state === "not-installed"}
        <p>The app is not installed yet.</p>
      {/if}
      {@render githubLink(install.url, "Install the app")}
    {/if}
  {/if}

  {#if linked}
    <div class="account-line">
      <p>
        {#if login}
          Linked GitHub account: <strong>{login}</strong>.
        {:else}
          GitHub account linked.
        {/if}
        <a href="/account.html#linked-accounts">Manage it in Account</a>
      </p>
      {#if settings.githubOAuthNeedsSignIn}
        <p>
          GitHub rejected its sign-in.
          <a href="/account.html#linked-accounts">Sign in again in Account</a>
        </p>
      {/if}
    </div>
  {:else if hasSection}
    <div class="account-line">
      <p>
        No GitHub account linked.
        {#if hasInstallations || settings.githubAppInstalled}
          The board still reads through the App.
        {/if}
        <a href="/account.html#linked-accounts">Link one in Account</a>
      </p>
    </div>
  {/if}
  {#if linked || settings.githubAppInstalled}
    <NotificationsBox
      title="Mentions, assignments and review requests aren’t shown for GitHub"
    >
      <p>
        GitHub only shares notifications with a classic personal access token,
        and the board doesn’t use one. Nothing else is affected.
      </p>
    </NotificationsBox>
  {/if}
</div>

<SignInCheck
  bind:this={check}
  forge="github"
  {warnings}
  blocked={blocked || appBusy}
/>

<style>
  h3 {
    margin: 0 0 8px;
    font-size: 0.9375rem;
    color: var(--ink);
  }
  :global(.connection .github-app:has(+ .installations.bare)) {
    border-bottom: 0;
    padding-bottom: 0;
    margin-bottom: 0;
  }
  :global(.connection .github-app:has(+ .installations.bare))
    > :global(:is(.guide-link, :last-child)) {
    margin-bottom: 0;
  }
  /* Inline, its box spills over the text above it. */
  .account-link {
    display: inline-flex;
    align-items: center;
  }
  .account-line {
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
  }
  .checked:empty {
    margin: 0;
  }
  .installs {
    list-style: none;
    margin: 0 0 8px;
    padding: 0;
  }
  .installs li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
  }
  .badge {
    font-size: 0.75rem;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--good);
    color: var(--good);
  }
  .badge.suspended {
    border-color: var(--critical);
    color: var(--critical);
  }
  /* A link on a line of its own is a target of its own: at least 24px. */
  .install-link {
    display: inline-block;
    padding-block: 3px;
  }
  @media (width <= 760px) {
    .install-link {
      display: inline-flex;
      align-items: center;
      min-height: var(--tap);
    }
  }
</style>
