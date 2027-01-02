<script lang="ts">
  import { fromAction } from "svelte/attachments";
  import type { Schema } from "#lib/data/api.js";
  import { onMount, tick, untrack } from "svelte";
  import ClearFiltersButton from "#lib/ui/ClearFiltersButton.svelte";
  import { dashboardRead } from "../../data/dashboard-read.svelte.js";
  import FilterGroup from "../../ui/FilterGroup.svelte";
  import FilterPill from "../../FilterPill.svelte";
  import FirstRefreshStatus from "../../FirstRefreshStatus.svelte";
  import InfoButton from "../../ui/InfoButton.svelte";
  import ListSkeleton from "../../ui/ListSkeleton.svelte";
  import NoForgeConnected from "#lib/ui/NoForgeConnected.svelte";
  import PollingOnlyNotice from "../../PollingOnlyNotice.svelte";
  import ReadFailureAlert from "../../ReadFailureAlert.svelte";
  import RepoControlIcon from "./RepoControlIcon.svelte";
  import { tipDismiss } from "../../ui/tip-dismiss";
  import RepoLogo from "./RepoLogo.svelte";
  import RepoToggle from "./RepoToggle.svelte";
  import Switch from "#lib/ui/Switch.svelte";
  import { failingBadge } from "./failing-repo.js";
  import { firstRefresh } from "../../data/first-refresh.svelte.js";
  import { firstRefreshLoading, readPhase } from "../../data/first-refresh.js";
  import { appConnectionCopy, noReposCopy } from "../../data/forge-copy.js";
  import {
    type BlockedForge,
    dependabotBlockedForForge,
  } from "../../data/forge-lock.js";
  import ForgeBadge from "#lib/ForgeBadge.svelte";
  import Marked from "#lib/ui/Marked.svelte";
  import { createMarkFlash } from "#lib/ui/mark-flash.js";
  import { textMarks } from "#lib/ui/search-marks.js";
  import { forgeLabelOf } from "../../data/forges.js";
  import { formatTime } from "../../time.svelte.js";
  import { planHold, type Room } from "./hold-in-place.js";
  import { keepTipThroughScroll } from "../../ui/touch-tip.js";
  import {
    pollingFilterHolds,
    pollingOnlyCount,
    pollingOnlyReason,
  } from "../../data/polling-only.js";
  import {
    autoUpdateName,
    lockedTip,
    toggleTip,
    type Automation,
    automationWords,
    type Automations,
    barShown,
    clearableSettings,
    defaultConfirmText,
    defaultFollowers,
    filterRepos,
    filtersAreClear,
    followedValue,
    forgeChoices,
    ignoredChoices,
    ignoreName,
    ignoreScopeOf,
    ignoreScopeWords,
    ignoreTip,
    type IgnoredView,
    keepsOwnChoice,
    repoKey,
    NO_FILTER,
    type RepoSortKey,
    repoChoiceGroups,
    repoCountText,
    repoPickCount,
    repoScope,
    ownFlag,
    ownSettingText,
    rebaseBotsName,
    searchShown,
    settingOffered,
    type SettingView,
    sortRepos,
  } from "./repositories.js";
  import { goToSignIn } from "#lib/data/sign-in.js";

  type Repo = Schema<"RepoStatus">;

  // The three scopes POST /api/v1/repos/ignore takes.
  type IgnoreScope = "prs" | "issues" | "both";
  const IGNORE_SCOPE_LABELS: Record<IgnoreScope, string> = {
    prs: "Ignore PRs",
    issues: "Ignore issues",
    both: "Ignore both",
  };
  const IGNORE_SCOPE_DESCRIPTIONS: Record<IgnoreScope, string> = {
    prs: "its pull requests won't show on the dashboard or Insights",
    issues: "its issues won't show on the dashboard or Insights",
    both: "its pull requests and issues won't show on the dashboard or Insights",
  };

  const rowKey = (repo: Pick<Repo, "forge" | "fullName">) =>
    `${repo.forge}:${repo.fullName}`;

  let repos = $state<Repo[]>([]);
  // The pull requests, for the Dependabot block their actions carry.
  let forges = $state<BlockedForge[]>([]);
  let defaults = $state<Automations>({
    autoUpdateBranch: false,
    rebaseBots: false,
  });
  let loaded = $state(false);
  let originProblem = $state("");
  // Until the first read has an answer worth drawing, the list must not say
  // "Nothing tracked yet" (#3367).
  const awaiting = $derived(
    readPhase(dashboardRead, firstRefresh.done) === "pending",
  );
  const showSkeleton = $derived(awaiting && firstRefreshLoading(firstRefresh));
  const readFailedEmpty = $derived(
    dashboardRead.lastError !== null && repos.length === 0,
  );

  let filter = $state({ ...NO_FILTER });
  // Repos toggled since the page opened or the filter last changed: they stay
  // in the list even when the Ignored filter would hide them, so a tap can be
  // undone and the row never jumps under the finger (#4854).
  let kept = $state<Set<string>>(new Set());
  function keep(repo: Repo) {
    kept = new Set(kept).add(repoKey(repo));
  }
  // A toggle can add or take away a filter group above its row, so the page moves with it. Where the page can't scroll, blank room
  // goes in until the next filter change.
  let room = $state<Room>({ above: 0, below: 0 });
  // A scroll lands on whole pixels, so each hold can leave part of one over.
  // The next hold of the same control takes it back, or they add up.
  const leftOver = new WeakMap<HTMLElement, number>();
  async function holdInPlace(
    control: HTMLElement | undefined,
    write: () => void,
  ) {
    if (!control) return write();
    const target =
      control.getBoundingClientRect().top - (leftOver.get(control) ?? 0);
    write();
    await tick();
    if (!control.isConnected) return;
    const root = document.documentElement;
    const { scrollTo, above, below } = planHold(
      control.getBoundingClientRect().top - target,
      {
        // The room below is out of the flow, so it is not part of the height.
        above: room.above,
        below: 0,
        scrollY: window.scrollY,
        viewport: root.clientHeight,
        // Not scrollHeight, which is never less than the window.
        height: root.getBoundingClientRect().height,
      },
    );
    // The room hangs under the section, so it overlaps what is already below
    // it, the footer included. It has to reach from the section's end to where
    // the page must now end.
    const section = document.getElementById("repositories-section");
    const tail = section
      ? root.getBoundingClientRect().height -
        (section.getBoundingClientRect().bottom -
          root.getBoundingClientRect().top)
      : 0;
    room = { above, below: below > 0 ? below + tail : 0 };
    await tick();
    window.scrollTo({ top: scrollTo, behavior: "instant" });
    keepTipThroughScroll();
    const off = control.getBoundingClientRect().top - target;
    // More than a pixel is not rounding, and must not be made up later.
    leftOver.set(control, Math.abs(off) <= 1 ? off : 0);
  }
  let sortKey = $state<RepoSortKey>("fullName");
  let sortDir = $state<"asc" | "desc">("asc");
  let page = $state(1);
  let pageSize = $state(25);
  let sizeChosen = $state(false);

  let statusMessage = $state("");
  let statusKind = $state<"" | "error">("");
  function setStatus(message: string, kind: "" | "error" = "") {
    statusMessage = message;
    statusKind = kind;
  }
  // The status line is above every row, so what a row's control says about its
  // own write has to hold the control still too, before the answer and after.
  function sayAt(
    control: HTMLElement | undefined,
    message: string,
    kind: "" | "error" = "",
  ) {
    return holdInPlace(control, () => setStatus(message, kind));
  }

  const sortedRepos = $derived(
    sortRepos(filterRepos(repos, filter, kept), sortKey, sortDir),
  );
  const pollingCount = $derived(pollingOnlyCount(repos));
  const offeredForges = $derived(forgeChoices(repos, filter));
  const groups = $derived(repoChoiceGroups(repos, filter));
  const offeredIgnored = $derived(ignoredChoices(repos, filter));
  const offerSetting = $derived(settingOffered(repos, filter));
  const offerSearch = $derived(searchShown(repos, filter, kept));
  const offerBar = $derived(barShown(repos, filter));
  const filtersClear = $derived(filtersAreClear(filter));

  // A choice, group or box that stops mattering leaves the bar. Focus held on
  // it moves to another control, never to the page body.
  let filterBar = $state<HTMLDivElement>();
  function focusAfterRemoval(typing = true) {
    const next =
      filterBar?.querySelector<HTMLElement>(
        '.filter-pill:is([aria-pressed="true"], [aria-checked="true"])',
      ) ??
      (typing ? document.getElementById("repositories-search") : null) ??
      document.querySelector<HTMLElement>(
        "#repositories-rows a, #repositories-rows button",
      );
    next?.focus({ preventScroll: true });
  }
  $effect.pre(() => {
    // Read what decides the bar, so this runs before it is redrawn.
    void [
      offeredForges,
      offeredIgnored,
      offerSetting,
      offerSearch,
      offerBar,
      filtersClear,
    ];
    const held = document.activeElement;
    if (!held || !untrack(() => filterBar)?.contains(held)) return;
    // clearFilters places its own focus.
    if (held.classList.contains("clear-filters")) return;
    tick().then(() => {
      if (!held.isConnected && document.activeElement === document.body)
        focusAfterRemoval();
    });
  });
  const totalPages = $derived(
    Math.max(1, Math.ceil(sortedRepos.length / pageSize)),
  );
  const clampedPage = $derived(Math.min(page, totalPages));
  const pageItems = $derived(
    sortedRepos.slice((clampedPage - 1) * pageSize, clampedPage * pageSize),
  );
  const pageNumbers = $derived(
    Array.from({ length: totalPages }, (_, i) => i + 1),
  );

  let announcement = $state("");
  let prevButton = $state<HTMLButtonElement>();
  let nextButton = $state<HTMLButtonElement>();
  // A disabled button can't hold focus, so a pressed Previous or Next that
  // went inert hands focus to the other one (#3325).
  async function goToPage(n: number) {
    const held = document.activeElement;
    page = n;
    announcement = `Page ${n} of ${totalPages}`;
    await tick();
    if (held === prevButton && prevButton?.disabled)
      nextButton?.focus({ preventScroll: true });
    else if (held === nextButton && nextButton?.disabled)
      prevButton?.focus({ preventScroll: true });
  }

  // A person's filter change lets go of the rows kept after a toggle; the
  // automatic reset below keeps them.
  const flashMarks = createMarkFlash();

  function changeFilter(releaseKept = true) {
    if (releaseKept) {
      kept = new Set();
      room = { above: 0, below: 0 };
    }
    page = 1;
    setStatus("");
  }
  // The last polling repo got a hook or was ignored: the notice and its pill
  // are gone, so the filter must not stay on over an empty list (#4786).
  $effect(() => {
    if (
      loaded &&
      !pollingFilterHolds(filter.pollingOnly === true, pollingCount)
    )
      untrack(() => {
        if (filter.pollingOnly) {
          filter.pollingOnly = false;
          changeFilter(false);
        }
      });
  });
  function togglePolling() {
    filter.pollingOnly = !filter.pollingOnly;
    changeFilter();
  }
  // A link to #repositories lands on the notice's pill, so the one action the
  // notice offers is in view.
  let pollingScrolled = false;
  $effect(() => {
    if (pollingScrolled || !loaded || pollingCount === 0) return;
    if (window.location.hash !== "#repositories") return;
    pollingScrolled = true;
    tick().then(() =>
      document
        .querySelector("#repositories-polling [aria-pressed]")
        ?.scrollIntoView({ block: "center" }),
    );
  });
  const IGNORED_VIEWS: { view: IgnoredView; label: string }[] = [
    { view: "all", label: "All" },
    { view: "active", label: "Hide" },
    { view: "only", label: "Only" },
  ];
  function pickIgnored(view: IgnoredView) {
    filter.ignored = view;
    changeFilter();
  }
  const SETTING_VIEWS: { view: SettingView; label: string }[] = [
    { view: "all", label: "All" },
    { view: "default", label: "Default" },
    { view: "own", label: "Own" },
  ];
  function pickSetting(view: SettingView) {
    filter.setting = view;
    changeFilter();
  }
  function pickForge(forge: string) {
    filter.forge = forge;
    changeFilter();
  }
  // Clearing removes the button, so focus goes elsewhere: the search for a
  // keyboard, and for a pointer a control that raises no on-screen keyboard.
  async function clearFilters(event: MouseEvent) {
    const byKeyboard = event.detail === 0;
    filter = { ...NO_FILTER };
    sortKey = "fullName";
    sortDir = "asc";
    changeFilter();
    setStatus("Filters cleared.");
    // The search box may only just be coming back.
    await tick();
    const search = byKeyboard
      ? document.getElementById("repositories-search")
      : null;
    if (search) search.focus();
    else focusAfterRemoval(byKeyboard);
  }

  const sortChoice = $derived(`${sortKey}:${sortDir}`);
  function chooseSort(value: string) {
    const [key, dir] = value.split(":");
    if (key !== "forge" && key !== "fullName") return;
    sortKey = key;
    sortDir = dir === "desc" ? "desc" : "asc";
    changeFilter();
  }
  function setSort(key: RepoSortKey) {
    if (sortKey === key) sortDir = sortDir === "desc" ? "asc" : "desc";
    else {
      sortKey = key;
      sortDir = "asc";
    }
    changeFilter();
  }
  const ariaSort = (key: RepoSortKey) =>
    sortKey === key
      ? sortDir === "desc"
        ? "descending"
        : "ascending"
      : "none";

  // True while the table is drawn as cards and its header is clipped: the
  // header buttons then leave the tab order.
  let cardLayout = $state(false);
  onMount(() => {
    const query = window.matchMedia("(width <= 760px)");
    const sync = () => (cardLayout = query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  });

  // What a person just saved on a row. An answer read before the save landed
  // would show the old value, so the next answer is checked against it: it is
  // drawn over a stale row once, then the server's word stands.
  type Saved = {
    values: Pick<
      Repo,
      | "autoUpdateBranch"
      | "rebaseBots"
      | "autoUpdateBranchOwn"
      | "rebaseBotsOwn"
      | "ignored"
      | "ignoredPRs"
      | "ignoredIssues"
    >;
    answers: number;
  };
  const saved = new Map<string, Saved>();
  function remember(changed: Repo[], nextDefaults?: Automations) {
    for (const repo of changed) rememberRow(repo);
    writeBack(changed, nextDefaults);
  }

  // Puts what was saved into the held answer too. The rows here are copies of
  // it, and this section and other pages read it again (#8702).
  // `seen` is the last answer the section got, so it can tell its own apart.
  let seen: typeof dashboardRead.data = null;
  let ownWrite: typeof dashboardRead.data = null;
  function writeBack(changed: Repo[], nextDefaults?: Automations) {
    const data = dashboardRead.data;
    if (!data) return;
    const mine = new Map(
      changed.map((r) => [repoKey(r), saved.get(repoKey(r))?.values]),
    );
    const next = {
      ...data,
      repos: (data.repos as Repo[] | undefined)?.map((r) => {
        const values = mine.get(repoKey(r));
        return values ? { ...r, ...values } : r;
      }),
      ...(nextDefaults && { repoDefaults: { ...nextDefaults } }),
    };
    // An answer the section has yet to take is left for it to take.
    if (data === seen) ownWrite = seen = next;
    dashboardRead.data = next;
  }

  function rememberRow(repo: Repo) {
    const {
      autoUpdateBranch,
      rebaseBots,
      autoUpdateBranchOwn,
      rebaseBotsOwn,
      ignored,
      ignoredPRs,
      ignoredIssues,
    } = repo;
    saved.set(repoKey(repo), {
      values: {
        autoUpdateBranch,
        rebaseBots,
        autoUpdateBranchOwn,
        rebaseBotsOwn,
        ignored,
        ignoredPRs,
        ignoredIssues,
      },
      answers: 0,
    });
  }
  function takeRepos(list: Repo[]) {
    repos = list.map((repo) => {
      const key = repoKey(repo);
      const mine = saved.get(key);
      if (!mine) return repo;
      const stale = (
        Object.keys(mine.values) as (keyof Saved["values"])[]
      ).some((k) => repo[k] !== mine.values[k]);
      if (!stale || mine.answers > 0) {
        saved.delete(key);
        return repo;
      }
      mine.answers++;
      return { ...repo, ...mine.values };
    });
  }

  // The same for a default just saved.
  let savedDefaults: { values: Automations; answers: number } | null = null;
  function takeDefaults(next: Automations) {
    const mine = savedDefaults;
    const stale =
      mine !== null &&
      (next.autoUpdateBranch !== mine.values.autoUpdateBranch ||
        next.rebaseBots !== mine.values.rebaseBots);
    if (mine && stale && mine.answers === 0) {
      mine.answers++;
      defaults = { ...mine.values };
      return;
    }
    savedDefaults = null;
    defaults = next;
  }

  type Read = { list: Repo[]; defaults?: Automations };
  function takeRead(read: Read) {
    takeRepos(read.list);
    if (read.defaults) takeDefaults(read.defaults);
  }

  // An answer that arrives while a save is going waits here and is taken when
  // it ends: a swap now would drop the rows being changed.
  let held: Read | null = null;

  // The layout makes the one /api/v1/dashboard read and owns its 401; follow
  // its answers.
  $effect(() => {
    const { state, data } = dashboardRead;
    if (state === "pending") return;
    untrack(() => {
      // What this section wrote is on screen already. Taken as an answer, it
      // would end the check against a read made before the save.
      if (data && data === ownWrite) return;
      seen = data;
      const read = {
        list: (data?.repos as Repo[]) || [],
        defaults: data?.repoDefaults,
      };
      if (loaded && editing) held = read;
      else takeRead(read);
      forges = (data?.forges as typeof forges) || [];
      originProblem = data?.webhookOriginProblem ?? "";
      loaded = true;
    });
  });
  $effect(() => {
    if (editing || !held) return;
    const read = held;
    held = null;
    untrack(() => takeRead(read));
  });

  // Dependabot ignores a GitHub App, so the switch can't work on a repo whose
  // forge has no linked account. The server
  // lists it under `blocks` on that forge's entry, so it holds with no
  // Dependabot pull request on the board.
  function rebaseBotsLock(repo: Repo): string | null {
    return dependabotBlockedForForge(forges, repo.forge) !== undefined
      ? appConnectionCopy(repo.forge).dependabotNeedsAccount
      : null;
  }

  // One request for every write: a pure settings change that never touches the
  // forge, so a status line is enough. Returns the error text, or null.
  async function post(
    path: string,
    body: Record<string, unknown>,
    method = "POST",
  ) {
    try {
      const res = await fetch(path, {
        method,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        goToSignIn();
        return "signed out";
      }
      if (res.status === 204) return null;
      const failure: Partial<Schema<"Error">> = await res
        .json()
        .catch(() => ({}));
      return (
        failure?.error || `the server refused the change (status ${res.status})`
      );
    } catch (err) {
      return (err as Error).message;
    }
  }

  let busy = $state<Record<string, boolean>>({});
  const busyKey = (control: string, repo: Repo) => `${control}:${rowKey(repo)}`;

  const editing = $derived(Object.keys(busy).length > 0);

  // Each setting's endpoint, and what the status line says about one row.
  const ROW_COPY = {
    autoUpdateBranch: {
      path: "auto-update-branch",
      saving: (on: string, repo: string) =>
        `Turning auto-update ${on} for ${repo}…`,
      failed: (on: string, repo: string) =>
        `Couldn't turn auto-update ${on} for ${repo}`,
      done: (on: string, repo: string) =>
        `Auto-update turned ${on} for ${repo}.`,
    },
    rebaseBots: {
      path: "rebase-bots",
      saving: (on: string, repo: string) =>
        `Turning ${on} rebase bots for ${repo}…`,
      failed: (on: string, repo: string) =>
        `Couldn't turn ${on} rebase bots for ${repo}`,
      done: (on: string, repo: string) => `Rebase bots ${on} for ${repo}.`,
    },
  } as const;

  // Turns one repo's setting on or off. "Use the default" passes quiet and
  // says one thing itself. Returns the failure text, or null on success.
  async function setAutomation(
    repo: Repo,
    name: Automation,
    enabled: boolean,
    quiet = false,
    control?: HTMLElement,
  ): Promise<string | null> {
    const copy = ROW_COPY[name];
    const on = enabled ? "on" : "off";
    const key = busyKey(name, repo);
    busy[key] = true;
    if (!quiet) await sayAt(control, copy.saving(on, repo.fullName));
    const failed = await post(
      `/api/v1/repos/${copy.path}/${enabled ? "enable" : "disable"}`,
      {
        forge: repo.forge,
        fullName: repo.fullName,
      } satisfies Schema<"WebhookEnsureRequest">,
    );
    delete busy[key];
    if (failed) {
      if (!quiet)
        await sayAt(
          control,
          `${copy.failed(on, repo.fullName)}: ${failed}`,
          "error",
        );
      return failed;
    }
    await holdInPlace(control, () => {
      keep(repo);
      repo[name] = enabled;
      repo[ownFlag[name]] = keepsOwnChoice(
        repo,
        name,
        enabled,
        defaults[name],
        rebaseBotsLock(repo) !== null,
      );
      remember([repo]);
      if (!quiet) setStatus(copy.done(on, repo.fullName));
    });
    return null;
  }

  // Sets each named choice to the default, which is how the server drops it.
  // The link goes with the choices, so focus moves to the row's first toggle.
  async function useDefault(repo: Repo, link: HTMLElement) {
    const key = busyKey("use-default", repo);
    if (busy[key]) return;
    busy[key] = true;
    const first = link
      .closest("tr")
      ?.querySelector<HTMLElement>(".repo-toggle");
    const names = clearableSettings(
      repo,
      defaults,
      rebaseBotsLock(repo) !== null,
    );
    for (const name of names) {
      const failed = await setAutomation(
        repo,
        name,
        defaults[name],
        true,
        first ?? undefined,
      );
      if (failed) {
        delete busy[key];
        await sayAt(
          first ?? undefined,
          `Couldn't use the default for ${repo.fullName}: ${failed}`,
          "error",
        );
        return;
      }
    }
    delete busy[key];
    await sayAt(
      first ?? undefined,
      `${repo.fullName} now follows the default.`,
    );
    const active = document.activeElement;
    if (active === link || active === document.body)
      first?.focus({ preventScroll: true });
  }

  const DEFAULTS: { name: Automation; label: string; hint: string }[] = [
    {
      name: "autoUpdateBranch",
      label: "Auto-update",
      hint: "Updates a pull request that falls behind its base branch.",
    },
    {
      name: "rebaseBots",
      label: "Rebase bots",
      hint: "Does the same for Dependabot and Renovate pull requests only.",
    },
  ];

  // The repos with no choice of their own take the new value.
  function follow(repo: Repo, name: Automation) {
    if (repo[ownFlag[name]]) return;
    repo[name] = followedValue(
      repo,
      name,
      defaults[name],
      rebaseBotsLock(repo) !== null,
    );
  }

  // Asks first when the change reaches a repo. The switch keeps the saved
  // value until the server has taken the new one.
  async function setDefault(name: Automation) {
    const enabled = !defaults[name];
    const count = defaultFollowers(repos, name, rebaseBotsLock);
    if (count > 0 && !window.confirm(defaultConfirmText(name, enabled, count)))
      return;
    const words = `${automationWords(name)} ${enabled ? "on" : "off"} by default`;
    const key = `default:${name}`;
    busy[key] = true;
    setStatus(`Turning ${words}…`);
    const failed = await post(
      "/api/v1/repos/defaults",
      { setting: name, enabled } satisfies Schema<"RepoDefaultRequest">,
      "PUT",
    );
    delete busy[key];
    if (failed) {
      setStatus(`Couldn't turn ${words}: ${failed}`, "error");
      return;
    }
    defaults[name] = enabled;
    savedDefaults = { values: { ...defaults }, answers: 0 };
    for (const repo of repos) follow(repo, name);
    remember(repos, defaults);
    const sentence = `${automationWords(name)} turned ${enabled ? "on" : "off"} by default.`;
    setStatus(sentence.charAt(0).toUpperCase() + sentence.slice(1));
  }

  // Reversible and local, so no confirm step. A repeat call with another scope
  // replaces the saved one.
  async function ignoreRepo(
    repo: Repo,
    scope: IgnoreScope,
    control?: HTMLElement,
  ) {
    const key = busyKey("ignore", repo);
    busy[key] = true;
    await sayAt(control, `Ignoring ${repo.fullName}…`);
    const failed = await post("/api/v1/repos/ignore", {
      forge: repo.forge,
      fullName: repo.fullName,
      prs: scope === "prs" || scope === "both",
      issues: scope === "issues" || scope === "both",
    } satisfies Schema<"RepoIgnoreRequest">);
    delete busy[key];
    if (failed) {
      await sayAt(
        control,
        `Couldn't ignore ${repo.fullName}: ${failed}`,
        "error",
      );
      return;
    }
    await holdInPlace(control, () => {
      keep(repo);
      repo.ignored = true;
      repo.ignoredPRs = scope === "prs" || scope === "both";
      repo.ignoredIssues = scope === "issues" || scope === "both";
      follow(repo, "autoUpdateBranch");
      follow(repo, "rebaseBots");
      remember([repo]);
      setStatus(
        `${repo.fullName} is now ignored — ${IGNORE_SCOPE_DESCRIPTIONS[scope]}.`,
      );
    });
  }

  // Un-ignore clears both scopes at once.
  async function unignoreRepo(repo: Repo, control?: HTMLElement) {
    const key = busyKey("ignore", repo);
    busy[key] = true;
    await sayAt(control, `Un-ignoring ${repo.fullName}…`);
    const failed = await post("/api/v1/repos/unignore", {
      forge: repo.forge,
      fullName: repo.fullName,
    } satisfies Schema<"WebhookEnsureRequest">);
    delete busy[key];
    if (failed) {
      await sayAt(
        control,
        `Couldn't un-ignore ${repo.fullName}: ${failed}`,
        "error",
      );
      return;
    }
    await holdInPlace(control, () => {
      keep(repo);
      repo.ignored = false;
      repo.ignoredPRs = false;
      repo.ignoredIssues = false;
      follow(repo, "autoUpdateBranch");
      follow(repo, "rebaseBots");
      remember([repo]);
      setStatus(`${repo.fullName} is no longer ignored.`);
    });
  }
</script>

<div id="repositories-section" aria-busy={awaiting ? "true" : undefined}>
  <ReadFailureAlert />
  <FirstRefreshStatus pending={showSkeleton} subject="repositories" srOnly />

  <p class="hint">
    Every tracked repo, and what the dashboard does for it. On each row the
    icons are Auto-update (merge arrows), Rebase bots (robot) and Ignore
    (crossed-out eye). Webhooks are set up on their own; a repo without one says
    why on its row, and the guide covers
    <a href="/help/why-a-repo-has-no-webhook"> polling only </a>.
  </p>

  {#if awaiting}
    {#if showSkeleton}<ListSkeleton />{/if}
  {:else if readFailedEmpty}
    <!-- The alert above says why; an empty list must not read as a result. -->
  {:else if loaded && repos.length === 0 && forges.length === 0}
    <NoForgeConnected />
  {:else if loaded && repos.length === 0}
    <p class="empty-state" id="repositories-empty">{noReposCopy()}</p>
  {:else if loaded}
    <div
      class="defaults"
      role="group"
      aria-labelledby="repositories-defaults-title"
    >
      <h3 id="repositories-defaults-title">Default for all repos</h3>
      <p class="defaults-note">
        New repos follow it too. A repo you set on its own row keeps its own
        setting.
      </p>
      {#each DEFAULTS as { name, label, hint } (name)}
        <Switch
          class="default-switch"
          {label}
          checked={defaults[name]}
          busy={busy[`default:${name}`] === true}
          aria-describedby={`repositories-default-${name}`}
          onpress={() => setDefault(name)}
        />
        <p class="default-hint" id={`repositories-default-${name}`}>{hint}</p>
      {/each}
    </div>

    <p
      class={["status", { error: statusKind === "error" }]}
      id="repositories-status"
      role="status"
      aria-live="polite"
    >
      {statusMessage}
    </p>

    <PollingOnlyNotice
      id="repositories-polling"
      count={pollingCount}
      pressed={filter.pollingOnly === true}
      onpress={togglePolling}
    />

    {#if offerBar}
      <div
        class="filter-bar"
        role="search"
        aria-label="Filter repositories"
        bind:this={filterBar}
      >
        {#if offeredForges.length > 0}
          <div class="forge-scroll">
            <FilterGroup label="Forge" id="repositories-forge">
              <FilterPill
                pressed={groups.forge.pressed("")}
                hidden={groups.forge.shared !== undefined}
                onclick={() => pickForge("")}
              >
                All
              </FilterPill>
              {#each offeredForges as forge (forge)}
                <FilterPill
                  count={repoPickCount(repos, filter, { forge })}
                  pressed={groups.forge.pressed(forge)}
                  data-forge={forge}
                  {forge}
                  onclick={() => groups.forge.press(forge, pickForge)}
                >
                  {forgeLabelOf(forge)}
                </FilterPill>
              {/each}
            </FilterGroup>
          </div>
        {/if}
        {#if offeredIgnored.length > 0}
          <div class="forge-scroll">
            <FilterGroup label="Ignored" id="repositories-ignored-filter">
              {#each IGNORED_VIEWS.filter( (v) => offeredIgnored.includes(v.view) ) as { view, label } (view)}
                {const picked = $derived((filter.ignored ?? "active") === view)}
                {const count = $derived(
                  repoPickCount(repos, filter, { ignored: view }),
                )}
                <FilterPill
                  pressed={picked}
                  count={view === "all" ? undefined : count}
                  noMatch={!picked && count === 0}
                  data-ignored-view={view}
                  onclick={() => pickIgnored(view)}
                >
                  {label}
                </FilterPill>
              {/each}
            </FilterGroup>
          </div>
        {/if}
        {#if offerSetting}
          <div class="forge-scroll">
            <FilterGroup label="Setting" id="repositories-setting-filter">
              {#each SETTING_VIEWS as { view, label } (view)}
                {const picked = $derived(groups.setting.pressed(view))}
                {const count = $derived(
                  repoPickCount(repos, filter, { setting: view }),
                )}
                <FilterPill
                  hidden={view === "all" && groups.setting.shared !== undefined}
                  pressed={picked}
                  count={view === "all" ? undefined : count}
                  noMatch={!picked && count === 0}
                  data-view={view}
                  onclick={() => groups.setting.press(view, pickSetting)}
                >
                  {label}
                </FilterPill>
              {/each}
            </FilterGroup>
          </div>
        {/if}
        {#if offerSearch}
          <div class="search-field">
            <input
              class="col-filter"
              type="search"
              id="repositories-search"
              placeholder="Search repos"
              aria-label="Filter by repo name"
              autocomplete="off"
              bind:value={filter.search}
              oninput={() => {
                changeFilter();
                flashMarks();
              }}
            />
          </div>
        {/if}
        <select
          class="group-select repositories-sort"
          id="repositories-sort-select"
          aria-label="Sort by"
          value={sortChoice}
          onchange={(e) => chooseSort(e.currentTarget.value)}
        >
          <option value="fullName:asc">Sort: Repo, A to Z</option>
          <option value="fullName:desc">Sort: Repo, Z to A</option>
          <option value="forge:asc">Sort: Forge, A to Z</option>
          <option value="forge:desc">Sort: Forge, Z to A</option>
        </select>
        {#if !filtersClear}
          <ClearFiltersButton onclick={clearFilters} />
        {/if}
      </div>
    {/if}

    <p class="repo-count" id="repositories-count" aria-live="polite">
      {repoCountText(sortedRepos.length, repoScope(repos, filter, kept))}
    </p>

    {#if room.above > 0}
      <div data-testid="held-room" style:height={`${room.above}px`}></div>
    {/if}

    {#if sortedRepos.length === 0}
      <p class="empty-state" id="repositories-no-results">
        No repos match these filters.{filter.ignored === "only" &&
        !repos.some((r) => r.ignored)
          ? " No repo is ignored."
          : ""}
      </p>
    {:else}
      <!-- The card layout sets display: block on every table element, which drops
           the implicit roles; an explicit role survives. -->
      <!-- svelte-ignore a11y_no_redundant_roles -->
      <table class="repo-table" id="repositories-table" role="table">
        <caption class="sr-only">Every tracked repo's settings</caption>
        <!-- svelte-ignore a11y_no_redundant_roles -->
        <thead role="rowgroup">
          <!-- svelte-ignore a11y_no_redundant_roles -->
          <tr role="row">
            {#each [["forge", "Forge"], ["fullName", "Repo"]] as [key, label] (key)}
              <th
                scope="col"
                role="columnheader"
                aria-sort={ariaSort(key as RepoSortKey)}
              >
                <button
                  type="button"
                  class="sort-button"
                  tabindex={cardLayout ? -1 : undefined}
                  data-sort-key={key}
                  onclick={() => setSort(key as RepoSortKey)}
                >
                  {label}<span class="sort-arrow" aria-hidden="true">
                    {sortKey === key ? (sortDir === "desc" ? "▼" : "▲") : ""}
                  </span>
                </button>
              </th>
            {/each}
            <th scope="col" role="columnheader" class="icon-col">
              Auto-update
            </th>
            <th scope="col" role="columnheader" class="icon-col">
              Rebase bots
              <InfoButton label="About rebase bots" align="end">
                Rebase bots sends Dependabot and Renovate pull requests their
                own rebase when they fall behind. Human, draft and release pull
                requests are left alone.
              </InfoButton>
            </th>
            <th scope="col" role="columnheader" class="icon-col">Ignore</th>
          </tr>
        </thead>
        <!-- svelte-ignore a11y_no_redundant_roles -->
        <tbody id="repositories-rows" role="rowgroup">
          {#each pageItems as repo (rowKey(repo))}
            {const lock = $derived(rebaseBotsLock(repo))}
            {const lockedOff = $derived(lock !== null && !repo.rebaseBots)}
            {const scope = $derived(ignoreScopeOf(repo))}
            {const own = $derived(
              clearableSettings(repo, defaults, lock !== null),
            )}
            <!-- svelte-ignore a11y_no_redundant_roles -->
            <tr role="row">
              <td role="cell" data-label="Forge">
                <ForgeBadge forge={repo.forge} />
              </td>
              <td role="cell" data-label="Repo" class="name-cell">
                <RepoLogo
                  forge={repo.forge}
                  url={repo.logoUrl}
                  name={repo.fullName}
                /><span class="repo-line-name">
                  {#snippet name()}<span>
                      <Marked
                        text={repo.fullName}
                        ranges={textMarks(repo.fullName, filter.search)}
                      />
                    </span>{/snippet}{#if repo.url}<a
                      class="repo-link"
                      href={repo.url}
                      title={repo.fullName}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {@render name()}
                    </a>{:else}{@render name()}{/if}
                </span>
                {#if own.length > 0}
                  <span class="own-setting">
                    <span>{ownSettingText(repo, own)}</span>
                    <button
                      type="button"
                      class="use-default"
                      aria-label={`Use the default for ${repo.fullName}`}
                      aria-busy={busy[busyKey("use-default", repo)]
                        ? "true"
                        : undefined}
                      onclick={(e) => useDefault(repo, e.currentTarget)}
                    >
                      Use the default
                    </button>
                  </span>
                {/if}
                {#if repo.failingSince}
                  {const failing = $derived(failingBadge(repo, formatTime))}
                  <span class="failing-live">
                    <span
                      class={[
                        "failing-badge",
                        { "failing-for-good": failing?.forGood },
                      ]}
                    >
                      {failing?.label}
                    </span>
                    <span class="failing-note">{failing?.note}</span>
                  </span>
                {/if}
                {#if repo.ignored}
                  <span class="ignored-scope" data-testid="ignored-scope">
                    {ignoreScopeWords(scope)}
                  </span>
                {/if}
                {#if !repo.ignored && !repo.hasWebhook}
                  {const why = $derived(pollingOnlyReason(repo, originProblem))}
                  <span class="polling-reason" data-testid="polling-reason">
                    <svg
                      viewBox="0 0 16 16"
                      width="14"
                      height="14"
                      aria-hidden="true"
                      focusable="false"
                    >
                      <path
                        d="M8 1.75 14.5 13.5h-13z"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.5"
                        stroke-linejoin="round"
                      />
                      <path
                        d="M8 6.5v3.25M8 11.5v.5"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.5"
                        stroke-linecap="round"
                      />
                    </svg>
                    {why.line}
                    <a
                      class="polling-link"
                      href={why.link.href}
                      target={why.link.href.startsWith("http")
                        ? "_blank"
                        : undefined}
                      rel={why.link.href.startsWith("http")
                        ? "noopener noreferrer"
                        : undefined}
                    >
                      {why.link.text}
                    </a>
                  </span>
                {/if}
              </td>
              <td role="cell" class="control-cell" data-label="Auto-update">
                <span class="control-stack">
                  <RepoToggle
                    kind="auto-update"
                    name={autoUpdateName(repo.fullName)}
                    tip={toggleTip("Auto-update", repo.autoUpdateBranch)}
                    pressed={repo.autoUpdateBranch}
                    busy={busy[busyKey("autoUpdateBranch", repo)]}
                    onclick={(control) =>
                      setAutomation(
                        repo,
                        "autoUpdateBranch",
                        !repo.autoUpdateBranch,
                        false,
                        control,
                      )}
                  /><span class="control-label" aria-hidden="true">
                    Auto-update
                  </span>
                </span>
              </td>
              <td role="cell" class="control-cell" data-label="Rebase bots">
                <span class="control-stack">
                  <RepoToggle
                    kind="rebase-bots"
                    name={rebaseBotsName(repo.fullName)}
                    tip={lockedOff
                      ? lockedTip("Rebase bots")
                      : toggleTip("Rebase bots", repo.rebaseBots)}
                    pressed={repo.rebaseBots}
                    busy={busy[busyKey("rebaseBots", repo)]}
                    disabled={lockedOff}
                    describedby={lockedOff
                      ? `rebase-bots-lock-${rowKey(repo)}`
                      : undefined}
                    onclick={(control) =>
                      setAutomation(
                        repo,
                        "rebaseBots",
                        !repo.rebaseBots,
                        false,
                        control,
                      )}
                  /><span class="control-label" aria-hidden="true">
                    Rebase bots
                  </span>
                </span>
                {#if lockedOff}
                  <span
                    class="lock-note"
                    id={`rebase-bots-lock-${rowKey(repo)}`}
                  >
                    {lock}
                  </span>
                {/if}
              </td>
              <td role="cell" class="control-cell" data-label="Ignore">
                <span class="control-stack">
                  <span
                    class="repo-control ignore-control"
                    data-tip={ignoreTip(scope)}
                    {@attach fromAction(tipDismiss)}
                  >
                    <select
                      class="ignore-select"
                      data-ignored={scope ? "true" : undefined}
                      aria-busy={busy[busyKey("ignore", repo)]
                        ? "true"
                        : undefined}
                      aria-label={ignoreName(repo.fullName)}
                      disabled={busy[busyKey("ignore", repo)]}
                      value={scope}
                      onchange={async (e) => {
                        const select = e.currentTarget;
                        const next = select.value as IgnoreScope | "";
                        if (next) await ignoreRepo(repo, next, select);
                        else await unignoreRepo(repo, select);
                        // A failed save leaves the saved scope showing.
                        select.value = ignoreScopeOf(repo);
                      }}
                    >
                      <option value="">Not ignored</option>
                      {#each Object.entries(IGNORE_SCOPE_LABELS) as [value, label] (value)}
                        <option {value}>{label}</option>
                      {/each}
                    </select>
                    <span class="ignore-glyph">
                      <RepoControlIcon kind="ignore" />
                    </span>
                    {#if scope}
                      <!-- The badge's shape is the scope: letter P for pull
                           requests, I for issues, a tick for both. -->
                      <svg
                        class="repo-check"
                        data-scope={scope}
                        viewBox="0 0 16 16"
                        width="14"
                        height="14"
                        aria-hidden="true"
                        focusable="false"
                      >
                        <circle cx="8" cy="8" r="8" />
                        {#if scope === "both"}
                          <path
                            d="m4.5 8.3 2.3 2.3 4.7-4.9"
                            fill="none"
                            stroke-width="2"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                        {:else}
                          <text
                            class="repo-check-letter"
                            x="8"
                            y="8.5"
                            text-anchor="middle"
                            dominant-baseline="central"
                          >
                            {scope === "prs" ? "P" : "I"}
                          </text>
                        {/if}
                      </svg>
                    {/if}
                  </span>
                  <span class="control-label" aria-hidden="true">Ignore</span>
                </span>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>

      {#if totalPages > 1 || sizeChosen}
        <div class="pagination" id="repositories-pagination">
          {#if totalPages > 1}
            <div class="pagination-pages">
              <button
                type="button"
                class="pagination-nav"
                disabled={clampedPage <= 1}
                bind:this={prevButton}
                onclick={() => goToPage(clampedPage - 1)}
              >
                Previous
              </button>
              <span class="pagination-status">
                Page {clampedPage} of {totalPages}
              </span>
              {#each pageNumbers as n (n)}
                <button
                  type="button"
                  class={["pagination-page", { active: n === clampedPage }]}
                  aria-current={n === clampedPage ? "page" : undefined}
                  onclick={() => goToPage(n)}
                >
                  {n}
                </button>
              {/each}
              <button
                type="button"
                class="pagination-nav"
                disabled={clampedPage >= totalPages}
                bind:this={nextButton}
                onclick={() => goToPage(clampedPage + 1)}
              >
                Next
              </button>
            </div>
            <span class="sr-only" role="status" aria-live="polite">
              {announcement}
            </span>
          {/if}
          <label class="pagination-size">
            Per page
            <select
              id="repositories-page-size"
              aria-label="Results per page"
              bind:value={pageSize}
              onchange={() => {
                sizeChosen = true;
                page = 1;
              }}
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </label>
        </div>
      {/if}
    {/if}

    {#if room.below > 0}
      <div
        class="held-below"
        data-testid="held-room"
        style:height={`${room.below}px`}
      ></div>
    {/if}
  {/if}
</div>

<style>
  .hint {
    font-size: 0.78125rem;
    color: var(--ink-2);
    margin: 0 0 14px;
  }
  .empty-state {
    font-size: 0.78125rem;
    color: var(--ink-2);
    margin: 0;
  }
  #repositories-section {
    position: relative;
  }
  /* The room below only makes the page long enough to scroll. Out of the flow,
     it can't stretch the card around the rows (#6901). */
  .held-below {
    position: absolute;
    inset-inline: 0;
    top: 100%;
    pointer-events: none;
  }
  .status {
    font-size: 0.78125rem;
    min-height: 1.4em;
    margin: 0 0 12px;
    overflow-wrap: anywhere;
  }
  .status.error {
    color: var(--critical);
  }
  .defaults {
    margin: 0 0 14px;
  }
  .defaults h3 {
    margin: 0 0 4px;
    font-size: 0.875rem;
  }
  .defaults-note,
  .default-hint {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  .defaults :global(.default-switch) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    min-height: 44px;
    margin-top: 6px;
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
  .defaults :global(.default-switch .row-action-switch) {
    width: 34px;
    height: 20px;
    border-radius: 10px;
  }
  .defaults :global(.default-switch .row-action-thumb) {
    width: 12px;
    height: 12px;
    border-width: 6px;
  }
  .own-setting {
    display: block;
    margin-top: 4px;
    font-size: 0.75rem;
    color: var(--ink-2);
  }
  .use-default {
    display: flex;
    align-items: center;
    min-height: 24px;
    margin: 0;
    padding: 0;
    border: none;
    background: none;
    font: inherit;
    color: var(--accent-text);
    text-decoration: underline;
    cursor: pointer;
  }
  .polling-reason {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 6px;
    margin-top: 4px;
    font-size: 0.8125rem;
    color: var(--text);
  }
  .polling-reason svg {
    flex: none;
    color: var(--warning);
  }
  .failing-live {
    display: block;
    margin-top: 4px;
  }
  .failing-badge {
    display: inline-block;
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 0.75rem;
    color: var(--warning);
    background: var(--warning-bg);
  }
  .failing-badge.failing-for-good {
    font-weight: 600;
    color: var(--critical);
    background: var(--critical-bg);
  }
  .failing-note {
    display: block;
    margin-top: 2px;
    font-size: 0.75rem;
    color: var(--ink-3);
  }
  .polling-link {
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    color: var(--accent);
  }
  .filter-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-bottom: 14px;
  }
  .repo-count {
    margin: 0 0 10px;
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .search-field {
    flex: 1 1 180px;
    min-width: 140px;
    display: flex;
    align-items: center;
  }
  .search-field .col-filter {
    width: 100%;
  }
  /* Last in the bar and at its end, as on the other pages. The look is the
     shared one in style.css. */
  .filter-bar :global(.clear-filters) {
    margin-inline-start: auto;
  }
  .repositories-sort {
    display: none;
    width: auto;
    flex: 1 1 130px;
    min-width: 120px;
  }
  .repo-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8125rem;
  }
  .repo-table th,
  .repo-table td {
    text-align: left;
    padding: 8px;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
  }
  .repo-table th {
    color: var(--ink-2);
    font-weight: 500;
  }
  /* A long repo name wraps rather than widening the table past a narrow
     column (a tablet at large text, #4886). */
  .repo-table .name-cell {
    overflow-wrap: anywhere;
  }
  .repo-table .icon-col,
  .repo-table .control-cell {
    text-align: center;
  }
  .repo-table .control-stack > :global(.repo-control) {
    vertical-align: middle;
  }
  /* The column header says it, until the phone layout drops the headers. */
  .control-label {
    display: none;
  }
  /* A locked Rebase bots cell is taller (its reason sits under the icon).
     Top-aligned, the three icons stay on one line, so an open tip, which
     floats above its icon, never lands on a neighbour. */
  .repo-table td.control-cell {
    vertical-align: top;
  }
  .repo-link {
    color: inherit;
  }
  .sort-button {
    background: none;
    border: none;
    padding: 0;
    margin: 0;
    font: inherit;
    font-weight: 500;
    color: var(--ink-2);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 24px;
  }
  .sort-button:hover,
  .sort-button:focus-visible {
    color: var(--ink);
  }
  .sort-arrow {
    font-size: 0.5625rem;
    min-width: 0.6em;
  }
  .lock-note {
    display: block;
    max-width: 200px;
    margin: 4px auto 0;
    font-size: 0.75rem;
    color: var(--ink-2);
    text-align: left;
  }
  /* Ignore is the native select, drawn as the eye-slash button. */
  .ignore-control {
    position: relative;
    display: inline-flex;
  }
  .ignore-select {
    box-sizing: border-box;
    width: 32px;
    height: 32px;
    margin: 0;
    padding: 0;
    appearance: none;
    border: 2px solid var(--control-border);
    border-radius: 6px;
    background: var(--surface);
    color: transparent;
    font-size: 0.8125rem;
    cursor: pointer;
  }
  .ignore-select option {
    color: var(--ink);
  }
  .ignore-select:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .ignore-select:disabled {
    cursor: progress;
    opacity: 0.55;
  }
  .ignore-glyph {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--ink);
    pointer-events: none;
  }
  .ignore-select[data-ignored="true"] {
    border-color: var(--accent);
    background: var(--accent-tint);
  }
  .ignore-select[data-ignored="true"] + .ignore-glyph {
    color: var(--accent-text);
  }
  .repo-check {
    position: absolute;
    right: 1px;
    bottom: 1px;
    fill: var(--accent-text);
    stroke: var(--surface);
    pointer-events: none;
  }
  /* Bold 11px in the disc's own ink pair, as legible as the tick. */
  .repo-check .repo-check-letter {
    fill: var(--surface);
    stroke: none;
    font:
      700 11px/1 system-ui,
      sans-serif;
  }
  .ignored-scope {
    font-size: 0.75rem;
    color: var(--ink-2);
  }

  /* Cards up to 760px, the width the app's 44px phone rule also stops at. The
     explicit table roles on the markup keep the table semantics once display
     moves off table cells. */
  @media (width <= 760px) {
    /* Each control takes the bar's full width, so the Forge row, the search
       field and the Sort select share both edges. The pills wrap, never
       scroll or clip (#4855). The tab bar's clearance comes from the body
       padding in the stylesheet. */
    .forge-scroll,
    .search-field,
    .repositories-sort {
      flex: 0 0 auto;
      width: 100%;
      min-width: 0;
      box-sizing: border-box;
    }
    .repositories-sort {
      display: block;
    }
    .repo-table,
    .repo-table thead,
    .repo-table tbody,
    .repo-table tr,
    .repo-table th,
    .repo-table td {
      display: block;
    }
    .repo-table thead tr {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }
    .repo-table tbody tr {
      border-bottom: 1px solid var(--border);
      padding: 10px 0;
    }
    .repo-table td {
      border-bottom: none;
      padding: 4px 0;
      overflow-wrap: anywhere;
      text-align: left;
    }
    /* One line per repo (#4858): forge marker, logo, name (cut with an
       ellipsis), then the three icons. The cells give up their boxes so the
       row's pieces are its flex items, and the failing, polling and lock
       notes drop below on a line of their own. Where the icons and the name
       can't share a line, the icons take one line under the name. */
    #repositories-rows {
      container: repo-rows / inline-size;
    }
    .repo-table tbody tr {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 2px 4px;
    }
    /* The logo is decoration; on a phone the room goes to the name, which
       keeps at least 12 characters. */
    .repo-table .name-cell > :global(.repo-logo) {
      display: none;
    }
    .repo-table td.name-cell,
    .repo-table td.control-cell {
      display: contents;
    }
    .repo-table td.control-cell::before {
      content: none;
    }
    .repo-table td[data-label="Forge"] {
      flex: none;
      padding: 0;
    }
    .repo-line-name {
      flex: 1 1 0;
      min-width: 12ch;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    /* A name a search matched shows whole: no match hides past the cut. */
    .repo-line-name:has(:global(mark)) {
      white-space: normal;
      overflow-wrap: anywhere;
    }
    /* The ellipsis clips to the name, so the link's focus ring goes inside it. */
    .repo-line-name :global(.repo-link:focus-visible) {
      outline-offset: -2px;
    }
    .repo-table .own-setting,
    .repo-table .failing-live,
    .repo-table .polling-reason,
    .repo-table .ignored-scope,
    .repo-table td.control-cell .lock-note {
      flex: 0 0 100%;
      order: 3;
      max-width: none;
      margin: 2px 0 0;
      text-align: left;
    }
    /* Text and link share a line, and the link is a full touch target. */
    .repo-table .own-setting {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      column-gap: 8px;
    }
    .use-default {
      min-height: 44px;
    }
    .ignore-select {
      width: 44px;
      height: 44px;
    }
    /* No column headers here, so each control says what it is (#6211). */
    .control-stack {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
    }
    .control-label {
      display: block;
      font-size: 0.6875rem;
      color: var(--ink-2);
      text-align: center;
    }
    @container repo-rows (width <= 24rem) {
      .repo-table tbody tr::before {
        content: "";
        flex: 0 0 100%;
        height: 0;
        order: 1;
      }
      /* Under the name, above the icons. */
      .repo-table .own-setting {
        order: 1;
      }
      /* Basis 0, so the three never split over two lines; large text wraps
         a label instead. */
      .repo-table .control-stack {
        flex: 1 1 0;
        justify-content: flex-start;
        align-self: flex-start;
        order: 2;
      }
    }
  }
</style>
