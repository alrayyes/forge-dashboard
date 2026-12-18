<script lang="ts">
  import { beforeNavigate } from "$app/navigation";
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { dashboardRead } from "#lib/dashboard-read.svelte.js";
  import { decideLeave } from "#lib/settings-leave.js";
  import { settingsDescription } from "#lib/forge-copy.js";
  import AppHeldAutoMergeSection from "#lib/AppHeldAutoMergeSection.svelte";
  import DisplaySection from "#lib/DisplaySection.svelte";
  import InstallHelp from "#lib/InstallHelp.svelte";
  import IssuesSection from "#lib/IssuesSection.svelte";
  import PullRequestBehaviorSection from "#lib/PullRequestBehaviorSection.svelte";
  import { IntegrationsSection } from "#lib/features/integrations/index.js";
  import SettingsNav from "#lib/SettingsNav.svelte";
  import RepositoriesSection from "#lib/RepositoriesSection.svelte";
  import {
    DEFAULT_GROUP,
    groupFromHash,
    type SettingsGroupId,
  } from "#lib/settings-groups.js";
  import {
    addIgnoredTitle,
    countsArePending,
    countsHaveAnswer,
    ignoredCountsFrom,
    nextCountRetry,
    issueSettingsFrom,
  } from "#lib/issue-settings.js";
  import type { Schema } from "#lib/data/api.js";
  import {
    ConnectionsForm,
    ConnectionsSection,
    FIELD_LABELS,
  } from "#lib/features/connections/index.js";
  import {
    getThemeCookie,
    isThemeSavePending,
    themePickCount,
    type ThemePreference,
  } from "#lib/theme.js";
  import {
    behaviourBody,
    behaviourFailure,
    behaviourNoteText,
    behaviourSaveError,
    type BehaviourError,
    type BehaviourField,
  } from "#lib/behaviour-save.js";
  import { loadTimezone } from "#lib/time.svelte.js";
  import { goToSignIn } from "#lib/data/sign-in.js";

  type SettingsResponse = Schema<"SettingsResponse">;

  // ---- Connections: the values, the save and the sign-ins live in the form ----
  const connections = new ConnectionsForm({
    loaded: () => settingsLoaded,
    reveal: (target) => revealGroup(target),
  });

  let botRebaseLabel = $state("");

  // ---- Issues (#1630): the server keeps both and applies them to what it
  // sends, so this form only edits them. A save sends both, even when it was
  // for something else.
  let hideDependencyDashboard = $state(false);
  let ignoredTitles = $state<string[]>([]);
  // What each saved pattern hides (#1676), keyed by pattern, straight from
  // the server's last GET or PUT. null: the server sent no counts, so the page
  // shows none. savedTitles tells a pattern the server has counted from one
  // just added in the form.
  let ignoredCounts = $state<Map<string, number | null> | null>(null);
  let savedTitles = $state<Set<string>>(new Set());
  let ignoredPattern = $state("");
  let ignoredError = $state("");
  function describedBy(field: string, base: string): string {
    return connections.fieldErrors[field]
      ? `${base}-hint ${base}-error`
      : `${base}-hint`;
  }
  // Set once the person edits either, so the load landing late never
  // clobbers an edit in flight.
  let issueSettingsTouched = false;
  // Saving replaces the stored settings, so a form that never read them must
  // not send its empty defaults over them.
  let settingsLoaded = $state(false);
  const SETTINGS_NOT_LOADED =
    "Settings could not be loaded; saving is turned off so nothing is overwritten. Reload the page.";

  // After a save whose counts all came back null, re-read the saved settings
  // a few times for the numbers (#1676). Only the counts are taken from the
  // answer, never the form fields. A run token ends stale answers.
  let countingPending = $state(false);
  let countingRun = 0;
  let countingTimer: ReturnType<typeof setTimeout> | undefined;

  function stopCounting() {
    countingRun++;
    clearTimeout(countingTimer);
    countingTimer = undefined;
    countingPending = false;
  }

  function startCounting() {
    stopCounting();
    countingPending = true;
    const run = countingRun;
    let done = 0;
    const schedule = () => {
      const delay = nextCountRetry(done);
      if (delay === null) {
        countingPending = false;
        return;
      }
      countingTimer = setTimeout(() => {
        done++;
        fetch("/api/v1/settings", {
          headers: { Accept: "application/json" },
          credentials: "same-origin",
        })
          .then((res) => (res.ok ? res.json() : null))
          .catch(() => null)
          .then((data) => {
            if (run !== countingRun) return;
            const counts = data ? ignoredCountsFrom(data) : null;
            if (countsHaveAnswer(counts)) {
              ignoredCounts = counts;
              countingPending = false;
              return;
            }
            schedule();
          });
      }, delay);
    };
    schedule();
  }

  onDestroy(stopCounting);

  function addIgnoredPattern() {
    // Enter works before the load, and an edit then would stop the saved
    // list being applied. What was typed stays in the field.
    if (!settingsLoaded) return;
    stopCounting();
    issueSettingsTouched = true;
    const typed = ignoredPattern;
    const added = addIgnoredTitle(ignoredTitles, ignoredPattern);
    const changed = added.list !== ignoredTitles;
    ignoredTitles = added.list;
    ignoredError = added.error ?? "";
    if (added.error) return;
    ignoredPattern = "";
    // An empty or repeated pattern adds nothing, so nothing is saved.
    if (changed) saveBehaviour("ignoredTitles", typed);
  }

  function removeIgnoredPattern(pattern: string) {
    stopCounting();
    issueSettingsTouched = true;
    const at = ignoredTitles.indexOf(pattern);
    ignoredTitles = ignoredTitles.filter((p) => p !== pattern);
    ignoredError = "";
    saveBehaviour("ignoredTitles");
    // The clicked button leaves the page; keep the keyboard's place: the
    // entry that took its spot, else the one before it, else the field.
    void tick().then(() => {
      const buttons = document.querySelectorAll<HTMLElement>(
        "#ignored-titles .btn-remove",
      );
      (
        buttons[Math.min(at, buttons.length - 1)] ??
        document.getElementById("ignored-pattern")
      )?.focus();
    });
  }

  function onIgnoredPatternKeydown(e: KeyboardEvent) {
    // Enter adds the pattern; it must not save the whole form.
    if (e.key !== "Enter") return;
    e.preventDefault();
    addIgnoredPattern();
  }

  // ---- Behaviour saves as it changes (#6206) ----
  // Each change sends only its own field: the server keeps the rest (#6205).
  // One note beside the rebase label and one under the Issues card say how it
  // went.
  type Note = { text: string; kind: "" | "error" | "ok" };
  const NO_NOTE: Note = { text: "", kind: "" };
  let labelNote = $state<Note>(NO_NOTE);
  let issuesNote = $state<Note>(NO_NOTE);
  // What the server holds for each, to take a refused change back to, and the
  // label last sent, so Enter then blur sends it once.
  let savedLabel = "";
  let labelSent = "";
  let savedHideDependencyDashboard = false;
  let savedIgnoredTitles: string[] = [];
  // Saves run one after another, so the server sees them in the order made.
  let behaviourQueue: Promise<void> = Promise.resolve();

  function saveBehaviour(field: BehaviourField, restore?: string) {
    behaviourQueue = behaviourQueue.then(() =>
      sendBehaviour(field, restore).catch(() => {}),
    );
  }

  // The server took the change: remember what it holds now.
  function applySaved(
    field: BehaviourField,
    answer: SettingsResponse,
    sentLabel: string,
  ) {
    const issues = issueSettingsFrom(answer);
    if (field === "botRebaseLabel") {
      savedLabel = answer.botRebaseLabel || "";
      // Show what was kept (trimmed), unless typing went on meanwhile.
      if (botRebaseLabel.trim() === sentLabel) botRebaseLabel = savedLabel;
    } else {
      savedHideDependencyDashboard = issues.hideDependencyDashboard;
      savedIgnoredTitles = issues.ignoredTitles;
    }
    if (field === "ignoredTitles") {
      ignoredCounts = ignoredCountsFrom(answer);
      savedTitles = new Set(issues.ignoredTitles);
      if (countsArePending(issues.ignoredTitles, ignoredCounts))
        startCounting();
    }
    connections.fieldErrors = { ...connections.fieldErrors, [field]: "" };
  }

  // The server refused it: take the change back to what it holds.
  function revertRefused(
    field: BehaviourField,
    message: string,
    restore?: string,
  ) {
    if (field === "botRebaseLabel") {
      // Typed text stays so it can be fixed; the server named the field.
      labelSent = savedLabel;
      connections.fieldErrors = {
        ...connections.fieldErrors,
        botRebaseLabel: message,
      };
    } else if (field === "hideDependencyDashboard") {
      hideDependencyDashboard = savedHideDependencyDashboard;
    } else {
      ignoredTitles = savedIgnoredTitles;
      // A pattern refused on Add goes back where it was typed.
      // Unless something else was typed there while it was being saved.
      if (restore !== undefined && ignoredPattern === "")
        ignoredPattern = restore;
      ignoredError = message;
      void tick().then(() =>
        document.getElementById("ignored-pattern")?.focus(),
      );
    }
  }

  async function sendBehaviour(field: BehaviourField, restore?: string) {
    if (!settingsLoaded) return;
    const setNote = (note: Note) =>
      field === "botRebaseLabel" ? (labelNote = note) : (issuesNote = note);
    // Read now, not when it was asked for, so a refusal earlier in the queue
    // has already taken its change back.
    const sentLabel = botRebaseLabel.trim();
    const body = behaviourBody(field, {
      botRebaseLabel,
      hideDependencyDashboard,
      ignoredTitles,
    });
    setNote({ text: "Saving…", kind: "" });
    if (field === "ignoredTitles") stopCounting();
    try {
      const res = await fetch("/api/v1/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        goToSignIn();
        return;
      }
      const data = await res.json();
      if (!res.ok) throw behaviourSaveError(data as Schema<"Error">);
      applySaved(field, data as SettingsResponse, sentLabel);
      setNote({ text: "Saved.", kind: "ok" });
    } catch (e) {
      const message = behaviourFailure(e as BehaviourError, FIELD_LABELS);
      revertRefused(field, message, restore);
      setNote({
        text: behaviourNoteText(field, message),
        kind: "error",
      });
    }
  }

  function saveLabel() {
    const next = botRebaseLabel.trim();
    if (next === labelSent) return;
    labelSent = next;
    saveBehaviour("botRebaseLabel");
  }

  function onLabelKeydown(e: KeyboardEvent) {
    // Enter saves the label; it must not save Connections.
    if (e.key !== "Enter") return;
    e.preventDefault();
    saveLabel();
  }

  // The Display section's own control. Null, so no radio is checked, until the
  // page has hydrated: the prerendered HTML can't know the saved theme, and
  // any radio it checked would hide a pick of that one, or undo a pick of
  // another (#7289). onMount seeds it from the cookie (#548).
  let theme = $state<ThemePreference | null>(null);
  // Taken before hydration applies a choice made ahead of it.
  const picksAtStart = themePickCount();

  // The open group lives in the URL hash. Every group's cards stay in the
  // page (hidden, so out of the reading order) and unsaved edits survive a
  // switch.
  let group = $state<SettingsGroupId>(DEFAULT_GROUP);

  // Opens a group without adding a history entry: the page moved the user,
  // the user didn't choose to navigate, so Back shouldn't step through it.
  async function revealGroup(target: SettingsGroupId) {
    if (group !== target) {
      group = target;
      history.replaceState(history.state, "", `#${target}`);
    }
    await tick();
  }

  // The groups a sign-in would discard: it leaves the page. In Behaviour only
  // what is typed and not yet saved counts: a pattern not added, a label not
  // yet left.
  const unsavedGroups = $derived.by(() => {
    const groups: string[] = [];
    if (connections.unsaved) groups.push("Connections");
    if (ignoredPattern.trim() || botRebaseLabel.trim() !== labelSent)
      groups.push("Behaviour");
    return groups;
  });

  const unsavedIds = $derived<SettingsGroupId[]>([
    ...(connections.changed.length ? (["connections"] as const) : []),
    ...(ignoredPattern.trim() || botRebaseLabel.trim() !== labelSent
      ? (["behaviour"] as const)
      : []),
  ]);
  // Leaving with edits that are not saved asks first. Following a link in
  // the app asks here; closing or reloading gets the browser's own prompt.
  beforeNavigate((nav) => {
    const verdict = decideLeave({
      unsavedIds,
      nav: {
        type: nav.type,
        willUnload: nav.willUnload,
        from: nav.from?.url.pathname ?? "",
        to: nav.to?.url.pathname ?? null,
      },
      confirm: () =>
        window.confirm(
          "You have unsaved changes on this page. Leave and discard them?",
        ),
    });
    if (verdict === "cancel") nav.cancel();
  });

  // The card a link names, until it has been scrolled to. A card drawn from
  // what the first read taught the page isn't there yet when the link is
  // followed, so the read's arrival tries again.
  let anchorWaiting = "";

  async function scrollToAnchor() {
    if (!anchorWaiting) return;
    await tick();
    const card = document.getElementById(anchorWaiting);
    if (!card) return;
    anchorWaiting = "";
    card.scrollIntoView();
  }

  async function openFromHash() {
    const target = groupFromHash(window.location.hash);
    group = target.group;
    anchorWaiting = target.anchor ?? "";
    await scrollToAnchor();
    // Data is already here, so a card that isn't drawn now never will be.
    if (dashboardRead.data) anchorWaiting = "";
  }

  // Only the first read that arrives after the link counts: a card that isn't
  // drawn by then (a forge the dashboard doesn't drive) never will be, and a
  // later stream update must not scroll the page back.
  $effect(() => {
    if (!dashboardRead.data) return;
    untrack(async () => {
      await scrollToAnchor();
      anchorWaiting = "";
    });
  });

  // The forge registry is plain module state, so read it through the first
  // dashboard read, which registers capabilities before it sets the data.
  const metaDescription = $derived.by(() => {
    void dashboardRead.data;
    return settingsDescription();
  });

  onMount(() => {
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    connections.start();
    loadTimezone();
    // After tick, which lets a choice made before hydration apply first.
    tick().then(() => {
      if (themePickCount() === picksAtStart) theme = getThemeCookie();
    });

    fetch("/api/v1/settings", { headers: { Accept: "application/json" } })
      .then((res) => {
        if (res.status === 401) {
          goToSignIn();
          return null;
        }
        return res.ok
          ? res.json()
          : Promise.reject(
              new Error(`could not load settings (${res.status})`),
            );
      })
      .then((data: SettingsResponse | null) => {
        if (!data) return;
        settingsLoaded = true;
        connections.load(data);
        savedLabel = data.botRebaseLabel || "";
        if (!botRebaseLabel) {
          botRebaseLabel = savedLabel;
          labelSent = savedLabel;
        }
        const issueSettings = issueSettingsFrom(data);
        savedHideDependencyDashboard = issueSettings.hideDependencyDashboard;
        savedIgnoredTitles = issueSettings.ignoredTitles;
        if (!issueSettingsTouched) {
          hideDependencyDashboard = issueSettings.hideDependencyDashboard;
          ignoredTitles = issueSettings.ignoredTitles;
          ignoredCounts = ignoredCountsFrom(data);
          savedTitles = new Set(issueSettings.ignoredTitles);
        }
        // Just the control's own displayed value — (app)/+layout.svelte's
        // syncThemeFromServer already applies the theme itself and syncs
        // the cookie on every page, this one included. Skipped while a
        // save is still pending (#548): this response can be racing
        // that save's own reconciliation, and trusting it over the
        // cookie already seeded above would show the wrong control
        // checked for exactly the reload this ticket is about. Skipped too
        // after a pick this response may predate (#7289).
        if (!isThemeSavePending() && themePickCount() === picksAtStart) {
          theme = data.theme || "";
        }
      })
      .catch(() => {
        connections.notLoaded(SETTINGS_NOT_LOADED);
        labelNote = { text: SETTINGS_NOT_LOADED, kind: "error" };
        issuesNote = { text: SETTINGS_NOT_LOADED, kind: "error" };
      });

    return () => {
      window.removeEventListener("hashchange", openFromHash);
    };
  });
</script>

<svelte:head>
  <title>Settings — Forge Board</title>
  <meta name="description" content={metaDescription} />
  <style>
    .settings-wrap {
      max-width: 720px;
      margin: 0 auto;
      padding: 28px 0 64px;
    }
    .settings-header {
      margin-bottom: 22px;
    }
    .settings-layout {
      display: grid;
      grid-template-columns: 168px minmax(0, 1fr);
      gap: 24px;
      align-items: start;
    }
    .settings-panels {
      min-width: 0;
      /* One gap under every card and under each Save row (#4851, #4864). */
      --card-gap: 18px;
    }
    @media (width <= 760px) {
      .settings-layout {
        grid-template-columns: minmax(0, 1fr);
        gap: 16px;
      }
    }
    .settings-header h1 {
      font-size: 1.1875rem;
      margin: 0;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 22px 22px 20px;
      margin-bottom: var(--card-gap);
    }
    .card h2 {
      font-size: 0.8125rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--ink-2);
      margin: 0 0 4px;
    }
    .card .token-heading {
      margin: 0 0 4px;
      font-size: 0.9375rem;
    }
    .card .hint {
      font-size: 0.78125rem;
      color: var(--ink-3);
      margin: 0 0 16px;
    }
    /* Nothing hangs below the last thing in a card (#1109). */
    .card > :last-child,
    .card .field:last-of-type,
    .card .field:last-of-type > :last-child {
      margin-bottom: 0;
    }
    .card .hint a {
      color: var(--accent);
    }
    .field {
      margin-bottom: 14px;
    }
    .field:last-child {
      margin-bottom: 0;
    }
    .field label {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 0.78125rem;
      color: var(--ink-2);
      margin-bottom: 5px;
    }
    .field label .configured {
      font-size: 0.75rem;
      font-weight: 500;
      color: var(--good);
      background: var(--good-bg);
      border-radius: 999px;
      padding: 1px 8px;
    }
    .field input {
      width: 100%;
      font-family: inherit;
      font-size: 0.84375rem;
      padding: 9px 11px;
      border-radius: 8px;
      border: 1px solid var(--control-border);
      background: var(--surface-sunken);
      color: var(--ink);
    }
    .field input:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
    }
    .token-input {
      position: relative;
    }
    /* --reserved is measured from the buttons by reserveButtons, so it
       follows the text size. The pixel values are the first-paint fallback. */
    .token-input input {
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-variant-numeric: tabular-nums;
      padding-right: var(--reserved, 58px);
    }
    /* A phone gives each button a 44px hit area (--tap), as tall as the
       field itself, so the button would cover the field's border. The field
       grows to hold the button, its 5px margin and the focus ring. The
       shared min-height rule in style.css has (0,3,3) specificity, because
       :is() takes its most specific argument, so the repeated class here is
       what outranks it. */
    @media (width <= 760px) {
      :root
        body
        .token-input.token-input
        input:not([type="checkbox"], [type="radio"]) {
        min-height: calc(var(--tap) + 12px);
      }
    }
    .token-toggle {
      position: absolute;
      right: 5px;
      top: 50%;
      transform: translateY(-50%);
      font-family: inherit;
      font-size: 0.75rem;
      font-weight: 500;
      padding: 5px 9px;
      border-radius: 6px;
      border: 1px solid var(--border-strong);
      background: var(--surface);
      color: var(--ink-2);
      cursor: pointer;
    }
    .token-toggle:hover {
      color: var(--ink);
    }
    .token-toggle:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
    }
    /* A card's intro paragraphs sit outside any .field and run to several
       lines, so 13px rather than the 12px of a one-line hint. */
    .card > .field-hint {
      font-size: 0.8125rem;
      color: var(--ink-3);
    }
    .field .field-hint {
      font-size: 0.75rem;
      color: var(--ink-3);
      margin-top: 4px;
    }
    .avatar-skipped {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      margin: 4px 0 0;
      padding: 12px 14px;
      font-size: 0.875rem;
      line-height: 1.5;
      color: var(--warning);
      background: var(--warning-bg);
      border: 1px solid var(--warning);
      border-radius: 8px;
    }
    .avatar-skipped svg {
      flex: none;
      margin-top: 1px;
    }
    .avatar-skipped code {
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-size: 0.8125rem;
      overflow-wrap: anywhere;
    }
    .field .field-hint code {
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-size: 0.75rem;
      background: var(--surface-sunken);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 1px 4px;
    }
    .field .field-hint a {
      display: inline-block;
      margin-top: 2px;
      color: var(--accent);
    }
    .field .field-hint a:not([href]) {
      color: var(--ink-3);
      pointer-events: none;
    }
    .field .field-hint p {
      margin: 0 0 6px;
    }
    .field .field-hint p:last-child {
      margin-bottom: 0;
    }
    .field .field-hint ul {
      margin: 2px 0 6px;
      padding-left: 18px;
    }
    .field .field-hint li {
      margin-bottom: 2px;
    }
    .actions {
      display: flex;
      align-items: center;
      gap: 12px;
      /* The row ends a block like a card does, so it leaves the same room
         under it as the cards' margin (#4851). */
      margin: 4px 0 var(--card-gap);
    }
    .btn {
      font-family: inherit;
      font-size: 0.84375rem;
      font-weight: 500;
      padding: 10px 16px;
      border-radius: 8px;
      border: 1px solid transparent;
      cursor: pointer;
    }
    .save-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 12px;
    }
    /* On a phone the bar follows the person down the long Connections group,
       held just above the fixed bottom tab bar: its height, the gap over it
       and the safe-area inset, as style.css clears them for focus (#6206).
       The bar shows up to 760px (#6170), and so does this. */
    @media (width <= 760px) {
      .actions:has(.save-bar) {
        position: sticky;
        bottom: calc(
          var(--bottom-nav-h, 66px) + 12px + env(safe-area-inset-bottom, 0px) +
            var(--text-grow, 0px)
        );
        z-index: 15;
        padding: 10px 0;
        background: var(--surface);
        border-top: 1px solid var(--border);
      }
    }
    .save-bar-text {
      margin: 0;
      font-size: 0.84375rem;
      color: var(--ink-2);
    }
    .btn-secondary {
      background: transparent;
      color: var(--ink);
      border-color: var(--border);
    }
    .btn-primary {
      background: var(--accent);
      color: var(--accent-ink);
    }
    .btn-primary:hover {
      filter: brightness(1.05);
    }
    .field input[readonly] {
      background: var(--surface-sunken);
      color: var(--ink-2);
    }
    /* The sign-in part of a forge's card, above its saved credentials. */
    .connection {
      font-size: 0.8125rem;
      border-bottom: 1px solid var(--border);
      padding-bottom: 16px;
      margin-bottom: 16px;
    }
    .connection p,
    .connection li {
      margin: 0 0 8px;
      color: var(--ink-2);
    }
    .connection ul {
      list-style: none;
      margin: 0 0 8px;
      padding: 0;
    }
    .connection .connection-status {
      color: var(--ink);
      font-weight: 500;
    }
    .connection a {
      color: var(--accent);
    }
    .connection code {
      font-family: var(--mono, ui-monospace, monospace);
      font-size: 0.78125rem;
      overflow-wrap: anywhere;
    }
    .connection .btn-secondary {
      background: var(--surface-sunken);
      color: var(--ink);
      border-color: var(--border-strong);
    }
    .connection .btn-small {
      padding: 4px 10px;
      font-size: 0.78125rem;
    }
    .connection .problem {
      color: var(--critical);
    }
    .connection .setup-failed {
      margin-bottom: 16px;
    }
    /* The card's last field has no margin of its own, but the sign-in's last
       field has its button after it. */
    .connection .field:last-of-type {
      margin-bottom: 14px;
    }
    .connection .problem:focus {
      outline: 2px solid var(--critical);
      outline-offset: 2px;
    }
    @media (width <= 760px) {
      .connection .btn-primary {
        width: 100%;
        justify-content: center;
      }
    }
    .btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
    .status {
      font-size: 0.78125rem;
      min-height: 1.4em;
    }
    /* The live region stays in the page for screen readers, but an empty one
       takes no room (#1109). */
    .status:empty {
      min-height: 0;
      margin: 0;
    }
    .status:not(:empty) {
      margin: 8px 0 0;
    }
    .status.error {
      color: var(--critical);
    }
    .status.ok {
      color: var(--good);
    }
    .check-row {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 0.84375rem;
      color: var(--ink);
      margin: 12px 0 4px;
    }
    #issue-settings h3 {
      font-size: 0.875rem;
      margin: 18px 0 4px;
    }
    #issue-settings .entry-list li {
      gap: 12px;
    }
    #issue-settings .entry-list code {
      overflow-wrap: anywhere;
      min-width: 0;
    }
    /* The pattern and its count; the count wraps under a long pattern. */
    #issue-settings .pattern-text {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 10px;
      min-width: 0;
    }
    /* Token styles for a saved pattern (#4852). Each class has a text style as
       well as a colour, so colour is never the only carrier and the styles
       still show with forced colours on. Weight and slant keep a monospace
       glyph the same width, so a row wraps exactly as before. */
    #issue-settings .rx-literal {
      color: var(--ink);
    }
    #issue-settings .rx-anchor {
      color: var(--merged);
      font-weight: 700;
    }
    #issue-settings .rx-escape {
      color: var(--warning);
      font-style: italic;
    }
    #issue-settings .rx-group {
      color: var(--queued);
      text-decoration: underline;
    }
    #issue-settings .rx-class {
      color: var(--good);
      text-decoration: underline dotted;
    }
    #issue-settings .rx-quantifier {
      color: var(--critical);
      font-weight: 700;
      font-style: italic;
    }
    #issue-settings .pattern-count {
      font-size: 0.75rem;
      line-height: 1.4;
      padding: 1px 8px;
      border-radius: 6px;
      background: var(--surface-sunken);
      color: var(--ink-2);
      border: 1px solid var(--border);
    }
    #issue-settings .entry-list .btn-remove {
      flex-shrink: 0;
    }
    /* Touch targets at phone width: 44px high (#1630). */
    @media (width <= 760px) {
      #issue-settings .entry-list .btn-remove,
      #issue-settings .pattern-row .btn {
        min-height: 44px;
        min-width: 44px;
      }
      #save-button {
        min-height: 44px;
      }
      #issue-settings .check-row {
        min-height: 44px;
        margin: 0;
      }
    }
    .pattern-row {
      display: flex;
      gap: 8px;
    }
    .pattern-row input {
      flex: 1;
      min-width: 0;
    }
    .pattern-error {
      color: var(--critical);
      font-size: 0.78125rem;
      margin: 6px 0 0;
    }
    .pattern-error[hidden] {
      display: none;
    }
    .field input[aria-invalid="true"] {
      border-color: var(--critical);
    }
    .entry-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .entry-list li {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 0;
      gap: 8px;
      border-bottom: 1px solid var(--border);
      font-size: 0.84375rem;
    }
    .entry-list li > :first-child {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .entry-list li:last-child {
      border-bottom: none;
    }
    .entry-list .btn-remove,
    .entry-list .btn-small,
    .rename-form .btn-small {
      font-family: inherit;
      font-size: 0.75rem;
      padding: 4px 10px;
      border-radius: 6px;
      border: 1px solid var(--border-strong);
      background: var(--surface-sunken);
      color: var(--ink);
      cursor: pointer;
    }
    .entry-list .btn-remove {
      flex-shrink: 0;
      white-space: nowrap;
    }
    .entry-list .btn-remove:hover,
    .entry-list .btn-small:hover {
      filter: brightness(1.05);
    }
    .empty-state {
      font-size: 0.78125rem;
      color: var(--ink-3);
      margin: 0;
      padding: 4px 0;
      text-align: left;
    }
  </style>
</svelte:head>

<div class="settings-wrap">
  <div class="settings-header">
    <h1>Settings</h1>
  </div>

  <div class="settings-layout">
    <SettingsNav current={group} unsaved={unsavedIds} />
    <div class="settings-panels">
      <div class="group" id="display" hidden={group !== "display"}>
        <DisplaySection bind:theme />
        <InstallHelp />
      </div>

      <form id="settings-form" onsubmit={(e) => connections.save(e)}>
        <div class="group" id="connections" hidden={group !== "connections"}>
          <ConnectionsSection
            form={connections}
            {settingsLoaded}
            {unsavedGroups}
          />
        </div>

        <div class="group" id="behaviour" hidden={group !== "behaviour"}>
          <PullRequestBehaviorSection
            bind:label={botRebaseLabel}
            error={connections.fieldErrors.botRebaseLabel}
            note={labelNote}
            disabled={!settingsLoaded}
            describedby={describedBy("botRebaseLabel", "renovate-rebase-label")}
            onsave={saveLabel}
            onkeydown={onLabelKeydown}
          />

          <IssuesSection
            checked={hideDependencyDashboard}
            titles={ignoredTitles}
            counts={ignoredCounts}
            saved={savedTitles}
            pending={countingPending}
            bind:draft={ignoredPattern}
            error={ignoredError}
            note={issuesNote}
            disabled={!settingsLoaded}
            onhidechange={(checked) => {
              issueSettingsTouched = true;
              hideDependencyDashboard = checked;
              saveBehaviour("hideDependencyDashboard");
            }}
            onadd={addIgnoredPattern}
            onremove={removeIgnoredPattern}
            onpatternkeydown={onIgnoredPatternKeydown}
          />
        </div>
      </form>

      <div
        class="group"
        id="group-behaviour-more"
        hidden={group !== "behaviour"}
      >
        <AppHeldAutoMergeSection />
      </div>

      <div class="group" id="integrations" hidden={group !== "integrations"}>
        <IntegrationsSection />
      </div>

      <div class="group" id="repositories" hidden={group !== "repositories"}>
        <div class="card">
          <h2>Repositories</h2>
          <RepositoriesSection />
        </div>
      </div>
    </div>
  </div>
</div>
