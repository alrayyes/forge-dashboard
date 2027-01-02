<script lang="ts">
  import { onMount } from "svelte";
  import type { Schema } from "#lib/data/api.js";
  import { goToSignIn } from "#lib/data/sign-in.js";
  import {
    applyTheme,
    clearThemeSavePending,
    getThemeCookie,
    markThemeSavePending,
    setThemeCookie,
    type ThemePreference,
  } from "#lib/ui/theme.js";
  import {
    browserZone,
    formatDateTime,
    setTimezoneSetting,
    timezone,
    zoneNames,
  } from "#lib/time.svelte.js";

  let heading = $state<HTMLHeadingElement>();

  // Where focus goes when the card below this one takes itself away (#8500).
  export function focusHeading() {
    heading?.focus();
  }

  // ---- theme (#352) ----
  // The page seeds it from the cookie (#548) and corrects it once the
  // settings load, so it is bound rather than owned here. Null until then.
  let { theme = $bindable() }: { theme: ThemePreference | null } = $props();
  let themeStatus = $state("");
  let themeStatusKind = $state<"" | "error" | "ok">("");

  // Applies immediately (live preview, no header toggle anywhere to see
  // it take effect otherwise) and saves instantly through its own
  // dedicated endpoint — "set once and forget" (the ticket's own
  // research), not something that waits on the big form's Save button.
  function selectTheme(next: ThemePreference) {
    // The cookie, not theme: a choice made before hydration finds that null.
    const previous = getThemeCookie();
    theme = next;
    applyTheme(next);
    setThemeCookie(next);
    markThemeSavePending();
    themeStatus = "";
    themeStatusKind = "";

    fetch("/api/v1/settings/theme", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      // #548: keepalive so a reload right after picking doesn't stop
      // the browser from actually sending this — without it, a
      // navigation started before the request goes out can drop it
      // outright rather than just delaying the response.
      keepalive: true,
      body: JSON.stringify({ theme: next } satisfies Schema<"ThemeRequest">),
    }).then(
      (res) => {
        if (res.status === 401) {
          goToSignIn();
          return;
        }
        clearThemeSavePending();
        if (res.ok) {
          themeStatus = "Saved.";
          themeStatusKind = "ok";
        } else {
          // A real, observed rejection from the server — roll back for
          // real; the control shouldn't keep showing a choice that
          // didn't stick.
          theme = previous;
          applyTheme(previous);
          setThemeCookie(previous);
          themeStatus = "Could not save theme.";
          themeStatusKind = "error";
        }
      },
      () => {
        // #548: fetch() itself rejecting here is ambiguous — offline,
        // or (just as likely) this very tab navigating away before the
        // request settled, which a reload issued right after picking a
        // theme does every time. Either way we don't know whether the
        // save actually landed, so don't guess by rolling back: leave
        // the pending flag set too, so the next page's own
        // reconciliation (syncThemeFromServer) treats the cookie as
        // still-unconfirmed instead of blindly trusting a GET that may
        // be racing this exact request.
      },
    );
  }

  // The radios' bind:group, which takes no function pair.
  const picked = {
    get theme() {
      return theme;
    },
    // The getter's type includes null; a radio only ever sets a preference.
    set theme(next: ThemePreference | null) {
      if (next !== null) selectTheme(next);
    },
  };

  // ---- time zone (#996) ----
  // "" is the browser's own zone. The shared formatter (#lib/time) reads the
  // saved value, so setting it here redraws every time on the page at once.
  const detectedZone = browserZone();
  let timezoneStatus = $state("");
  let timezoneStatusKind = $state<"" | "error" | "ok">("");
  const zones = $derived(zoneNames(timezone.setting));
  // The zone being previewed is the one picked, "now" is refreshed so the
  // preview reads as a clock, not a snapshot of when the page loaded.
  let previewNow = $state(new Date().toISOString());

  function selectTimezone(next: string) {
    const previous = timezone.setting;
    setTimezoneSetting(next);
    timezoneStatus = "";
    timezoneStatusKind = "";

    fetch("/api/v1/settings/timezone", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        timezone: next,
      } satisfies Schema<"TimezoneRequest">),
    }).then(
      (res) => {
        if (res.status === 401) {
          goToSignIn();
          return;
        }
        if (!res.ok) {
          // A refusal (an unknown name is a 400): the control shouldn't keep
          // showing a choice that didn't stick.
          setTimezoneSetting(previous);
          timezoneStatus = "Could not save time zone.";
          timezoneStatusKind = "error";
          return;
        }
        timezoneStatus = "Saved.";
        timezoneStatusKind = "ok";
      },
      () => {
        setTimezoneSetting(previous);
        timezoneStatus = "Could not save time zone.";
        timezoneStatusKind = "error";
      },
    );
  }

  onMount(() => {
    const clock = setInterval(() => {
      previewNow = new Date().toISOString();
    }, 15000);
    return () => clearInterval(clock);
  });
</script>

<div class="card">
  <h2 tabindex="-1" bind:this={heading}>Appearance</h2>
  <!-- A binding, not onchange: the page is prerendered, and hydration only
       picks up a choice made before it through a binding (#7289). -->
  <fieldset class="theme-segmented">
    <legend class="sr-only">Theme</legend>
    <label>
      <input
        type="radio"
        name="theme"
        value=""
        autocomplete="off"
        bind:group={picked.theme}
      />
      <span>System</span>
    </label>
    <label>
      <input
        type="radio"
        name="theme"
        value="light"
        autocomplete="off"
        bind:group={picked.theme}
      />
      <span>Light</span>
    </label>
    <label>
      <input
        type="radio"
        name="theme"
        value="dark"
        autocomplete="off"
        bind:group={picked.theme}
      />
      <span>Dark</span>
    </label>
  </fieldset>
  <p
    class={`status${themeStatusKind ? ` ${themeStatusKind}` : ""}`}
    id="theme-status"
    role="status"
    aria-live="polite"
  >
    {themeStatus}
  </p>
  <div class="timezone-row">
    <label for="timezone-select">Time zone</label>
    <select
      id="timezone-select"
      value={timezone.setting}
      onchange={(e) => selectTimezone(e.currentTarget.value)}
      aria-describedby="timezone-preview timezone-status"
    >
      <option value="">Browser default ({detectedZone})</option>
      {#each zones as zone (zone)}
        <option value={zone}>{zone}</option>
      {/each}
    </select>
    <span class="timezone-preview" id="timezone-preview">
      Now:
      <time datetime={previewNow}>
        {formatDateTime(previewNow, timezone.setting || detectedZone)}
      </time>
      <span class="timezone-name">
        ({timezone.setting || detectedZone})
      </span>
    </span>
  </div>
  <p
    class={`status${timezoneStatusKind ? ` ${timezoneStatusKind}` : ""}`}
    id="timezone-status"
    role="status"
    aria-live="polite"
  >
    {timezoneStatus}
  </p>
</div>

<style>
  /* A segmented control: real radio inputs hidden behind the pill, so
       keyboard use and screen readers come from the browser. */
  .theme-segmented {
    display: inline-flex;
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    padding: 2px;
    margin: 0 0 8px;
    gap: 2px;
  }
  .theme-segmented label {
    position: relative;
    display: inline-flex;
  }
  .theme-segmented input {
    position: absolute;
    inset: 0;
    margin: 0;
    min-width: 0;
    opacity: 0;
  }
  .theme-segmented span {
    display: inline-flex;
    align-items: center;
    padding: 5px 12px;
    border-radius: 999px;
    font-size: 0.75rem;
    color: var(--ink-2);
    cursor: pointer;
  }
  /* The chosen theme is state, so it takes the tint of a selected filter
     (#6851). The edge is an outline: a border would move the segments. */
  .theme-segmented input:checked + span {
    background: var(--accent-tint);
    color: var(--accent-text);
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }
  .theme-segmented input:focus-visible + span {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  @media (forced-colors: active) {
    .theme-segmented input:checked + span {
      outline: 2px solid Highlight;
      outline-offset: -2px;
    }
    .theme-segmented input:checked:focus-visible + span {
      outline-width: 4px;
    }
  }
  .timezone-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    margin-top: 16px;
  }
  .timezone-row label {
    font-size: 0.84375rem;
    color: var(--ink-2);
  }
  #timezone-select {
    font-family: inherit;
    font-size: 0.84375rem;
    padding: 9px 11px;
    border-radius: 8px;
    border: 1px solid var(--control-border);
    background: var(--surface-sunken);
    color: var(--ink);
    max-width: 100%;
  }
  /* On a phone the label sits above a select as wide as the card. At 320px
       the card's inside is 234px and "Browser default (Europe/Amsterdam)" is
       236px at 13.5px, so this card alone trims its side padding to 14px and
       the select takes 12px type; web/src/routes/(app)/settings/settings-page.component.ts pins
       that the text fits (#3366). */
  @media (width <= 760px) {
    .card:has(#timezone-select) {
      padding-inline: 14px;
    }
    .timezone-row label {
      flex-basis: 100%;
    }
    #timezone-select {
      width: 100%;
      font-size: 0.75rem;
      padding: 9px 3px 9px 6px;
    }
  }
  .timezone-preview {
    font-size: 0.8125rem;
    color: var(--ink-3);
    overflow-wrap: anywhere;
  }
</style>
