<script lang="ts">
  import { beforeNavigate } from "$app/navigation";
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { PASSKEY_REQUIRED, session } from "#lib/session-state.svelte.js";
  import { dashboardRead } from "#lib/dashboard-read.svelte.js";
  import Disclosure from "#lib/Disclosure.svelte";
  import { allowLeaving, decideLeave } from "#lib/settings-leave.js";
  import { reserveButtons } from "#lib/reserve-buttons.js";
  import { exceptTyped } from "#lib/except-typed.js";
  import { installationIdPayload } from "#lib/installation-id.js";
  import {
    appHeldAutoMergeCopy,
    settingsDescription,
  } from "#lib/forge-copy.js";
  import { forgesManagedBy } from "#lib/forges.js";
  import SettingsNav from "#lib/SettingsNav.svelte";
  import RepositoriesSection from "#lib/RepositoriesSection.svelte";
  import {
    DEFAULT_GROUP,
    groupFromHash,
    type SettingsGroupId,
  } from "#lib/settings-groups.js";
  import {
    addIgnoredTitle,
    ignoredCountLabel,
    countsArePending,
    countsHaveAnswer,
    ignoredCountsFrom,
    nextCountRetry,
    issueSettingsFrom,
    MAX_IGNORED_TITLES,
    MAX_PATTERN_LENGTH,
  } from "#lib/issue-settings.js";
  import type { Loose, Schema } from "#lib/data/api.js";
  import {
    appPossessive,
    type Disconnected,
    ForgejoConnection,
    GitHubConnection,
    parseSignInReturn,
    SignInCheck,
    warnForgejoChoices,
    recheck,
    rememberRevokeUnconfirmed,
    follow,
    type Forge,
    FORGE_NAMES,
    type SignInReturn,
  } from "#lib/features/connections/index.js";
  import {
    awaitsApproval,
    listedInstallations,
    readSetupFacts,
  } from "#lib/setup.js";
  import { boardNeedsSetup } from "#lib/setup-gate.js";
  import { tokenizeRegex } from "#lib/regex-tokens.js";
  import {
    skippedAvatarHosts,
    skippedAvatarLead,
  } from "#lib/avatar-skipped.js";
  import {
    applyTheme,
    clearThemeSavePending,
    getThemeCookie,
    isThemeSavePending,
    markThemeSavePending,
    setThemeCookie,
    type ThemePreference,
  } from "#lib/theme.js";
  import {
    browserZone,
    formatDate,
    formatDateTime,
    loadTimezone,
    setTimezoneSetting,
    timezone,
    zoneNames,
  } from "#lib/time.svelte.js";
  import { goToSignIn } from "#lib/data/sign-in.js";

  type SettingsResponse = Schema<"SettingsResponse">;
  type ApiToken = Schema<"APIToken">;
  type Passkey = Schema<"Credential">;

  function escapeHTML(s: string): string {
    return s;
  }

  // ---- WebAuthn: base64url <-> ArrayBuffer, browser object <-> server
  // JSON — the same shapes login.js's own registration flow already
  // uses (#355's add-credential ceremony reuses the exact WebAuthn
  // ceremony, just against an already-authenticated account instead of
  // a brand-new one), duplicated here rather than sharing a module: this
  // is the only vanilla-page script this Svelte page reaches into, and
  // login.js is never loaded on /settings.html in the first place.
  function base64urlToBuffer(base64url: string): ArrayBuffer {
    const padded = base64url.replace(/-/g, "+").replace(/_/g, "/");
    const padding =
      padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
    const binary = atob(padded + padding);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  function bufferToBase64url(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++)
      binary += String.fromCharCode(bytes[i]);
    return btoa(binary)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }

  function prepareCreationOptions(
    options: any,
  ): PublicKeyCredentialCreationOptions {
    options.publicKey.challenge = base64urlToBuffer(
      options.publicKey.challenge,
    );
    options.publicKey.user.id = base64urlToBuffer(options.publicKey.user.id);
    if (options.publicKey.excludeCredentials) {
      options.publicKey.excludeCredentials.forEach((c: any) => {
        c.id = base64urlToBuffer(c.id);
      });
    }
    return options.publicKey;
  }

  function creationCredentialToJSON(cred: PublicKeyCredential): unknown {
    const response = cred.response as AuthenticatorAttestationResponse;
    return {
      id: cred.id,
      rawId: bufferToBase64url(cred.rawId),
      type: cred.type,
      response: {
        clientDataJSON: bufferToBase64url(response.clientDataJSON),
        attestationObject: bufferToBase64url(response.attestationObject),
      },
      clientExtensionResults: cred.getClientExtensionResults
        ? cred.getClientExtensionResults()
        : {},
    };
  }

  // ---- credentials/settings form ----
  let githubToken = $state("");
  let githubTokenShown = $state(false);
  let githubUsername = $state("");
  let githubTokenSet = $state(false);
  let githubAppInstallationId = $state("");
  // The saved ID that field's value came from: the one installation a Save may
  // remove. Not always savedSettings', since typing can outlast an answer.
  let shownInstallationId = 0;
  let githubAppConfigured = $state(false);
  // Whose rate-limit pool the hint speaks of (#5345).
  let appOwner = $state(appPossessive(null));

  let forgejoUrl = $state("");
  let forgejoToken = $state("");
  let forgejoTokenShown = $state(false);
  let forgejoUsername = $state("");
  let forgejoTokenSet = $state(false);
  let skippedAvatarHostList = $state<string[]>([]);

  // ---- Connections: signing in to each forge (#3951) ----
  // The saved settings as the server last sent them, and the setup facts
  // (accounts, installations, the redirect URI) the cards also need.
  let savedSettings = $state.raw<SettingsResponse | null>(null);
  let setupFacts = $state.raw<Schema<"SetupResponse"> | null>(null);
  let setupFactsFailed = $state(false);
  let listedBefore = $state.raw<readonly number[] | null>(null);
  // What a sign-in came back with.
  let signInReturn = $state.raw<SignInReturn>({
    forge: "github",
    message: "",
    installRequested: false,
    installationsUnreadable: false,
  });

  // A setup read can save installations (#5315), and a Save sends back what the
  // form holds, so the settings are read again after one.
  async function loadSetupFacts() {
    await readSetup();
    await followSetup();
  }

  // Settled by the first settings read, which sets what counts as saved.
  let firstReadDone = () => {};
  const firstRead = new Promise<void>((done) => {
    firstReadDone = done;
  });

  async function followSetup() {
    await firstRead;
    const before = savedSettings;
    try {
      const res = await fetch("/api/v1/settings", {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      const after: SettingsResponse | null = res.ok ? await res.json() : null;
      if (typeof after?.githubTokenSet !== "boolean") return;
      // A Save or a disconnect since then knows better than this answer.
      if (saving || disconnecting || savedSettings !== before) return;
      // This answers no Save, so what the last one refused still stands.
      const refused = fieldErrors;
      followServer(after);
      fieldErrors = refused;
    } catch {
      // The form keeps what it last heard.
    }
  }

  // The failure stays up until a read succeeds, so the button that retries
  // it is not taken away mid-press.
  async function readSetup() {
    try {
      const res = await fetch("/api/v1/setup", {
        headers: { Accept: "application/json" },
      });
      const read = res.ok ? readSetupFacts(await res.json()) : null;
      if (read) {
        setupFacts = read;
        listedBefore = listedInstallations(listedBefore, read.github);
      }
      setupFactsFailed = !read;
    } catch {
      setupFactsFailed = true;
    }
  }

  // Saving another Forgejo instance deletes its choices (#5364). The question
  // is asked on the read taken at that moment, not the one from page load.
  let instanceCheck = $state<SignInCheck>();
  const instanceWarnings = $derived(
    warnForgejoChoices(setupFacts?.forgejo.choices, forgejoUrl),
  );
  async function mayChangeInstance(): Promise<boolean> {
    await readSetup();
    await tick();
    return (await instanceCheck?.ask()) ?? true;
  }

  // One write at a time: a Save, or one forge's disconnect. Either could put
  // back what the other removes.
  let disconnecting = $state<Forge | null>(null);
  // Typed in the Forgejo sign-in fields, so a GitHub sign-in would lose it.
  let typedForgejo = $state(false);
  // A disconnect that seemed to fail may have happened since, so a Save reads
  // the server again first.
  const doubted = new Set<Forge>();
  // Kept here, not on the card: whichever forge is disconnected last carries
  // it to the setup page.
  let githubRevokeUnconfirmed = false;
  // Found out at a Save rather than from the card's own disconnect.
  let revokeFoundLater = $state(false);

  // The form has to follow the server: a field left as it was would put the
  // value back on the next Save. Edits to anything else stay unsaved. Every
  // answer from the server comes through here, whatever asked for it. A
  // Save's own answer passes what it `sent`.
  function followServer(
    after: SettingsResponse,
    removed?: Forge,
    sent?: ReturnType<typeof connectionFields>,
  ) {
    const taken = follow(savedSettings, after, doubted, removed);
    // A Save also settles the installation ID, and empties the tokens: they
    // never come back, and the "Configured" badge says they took.
    const answered = sent
      ? {
          ...taken.fields,
          githubToken: "",
          forgejoToken: "",
          githubAppInstallationId: after.githubAppInstallationId
            ? String(after.githubAppInstallationId)
            : "",
        }
      : taken.fields;
    // The form stays open while a Save runs, so what was typed since stays.
    const fields = sent
      ? exceptTyped(answered, sent, connectionFields())
      : answered;
    savedSettings = after;
    githubToken = fields.githubToken ?? githubToken;
    githubUsername = fields.githubUsername ?? githubUsername;
    githubAppInstallationId =
      fields.githubAppInstallationId ?? githubAppInstallationId;
    if (fields.githubAppInstallationId !== undefined)
      shownInstallationId = after.githubAppInstallationId;
    // Typed over while this Save ran, so over what it sent.
    else if (sent)
      shownInstallationId = Number(sent.githubAppInstallationId) || 0;
    forgejoToken = fields.forgejoToken ?? forgejoToken;
    forgejoUsername = fields.forgejoUsername ?? forgejoUsername;
    forgejoUrl = fields.forgejoUrl ?? forgejoUrl;
    githubTokenSet = after.githubTokenSet;
    githubAppConfigured = after.githubAppConfigured;
    forgejoTokenSet = after.forgejoTokenSet;
    skippedAvatarHostList = skippedAvatarHosts(after);
    // Saved is what the server holds, whether or not the form took it.
    rememberSaved(answered);
    for (const forge of taken.gone) doubted.delete(forge);
    if (taken.revokeUnconfirmed) {
      githubRevokeUnconfirmed = true;
      revokeFoundLater = true;
    }
    fieldErrors = behaviourErrors();
  }

  async function afterDisconnect(forge: Forge, result: Disconnected) {
    const removed = result.kind === "removed";
    if (removed) doubted.delete(forge);
    else doubted.add(forge);
    const after = result.settings as SettingsResponse | null;
    if (after) followServer(after, removed ? forge : undefined);
    // The card gets its facts now. The form is followed once every setup read,
    // the gate's included, has had its chance to save. Not awaited: the card
    // moves focus when this returns.
    const read = readSetup();
    if (removed) {
      githubRevokeUnconfirmed ||= result.revokeUnconfirmed;
      const at = {
        pathname: window.location.pathname,
        search: window.location.search,
      };
      // Without storage the warning would be lost on the way, so stay here.
      if (
        (await boardNeedsSetup(fetch, at)) &&
        (!githubRevokeUnconfirmed || rememberRevokeUnconfirmed())
      ) {
        allowLeaving();
        window.location.href = "/setup";
        return;
      }
    }
    void read.then(followSetup);
  }

  // Whether the form still matches the server where a disconnect is in doubt.
  // When not, it says why and nothing is saved.
  async function readBeforeSaving(): Promise<boolean> {
    if (!doubted.size || !savedSettings) return true;
    const now = await recheck(doubted, savedSettings);
    if (now.kind === "unchanged") return true;
    if (now.kind === "signed-out") {
      goToSignIn();
      return false;
    }
    statusKind = "error";
    if (now.kind === "unread") {
      status =
        "Could not check what is still saved, so nothing was saved. Try again.";
      return false;
    }
    followServer(now.settings as SettingsResponse);
    loadSetupFacts();
    const changed = now.forges.map((forge) => FORGE_NAMES[forge]);
    status = `What is saved for ${changed.join(" and ")} changed on the server, so nothing was saved. Check the fields, then save.`;
    return false;
  }

  let renovateRebaseLabel = $state("");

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
  // The server's refusal of a Connections or Behaviour field, keyed by the
  // API's field name and worded with the label the person sees.
  let fieldErrors = $state<Record<string, string>>({});
  // A Connections save speaks only for Connections, so a Behaviour field's
  // error, still showing, is kept.
  function behaviourErrors() {
    const kept: Record<string, string> = {};
    for (const [field, group] of Object.entries(FIELD_GROUPS))
      if (group === "behaviour" && fieldErrors[field])
        kept[field] = fieldErrors[field];
    return kept;
  }
  // What each field's label says, for wording its error. The server names
  // fields by their API name ("forgejoUrl must be..."), which nobody sees.
  const FIELD_LABELS: Record<string, string> = {
    githubToken: "Personal access token",
    githubUsername: "GitHub username",
    githubAppInstallationId: "GitHub App installation ID",
    forgejoUrl: "Instance URL",
    forgejoToken: "Forgejo API token",
    forgejoUsername: "Forgejo username",
    renovateRebaseLabel: "Renovate rebase label",
  };
  function describedBy(field: string, base: string): string {
    return fieldErrors[field] ? `${base}-hint ${base}-error` : `${base}-hint`;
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

  let saving = $state(false);
  let status = $state("");
  let statusKind = $state<"" | "error" | "ok">("");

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

  type BehaviourField =
    "renovateRebaseLabel" | "hideDependencyDashboard" | "ignoredTitles";

  function saveBehaviour(field: BehaviourField, restore?: string) {
    behaviourQueue = behaviourQueue.then(() =>
      sendBehaviour(field, restore).catch(() => {}),
    );
  }

  async function sendBehaviour(field: BehaviourField, restore?: string) {
    if (!settingsLoaded) return;
    const isLabel = field === "renovateRebaseLabel";
    const setNote = (note: Note) =>
      isLabel ? (labelNote = note) : (issuesNote = note);
    // Read now, not when it was asked for, so a refusal earlier in the queue
    // has already taken its change back.
    const body = {
      renovateRebaseLabel: { renovateRebaseLabel: renovateRebaseLabel.trim() },
      hideDependencyDashboard: { hideDependencyDashboard },
      ignoredTitles: { ignoredTitles },
    }[field] satisfies Schema<"SettingsRequest">;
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
      if (!res.ok) {
        const failure = data as Schema<"Error">;
        throw Object.assign(new Error(failure.error || "save failed"), {
          field: failure.field,
        });
      }
      const answer = data as SettingsResponse;
      const issues = issueSettingsFrom(answer);
      if (isLabel) {
        savedLabel = answer.renovateRebaseLabel || "";
        // Show what was kept (trimmed), unless typing went on meanwhile.
        if (renovateRebaseLabel.trim() === body.renovateRebaseLabel)
          renovateRebaseLabel = savedLabel;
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
      fieldErrors = { ...fieldErrors, [field]: "" };
      setNote({ text: "Saved.", kind: "ok" });
    } catch (e) {
      const err = e as Error & { field?: string };
      const label = err.field ? FIELD_LABELS[err.field] : undefined;
      const message =
        err.field && label
          ? err.message.replaceAll(err.field, label)
          : err.message || "Could not save settings.";
      if (isLabel) {
        // Typed text stays so it can be fixed; the server named the field.
        labelSent = savedLabel;
        fieldErrors = { ...fieldErrors, renovateRebaseLabel: message };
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
      setNote({
        text: field === "ignoredTitles" ? "Not saved." : message,
        kind: "error",
      });
    }
  }

  function saveLabel() {
    const next = renovateRebaseLabel.trim();
    if (next === labelSent) return;
    labelSent = next;
    saveBehaviour("renovateRebaseLabel");
  }

  function onLabelKeydown(e: KeyboardEvent) {
    // Enter saves the label; it must not save Connections.
    if (e.key !== "Enter") return;
    e.preventDefault();
    saveLabel();
  }

  // ---- theme (#352) ----
  // Seeded from the cookie, not "", so a reload right after picking one
  // (#548) shows the right control checked immediately rather than
  // "System" until the /api/v1/settings load below (maybe) corrects it.
  let theme = $state<ThemePreference>(getThemeCookie());
  let themeStatus = $state("");
  let themeStatusKind = $state<"" | "error" | "ok">("");

  // Applies immediately (live preview, no header toggle anywhere to see
  // it take effect otherwise) and saves instantly through its own
  // dedicated endpoint — "set once and forget" (the ticket's own
  // research), not something that waits on the big form's Save button.
  function selectTheme(next: ThemePreference) {
    const previous = theme;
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

  // Mirrors settings.js's updateForgejoTokenLink — no window access, so
  // safe as a plain $derived that also runs during adapter-static's
  // prerender pass (it just yields "" there, same as an empty field).
  const forgejoTokenLink = $derived.by(() => {
    const raw = forgejoUrl.trim();
    if (!raw) return "";
    let base = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    base = base.replace(/\/+$/, "");
    return `${base}/user/settings/applications`;
  });

  async function handleSave(e: SubmitEvent) {
    e.preventDefault();
    // Enter in a field can submit while the button is disabled.
    if (!settingsLoaded || saving) return;
    if (disconnecting) {
      status = "Wait for the disconnect to finish, then save.";
      statusKind = "error";
      return;
    }

    // A Save made from the bar takes the focused button away when it ends, so
    // the answer is then where focus goes. One made with Enter in a field
    // leaves focus in it.
    const fromBar =
      document
        .getElementById("connections-save-bar")
        ?.contains(document.activeElement) ?? false;

    if (!(await mayChangeInstance())) return;

    // What is valid is the server's call, not the page's: it merges the save
    // with what is stored, checks it, and names the field it refused
    // (`field`), which gets focus below (#810). This only sends what was
    // typed. Only Connections is saved here; Behaviour saves as it changes.

    saving = true;
    status = "Saving…";
    statusKind = "";
    if (!(await readBeforeSaving())) {
      saving = false;
      return;
    }

    // What a Save counts as saved is what it sent, not what the fields show
    // when the answer arrives.
    const sent = { fields: connectionFields() };
    const body = {
      githubToken,
      githubUsername: githubUsername.trim(),
      githubAppInstallationId: installationIdPayload(githubAppInstallationId),
      previousGithubAppInstallationId: shownInstallationId,
      forgejoUrl: forgejoUrl.trim(),
      forgejoToken,
      forgejoUsername: forgejoUsername.trim(),
    } satisfies Loose<
      "SettingsRequest",
      // Text that doesn't read as a number is sent for the server to refuse.
      { githubAppInstallationId?: number | string }
    >;
    fieldErrors = behaviourErrors();

    fetch("/api/v1/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    })
      .then((res) => {
        if (res.status === 401) {
          goToSignIn();
          return null;
        }
        return res.json().then((data) => {
          if (!res.ok) {
            // `field` names the input the server refused.
            const failure = data as Schema<"Error">;
            const refused = new Error(failure.error || "save failed") as Error &
              Pick<Schema<"Error">, "field">;
            refused.field = failure.field;
            throw refused;
          }
          return data as SettingsResponse;
        });
      })
      .then((data) => {
        if (!data) return;
        // The sent values. What the server answered differently is laid
        // over them by followServer.
        savedSnapshots = snapshotsOf(sent.fields);
        followServer(data, undefined, sent.fields);
        status = "Saved.";
        statusKind = "ok";
        if (fromBar)
          void tick().then(() =>
            document.getElementById("connections-status")?.focus(),
          );
      })
      .catch((err: Error & { field?: string }) => {
        status = err.message || "Could not save settings.";
        statusKind = "error";
        const label = err.field ? FIELD_LABELS[err.field] : undefined;
        if (err.field && label) {
          status = status.replaceAll(err.field, label);
          fieldErrors = { ...behaviourErrors(), [err.field]: status };
        }
        // Its inputs are named for the API's own field names. The field may
        // sit in a group that isn't showing: open it first, so the focus
        // lands and the error is on screen.
        const refusedField = err.field;
        if (refusedField) {
          const refusedGroup = FIELD_GROUPS[refusedField];
          void (refusedGroup ? revealGroup(refusedGroup) : tick()).then(() => {
            const el =
              document.querySelector<HTMLElement>(
                `[name="${CSS.escape(refusedField)}"]`,
              ) ??
              (refusedField === "ignoredTitles"
                ? document.getElementById("ignored-pattern")
                : null);
            el?.focus();
          });
        }
      })
      .finally(() => {
        saving = false;
      });
  }

  function copyToClipboard(
    value: string,
    onResult: (message: string, kind: "ok" | "error") => void,
  ) {
    navigator.clipboard
      .writeText(value)
      .then(() => onResult("Copied.", "ok"))
      .catch(() =>
        onResult("Could not copy — select and copy the URL by hand.", "error"),
      );
  }

  // ---- passkeys ----
  let passkeys = $state<Passkey[]>([]);
  let passkeyLabel = $state("");
  let passkeyLabelError = $state("");
  let passkeyBusy = $state(false);
  let passkeyStatus = $state("");
  let passkeyStatusKind = $state<"" | "error" | "ok">("");

  function loadPasskeys(): Promise<void> {
    return fetch("/api/v1/auth/credentials", {
      headers: { Accept: "application/json" },
    })
      .then((res) => {
        if (res.status === 401) {
          goToSignIn();
          return null;
        }
        return res.ok
          ? res.json()
          : Promise.reject(
              new Error(`could not load passkeys (${res.status})`),
            );
      })
      .then((got: Passkey[] | null) => {
        if (!got) return;
        passkeys = got;
      });
  }

  async function submitAddPasskey(e: SubmitEvent) {
    e.preventDefault();
    if (session.kind === "forge") return;
    const label = passkeyLabel.trim();
    if (!label) return;
    // Same rule as renaming. Counted in characters, so the field has no
    // maxlength (that counts UTF-16 units) and the refusal comes here, before
    // the browser asks for a passkey that would then be thrown away.
    if ([...label].length > PASSKEY_NAME_MAX) {
      passkeyLabelError = `The name can be at most ${PASSKEY_NAME_MAX} characters.`;
      return;
    }
    passkeyLabelError = "";
    if (!window.PublicKeyCredential) {
      passkeyStatus = "This browser does not support passkeys.";
      passkeyStatusKind = "error";
      return;
    }

    passkeyBusy = true;
    passkeyStatus = "Follow your browser or device prompt to create a passkey…";
    passkeyStatusKind = "";
    try {
      const beginRes = await fetch("/api/v1/auth/credentials/begin", {
        method: "POST",
        headers: { Accept: "application/json" },
      });
      if (beginRes.status === 401) {
        goToSignIn();
        return;
      }
      if (!beginRes.ok) {
        const body: Partial<Schema<"Error">> = await beginRes
          .json()
          .catch(() => ({}));
        throw new Error(body.error || "could not start passkey registration");
      }
      const options = await beginRes.json();
      const publicKey = prepareCreationOptions(options);
      const credential = (await navigator.credentials.create({
        publicKey,
      })) as PublicKeyCredential;
      const credentialJSON = creationCredentialToJSON(credential);

      const finishRes = await fetch(
        `/api/v1/auth/credentials/finish?label=${encodeURIComponent(label)}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(credentialJSON),
        },
      );
      if (!finishRes.ok) {
        const body: Partial<Schema<"Error">> = await finishRes
          .json()
          .catch(() => ({}));
        if (finishRes.status === 400 && body.field === "label" && body.error) {
          passkeyLabelError = body.error;
          passkeyStatus = "";
          passkeyStatusKind = "";
          return;
        }
        throw new Error(body.error || "passkey registration failed");
      }

      passkeyLabel = "";
      passkeyStatus = `Added "${label}".`;
      passkeyStatusKind = "ok";
      await loadPasskeys();
    } catch (err) {
      passkeyStatus = (err as Error).message || "Could not add passkey.";
      passkeyStatusKind = "error";
    } finally {
      passkeyBusy = false;
    }
  }

  // Renaming happens in place in the list: one row at a time is in edit mode.
  const PASSKEY_NAME_MAX = 64;
  let renamingId = $state("");
  let renameDraft = $state("");
  let renameError = $state("");
  let renameBusy = $state(false);

  // What a row calls a passkey: its name, or when it was added if it never
  // had one.
  function passkeyName(key: Passkey): string {
    return key.label.trim() || `Passkey added ${formatDate(key.createdAt)}`;
  }

  // Focus goes back to the row's Rename button, which is a new element once
  // the editor closes.
  async function focusRenameButton(id: string) {
    await tick();
    document
      .querySelector<HTMLElement>(
        `[data-rename-passkey-id="${CSS.escape(id)}"]`,
      )
      ?.focus();
  }

  function startRename(key: Passkey) {
    renamingId = key.id;
    renameDraft = key.label.trim();
    renameError = "";
    passkeyStatus = "";
    passkeyStatusKind = "";
    void tick().then(() =>
      document
        .querySelector<HTMLInputElement>(
          `[data-rename-input-id="${CSS.escape(key.id)}"]`,
        )
        ?.select(),
    );
  }

  function cancelRename() {
    const id = renamingId;
    renamingId = "";
    renameError = "";
    void focusRenameButton(id);
  }

  async function submitRename(e: SubmitEvent) {
    e.preventDefault();
    const id = renamingId;
    const name = renameDraft.trim();
    if (!name) {
      renameError = "Give the passkey a name.";
      return;
    }
    // Counted in characters, so the field has no maxlength (that counts
    // UTF-16 units and would cut 64 emoji short).
    if ([...name].length > PASSKEY_NAME_MAX) {
      renameError = `The name can be at most ${PASSKEY_NAME_MAX} characters.`;
      return;
    }
    renameBusy = true;
    renameError = "";
    try {
      const res = await fetch(
        `/api/v1/auth/credentials/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            label: name,
          } satisfies Schema<"RenameCredentialRequest">),
        },
      );
      if (res.status === 401) {
        goToSignIn();
        return;
      }
      if (!res.ok) {
        const body: Partial<Schema<"Error">> = await res
          .json()
          .catch(() => ({}));
        throw new Error(
          res.status === 404
            ? "That passkey no longer exists."
            : body.error || "Could not rename the passkey.",
        );
      }
      const saved: Passkey = await res.json();
      passkeys = passkeys.map((k) => (k.id === saved.id ? saved : k));
      renamingId = "";
      passkeyStatus = `Renamed to "${saved.label}".`;
      passkeyStatusKind = "ok";
      void focusRenameButton(id);
    } catch (err) {
      renameError = (err as Error).message || "Could not rename the passkey.";
    } finally {
      renameBusy = false;
    }
  }

  async function removePasskey(id: string) {
    passkeyStatus = "Removing…";
    passkeyStatusKind = "";
    try {
      const res = await fetch(
        `/api/v1/auth/credentials/${encodeURIComponent(id)}`,
        {
          method: "DELETE",
          headers: { Accept: "application/json" },
        },
      );
      if (res.status === 401) {
        goToSignIn();
        return;
      }
      if (!res.ok) {
        const body: Partial<Schema<"Error">> = await res
          .json()
          .catch(() => ({}));
        throw new Error(body.error || "could not remove passkey");
      }
      passkeyStatus = "Removed.";
      passkeyStatusKind = "ok";
      await loadPasskeys();
    } catch (err) {
      passkeyStatus = (err as Error).message || "Could not remove passkey.";
      passkeyStatusKind = "error";
    }
  }

  // ---- API tokens ----
  let apiTokens = $state<ApiToken[]>([]);
  let tokenLabel = $state("");
  let tokenRevealValue = $state("");
  let tokenRevealVisible = $state(false);
  let tokenStatus = $state("");
  let tokenStatusKind = $state<"" | "error" | "ok">("");

  // Mandatory, no "never expires" option (#356) — 30 days pre-selected,
  // matching GitHub's own fine-grained-PAT UI this account's users are
  // already used to. "custom" reveals a plain date input, capped by its
  // own min/max below rather than letting the picker offer a date the
  // backend would just reject.
  const TOKEN_EXPIRY_PRESET_DAYS = ["7", "30", "60", "90"] as const;
  let tokenExpiryPreset = $state<
    (typeof TOKEN_EXPIRY_PRESET_DAYS)[number] | "custom"
  >("30");
  let tokenExpiryCustomDate = $state("");

  function dateOnly(d: Date): string {
    return d.toISOString().slice(0, 10);
  }
  // Tomorrow, not today: expiresAt must be strictly in the future, and a
  // custom date resolves to the end of that day below — picking "today"
  // would round-trip to a moment already in the past by the time the
  // request reaches the server.
  const tokenExpiryMinDate = dateOnly(
    new Date(Date.now() + 24 * 60 * 60 * 1000),
  );
  const tokenExpiryMaxDate = dateOnly(
    new Date(Date.now() + 366 * 24 * 60 * 60 * 1000),
  );

  // null when a custom date is required but not chosen yet — the
  // caller's own signal to refuse submitting rather than sending an
  // empty/invalid expiresAt the backend would 400 on anyway.
  function computeTokenExpiresAt(): string | null {
    if (tokenExpiryPreset === "custom") {
      if (!tokenExpiryCustomDate) return null;
      return new Date(`${tokenExpiryCustomDate}T23:59:59`).toISOString();
    }
    const days = Number(tokenExpiryPreset);
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  }

  function loadTokens(): Promise<void> {
    return fetch("/api/v1/tokens", { headers: { Accept: "application/json" } })
      .then((res) => {
        if (res.status === 401) {
          goToSignIn();
          return null;
        }
        return res.ok
          ? res.json()
          : Promise.reject(
              new Error(`could not load api tokens (${res.status})`),
            );
      })
      .then((tokens: ApiToken[] | null) => {
        if (!tokens) return;
        apiTokens = tokens;
      });
  }

  async function submitGenerateToken(e: SubmitEvent) {
    e.preventDefault();
    const label = tokenLabel.trim();
    if (!label) return;
    const expiresAt = computeTokenExpiresAt();
    if (!expiresAt) {
      tokenStatus = "Pick a custom expiration date.";
      tokenStatusKind = "error";
      return;
    }

    tokenStatus = "Generating…";
    tokenStatusKind = "";
    try {
      const res = await fetch("/api/v1/tokens", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          label,
          expiresAt,
        } satisfies Schema<"APITokenCreateRequest">),
      });
      if (res.status === 401) {
        goToSignIn();
        return;
      }
      if (!res.ok) {
        const data: Partial<Schema<"Error">> = await res.json();
        throw new Error(data.error || "could not generate token");
      }
      const created: Schema<"APITokenCreateResponse"> = await res.json();
      tokenLabel = "";
      tokenRevealValue = created.token;
      tokenRevealVisible = true;
      tokenStatus = `Generated "${created.label}".`;
      tokenStatusKind = "ok";
      await loadTokens();
    } catch (err) {
      tokenStatus = (err as Error).message || "Could not generate token.";
      tokenStatusKind = "error";
    }
  }

  async function revokeToken(id: string) {
    tokenStatus = "Revoking…";
    tokenStatusKind = "";
    try {
      const res = await fetch(`/api/v1/tokens/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (res.status === 401) {
        goToSignIn();
        return;
      }
      if (!res.ok) throw new Error("could not revoke token");
      tokenStatus = "Revoked.";
      tokenStatusKind = "ok";
      await loadTokens();
    } catch (err) {
      tokenStatus = (err as Error).message || "Could not revoke token.";
      tokenStatusKind = "error";
    }
  }

  // The MCP endpoint lives on the origin the page is open on, so staging and
  // production each show their own. Set after mount: there is no window while
  // the page is prerendered.
  // Until then, and in the prerendered page, a placeholder host stands in.
  let mcpUrl = $state("https://<your-dashboard-host>/api/v1/mcp");
  let mcpCopyStatus = $state("");
  let mcpCopyStatusKind = $state<"" | "error" | "ok">("");

  function copyMcpUrl() {
    copyToClipboard(mcpUrl, (message, kind) => {
      mcpCopyStatus = message;
      mcpCopyStatusKind = kind;
    });
  }

  function copyTokenReveal(value: string) {
    copyToClipboard(value, (message, kind) => {
      tokenStatus = message;
      tokenStatusKind = kind;
    });
  }

  // The open group lives in the URL hash. Every group's cards stay in the
  // page (hidden, so out of the reading order) and unsaved edits survive a
  // switch.
  let group = $state<SettingsGroupId>(DEFAULT_GROUP);

  // Which group each saved field lives in, so a refused save can open the
  // group of the field it names before focusing it.
  const FIELD_GROUPS: Record<string, SettingsGroupId> = {
    githubToken: "connections",
    githubUsername: "connections",
    githubAppInstallationId: "connections",
    forgejoUrl: "connections",
    forgejoToken: "connections",
    forgejoUsername: "connections",
    renovateRebaseLabel: "behaviour",
    hideDependencyDashboard: "behaviour",
    ignoredTitles: "behaviour",
  };

  // Opens a group without adding a history entry: the page moved the user,
  // the user didn't choose to navigate, so Back shouldn't step through it.
  async function revealGroup(target: SettingsGroupId) {
    if (group !== target) {
      group = target;
      history.replaceState(history.state, "", `#${target}`);
    }
    await tick();
  }

  // Remember what Connections held at the last load or save, to tell an edit
  // from what is saved. Behaviour saves as it changes, so it has no snapshot.
  function connectionFields() {
    return {
      githubToken,
      githubUsername,
      githubAppInstallationId,
      forgejoUrl,
      forgejoToken,
      forgejoUsername,
    };
  }
  // Counts only these fields as saved, so another edit still reads as one.
  function rememberSaved(fields: Partial<ReturnType<typeof connectionFields>>) {
    savedSnapshots = {
      ...savedSnapshots,
      connections: JSON.stringify({
        ...JSON.parse(savedSnapshots.connections || "{}"),
        ...fields,
      }),
    };
  }
  // One shape for every snapshot, since they are compared as text.
  function snapshotsOf(connections: ReturnType<typeof connectionFields>) {
    return { connections: JSON.stringify(connections) };
  }
  // What the server holds, not what the fields show: something typed while
  // the answer was on its way is still unsaved.
  function loadedSnapshots(data: SettingsResponse) {
    return snapshotsOf({
      githubToken: "",
      githubUsername: data.githubUsername || "",
      githubAppInstallationId: data.githubAppInstallationId
        ? String(data.githubAppInstallationId)
        : "",
      forgejoUrl: data.forgejoUrl || "",
      forgejoToken: "",
      forgejoUsername: data.forgejoUsername || "",
    });
  }
  let savedSnapshots = $state.raw({ connections: "" });
  // The Connections fields that differ from what is saved, by the name the
  // person sees, in page order. The Save bar shows while there are any.
  const changedKeys = $derived.by(() => {
    const saved = JSON.parse(savedSnapshots.connections || "{}") as Record<
      string,
      string
    >;
    const now = connectionFields() as Record<string, string>;
    return Object.keys(now).filter(
      (field) => now[field] !== (saved[field] ?? ""),
    );
  });
  // On a phone the bar is held above the bottom nav, so Tab must scroll a
  // field in clear of it too: style.css adds its height to the page's scroll
  // padding while it is shown (WCAG 2.2 SC 2.4.11, #6206).
  let connectionsActionsHeight = $state(0);
  $effect(() => {
    if (!changedConnections.length) return;
    const root = document.documentElement;
    root.style.setProperty("--save-bar-h", `${connectionsActionsHeight}px`);
    return () => root.style.removeProperty("--save-bar-h");
  });
  const changedConnections = $derived(
    changedKeys.map((field) => FIELD_LABELS[field] ?? field),
  );
  // Puts Connections back as it was saved. Nothing is sent.
  async function discardConnections() {
    // The bar goes with the edit, and the button that had focus with it, so
    // focus goes to the first field that was changed (WCAG 2.4.3).
    const first = changedKeys[0];
    const saved = JSON.parse(savedSnapshots.connections || "{}") as ReturnType<
      typeof connectionFields
    >;
    githubToken = saved.githubToken ?? "";
    githubUsername = saved.githubUsername ?? "";
    githubAppInstallationId = saved.githubAppInstallationId ?? "";
    forgejoUrl = saved.forgejoUrl ?? "";
    forgejoToken = saved.forgejoToken ?? "";
    forgejoUsername = saved.forgejoUsername ?? "";
    fieldErrors = behaviourErrors();
    status = "";
    statusKind = "";
    await tick();
    if (first)
      document
        .querySelector<HTMLElement>(`[name="${CSS.escape(first)}"]`)
        ?.focus();
  }
  // The groups a sign-in would discard: it leaves the page. In Behaviour only
  // what is typed and not yet saved counts: a pattern not added, a label not
  // yet left.
  const unsavedGroups = $derived.by(() => {
    const groups: string[] = [];
    if (
      snapshotsOf(connectionFields()).connections !== savedSnapshots.connections
    )
      groups.push("Connections");
    if (ignoredPattern.trim() || renovateRebaseLabel.trim() !== labelSent)
      groups.push("Behaviour");
    return groups;
  });

  const unsavedIds = $derived<SettingsGroupId[]>([
    ...(changedConnections.length ? (["connections"] as const) : []),
    ...(ignoredPattern.trim() || renovateRebaseLabel.trim() !== labelSent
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
    mcpUrl = `${window.location.origin}/api/v1/mcp`;
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    // Read once, then dropped, so a reload doesn't repeat an old failure.
    signInReturn = parseSignInReturn(window.location.search);
    if (
      signInReturn.message ||
      signInReturn.installRequested ||
      signInReturn.installationsUnreadable
    ) {
      history.replaceState(
        history.state,
        "",
        window.location.pathname + window.location.hash,
      );
    }
    loadSetupFacts();
    loadTimezone();
    const clock = setInterval(() => {
      previewNow = new Date().toISOString();
    }, 15000);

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
        savedSettings = data;
        // Guarded, not a blind overwrite: onMount fires after hydration,
        // later relative to page load than a vanilla page's synchronous
        // bottom <script> — this fetch can resolve after a fast typist
        // has already started filling in a field. Only populate a field
        // still at its untouched "" default, so a real edit in flight
        // never gets silently clobbered by the initial load landing late.
        if (!githubUsername) githubUsername = data.githubUsername || "";
        if (!githubAppInstallationId) {
          githubAppInstallationId = data.githubAppInstallationId
            ? String(data.githubAppInstallationId)
            : "";
          shownInstallationId = data.githubAppInstallationId;
        }
        if (!forgejoUrl) forgejoUrl = data.forgejoUrl || "";
        if (!forgejoUsername) forgejoUsername = data.forgejoUsername || "";
        githubTokenSet = data.githubTokenSet;
        githubAppConfigured = data.githubAppConfigured;
        forgejoTokenSet = data.forgejoTokenSet;
        skippedAvatarHostList = skippedAvatarHosts(data);
        savedLabel = data.renovateRebaseLabel || "";
        if (!renovateRebaseLabel) {
          renovateRebaseLabel = savedLabel;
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
        savedSnapshots = loadedSnapshots(data);
        firstReadDone();
        // Just the control's own displayed value — (app)/+layout.svelte's
        // syncThemeFromServer already applies the theme itself and syncs
        // the cookie on every page, this one included. Skipped while a
        // save is still pending (#548): this response can be racing
        // that save's own reconciliation, and trusting it over the
        // cookie already seeded above would show the wrong control
        // checked for exactly the reload this ticket is about.
        if (!isThemeSavePending()) theme = data.theme || "";
      })
      .catch(() => {
        status = SETTINGS_NOT_LOADED;
        statusKind = "error";
        labelNote = { text: SETTINGS_NOT_LOADED, kind: "error" };
        issuesNote = { text: SETTINGS_NOT_LOADED, kind: "error" };
      });

    loadTokens().catch((err) => {
      tokenStatus = err.message || "Could not load API tokens.";
      tokenStatusKind = "error";
    });

    // How this session began decides whether passkeys and forge connections
    // can change here.
    fetch("/api/v1/auth/session", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((got: Schema<"SessionUser"> | null) => {
        if (got) session.kind = got.kind;
      })
      .catch(() => {});

    loadPasskeys().catch((err) => {
      passkeyStatus = err.message || "Could not load passkeys.";
      passkeyStatusKind = "error";
    });

    return () => {
      clearInterval(clock);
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
    .theme-segmented input:checked + span {
      background: var(--accent);
      color: var(--accent-ink);
    }
    .theme-segmented input:focus-visible + span {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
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
       and the safe-area inset, as style.css clears them for focus (#6206). */
    @media (max-width: 420px) {
      .actions:has(.save-bar) {
        position: sticky;
        bottom: calc(
          46px + 12px + env(safe-area-inset-bottom, 0px) + var(--text-grow, 0px)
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
    .entry-form {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 14px;
    }
    .entry-form input {
      flex: 1;
      min-width: 140px;
      font-family: inherit;
      font-size: 0.84375rem;
      padding: 9px 11px;
      border-radius: 8px;
      border: 1px solid var(--control-border);
      background: var(--surface-sunken);
      color: var(--ink);
    }
    /* #token-form's own expiry preset -- not part of the label/date
       input's flex:1 group above, or it'd grow to match their width on
       a wide viewport for no reason; a fixed intrinsic width instead,
       same as any other <select> elsewhere in this file. */
    #token-form select,
    #timezone-select {
      font-family: inherit;
      font-size: 0.84375rem;
      padding: 9px 11px;
      border-radius: 8px;
      border: 1px solid var(--control-border);
      background: var(--surface-sunken);
      color: var(--ink);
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
      max-width: 100%;
    }
    /* On a phone the label sits above a select as wide as the card. At 320px
       the card's inside is 234px and "Browser default (Europe/Amsterdam)" is
       236px at 13.5px, so this card alone trims its side padding to 14px and
       the select takes 12px type; web/src/lib/settings-page.component.ts pins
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
    .entry-form input[aria-invalid="true"],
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
    .entry-actions {
      display: flex;
      gap: 8px;
      flex-shrink: 0;
    }
    .rename-form {
      flex: 1;
    }
    .rename-form label {
      display: block;
      font-size: 0.78125rem;
      color: var(--ink-2);
      margin-bottom: 4px;
    }
    .rename-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .rename-row input {
      flex: 1;
      min-width: 140px;
      font-family: inherit;
      font-size: 0.84375rem;
      padding: 7px 10px;
      border-radius: 8px;
      border: 1px solid var(--control-border);
      background: var(--surface-sunken);
      color: var(--ink);
    }
    .empty-state {
      font-size: 0.78125rem;
      color: var(--ink-3);
      margin: 0;
      padding: 4px 0;
      text-align: left;
    }
    .token-copy-button {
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
    .token-copy-button:hover {
      color: var(--ink);
    }
    .token-copy-button:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
    }
    .api-token-meta {
      font-size: 0.75rem;
      color: var(--ink-3);
    }
    .mcp-help {
      margin: 16px 0 0;
      padding: 0;
      border: 0;
      min-width: 0;
    }
    .mcp-help legend {
      padding: 0;
      font-size: 0.875rem;
      font-weight: 600;
      color: var(--ink);
      margin-bottom: 4px;
    }
    .mcp-help p,
    .mcp-help li {
      font-size: 0.8125rem;
      color: var(--ink-3);
      line-height: 1.5;
    }
    .mcp-help ul {
      margin: 0 0 12px;
      padding-left: 20px;
    }
    .mcp-help pre {
      margin: 4px 0 12px;
      padding: 8px 10px;
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-size: 0.75rem;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      color: var(--ink);
      background: var(--surface-sunken);
      border: 1px solid var(--control-border);
      border-radius: 6px;
    }
    .mcp-help .field {
      margin-bottom: 12px;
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
        <div class="card">
          <h2>Appearance</h2>
          <fieldset class="theme-segmented">
            <legend class="sr-only">Theme</legend>
            <label>
              <input
                type="radio"
                name="theme"
                value=""
                checked={theme === ""}
                onchange={() => selectTheme("")}
              />
              <span>System</span>
            </label>
            <label>
              <input
                type="radio"
                name="theme"
                value="light"
                checked={theme === "light"}
                onchange={() => selectTheme("light")}
              />
              <span>Light</span>
            </label>
            <label>
              <input
                type="radio"
                name="theme"
                value="dark"
                checked={theme === "dark"}
                onchange={() => selectTheme("dark")}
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
      </div>

      <form id="settings-form" onsubmit={handleSave}>
        <div class="group" id="connections" hidden={group !== "connections"}>
          <div class="card">
            <h2>GitHub</h2>
            {#if savedSettings}
              <div class="connection">
                <GitHubConnection
                  onapp={(view) => (appOwner = appPossessive(view))}
                  settings={savedSettings}
                  facts={setupFacts}
                  factsFailed={setupFactsFailed}
                  onretry={loadSetupFacts}
                  installRequested={setupFacts
                    ? awaitsApproval(
                        signInReturn.installRequested,
                        listedBefore,
                        setupFacts.github,
                      )
                    : false}
                  installationsUnreadable={signInReturn.installationsUnreadable}
                  error={signInReturn.forge === "github"
                    ? signInReturn.message
                    : ""}
                  blocked={saving || disconnecting === "forgejo"}
                  unconfirmed={revokeFoundLater}
                  unsaved={unsavedGroups}
                  {typedForgejo}
                  onbusy={(busy) => (disconnecting = busy ? "github" : null)}
                  ondisconnected={(result) => afterDisconnect("github", result)}
                />
              </div>
            {/if}
            <h3 class="token-heading">Or use a personal access token</h3>
            <p class="hint">
              A token sees every repo it can push to, private included. The Save
              button below covers these fields, not the app.
            </p>
            <div class="field">
              <label for="github-token">
                Personal access token <span
                  class="configured"
                  id="github-token-badge"
                  hidden={!githubTokenSet}
                >
                  Configured
                </span>
              </label>
              <div class="token-input" use:reserveButtons>
                <input
                  id="github-token"
                  name="githubToken"
                  type={githubTokenShown ? "text" : "password"}
                  autocomplete="off"
                  placeholder={githubTokenSet ? "Unchanged" : "ghp_…"}
                  aria-invalid={fieldErrors.githubToken ? "true" : undefined}
                  aria-describedby={githubTokenSet
                    ? `github-token-saved ${describedBy("githubToken", "github-token")}`
                    : describedBy("githubToken", "github-token")}
                  bind:value={githubToken}
                />
                <button
                  type="button"
                  class="token-toggle"
                  data-target="github-token"
                  aria-pressed={githubTokenShown}
                  aria-label={githubTokenShown
                    ? "Hide personal access token"
                    : "Show personal access token"}
                  onclick={() => (githubTokenShown = !githubTokenShown)}
                >
                  {githubTokenShown ? "Hide" : "Show"}
                </button>
              </div>
              {#if githubTokenSet}
                <p class="field-hint" id="github-token-saved">
                  Token saved. Leave blank to keep it.
                </p>
              {/if}
              <p
                class="pattern-error"
                id="github-token-error"
                hidden={!fieldErrors.githubToken}
              >
                {fieldErrors.githubToken}
              </p>
              <Disclosure
                id="github-token-hint"
                label="What does this token need?"
              >
                <p>
                  Needs read-only access to your repos, their issues, pull
                  requests, and commit status, plus read/write access to each
                  repo's webhooks — to show whether one's already pointed at
                  this dashboard, and to create or fix one up on its own.
                  <a
                    href="https://github.com/settings/tokens/new?scopes=repo&amp;description=forge-dashboard"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Create a token with that scope already set &rarr;
                  </a>
                </p>
                <p>
                  Classic token: the <code>repo</code> scope (or just
                  <code>public_repo</code> if every repo you track is public)
                  covers repository access. To show advisories on the Branches
                  page, the token needs <code>security_events</code>, which
                  <code>repo</code> already includes. For public repos only,
                  <code>public_repo</code> is enough. Without it advisories are left
                  out; nothing else breaks.
                </p>
                <p>Fine-grained token, grant all of:</p>
                <ul>
                  <li>
                    Metadata — Read-only (mandatory on every fine-grained token
                    regardless)
                  </li>
                  <li>
                    Issues — Read and write (write is what closing an issue or
                    commenting on one from its dialog needs; read-only still
                    lists them)
                  </li>
                  <li>Pull requests — Read-only</li>
                  <li>Commit statuses — Read-only</li>
                  <li>Checks — Read-only</li>
                  <li>Webhooks — Read and write</li>
                  <li>
                    Dependabot alerts — Read-only (optional: without it the
                    Branches page shows no advisories)
                  </li>
                </ul>
                <p>
                  And make sure the repo is actually in this token's own
                  repository list (or that it's set to "All repositories"),
                  separately from those permissions — a repo left out fails with
                  "Resource not accessible by personal access token" even though
                  every permission above is granted correctly. Easy to hit for a
                  repo created after the token, or a token deliberately scoped
                  to a subset of repos.
                </p>
              </Disclosure>
            </div>
            <div class="field" hidden={!githubAppConfigured}>
              <label for="github-app-installation-id">
                GitHub App installation ID (optional, takes precedence over the
                token above)
              </label>
              <input
                id="github-app-installation-id"
                name="githubAppInstallationId"
                type="text"
                inputmode="numeric"
                autocomplete="off"
                placeholder="e.g. 12345678"
                aria-invalid={fieldErrors.githubAppInstallationId
                  ? "true"
                  : undefined}
                aria-describedby={describedBy(
                  "githubAppInstallationId",
                  "github-app-installation-id",
                )}
                bind:value={githubAppInstallationId}
                disabled={!githubAppConfigured}
              />
              <p
                class="pattern-error"
                id="github-app-installation-id-error"
                hidden={!fieldErrors.githubAppInstallationId}
              >
                {fieldErrors.githubAppInstallationId}
              </p>
              <p class="field-hint" id="github-app-installation-id-hint">
                {#if githubAppConfigured}
                  <span>
                    Uses {appOwner} own independent rate-limit pool instead of your
                    account's shared budget.
                  </span>
                  Install the App, then paste the installation ID GitHub shows you
                  here. Your token above stays saved as a fallback but is ignored
                  while this is set. The App needs the permissions listed on the
                  <a
                    href="https://github.com/alrayyes/forge-dashboard/blob/main/docs/github-app.md"
                    rel="noopener noreferrer"
                  >
                    GitHub App setup page
                  </a>; accept the change on the installation if you added any
                  later.
                {/if}
              </p>
            </div>
            <div class="field">
              <label for="github-username">
                Username (used only when no token is set)
              </label>
              <input
                id="github-username"
                name="githubUsername"
                type="text"
                autocomplete="off"
                placeholder="your-username"
                aria-invalid={fieldErrors.githubUsername ? "true" : undefined}
                aria-describedby={describedBy(
                  "githubUsername",
                  "github-username",
                )}
                bind:value={githubUsername}
              />
              <p
                class="pattern-error"
                id="github-username-error"
                hidden={!fieldErrors.githubUsername}
              >
                {fieldErrors.githubUsername}
              </p>
              <p class="field-hint" id="github-username-hint">
                Shows that account's public repos, unauthenticated — no
                credential involved.
              </p>
            </div>
          </div>

          <div class="card">
            <h2>Forgejo</h2>
            {#if savedSettings}
              <div class="connection">
                <ForgejoConnection
                  settings={savedSettings}
                  facts={setupFacts}
                  factsFailed={setupFactsFailed}
                  onretry={loadSetupFacts}
                  error={signInReturn.forge === "forgejo"
                    ? signInReturn.message
                    : ""}
                  blocked={saving || disconnecting === "github"}
                  unsaved={unsavedGroups}
                  onpending={(pending) => (typedForgejo = pending)}
                  onbusy={(busy) => (disconnecting = busy ? "forgejo" : null)}
                  ondisconnected={(result) =>
                    afterDisconnect("forgejo", result)}
                />
              </div>
            {/if}
            <p class="hint">
              Same trade-off as GitHub: a token sees private repos, a username
              alone sees public ones only.
            </p>
            <div class="field">
              <label for="forgejo-url">Instance URL</label>
              <input
                id="forgejo-url"
                name="forgejoUrl"
                type="text"
                autocomplete="off"
                placeholder="https://git.example.com"
                aria-invalid={fieldErrors.forgejoUrl ? "true" : undefined}
                aria-describedby={skippedAvatarHostList.length
                  ? `${describedBy("forgejoUrl", "forgejo-url")} forgejo-avatar-skipped`
                  : describedBy("forgejoUrl", "forgejo-url")}
                bind:value={forgejoUrl}
                readonly={savedSettings?.forgejoOAuthConnected}
              />
              <p
                class="pattern-error"
                id="forgejo-url-error"
                hidden={!fieldErrors.forgejoUrl}
              >
                {fieldErrors.forgejoUrl}
              </p>
              <p class="field-hint" id="forgejo-url-hint">
                {#if savedSettings?.forgejoOAuthConnected}
                  Disconnect to use a different instance.
                {:else}
                  Required if you set a token or username below — otherwise
                  Forgejo is skipped entirely, with nothing to tell it which
                  instance to use.
                {/if}
              </p>
            </div>
            <div class="field">
              <label for="forgejo-token">
                API token <span
                  class="configured"
                  id="forgejo-token-badge"
                  hidden={!forgejoTokenSet}
                >
                  Configured
                </span>
              </label>
              <div class="token-input" use:reserveButtons>
                <input
                  id="forgejo-token"
                  name="forgejoToken"
                  type={forgejoTokenShown ? "text" : "password"}
                  autocomplete="off"
                  placeholder={forgejoTokenSet ? "Unchanged" : "Paste a token"}
                  aria-invalid={fieldErrors.forgejoToken ? "true" : undefined}
                  aria-describedby={forgejoTokenSet
                    ? `forgejo-token-saved ${describedBy("forgejoToken", "forgejo-token")}`
                    : describedBy("forgejoToken", "forgejo-token")}
                  bind:value={forgejoToken}
                />
                <button
                  type="button"
                  class="token-toggle"
                  data-target="forgejo-token"
                  aria-pressed={forgejoTokenShown}
                  aria-label={forgejoTokenShown
                    ? "Hide API token"
                    : "Show API token"}
                  onclick={() => (forgejoTokenShown = !forgejoTokenShown)}
                >
                  {forgejoTokenShown ? "Hide" : "Show"}
                </button>
              </div>
              {#if forgejoTokenSet}
                <p class="field-hint" id="forgejo-token-saved">
                  Token saved. Leave blank to keep it.
                </p>
              {/if}
              <p
                class="pattern-error"
                id="forgejo-token-error"
                hidden={!fieldErrors.forgejoToken}
              >
                {fieldErrors.forgejoToken}
              </p>
              <Disclosure
                id="forgejo-token-hint"
                label="What does this token need?"
              >
                <p>
                  Needs your repos and their issues/pull requests, plus each
                  repo's webhooks — to show whether one's already pointed at
                  this dashboard, and to create or fix one up on its own.
                  {#if forgejoTokenLink}
                    <a
                      id="forgejo-token-link"
                      href={forgejoTokenLink}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open your instance's token settings &rarr;
                    </a>
                  {:else}
                    <a
                      id="forgejo-token-link"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open your instance's token settings &rarr;
                    </a>
                    <span id="forgejo-token-link-disabled-hint">
                      (fill in the instance URL above first)
                    </span>
                  {/if}
                </p>
                <p>Select all of:</p>
                <ul>
                  <li>
                    <code>write:repository</code> — Forgejo's webhook API has no
                    separate read-only scope, so even just checking coverage
                    needs write, not just <code>read:repository</code>
                  </li>
                  <li>
                    <code>write:issue</code> — closing an issue or commenting on
                    one from its dialog needs write; <code>read:issue</code> still
                    lists them
                  </li>
                  <li>
                    <code>read:user</code> — easy to miss since it isn't
                    obviously related to repos, but <code>GET /user/repos</code> (how
                    repository discovery works) refuses a token without it
                  </li>
                </ul>
              </Disclosure>
            </div>
            <div class="field">
              <label for="forgejo-username">
                Username (used only when no token is set)
              </label>
              <input
                id="forgejo-username"
                name="forgejoUsername"
                type="text"
                autocomplete="off"
                aria-invalid={fieldErrors.forgejoUsername ? "true" : undefined}
                aria-describedby={fieldErrors.forgejoUsername
                  ? "forgejo-username-error"
                  : undefined}
                placeholder="your-username"
                bind:value={forgejoUsername}
              />
              <p
                class="pattern-error"
                id="forgejo-username-error"
                hidden={!fieldErrors.forgejoUsername}
              >
                {fieldErrors.forgejoUsername}
              </p>
            </div>
            {#if skippedAvatarHostList.length}
              <p class="avatar-skipped" id="forgejo-avatar-skipped">
                <svg
                  aria-hidden="true"
                  focusable="false"
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 11v5M12 8h.01" />
                </svg>
                <span>
                  {skippedAvatarLead(skippedAvatarHostList)}
                  {#each skippedAvatarHostList as host, i (host)}<code>
                      {host}
                    </code>{i < skippedAvatarHostList.length - 1
                      ? ", "
                      : ""}{/each}. Initials are shown instead.
                </span>
              </p>
            {/if}
          </div>
          <div class="actions" bind:offsetHeight={connectionsActionsHeight}>
            {#if changedConnections.length}
              <div class="save-bar" id="connections-save-bar">
                <p class="save-bar-text">
                  Unsaved changes: {changedConnections.join(", ")}
                </p>
                <button
                  type="submit"
                  class="btn btn-primary"
                  id="save-connections-button"
                  disabled={saving || !settingsLoaded}
                >
                  Save
                </button>
                <button
                  type="button"
                  class="btn btn-secondary"
                  id="discard-connections-button"
                  disabled={saving}
                  onclick={discardConnections}
                >
                  Discard
                </button>
              </div>
            {/if}
            <p
              class={`status${statusKind ? ` ${statusKind}` : ""}`}
              id="connections-status"
              tabindex="-1"
              role="status"
              aria-live="polite"
            >
              {status}
            </p>
          </div>
        </div>

        <div class="group" id="behaviour" hidden={group !== "behaviour"}>
          <div class="card">
            <h2>Pull request behavior</h2>
            <p class="field-hint">
              release-please, Dependabot, and Renovate already keep their own
              pull requests current on their own schedule, so "Update branch"
              never shows on a PR any of them opened — Dependabot and Renovate
              get their own dedicated rebase actions instead.
            </p>
            <div class="field" id="renovate-rebase-label-field">
              <label for="renovate-rebase-label">Renovate rebase label</label>
              <input
                id="renovate-rebase-label"
                name="renovateRebaseLabel"
                type="text"
                autocomplete="off"
                placeholder="rebase"
                aria-invalid={fieldErrors.renovateRebaseLabel
                  ? "true"
                  : undefined}
                aria-describedby={describedBy(
                  "renovateRebaseLabel",
                  "renovate-rebase-label",
                )}
                disabled={!settingsLoaded}
                bind:value={renovateRebaseLabel}
                onblur={saveLabel}
                onkeydown={onLabelKeydown}
              />
              <p
                class="pattern-error"
                id="renovate-rebase-label-error"
                hidden={!fieldErrors.renovateRebaseLabel}
              >
                {fieldErrors.renovateRebaseLabel}
              </p>
              <p
                class={`status${labelNote.kind ? ` ${labelNote.kind}` : ""}`}
                id="renovate-rebase-label-status"
                role="status"
                aria-live="polite"
              >
                {labelNote.text}
              </p>
              <p class="field-hint" id="renovate-rebase-label-hint">
                Only used when a Renovate pull request's body has no rebase
                checkbox, so the button falls back to this label (Renovate's own
                <code>rebaseLabel</code> config option — genuinely per-repo configurable).
                Leave blank to use Renovate's own default, "rebase".
              </p>
            </div>
          </div>

          <div class="card" id="issue-settings">
            <h2>Issues</h2>
            <p class="field-hint">
              These apply to every issue list and total: the Issues page,
              Insights and the count in the navigation. Each change is saved as
              soon as you make it.
            </p>
            <p class="field-hint" id="pill-style-hint">
              Pull request pills on an issue say how it is linked. A pill that
              starts with closes means the pull request closes the issue when it
              merges. One that starts with refs only references the issue and
              does not close it. The pop-up's Related band says which in the
              row's label.
            </p>
            <label class="check-row">
              <input
                type="checkbox"
                name="hideDependencyDashboard"
                checked={hideDependencyDashboard}
                disabled={!settingsLoaded}
                onchange={(e) => {
                  issueSettingsTouched = true;
                  hideDependencyDashboard = e.currentTarget.checked;
                  saveBehaviour("hideDependencyDashboard");
                }}
              />
              Hide the Dependency Dashboard issue
            </label>

            <h3 id="ignored-titles-heading">Ignored issue titles</h3>
            <p class="field-hint" id="ignored-titles-hint">
              An issue whose title matches any of these patterns is left out. A
              pattern matches anywhere in the title and ignores case, so
              <code>^Weekly report</code> ignores every title that starts with
              those words. The server checks the patterns with its own syntax
              (RE2), which has no lookahead and no backreferences. Up to {MAX_IGNORED_TITLES}
              patterns of {MAX_PATTERN_LENGTH}
              characters each. The filter box on the Issues page uses a different
              engine.
            </p>
            <ul
              class="entry-list"
              id="ignored-titles"
              aria-labelledby="ignored-titles-heading"
            >
              {#each ignoredTitles as pattern, i (pattern)}
                {@const countText =
                  ignoredCounts === null
                    ? ""
                    : ignoredCountLabel(
                        ignoredCounts.get(pattern),
                        savedTitles.has(pattern),
                        countingPending,
                      )}
                <li>
                  <span class="pattern-text">
                    <code>
                      {#each tokenizeRegex(pattern) as token}<span
                          class={`rx-${token.kind}`}
                        >
                          {token.text}
                        </span>{/each}
                    </code>
                    {#if countText}
                      <span class="pattern-count" id={`ignored-count-${i}`}>
                        {countText}
                      </span>
                    {/if}
                  </span>
                  <button
                    class="btn-remove"
                    type="button"
                    disabled={!settingsLoaded}
                    aria-label={`Remove ${pattern}`}
                    aria-describedby={countText
                      ? `ignored-count-${i}`
                      : undefined}
                    onclick={() => removeIgnoredPattern(pattern)}
                  >
                    Remove
                  </button>
                </li>
              {/each}
            </ul>
            <p
              class="empty-state"
              id="ignored-titles-empty"
              hidden={ignoredTitles.length > 0}
            >
              No titles are ignored. Add a pattern to leave matching issues out.
            </p>
            <div class="field" id="ignored-pattern-field">
              <label for="ignored-pattern">Pattern</label>
              <div class="pattern-row">
                <input
                  id="ignored-pattern"
                  name="ignoredTitles"
                  type="text"
                  autocomplete="off"
                  spellcheck="false"
                  placeholder="^Weekly report"
                  aria-invalid={ignoredError ? "true" : undefined}
                  aria-describedby={ignoredError
                    ? "ignored-titles-hint ignored-titles-error"
                    : "ignored-titles-hint"}
                  bind:value={ignoredPattern}
                  onkeydown={onIgnoredPatternKeydown}
                />
                <button
                  type="button"
                  class="btn"
                  disabled={!settingsLoaded}
                  onclick={addIgnoredPattern}
                >
                  Add
                </button>
              </div>
              <p
                class="pattern-error"
                id="ignored-titles-error"
                hidden={!ignoredError}
              >
                {ignoredError}
              </p>
            </div>
            <p
              class={`status${issuesNote.kind ? ` ${issuesNote.kind}` : ""}`}
              id="issues-status"
              role="status"
              aria-live="polite"
            >
              {issuesNote.text}
            </p>
          </div>
        </div>

        <SignInCheck
          bind:this={instanceCheck}
          forge="forgejo"
          warnings={instanceWarnings}
          continueLabel="Save and delete the choices"
          cancelName="Cancel saving"
        />
      </form>

      <div
        class="group"
        id="group-behaviour-more"
        hidden={group !== "behaviour"}
      >
        <!-- Capabilities arrive with the first read, after first paint. -->
        {#each (dashboardRead.data, forgesManagedBy("app")) as forge (forge)}
          {@const copy = appHeldAutoMergeCopy(forge)}
          <div class="card" id="{forge}-auto-merge">
            <h2>{copy.heading}</h2>
            <p class="field-hint">{copy.intro}</p>
            <ul class="field-hint">
              {#each copy.items as item (item)}
                <li>{item}</li>
              {/each}
            </ul>
          </div>
        {/each}
      </div>

      <div class="group" id="integrations" hidden={group !== "integrations"}>
        <div class="card" id="passkeys">
          <h2>Passkeys</h2>
          <p class="hint">
            Every passkey that can sign in to this account &mdash; add one per
            device (e.g. a laptop and a security key) so losing access to any
            single one doesn't lock you out.
          </p>
          <form
            id="passkey-form"
            class="entry-form"
            onsubmit={submitAddPasskey}
          >
            <label for="passkey-label" class="sr-only">
              Name for the new passkey
            </label>
            <input
              id="passkey-label"
              type="text"
              autocomplete="off"
              placeholder="name, e.g. MacBook"
              required
              aria-invalid={passkeyLabelError ? "true" : undefined}
              aria-describedby={passkeyLabelError
                ? "passkey-label-error"
                : undefined}
              bind:value={passkeyLabel}
              oninput={() => (passkeyLabelError = "")}
            />
            <button
              type="submit"
              class="btn btn-primary"
              disabled={passkeyBusy}
              aria-disabled={session.kind === "forge" ? "true" : undefined}
              aria-describedby={session.kind === "forge"
                ? "passkey-add-locked"
                : undefined}
            >
              {passkeyBusy ? "Waiting for your passkey…" : "Add passkey"}
            </button>
          </form>
          {#if session.kind === "forge"}
            <p class="hint" id="passkey-add-locked">{PASSKEY_REQUIRED}</p>
          {/if}
          {#if passkeyLabelError}
            <p class="status error" id="passkey-label-error" role="alert">
              {passkeyLabelError}
            </p>
          {/if}
          <ul class="entry-list" id="passkey-list">
            {#each passkeys as key (key.id)}
              <li>
                {#if renamingId === key.id}
                  <form class="rename-form" onsubmit={submitRename}>
                    <label for="rename-{key.id}">
                      New name for {passkeyName(key)}
                    </label>
                    <div class="rename-row">
                      <input
                        id="rename-{key.id}"
                        type="text"
                        autocomplete="off"
                        data-rename-input-id={key.id}
                        aria-invalid={renameError ? "true" : undefined}
                        aria-describedby={renameError
                          ? `rename-error-${key.id}`
                          : undefined}
                        bind:value={renameDraft}
                        oninput={() => (renameError = "")}
                        onkeydown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            cancelRename();
                          }
                        }}
                      />
                      <button
                        type="submit"
                        class="btn-small"
                        disabled={renameBusy}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        class="btn-small"
                        onclick={cancelRename}
                      >
                        Cancel
                      </button>
                    </div>
                    <p
                      class="status error"
                      id="rename-error-{key.id}"
                      role="alert"
                    >
                      {renameError}
                    </p>
                  </form>
                {:else}
                  <span>
                    {passkeyName(key)}<br />
                    <span class="api-token-meta">
                      Created <time datetime={key.createdAt}>
                        {formatDate(key.createdAt)}
                      </time>
                    </span>
                  </span>
                  <span class="entry-actions">
                    <button
                      class="btn-small"
                      type="button"
                      data-rename-passkey-id={key.id}
                      aria-label="Rename {passkeyName(key)}"
                      onclick={() => startRename(key)}
                    >
                      Rename
                    </button>
                    <button
                      class="btn-remove"
                      type="button"
                      data-passkey-id={key.id}
                      disabled={passkeys.length <= 1}
                      title={passkeys.length <= 1
                        ? "Can't remove your only passkey"
                        : ""}
                      onclick={() => removePasskey(key.id)}
                    >
                      Remove
                    </button>
                  </span>
                {/if}
              </li>
            {/each}
          </ul>
          <p
            class="empty-state"
            id="passkey-empty"
            hidden={passkeys.length > 0}
          >
            No passkeys yet.
          </p>
          <p
            class={`status${passkeyStatusKind ? ` ${passkeyStatusKind}` : ""}`}
            id="passkey-status"
            role="status"
            aria-live="polite"
          >
            {passkeyStatus}
          </p>
        </div>

        <div class="card" id="api-tokens">
          <h2>API tokens</h2>
          <p class="hint">
            A Bearer credential a script can use instead of a browser's passkey
            session &mdash; <code>Authorization: Bearer &lt;token&gt;</code> against
            any endpoint this dashboard itself calls.
          </p>
          <form
            id="token-form"
            class="entry-form"
            onsubmit={submitGenerateToken}
          >
            <label for="token-label" class="sr-only">
              Label for the new token
            </label>
            <input
              id="token-label"
              type="text"
              autocomplete="off"
              placeholder="label, e.g. laptop"
              required
              bind:value={tokenLabel}
            />
            <label for="token-expiry-preset" class="sr-only">Expiration</label>
            <select id="token-expiry-preset" bind:value={tokenExpiryPreset}>
              {#each TOKEN_EXPIRY_PRESET_DAYS as days (days)}
                <option value={days}>{days} days</option>
              {/each}
              <option value="custom">Custom date&hellip;</option>
            </select>
            {#if tokenExpiryPreset === "custom"}
              <label for="token-expiry-custom-date" class="sr-only">
                Custom expiration date
              </label>
              <input
                id="token-expiry-custom-date"
                type="date"
                required
                min={tokenExpiryMinDate}
                max={tokenExpiryMaxDate}
                bind:value={tokenExpiryCustomDate}
              />
            {/if}
            <button type="submit" class="btn btn-primary">Generate</button>
          </form>
          <div
            class="field"
            id="token-reveal-field"
            hidden={!tokenRevealVisible}
          >
            <label for="token-reveal-value">
              New token &mdash; copy it now
            </label>
            <div class="token-input" use:reserveButtons>
              <input
                id="token-reveal-value"
                type="text"
                readonly
                value={tokenRevealValue}
              />
              <button
                type="button"
                class="token-copy-button"
                data-copy-target="token-reveal-value"
                onclick={() => copyTokenReveal(tokenRevealValue)}
              >
                Copy token
              </button>
            </div>
            <p class="field-hint">
              Shown once. It won't be shown again &mdash; losing it means
              generating a new one.
            </p>
          </div>
          <ul class="entry-list" id="api-token-list">
            {#each apiTokens as tok (tok.id)}
              <li>
                <span>
                  {escapeHTML(tok.label)}<br />
                  <span class="api-token-meta">
                    Created <time datetime={tok.createdAt}>
                      {formatDate(tok.createdAt)}
                    </time>
                    &middot; Expires
                    <time datetime={tok.expiresAt}>
                      {formatDate(tok.expiresAt)}
                    </time>
                    &middot; Last used {#if tok.lastUsedAt}<time
                        datetime={tok.lastUsedAt}
                      >
                        {formatDate(tok.lastUsedAt)}
                      </time>{:else}never used{/if}
                  </span>
                </span>
                <button
                  class="btn-remove"
                  type="button"
                  data-token-id={tok.id}
                  onclick={() => revokeToken(tok.id)}
                >
                  Revoke
                </button>
              </li>
            {/each}
          </ul>
          <p
            class="empty-state"
            id="api-token-empty"
            hidden={apiTokens.length > 0}
          >
            No API tokens yet.
          </p>
          <fieldset class="mcp-help">
            <legend>Use with an AI client</legend>
            <p>
              The MCP endpoint lets an AI client read your pull requests with an
              API token. Generate a token above, then add this address to your
              client.
            </p>
            <div class="field">
              <label for="mcp-url">MCP endpoint address</label>
              <div class="token-input" use:reserveButtons>
                <input id="mcp-url" type="text" readonly value={mcpUrl} />
                <button
                  type="button"
                  class="token-copy-button"
                  onclick={copyMcpUrl}
                >
                  Copy MCP URL
                </button>
              </div>
              <p
                class={`status${mcpCopyStatusKind ? ` ${mcpCopyStatusKind}` : ""}`}
                id="mcp-copy-status"
                role="status"
                aria-live="polite"
              >
                {mcpCopyStatus}
              </p>
            </div>
            <p>
              The client sends the token as a header on every request:
              <code>Authorization: Bearer &lt;token&gt;</code>. Paste your own
              token where the steps say <code>&lt;token&gt;</code>. It is never
              shown here.
            </p>
            <ul>
              <li>
                Claude Code: run
                <pre>claude mcp add --transport http forge-dashboard {mcpUrl} --header "Authorization: Bearer &lt;token&gt;"</pre>
              </li>
              <li>
                Claude (claude.ai and Claude Desktop): open Customize, then
                Connectors, then Add custom connector. Paste the address, choose
                "No sign in" and put the header under "Request headers". Free
                plans allow one custom connector. On Team and Enterprise plans
                only an Owner can add one, under Organization settings, then
                Connectors.
              </li>
            </ul>
            <p>
              Steps for other clients and the list of tools are in the
              <a
                href="https://github.com/alrayyes/forge-dashboard/blob/main/docs/accounts.md#use-with-an-ai-client"
                rel="noopener noreferrer"
              >
                accounts docs
              </a>.
            </p>
          </fieldset>
          <p
            class={`status${tokenStatusKind ? ` ${tokenStatusKind}` : ""}`}
            id="token-status"
            role="status"
            aria-live="polite"
          >
            {tokenStatus}
          </p>
        </div>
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
