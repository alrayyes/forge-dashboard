<!--
@component
The Settings card that turns on notices for this device (#8043). The browser's
own question comes only from pressing the switch, never from loading the page,
and what the card shows is decided from facts about the device (card-state).
`deps` and `env` are the browser and the server and what the device is, which
a test passes in.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import LoadingRows from "../../ui/LoadingRows.svelte";
  import Switch from "../../ui/Switch.svelte";
  import { goToSignIn } from "../../data/sign-in.js";
  import { browserDeps, pushSupported } from "./browser-deps.js";
  import {
    blockedSteps,
    cardState,
    EVENT_CHOICES,
    type DeviceFacts,
    type EventKey,
    type Permission,
  } from "./card-state.js";
  import {
    loadChoices,
    saveChoices,
    sendTest,
    turnOff,
    turnOn,
    type Choices,
    type Deps,
  } from "./device-flow.js";

  type Env = {
    ios: boolean;
    installed: boolean;
    supported: boolean;
    subscribed: boolean;
    agent: string;
    touch: boolean;
  };

  let { deps, env }: { deps?: Deps; env?: Partial<Env> } = $props();

  // Unknown until mounted: the page is prerendered, with no browser to ask.
  let facts = $state<DeviceFacts | null>(null);
  let agent = $state("");
  let touch = $state(false);
  let choices = $state<Choices | null>(null);
  let choiceNote = $state("");
  let deviceLimit = $state(false);
  // Set when the browser, not the server, could not register this device.
  let browserError = $state<string | null>(null);
  let savingKey = $state<EventKey | null>(null);
  let working = $state(false);
  let testNote = $state("");
  let testing = $state(false);

  const view = $derived(facts ? cardState(facts) : null);
  const readingChoices = $derived(view === "on" && !choices && !choiceNote);
  const heard = EVENT_CHOICES.filter((c) => c.heard);

  function browser(): Deps {
    return deps ?? browserDeps();
  }

  async function loadShared() {
    const loaded = await loadChoices(browser());
    if (loaded.kind === "ok") choices = loaded.choices;
    else if (loaded.kind === "signin") goToSignIn();
    else if (loaded.kind === "unavailable")
      choiceNote = "This server isn’t set up to send notifications.";
    else choiceNote = "Couldn’t load your choices. Reload to try again.";
  }

  onMount(async () => {
    const found = env?.agent ?? navigator.userAgent;
    agent = found;
    touch = env?.touch ?? navigator.maxTouchPoints > 0;
    const supported = env?.supported ?? pushSupported();
    const permission: Permission = supported
      ? browser().permission()
      : "default";
    let subscribed = env?.subscribed;
    if (subscribed === undefined)
      subscribed =
        supported &&
        permission === "granted" &&
        (await browser().currentEndpoint()) !== null;
    facts = {
      // An iPad asks for the desktop site and calls itself a Mac.
      ios:
        env?.ios ??
        (/iPhone|iPad|iPod/.test(found) ||
          (/Macintosh/.test(found) && navigator.maxTouchPoints > 1)),
      installed:
        env?.installed ??
        window.matchMedia("(display-mode: standalone)").matches,
      supported,
      permission,
      subscribed,
      asking: false,
      saveFailed: false,
    };
    if (subscribed) await loadShared();
  });

  function change(next: Partial<DeviceFacts>) {
    if (facts) facts = { ...facts, ...next };
  }

  // requestPermission has to start inside the press, before any await.
  async function pressMaster() {
    if (!facts || working) return;
    working = true;
    testNote = "";
    if (facts.subscribed) {
      const result = await turnOff(browser());
      if (result === "off") {
        change({ subscribed: false, saveFailed: false });
        choices = null;
        choiceNote = "";
      } else choiceNote = "Couldn’t turn notifications off. Try again.";
    } else {
      deviceLimit = false;
      browserError = null;
      change({ asking: true, saveFailed: false });
      const out = await turnOn(browser());
      change({ asking: false });
      if (out.kind === "on") {
        change({ subscribed: true, permission: "granted" });
        choices = out.choices;
        choiceNote = "";
      } else if (out.kind === "blocked") change({ permission: "denied" });
      else if (out.kind === "signin") goToSignIn();
      else if (out.kind === "full") {
        deviceLimit = true;
        change({ saveFailed: true });
      } else if (out.kind === "browser") {
        browserError = out.name;
        change({ saveFailed: true });
      } else if (out.kind === "failed") change({ saveFailed: true });
    }
    working = false;
  }

  async function pressChoice(key: EventKey) {
    if (!choices || savingKey) return;
    const before = choices;
    const next = { ...before, [key]: !before[key] };
    savingKey = key;
    choices = next;
    choiceNote = "";
    if ((await saveChoices(browser(), next)) === "failed") {
      choices = before;
      choiceNote = "Couldn’t save that choice. Try again.";
    }
    savingKey = null;
  }

  async function pressTest() {
    testing = true;
    testNote =
      (await sendTest(browser())) === "sent"
        ? "Test sent. It should arrive in a moment."
        : "Couldn’t send the test. Turn notifications off and on again, then retry.";
    testing = false;
  }

  const blocked = $derived(view === "blocked");
  const inert = $derived(
    view === "ios-not-installed" || view === "unsupported" || blocked,
  );
</script>

<div
  class="card"
  id="notifications-card"
  aria-busy={readingChoices ? "true" : undefined}
>
  <h2>Notifications</h2>
  <p class="field-hint">
    Hear about the things that need you while the board is closed.
    <a href="/help/turn-on-notifications">How it works</a>
  </p>

  {#if facts && view}
    <Switch
      label="Notifications on this device"
      class="notice-switch"
      checked={view === "on"}
      busy={working}
      unavailable={inert}
      onpress={() => void pressMaster()}
      aria-describedby="notifications-state"
    />

    <div id="notifications-state" class="notice-state">
      {#if view === "ios-not-installed"}
        <div class="notice-box">
          <h3>Put the board on your Home Screen first.</h3>
          <p>
            An iPhone or iPad only sends notifications to an installed web app.
          </p>
          <ol>
            <li>In Safari, choose Share, then Add to Home Screen.</li>
            <li>
              Open Forge Board from your Home Screen and sign in. It signs in
              separately from Safari.
            </li>
            <li>Come back to Settings there and turn notifications on.</li>
          </ol>
        </div>
      {:else if view === "unsupported"}
        <div class="notice-box">
          <h3>This browser can’t show notifications.</h3>
          <p>
            Open the board in a current version of Chrome, Edge, Firefox or
            Safari and turn them on there. Devices you already turned on keep
            getting them.
          </p>
        </div>
      {:else if view === "blocked"}
        <div class="notice-box">
          <h3>Your browser is blocking notifications from the board.</h3>
          <p>It won’t ask again by itself. To allow them:</p>
          <ol>
            {#each blockedSteps(agent, touch) as step (step)}
              <li>{step}</li>
            {/each}
          </ol>
        </div>
      {:else if view === "asking"}
        <p role="status">Waiting for your answer to the browser’s question.</p>
      {:else if view === "on"}
        {#if readingChoices}
          <LoadingRows message="Loading your choices…" />
        {/if}
        {#if choices}
          <h3>Tell me when</h3>
          {#each EVENT_CHOICES as choice (choice.key)}
            <div class="notice-choice">
              <Switch
                label={choice.label}
                class="notice-switch"
                checked={choices?.[choice.key] ?? false}
                busy={savingKey === choice.key}
                unavailable={!choices}
                onpress={() => void pressChoice(choice.key)}
                aria-describedby={`notice-hint-${choice.key}`}
              />
              <span class="field-hint" id={`notice-hint-${choice.key}`}>
                {choice.hint}
              </span>
            </div>
          {/each}
          <p class="notice-note">
            These choices count for every device you turn on.
          </p>
          <button
            type="button"
            class="btn btn-secondary notice-test"
            disabled={testing}
            onclick={() => void pressTest()}
          >
            Send a test
          </button>
        {/if}
      {:else}
        {#if view === "failed" && deviceLimit}
          <p class="status error" role="alert">
            Twenty devices already have notifications on, the most the board
            keeps. Turn one off first, on a device you no longer use, then try
            this switch again.
          </p>
        {:else if view === "failed" && browserError}
          <p class="status error" role="alert">
            Your browser couldn’t register this device with its push service.
            Try the switch again.
          </p>
          <p class="field-hint">
            Chromium browsers need Google’s push service, which isn’t available
            without Google Play Services. Firefox on Android uses its own.
          </p>
          <p class="field-hint">Error: {browserError}</p>
        {:else if view === "failed"}
          <p class="status error" role="alert">
            Couldn’t turn notifications on. The server didn’t save this device.
            Try the switch again.
          </p>
        {:else}
          <p>
            Off. When you turn this on, your browser asks if the board may send
            notifications.
          </p>
        {/if}
        <h3>What you’d hear about</h3>
        <ul>
          {#each heard as choice (choice.key)}
            <li>{choice.label}</li>
          {/each}
        </ul>
        <p class="field-hint">You can switch each one off afterwards.</p>
      {/if}
      <p class="status" role="status" aria-live="polite">
        {choiceNote}{testNote}
      </p>
    </div>
  {/if}
</div>

<style>
  .notice-state {
    margin-top: 0.75rem;
    display: grid;
    gap: 0.5rem;
  }
  .notice-box {
    border: 1px solid var(--warning-border, currentColor);
    border-radius: 0.5rem;
    padding: 0.75rem 1rem;
  }
  .notice-box h3,
  .notice-state h3 {
    margin: 0;
    font-size: 1rem;
  }
  .notice-box p,
  .notice-box ol {
    margin: 0.5rem 0 0;
  }
  /* A settings row: the label on the left, the switch on the right, and the
     hint under the label in smaller, muted text. */
  .notice-choice {
    display: grid;
    gap: 0.125rem;
    padding-block: 0.25rem 0.625rem;
    border-top: 1px solid var(--border);
  }
  .notice-choice .field-hint {
    font-size: 0.8125rem;
    color: var(--ink-3);
  }
  .notice-note {
    margin: 0.5rem 0 0;
    font-size: 0.8125rem;
    color: var(--ink-3);
  }
  .notice-test {
    justify-self: start;
  }
  :global(.notice-switch) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    inline-size: 100%;
    min-block-size: 44px;
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--ink);
    text-align: start;
    cursor: pointer;
  }
  :global(.notice-switch .row-action-switch) {
    inline-size: 34px;
    block-size: 20px;
    border-radius: 10px;
  }
  :global(.notice-switch .row-action-thumb) {
    inline-size: 12px;
    block-size: 12px;
    border-width: 6px;
  }
</style>
