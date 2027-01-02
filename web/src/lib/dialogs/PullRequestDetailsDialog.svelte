<script module lang="ts">
  import type { ItemReference } from "../issue-references";
  import type { RelatedBandData } from "../ui/related-band";
  import { goToSignIn } from "#lib/data/sign-in.js";
  import type { Waiting } from "#lib/data/outside-contributor.js";

  // The header's status, drawn by the row's own builders in Dashboard.svelte
  // so the two cannot drift (#1563): the CI slot and merge state, and the
  // attribute chips.
  export type DetailsStatus = {
    // Absent until the details answer, for an issue the board does not list.
    state?: HTMLElement;
    attributes: HTMLElement;
    // The Related band between the title block and the description (#4220);
    // absent when nothing is related.
    related?: RelatedBandData;
  };

  // The part of a row this dialog needs. An issue row opens the same dialog
  // with subject "issue": its own endpoint and wording, no release notes and
  // no footer actions. A published release (from the Main branches page) is
  // subject "release": found by its tag, with its notes and nothing else.
  type TargetBase = {
    forge: string;
    repo: string;
    title: string;
    url: string;
    // Drawn from the row the dialog was opened from, as it was then. Nothing
    // here is fetched.
    status?: DetailsStatus;
  };

  // A pull request or an issue: found by its number.
  export type ItemTarget = TargetBase &
    Waiting & {
      subject?: "pull-request" | "issue";
      number: number;
      kind?: "release" | "dependency" | "regular";
      // Who filed an issue and the forge's avatar for them, from its row. Only
      // the issue dialog shows them.
      author?: string;
      authorAvatarUrl?: string;
      // The filer's page on the forge, built by the server; empty when none.
      authorUrl?: string;
    };

  // A release has a tag and no number, so there is nothing to fake.
  export type ReleaseTarget = TargetBase & {
    subject: "release";
    tag: string;
  };

  export type DetailsTarget = ItemTarget | ReleaseTarget;

  // The one place that tells the two cases apart.
  const isReleaseTarget = (t: DetailsTarget): t is ReleaseTarget =>
    t.subject === "release";

  // What the footer area shows, built by the row's own builders in
  // Dashboard.svelte (the same buttons, the same state) and handed over whole:
  // the status block under the header, the failure lines at the top of the body,
  // and the actions in order, the primary one first and Close last.
  export type DetailsChrome = {
    status: HTMLElement | null;
    feedback: HTMLElement | null;
    // A field the footer area holds above its buttons, such as the comment of
    // Close with a comment; null where there is none.
    option: HTMLElement | null;
    // The per-pull-request switch for automatic branch updates, the second row
    // of the Automation card (#7281); null where there is none to show.
    autoUpdate?: HTMLElement | null;
    // The auto-merge switch and its words, the first row of the Automation
    // card; null where there is none.
    autoMerge?: DialogAutoMergeOffer | null;
    // Makes the header's state pill a menu; only the issue dialog has one.
    stateMenu?: StateMenu | null;
    // The ⋯ menu beside Close: the actions that stay out of the footer.
    menu?: ActionsMenu;
    actions: HTMLElement[];
  };
</script>

<script lang="ts">
  // A read-only dialog for one pull request (#943) or one issue: its
  // description, the conversation and the thumbs reactions on both, and, for a
  // release pull request, the release notes. The data comes from
  // GET /api/v1/pull-requests/details or GET /api/v1/issues/details, fetched when
  // the dialog opens and never as part of the snapshot. Dashboard.svelte calls
  // open() from a row's trigger and holds nothing else of this dialog's state.
  import type { DialogAutoMergeOffer } from "#lib/data/offers.js";
  import type { StateMenu } from "#lib/issue-dialog-actions.js";
  import type { ActionsMenu } from "#lib/ui/actions-menu-types.js";
  import { AutoMergeButton } from "#lib/features/rows/index.js";
  import {
    AutomationCard,
    DetailsBlockers,
    DetailsComments,
    DetailsDescription,
    DetailsHeader,
    DetailsStatusPill,
    DetailsSubIssues,
    ImageViewer,
    imageOpener,
    lineCommentsNote,
    RelatedBand,
    STATE_WORDS,
    timeSpentText,
    withoutMigrationFooter,
  } from "#lib/features/details/index.js";
  import { flushSync, onDestroy, tick } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import { createDwell } from "#lib/data/reference-dwell.js";
  import { syncScrollRegion } from "#lib/ui/scroll-region.js";
  import { forgeLabelOf } from "#lib/data/forges.js";
  import LoadFailureActions from "#lib/LoadFailureActions.svelte";
  import { imageSourceFor } from "#lib/ui/image-source.js";
  import {
    SHIPPED_OPEN,
    type ShippedOpenRequest,
    type ShippedRelease,
    shippedModel,
  } from "#lib/ui/shipped-in.js";
  import { focusFirstDrawn } from "#lib/ui/dom.js";
  import { renderMarkdown } from "#lib/ui/markdown.js";
  import {
    type ClickedReference,
    referenceAt,
    onReferenceClick,
  } from "#lib/ui/reference-links.js";
  import {
    detailsCache,
    detailsKey,
    type DetailsRef,
  } from "#lib/data/details-cache.js";
  import { repoUrlOf } from "#lib/ui/repo-url.js";
  import { rateLimitResetText } from "#lib/data/rate-limit.js";
  import { retryRestartRead } from "#lib/data/read-retry.js";
  import { UPDATING_MESSAGE } from "#lib/data/updating.js";
  import type { Retyped, Schema } from "#lib/data/api.js";

  // An error the server explained, as opposed to a network or chunk failure.
  class ServerReason extends Error {
    // When a rate limit comes back, where the server knows.
    resetsAt: string | undefined;

    constructor(message: string, resetsAt?: string) {
      super(message);
      this.resetsAt = resetsAt;
    }
  }

  // The one shape the dialog reads a pull request's details and an issue's
  // through, so what only one of them sends is optional here.
  // Everything is drawn as markdown, so the dialog never reads `format`.
  type Body = Omit<Schema<"DetailsBody">, "format">;
  type Comment = Omit<Schema<"DetailsComment">, "format">;
  type SharedDetails = {
    description: Body;
    comments: Comment[];
    commentCount: number;
    commentsTruncated: boolean;
    // The releases that name it, oldest first (#8393).
    shippedIn?: ShippedRelease[];
  };
  // How far a kept answer can be trusted, on either kind of details.
  type Freshness = Retyped<
    "PullRequestDetails",
    { current?: boolean; partial?: boolean }
  > &
    Retyped<"IssueDetails", { current?: boolean; partial?: boolean }>;
  // Only a release's details say who published it.
  type ReleaseOnly = { releaseAuthor?: Schema<"ReleaseDetails">["author"] };
  type Details = ReleaseOnly &
    Retyped<"PullRequestDetails", SharedDetails> &
    Retyped<"IssueDetails", SharedDetails> &
    Retyped<
      "PullRequestDetails",
      {
        // Only a pull request's details say these: review comments on lines of
        // code, counted and not listed, and whether the count is a lower bound.
        reviewCommentCount?: number;
        reviewCommentsTruncated?: boolean;
        releaseNotes?: Body | null;
      }
    > &
    Retyped<
      "IssueDetails",
      {
        // Only an issue's details say it: open or closed in the forge right now.
        state?: "open" | "closed";
        // Whether the forge records why an issue was closed.
        closeReasonSupported?: boolean;
        // Only the issues endpoint says it: a forge shares one number space, so
        // what was asked for as an issue can be a pull request (#4188).
        kind?: "issue" | "pullRequest";
        // Only the issues endpoint says it: the items that refer to this one.
        references?: ItemReference[];
        // With kind `pullRequest`: the title, author and state the board has no
        // row for, so the header can say them. The server says the facts, the
        // dialog words them.
        pullRequest?: Schema<"IssuePullRequest">;
        // Only an issue's details say these: its sub-issues (#8047) and the open
        // issues blocking it.
        subIssueProgress?: Schema<"SubIssueProgress">;
        subIssues?: Schema<"IssueLink">[];
        blockers?: Schema<"IssueLink">[];
        // Forgejo's tracked time, left out where there is none.
        timeSpentSeconds?: number;
      }
    >;

  // Dashboard.svelte's hooks: Escape first backs out of an armed confirm, and
  // it hears when the dialog has closed.
  let {
    onEscape,
    onClosed,
    onIssueState,
    onPullRequestFound,
    onReferences,
    onFoundReferences,
    onReference,
    onWarmReference,
    trackedRepo,
  }: {
    onEscape?: () => boolean;
    onClosed?: () => void;
    // An issue's details arrived: whether the forge has it closed.
    onIssueState?: (closed: boolean, closeReasonSupported: boolean) => void;
    // What was opened as an issue turned out to be a pull request (#4188), and
    // the dialog now shows it as one. The page drops the issue's own state.
    onPullRequestFound?: () => void;
    // An issue's details arrived with the items that refer to it (#4271) and
    // the releases that name it (#8393).
    onReferences?: (
      references: ItemReference[],
      shippedIn: Details["shippedIn"],
    ) => void;
    // A reference the board doesn't list turned out to be a pull request: what
    // it refers to, for its Related band (#4477).
    onFoundReferences?: (
      item: { forge: string; repo: string; number: number },
      references: ItemReference[],
    ) => void;
    // A `#12` or `owner/repo#12` in the text was clicked (#3744): the page
    // swaps this dialog for that item's. Without it, references are forge
    // links.
    // Returns false when it left the click alone (an item of an untracked
    // repository the forge has not answered for yet): the link is followed.
    onReference?: (
      reference: ClickedReference & { forge: string },
      triggerId: string,
    ) => boolean;
    // The pointer or focus is on a reference to an untracked repository (#4269):
    // time to ask the forge whether it can show it.
    onWarmReference?: (reference: {
      forge: string;
      repo: string;
      number: number;
    }) => void;
    // Whether the dashboard tracks this repository (`owner/name`) on a forge,
    // which decides if a reference is a dashboard link or goes to the forge.
    // Without `onReference` that link is followed as a plain link to the
    // Issues page, which opens the item (#4230).
    trackedRepo?: (forge: string, repo: string) => boolean;
  } = $props();

  // Two columns on a wide, tall window (#6179). The state pill moves into the
  // right column, so it is drawn in one place only. Keep the query in step
  // with the one in the style block.
  const wide = new MediaQuery("(width >= 900px) and (min-height: 501px)");

  // The phone sheet (#6180): one scroll area holds the note, the description,
  // Related and the Automation card. Keep the query in step with the sheet's
  // in the style block.
  const sheet = new MediaQuery("(width <= 760px), (max-height: 500px)");

  let dialogEl = $state<HTMLDialogElement>();
  let bodyEl = $state<HTMLElement>();
  let scrollEl = $state<HTMLElement>();
  // What scrolls the description: the sheet's one scroll area, else the body.
  const scroller = () => (sheet.current ? scrollEl : bodyEl);
  // These three hosts exist from the start so the page can fill them in the
  // same tick it opens the dialog, and move focus into them at once.
  let statusHost = $state<HTMLElement>();
  let feedbackHost = $state<HTMLElement>();
  let optionHost = $state<HTMLElement>();
  let actionsHost = $state<HTMLElement>();
  let target = $state<DetailsTarget | null>(null);
  let autoMerge = $state.raw<DialogAutoMergeOffer | null>(null);
  let hasAutoUpdate = $state(false);
  let automationCard = $state<ReturnType<typeof AutomationCard>>();
  let stateMenu = $state.raw<StateMenu | null>(null);
  let actionsMenu = $state.raw<ActionsMenu>([]);
  let returnFocusId = "";
  let returnFocusFallbackId = $state("");
  let phase = $state<"loading" | "error" | "ready">("loading");
  // The live read failed like a restart and is being retried (#7471).
  let updating = $state(false);
  let errorMessage = $state("");
  let details = $state<Details | null>(null);
  // The cache key of a pull request that was opened from a bare number. Only
  // the issues endpoint says its title, author and state, so every read of it,
  // the quiet one after a cached open and a reload alike, goes there.
  let referencedKey: string | null = null;
  // Markdown rendered to safe HTML, by "description", "notes" or comment id.
  let html = $state<Record<string, string>>({});
  // Avatars that failed to load, by comment id: they fall back to an initial.
  let brokenAvatars = $state<Record<string, boolean>>({});
  // The same for the avatar of whoever filed the issue, in the header.
  let brokenFilerAvatar = $state(false);

  // Bumped on every open and every close: a slow answer for a closed dialog,
  // or for another pull request, never lands.
  let token = 0;

  const statusHeadingId = $props.id();

  const forgeId = $derived(target?.forge ?? "");
  const forgeLabel = $derived(target ? forgeLabelOf(target.forge) : "");
  const releaseNotes = $derived(details?.releaseNotes ?? null);
  const lineNote = $derived(
    lineCommentsNote(
      details?.reviewCommentCount,
      details?.reviewCommentsTruncated,
    ),
  );
  const releaseTarget = $derived(
    target && isReleaseTarget(target) ? target : null,
  );
  const itemTarget = $derived(
    target && !isReleaseTarget(target) ? target : null,
  );
  // A pull request opened from a bare number has no row to draw from: its
  // header words what the server said instead.
  const facts = $derived(
    itemTarget && !itemTarget.status ? (details?.pullRequest ?? null) : null,
  );
  const timeSpent = $derived(timeSpentText(details?.timeSpentSeconds));
  // The release that shipped a pull request with no row behind it: the board
  // has no `shippedIn` to draw from, so its details say it (#8393).
  const foundShipped = $derived(
    itemTarget && !itemTarget.status
      ? shippedModel(details?.shippedIn, {
          forge: itemTarget.forge,
          repo: itemTarget.repo,
        })
      : null,
  );
  // The status chip of a header with no row behind it: a pull request's from
  // the facts, an issue's from its details. Empty while they are on the way,
  // when the row is held at the chip's height so nothing below it moves. An
  // issue the board does not list is held the same way until the page hands
  // over its chip (#5089).
  const stateWord = $derived(
    !itemTarget || itemTarget.status?.state
      ? null
      : itemTarget.status
        ? ""
        : facts
          ? STATE_WORDS[facts.state]
          : details?.state
            ? STATE_WORDS[details.state]
            : "",
  );
  // The state menu says an issue's once it is drawn, the details the rest.
  const settled = $derived.by(() => {
    if (stateMenu) return stateMenu.label === "Closed";
    const state = details?.pullRequest?.state ?? details?.state;
    return state === "closed" || state === "merged";
  });
  // Who opened it: the filer on an issue's row, the author the server named
  // on a pull request found by number. A release says who published it.
  const byline = $derived.by(() => {
    const publisher = releaseTarget ? details?.releaseAuthor : null;
    if (publisher)
      return {
        label: "Published by",
        name: publisher.login,
        avatar: publisher.avatarUrl,
        url: publisher.url,
      };
    if (itemTarget?.subject === "issue" && itemTarget.author)
      return {
        label: "Filed by",
        name: itemTarget.author,
        avatar: itemTarget.authorAvatarUrl,
        url: itemTarget.authorUrl,
      };
    if (facts?.author)
      return {
        label: "Opened by",
        name: facts.author.login,
        avatar: facts.author.avatarUrl,
        url: facts.author.url,
      };
    return null;
  });
  const isBot = $derived(itemTarget?.kind === "dependency");
  const subjectName = $derived(
    releaseTarget
      ? "Release"
      : itemTarget?.subject === "issue"
        ? "Issue"
        : "Pull request",
  );
  // What names the thing on its forge: a release's tag, an item's number.
  const refText = $derived(
    releaseTarget
      ? releaseTarget.tag
      : itemTarget
        ? `#${itemTarget.number}`
        : "",
  );

  // The dialog's own polite live region. The page's one (outside the
  // <dialog>) is ignored by assistive tech while a modal is open, so the
  // dialog speaks through this one.
  let liveHost = $state<HTMLElement>();
  export function liveElement(): HTMLElement | undefined {
    return liveHost;
  }

  // Closes the dialog. The promise settles once the close has been handled:
  // the dialog hands focus back from its "close" event, a task after close()
  // returns, so a caller that is about to put focus elsewhere waits for it
  // rather than lose to it (#4748).
  export function close(): Promise<void> {
    const el = dialogEl;
    if (!el?.open) return Promise.resolve();
    return new Promise((resolve) => {
      el.addEventListener("close", () => resolve(), { once: true });
      el.close();
    });
  }

  // A "Shipped in" pill in this dialog opens its release in the release dialog,
  // one dialog at a time: this one closes first, and focus goes back to what
  // opened it once the release dialog closes (#8426).
  function leaveForRelease(el: HTMLElement) {
    const answer = (event: Event) => {
      const request = (event as CustomEvent<ShippedOpenRequest>).detail;
      request.leave = (then) => {
        const back = returnFocusId;
        void close().then(() => then(back));
      };
    };
    el.addEventListener(SHIPPED_OPEN, answer);
    return () => el.removeEventListener(SHIPPED_OPEN, answer);
  }

  export function isOpen(): boolean {
    return dialogEl?.open === true;
  }

  // The option's host, so the page can tell where focus is before it redraws.
  export function optionElement(): HTMLElement | undefined {
    const update = automationCard?.updateElement();
    return update?.contains(document.activeElement) ? update : optionHost;
  }

  // The footer area's host, so the page can tell where focus is before it
  // redraws.
  export function actionsElement(): HTMLElement | undefined {
    return actionsHost;
  }

  // Swaps the state drawn in the header (the CI slot and merge state) for
  // another the page built, e.g. Closed after a close and the row's own again
  // after a reopen. The attributes below the title stay as they were.
  export function setHeaderState(state: HTMLElement) {
    if (target?.status)
      target = { ...target, status: { ...target.status, state } };
  }

  // Swaps the attributes under the title (labels, and for an issue the pull
  // requests that will close it) for another set the page built, so the open
  // dialog follows the board without closing.
  //
  // `attributes` is left out when only the pills changed, so the label chips
  // stay the nodes they are (#4328).
  export function setAttributes(
    attributes: HTMLElement | undefined,
    related?: RelatedBandData,
  ) {
    if (!target?.status) return;
    const status = target.status;
    keepingPillFocus(() => {
      target = {
        ...(target as DetailsTarget),
        status: {
          ...status,
          attributes: attributes ?? status.attributes,
          related,
        },
      };
    });
  }

  // Draws the whole header again for a pull request that changed (#6435).
  // Focus on something in it goes to what is now in the same place.
  export function setStatus(status: DetailsStatus) {
    if (!target?.status) return;
    const controls = () =>
      [
        ...(dialogEl?.querySelectorAll(
          ".details-state, .details-attributes, .related-band",
        ) ?? []),
      ].flatMap((part) => [
        ...part.querySelectorAll<HTMLElement>("a[href], button, [tabindex]"),
      ]);
    // The same control by what it is, never by where it stood: its link or
    // name, and which of those when an item is in two rows.
    const name = (el: Element) =>
      el.getAttribute("href") ??
      el.getAttribute("aria-label") ??
      el.textContent;
    const like = (id: string | null) =>
      controls().filter((el) => name(el) === id);
    const held = document.activeElement as HTMLElement;
    const id = controls().includes(held) ? name(held) : null;
    const place = like(id).indexOf(held);
    target = { ...target, status };
    if (place < 0) return;
    void tick().then(() => {
      const same = like(id);
      const next = same[place] ?? same[0];
      if (next) next.focus({ preventScroll: true });
      else focusClose();
    });
  }

  // The Related band of a pull request read as a reference (#4477), which has
  // no status block of its own to carry it. Cleared whenever the dialog opens.
  let foundRelated = $state<RelatedBandData | undefined>();
  export function setFoundRelated(related?: RelatedBandData) {
    keepingPillFocus(() => {
      foundRelated = related;
    });
  }

  // A swap of pills can replace nodes, so a pill link holding keyboard focus
  // would drop it to the page. Focus goes back to the same link (by href) in
  // the new set (the same one of them when an item is in two rows), or to the
  // close button when that item is gone.
  function keepingPillFocus(swap: () => void) {
    const held = document.activeElement;
    const links = () =>
      dialogEl
        ? [
            ...dialogEl.querySelectorAll<HTMLAnchorElement>(
              ".details-attributes a[href], .related-band a[href]",
            ),
          ]
        : [];
    const href =
      held instanceof HTMLAnchorElement && links().includes(held)
        ? held.getAttribute("href")
        : null;
    // The same pull request can sit in two rows, so the href alone is not
    // enough: which of the links with it the reader was on is kept too.
    const place =
      href === null
        ? 0
        : links()
            .filter((a) => a.getAttribute("href") === href)
            .indexOf(held as HTMLAnchorElement);
    swap();
    if (href === null) return;
    void tick().then(() => {
      if (!dialogEl?.open) return;
      const same = links().filter((a) => a.getAttribute("href") === href);
      const back = same[Math.min(place, same.length - 1)];
      if (back) back.focus();
      else focusClose();
    });
  }

  // The close button in the header: where focus goes when the control it was
  // on has gone and nothing else in the footer is left.
  export function focusClose() {
    dialogEl?.querySelector<HTMLElement>(".details-close")?.focus();
  }

  // Replaces what the page built for the footer area. Synchronous: the page
  // finds its new buttons by id straight after.
  export function setChrome(chrome: DetailsChrome) {
    // A focused switch that is about to go hands focus to the close button.
    const onSwitch = document.activeElement?.closest(
      ".details-auto-merge-switch",
    );
    autoMerge = chrome.autoMerge ?? null;
    hasAutoUpdate = Boolean(chrome.autoUpdate);
    if (onSwitch && !autoMerge) focusClose();
    // The card's own host exists once it has drawn, so draw it first.
    flushSync();
    const updateHost = automationCard?.updateElement();
    updateHost?.replaceChildren(
      ...(chrome.autoUpdate ? [chrome.autoUpdate] : []),
    );
    statusHost?.replaceChildren(...(chrome.status ? [chrome.status] : []));
    if (statusHost) statusHost.hidden = chrome.status === null;
    feedbackHost?.replaceChildren(
      ...(chrome.feedback ? [chrome.feedback] : []),
    );
    if (feedbackHost) feedbackHost.hidden = chrome.feedback === null;
    // Drawn at once, so the caller can focus the pill straight after.
    const menu = chrome.stateMenu ?? null;
    if (menu !== stateMenu) flushSync(() => (stateMenu = menu));
    actionsMenu = chrome.menu ?? [];
    optionHost?.replaceChildren(...(chrome.option ? [chrome.option] : []));
    if (optionHost) optionHost.hidden = chrome.option === null;
    actionsHost?.replaceChildren(...chrome.actions);
  }

  // Opened from the row's comment pill, which lands on the newest comment
  // (#5002). Holds where the dialog left the reader, so a comment that arrives
  // later never pulls them from somewhere they went themselves. Null for any
  // other way in, and once the read this open made has answered.
  let landing: {
    held: Element | null;
    top: number;
    dialogTop: number;
  } | null = null;
  // The comment that was landed on, which takes the tabindex focus needs.
  let landedId = $state<string | null>(null);
  // This open's first read failed before it could land: Try again still may.
  let landOnRetry = false;
  // Opened from a row's "+N", which lands on the Related band once the details
  // are drawn: the band is brought into view, opened and focused.
  let pendingRelated = $state(false);
  // Where that open left the reader, so the jump never pulls them back from
  // somewhere they went themselves.
  let relatedAim: ReturnType<typeof landingFromHere> | null = null;
  // Opened from a row's sub-issue or blocked chip, which lands on that
  // section's heading once it is drawn (#8047).
  let pendingSection = $state<string | null>(null);
  function landOnSection() {
    const head = dialogEl?.querySelector<HTMLElement>(
      `.details-section[data-section="${pendingSection}"] > h3`,
    );
    if (!head) return;
    pendingSection = null;
    head.tabIndex = -1;
    head.scrollIntoView({ block: "start" });
    head.focus({ preventScroll: true });
  }
  $effect(() => {
    if (pendingSection && phase === "ready" && details)
      void tick().then(landOnSection);
  });
  function landOnRelated() {
    if (!pendingRelated) return;
    pendingRelated = false;
    const scrolls = scroller();
    if (relatedAim && scrolls && readerMoved(relatedAim, scrolls)) return;
    const head = dialogEl?.querySelector<HTMLButtonElement>(
      ".related-band .related-head-button",
    );
    if (!head) return;
    if (head.getAttribute("aria-expanded") === "false") head.click();
    head.scrollIntoView({ block: "start" });
    head.focus();
  }
  $effect(() => {
    // The sheet has no band to land on while it waits.
    if (pendingRelated && phase === "ready" && !(sheet.current && relatedWaits))
      void tick().then(landOnRelated);
  });

  // Where focus and the dialog's own scroll are before a jump; the body is
  // still at its top.
  const landingFromHere = () => ({
    held: document.activeElement,
    top: 0,
    dialogTop: dialogEl?.scrollTop ?? 0,
  });

  // Whether focus or the scroll has left where the open put them.
  function readerMoved(
    aim: ReturnType<typeof landingFromHere>,
    scrolls: HTMLElement,
  ) {
    const at = document.activeElement;

    return (
      (at !== aim.held && at !== dialogEl && at !== document.body) ||
      scrolls.scrollTop !== aim.top ||
      dialogEl?.scrollTop !== aim.dialogTop
    );
  }

  // `settled` says the details on show are the ones this open read.
  async function landOnNewest(settled: boolean) {
    const aim = landing;
    if (!aim) return;
    await tick();
    const scrolls = scroller();
    if (landing !== aim || !bodyEl || !scrolls) return;
    const moved = readerMoved(aim, scrolls);
    const id = details?.comments.at(-1)?.id;
    if (!moved && id !== undefined && id !== landedId) {
      landedId = id;
      await tick();
      const newest = bodyEl.querySelector<HTMLElement>(
        ".details-comment[tabindex]",
      );
      newest?.focus({ preventScroll: true });
      // The body scrolls to the comment: scrollIntoView on the comment would
      // move the dialog further than needed. No motion to reduce.
      if (newest) {
        scrolls.scrollTop +=
          newest.getBoundingClientRect().top -
          scrolls.getBoundingClientRect().top -
          8;
        // A tall header can leave the body past the edge of a short dialog
        // (#5018). Then the dialog scrolls too, only as far as shows the
        // body; where the body already fits, nothing moves.
        bodyEl.scrollIntoView({ block: "nearest" });
      }
      aim.held = newest;
      aim.top = scrolls.scrollTop;
      aim.dialogTop = dialogEl?.scrollTop ?? 0;
    }
    if (moved || settled) landing = null;
  }

  // `fallbackFocusId` is where focus goes on close when the trigger is no
  // longer on the page (its row is filtered out). It is looked up on close,
  // not here, since the row can come and go while the dialog is open.
  export function open(
    item: DetailsTarget,
    triggerId: string,
    fallbackFocusId = "",
    atNewestComment = false,
    atRelated = false,
    atSection?: "sub-issues" | "blocked-by",
  ) {
    // The browser keeps a closed dialog's scroll position. A jump made for one
    // open must not decide where the next one starts, and a new jump starts
    // from the top like a first open.
    const fromTop =
      atNewestComment || atRelated || !!atSection || landedId !== null;
    pendingRelated = atRelated;
    relatedAim = null;
    pendingSection = atSection ?? null;
    landing = null;
    landedId = null;
    landOnRetry = false;
    target = item;
    autoMerge = null;
    hasAutoUpdate = false;
    returnFocusId = triggerId;
    returnFocusFallbackId = fallbackFocusId;
    brokenAvatars = {};
    brokenFilerAvatar = false;
    older = null;
    keptCopy = false;
    referencedKey = null;
    foundRelated = undefined;
    const ref = refOf(item);
    let hit = ref ? detailsCache.get(detailsKey(ref)) : undefined;
    if (!isReleaseTarget(item) && item.subject === "issue") {
      // An earlier read found this reference is a pull request, and kept it
      // under that key: open it as one now, with no flip after the read.
      const asPr = asPullRequest(item);
      const known = detailsCache.get(detailsKey(refOf(asPr) as DetailsRef));
      const knownRead = ((known ?? hit)?.details ?? undefined) as
        Details | undefined;
      // A read of the issue key that already said "pull request" counts too:
      // the warm-up of an untracked reference leaves exactly that (#4402).
      const seenAsPullRequest =
        hit !== undefined && (hit.details as Details).kind === "pullRequest";
      if ((known && !hit) || seenAsPullRequest) {
        target = asPullRequest(item, knownRead);
        hit = known ?? hit;
        referencedKey = detailsKey(refOf(asPr) as DetailsRef);
        onPullRequestFound?.();
      }
    }
    if (hit?.html) {
      // Seen before and already rendered: on screen in this very tick, and the
      // read below swaps in the fresh answer only if it differs (#4194).
      token++;
      details = hit.details as Details;
      html = hit.html;
      phase = "ready";
      // A read left behind by the last open says nothing about this one.
      commentsRead = "done";
      shownReaction = null;
      showIssueState(target ?? item, hit.details as Details);
      showFoundState(target ?? item, hit.details as Details);
      load(true);
    } else {
      load(false, hit?.details as Details | undefined);
    }
    relatedShown = phase === "ready";
    dialogEl?.showModal();
    if (fromTop) {
      if (dialogEl) dialogEl.scrollTop = 0;
      if (bodyEl) bodyEl.scrollTop = 0;
      if (scrollEl) scrollEl.scrollTop = 0;
    }
    if (atRelated) relatedAim = landingFromHere();
    if (atNewestComment) {
      // Where showModal put focus: the reader hasn't moved from there yet.
      landing = landingFromHere();
      if (phase === "ready") landOnNewest(false);
    }
  }

  // Fetches the details again for the pull request on show. Once they are on
  // screen the swap is quiet and a failure leaves them as they were; while the
  // first load is still going, or after it failed, it is that load again, so
  // the skeleton or the error never outlives the answer. Resolves to whether
  // the details are now current.
  export function reload(): Promise<boolean> {
    if (!target) return Promise.resolve(true);

    return load(phase === "ready");
  }

  // The cache key's parts for a pull request or an issue; a release has none.
  function refOf(item: DetailsTarget): DetailsRef | null {
    if (isReleaseTarget(item)) return null;

    return {
      forge: item.forge,
      repo: item.repo,
      subject: item.subject === "issue" ? "issue" : "pull-request",
      number: item.number,
    };
  }

  const isReferenced = (item: ItemTarget) =>
    referencedKey !== null &&
    item.subject !== "issue" &&
    referencedKey === detailsKey(refOf(item) as DetailsRef);

  // The same reference as a pull request, once the server says it is one. The
  // server sends the pull request's own address; without it the address stays
  // as it was.
  function asPullRequest(current: ItemTarget, read?: Details): ItemTarget {
    return {
      ...current,
      subject: "pull-request",
      title: `Pull request #${current.number}`,
      url: read?.pullRequest?.url ?? current.url,
      status: undefined,
    };
  }

  function showIssueState(item: DetailsTarget, shown: Details) {
    if (item.subject !== "issue") return;
    if (shown.state)
      onIssueState?.(
        shown.state === "closed",
        shown.closeReasonSupported ?? false,
      );
    onReferences?.(shown.references ?? [], shown.shippedIn);
  }

  // A pull request that came from a reference has no status block; what it
  // refers to still draws its band.
  function showFoundState(item: DetailsTarget, shown: Details) {
    if (isReleaseTarget(item) || item.subject === "issue") return;
    if (!isReferenced(item)) return;
    onFoundReferences?.(item, shown.references ?? []);
  }

  // Set when a refresh failed while earlier details are on screen; cleared by
  // the next one that lands.
  let older = $state<string | null>(null);
  // The details on show are the server's kept copy, until the live read lands.
  let keptCopy = $state(false);
  // Whether the conversation on screen was read. A partial answer (built from
  // a webhook delivery, #7906) has the description only: its empty comment
  // list is "not read yet", and "not read" if the live read then fails.
  let commentsRead = $state<"done" | "loading" | "failed">("done");
  // The sheet's band sits under what is being read, so it waits for that
  // (#9084). Once shown for this open it stays: taking it away on a reload
  // would drop focus from a pill.
  let relatedShown = $state(false);
  const relatedWaits = $derived(
    !relatedShown && (phase === "loading" || commentsRead === "loading"),
  );
  $effect(() => {
    if (!relatedWaits) relatedShown = true;
  });
  // The next change is the user's own: it is not announced.
  let ownAction = false;
  const OLDER_NOTE =
    "These details may be out of date: the latest could not be read.";

  // Drops what is remembered for the open pull request or issue, for the
  // user's own comment, close or reopen: the next open reads the forge.
  export function forget() {
    ownAction = true;
    const ref = target ? refOf(target) : null;
    if (ref) detailsCache.delete(detailsKey(ref));
  }

  async function renderAll(
    current: DetailsTarget,
    loaded: Details,
  ): Promise<Record<string, string>> {
    const rendered: Record<string, string> = {};
    const jobs: Promise<void>[] = [];
    const add = (key: string, text: string, comment?: string) =>
      jobs.push(
        renderMarkdown(text, {
          underHeading: true,
          repoUrl: repoUrlOf(current.url),
          mentions: isReleaseTarget(current),
          references: trackedRepo
            ? {
                forge: current.forge,
                tracked: (repo) => trackedRepo?.(current.forge, repo) ?? false,
              }
            : undefined,
          imageSource: imageSourceFor(
            current.forge,
            isReleaseTarget(current)
              ? { fullName: current.repo, tag: current.tag }
              : { fullName: current.repo, number: current.number, comment },
          ),
        }).then((out) => {
          rendered[key] = out;
        }),
      );
    if (!isReleaseTarget(current)) add("description", loaded.description.text);
    if (loaded.releaseNotes) add("notes", loaded.releaseNotes.text);
    for (const c of loaded.comments) add(c.id, c.text, c.id);
    await Promise.all(jobs);

    return rendered;
  }

  // The read's address for what is open: a release by its tag, a reference
  // found to be a pull request by its issue number.
  function detailsUrlOf(current: DetailsTarget): string {
    const where = `forge=${encodeURIComponent(current.forge)}&fullName=${encodeURIComponent(current.repo)}`;

    return isReleaseTarget(current)
      ? `/api/v1/releases/details?${where}&tag=${encodeURIComponent(current.tag)}`
      : `/api/v1/${current.subject === "issue" || isReferenced(current) ? "issues" : "pull-requests"}/details?${where}&number=${current.number}`;
  }

  // An answer in the one shape the dialog draws. A release answers with its
  // title and notes: shown through the release-notes section, with no
  // description and no conversation.
  function toDetails(current: DetailsTarget, data: unknown, mine: number) {
    if (!isReleaseTarget(current)) return data as Details;
    const release = data as Retyped<
      "ReleaseDetails",
      { name: string; notes: Body; author: Schema<"Person"> | null }
    >;
    if (release.name && mine === token)
      target = { ...current, title: release.name };

    const notes = {
      ...release.notes,
      text: withoutMigrationFooter(release.notes.text),
    };
    return {
      description: notes,
      comments: [],
      commentCount: 0,
      commentsTruncated: false,
      releaseNotes: notes,
      releaseAuthor: release.author,
    } as Details;
  }

  // What the server kept for this item, drawn at once while the live read is
  // out. A 404 says nothing is kept and any other failure is left to the live
  // read: both leave the loading state as it was.
  // The load whose live read has landed or failed.
  let liveDoneFor = 0;

  // Answers true when the kept copy is one the server vouches for (`current`)
  // and is on screen: nothing more to read.
  async function showKept(
    current: DetailsTarget,
    mine: number,
  ): Promise<boolean> {
    try {
      const res = await fetch(`${detailsUrlOf(current)}&cached=true`, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return false;
      const data = await res.json();
      const vouched = (data as Freshness).current === true;
      const partial = (data as Freshness).partial === true;
      const loaded = toDetails(current, data, mine);
      // The live read has found it to be a pull request: it decides that.
      if (loaded.kind === "pullRequest" && !isReleaseTarget(current))
        return false;
      const rendered = await renderAll(current, loaded);
      if (mine !== token || phase === "ready" || liveDoneFor === mine)
        return false;
      html = rendered;
      details = loaded;
      phase = "ready";
      // A partial answer says the comments are loading in their own place, in
      // place of the note about a copy kept earlier.
      keptCopy = !vouched && !partial;
      commentsRead = partial ? "loading" : "done";
      shownReaction = null;
      showIssueState(current, loaded);
      showFoundState(target ?? current, loaded);
      // A copy the live read will replace carries a note that the live render
      // removes: landing now would land on a layout that moves. The live
      // render lands instead.
      if (vouched) landOnNewest(false);
      return vouched;
    } catch {
      // The live read reports what is wrong.
      return false;
    }
  }

  // How long the live read waits for the kept answer, which costs the forge
  // nothing, to learn whether it may be skipped.
  const KEPT_WAIT_MS = 800;

  // `seed` is what the prefetch left for this item: shown as soon as it is
  // rendered, while the read below goes out at once.
  async function load(quiet = false, seed?: Details): Promise<boolean> {
    const current = target;
    if (!current) return true;
    const mine = ++token;
    const generation = detailsCache.generation();
    updating = false;
    if (!quiet) {
      phase = "loading";
      commentsRead = "done";
      details = null;
      html = {};
    }
    let seeded: Promise<void> = Promise.resolve();
    // A kept read that stalls must never delay the live render: the live read
    // waits for it only briefly. showKept drops its answer once the live read
    // has landed or failed (`liveDoneFor`), so a late one overwrites nothing.
    const keptRead =
      !quiet && !seed ? showKept(current, mine) : Promise.resolve(false);
    if (seed) {
      seeded = renderAll(current, seed).then((rendered) => {
        if (mine !== token || phase === "ready") return;
        html = rendered;
        details = seed;
        phase = "ready";
        shownReaction = null;
        showIssueState(current, seed);
        showFoundState(target ?? current, seed);
        landOnNewest(false);
      });
    }
    try {
      // The server vouches for the kept copy: it is current, so read no more.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const vouched = await Promise.race([
        keptRead,
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), KEPT_WAIT_MS);
        }),
      ]);
      clearTimeout(timer);
      if (vouched && mine === token) return true;
      const res = await retryRestartRead(
        () =>
          fetch(detailsUrlOf(current), {
            headers: { Accept: "application/json" },
          }),
        {
          shouldStop: () => mine !== token,
          onWaiting: () => {
            if (mine === token && !quiet && phase !== "ready") updating = true;
          },
        },
      );
      if (mine === token) updating = false;
      if (res.status === 401) {
        goToSignIn();
        return true;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new ServerReason(
          (data as Partial<Schema<"RateLimitedError">> | null)?.error ||
            `the server answered ${res.status}`,
          (data as Partial<Schema<"RateLimitedError">> | null)?.resetsAt,
        );
      }
      // A release answers with its title and notes: shown through the
      // release-notes section, with no description and no conversation.
      const loaded = toDetails(current, data, mine);
      // A reference the board doesn't list opens as an issue, and the server
      // says when the number is a pull request. Show it as one, from the same
      // answer, so a reload reads the issues endpoint again.
      const foundPullRequest =
        !isReleaseTarget(current) &&
        current.subject === "issue" &&
        loaded.kind === "pullRequest";
      if (foundPullRequest && mine === token) {
        target = asPullRequest(current as ItemTarget, loaded);
        referencedKey = detailsKey(refOf(target) as DetailsRef);
        onPullRequestFound?.();
      }
      // Remembered under what it turned out to be.
      const ref = refOf(
        foundPullRequest ? asPullRequest(current as ItemTarget) : current,
      );
      const key = ref ? detailsKey(ref) : "";
      await seeded;
      if (mine !== token) return true;
      const onScreen = phase === "ready" ? details : null;
      if (onScreen && JSON.stringify(onScreen) === JSON.stringify(loaded)) {
        // Nothing changed: the DOM stays exactly as it is.
        older = null;
        keptCopy = false;
        commentsRead = "done";
        ownAction = false;
        const kept = detailsCache.get(key);
        if (kept) detailsCache.set(key, { ...kept, readAt: Date.now() });
        landOnNewest(true);
        return true;
      }
      const rendered = await renderAll(current, loaded);
      if (mine !== token) return true;
      const changed = onScreen !== null;
      html = rendered;
      details = loaded;
      phase = "ready";
      older = null;
      keptCopy = false;
      commentsRead = "done";
      // Not after the user's own action began while this read was out: what
      // came back may predate it.
      if (ref && detailsCache.generation() === generation)
        detailsCache.set(key, {
          details: loaded,
          html: rendered,
          readAt: Date.now(),
        });
      // What was on screen changed under the reader: one polite note, but not
      // for a change the reader just made themselves.
      if (changed && liveHost && !ownAction)
        liveHost.textContent = "Details updated.";
      ownAction = false;
      // Each does nothing for the other's kind. A reference this read found to
      // be a pull request is shown as the target it became.
      const shownAs = foundPullRequest ? target : current;
      if (shownAs) {
        showIssueState(shownAs, loaded);
        showFoundState(shownAs, loaded);
      }
      // A quiet swap leaves a list the reader has open alone; a full load
      // replaces everything, so the old content's state goes with it.
      if (!quiet) {
        shownReaction = null;
        brokenAvatars = {};
      }
      landOnNewest(true);

      return true;
    } catch (err) {
      if (mine !== token) return true;
      await seeded;
      if (mine !== token) return true;
      // Said in the dashboard's words, with the time, in place of the forge's.
      const limited =
        err instanceof ServerReason
          ? rateLimitResetText(forgeLabelOf(current.forge), err.resetsAt)
          : null;
      if (quiet || phase === "ready") {
        // Where the conversation was never read, that is what the reader is
        // told: the description on show is not the stale part.
        if (commentsRead === "loading") commentsRead = "failed";
        else older = limited ? `${OLDER_NOTE} ${limited}` : OLDER_NOTE;
        keptCopy = false;
        // What is on show is all this open gets: land on it, then stop.
        landOnNewest(true);

        return false;
      }
      // The server's own reason is plain words. A network or chunk failure
      // carries a URL and a browser message, which stay out of the UI.
      errorMessage =
        err instanceof ServerReason
          ? `Could not load the details: ${limited ?? err.message}`
          : "Could not load the details. Check your connection and try again.";
      phase = "error";
      // Nothing to land on, and a later live read must not jump there.
      landOnRetry ||= landing !== null;
      landing = null;

      return false;
    } finally {
      if (mine === token) updating = false;
      liveDoneFor = mine;
    }
  }

  function retry() {
    if (landOnRetry) landing = landingFromHere();
    load();
  }

  // A description that scrolls and holds nothing focusable would be out of a
  // keyboard user's reach (#3454). The body becomes a named tab stop while it
  // overflows. The watch starts again whenever the pull request or what is
  // drawn changes, so the new children are observed and the answer is judged
  // on the content that arrived, not the skeleton before it. The sheet's scroll
  // area holds far more than the body, the Auto-update switch included, so
  // only what the description holds counts as a way in there (#9320).
  $effect(() => {
    void [target, phase, details, html];
    const el = scroller();
    if (!el) return;
    return syncScrollRegion(el, {
      label: sheet.current ? "Description and details" : "Description",
      skipIfFocusableDescendant: true,
      focusableWithin: sheet.current
        ? '.details-section[data-section="description"]'
        : undefined,
    });
  });

  // The one reaction list on show, if any (WCAG 1.4.13): hover or focus
  // shows it, leaving hides it, and Escape dismisses it without moving focus.
  let shownReaction = $state<string | null>(null);

  function onCancel(event: Event) {
    // An armed confirm in the footer ends first, keeping the dialog open.
    if (onEscape?.()) {
      event.preventDefault();
      return;
    }
    if (shownReaction === null) return;
    // The first Escape only dismisses the list; the next one closes the dialog.
    event.preventDefault();
    shownReaction = null;
  }

  // The in-dialog image viewer (#3414) is its own component; this catches the
  // plain click on an embedded image and asks it to show the image.
  let viewer = $state<ReturnType<typeof ImageViewer>>();

  function onClose() {
    viewer?.close();
    shownReaction = null;
    // Nothing said inside the dialog is still true once it is gone.
    if (liveHost) liveHost.textContent = "";
    token++;
    const id = returnFocusId;
    const fallbackId = returnFocusFallbackId;
    returnFocusId = "";
    returnFocusFallbackId = "";
    landing = null;
    onClosed?.();
    focusFirstDrawn([
      id ? document.getElementById(id) : null,
      fallbackId ? document.getElementById(fallbackId) : null,
    ]);
  }

  // A click that lands on the <dialog> itself, not on something inside it,
  // is a click on the backdrop.
  function onBackdrop(event: MouseEvent) {
    if (event.target === dialogEl) {
      dialogEl?.close();
      return;
    }
    const opener = imageOpener(event);
    if (opener) {
      event.preventDefault();
      viewer?.show(
        opener,
        (event.target as Element).closest<HTMLElement>("button.md-expand") ??
          opener,
      );
      return;
    }
    if (!onReference) return;
    onReferenceClick(event, (reference) => {
      if (!target) return false;
      return onReference({ ...reference, forge: target.forge }, returnFocusId);
    });
  }

  // A reference to an untracked repository under the pointer or focus is
  // asked of the forge now, so a click can open its dialog (#4269).
  function warmReference(event: Event) {
    dwell.cancel();
    const reference = untrackedReference(event);
    if (reference) onWarmReference?.(reference);
  }

  function untrackedReference(event: Event) {
    const found = referenceAt(event.target);
    if (!found?.untracked || !target) return null;
    return { forge: target.forge, repo: found.repo, number: found.number };
  }

  // A pointer passing over only asks after it rests for a moment; focus and
  // pointer-down above ask at once.
  const dwell = createDwell<{ forge: string; repo: string; number: number }>(
    (reference) => onWarmReference?.(reference),
  );
  onDestroy(() => {
    dwell.cancel();
    // Ends any read still retrying.
    token++;
  });

  function restOnReference(event: Event) {
    const found = referenceAt(event.target);
    const reference = untrackedReference(event);
    if (reference && found) dwell.rest(found.anchor, reference);
    else dwell.cancel();
  }
</script>

{#snippet mergedGlyph()}<svg
    class="merged-glyph"
    viewBox="0 0 16 16"
    aria-hidden="true"
    focusable="false"
  >
    <!-- The shapes of MERGE_GLYPH in check-glyphs.ts, drawn here as plain
      markup, so no raw HTML is rendered. -->
    <circle cx="8" cy="8" r="6.25" />
    <circle cx="6" cy="5.4" r="1" />
    <circle cx="6" cy="10.6" r="1" />
    <circle cx="10.2" cy="8.6" r="1" />
    <path d="M6 6.4v3.2M6 6.4c0 1.4 1.2 2.2 3.2 2.2" />
  </svg>{/snippet}

<dialog
  bind:this={dialogEl}
  class="details-dialog"
  data-return-focus-fallback={returnFocusFallbackId || undefined}
  aria-label={target
    ? `${subjectName} details: ${target.repo} ${refText}`
    : "Pull request details"}
  onclose={onClose}
  oncancel={onCancel}
  {@attach leaveForRelease}
  onclick={onBackdrop}
  onpointerover={restOnReference}
  onpointerleave={() => dwell.cancel()}
  onpointerdown={warmReference}
  onfocusin={warmReference}
>
  {#if target}
    <DetailsHeader
      {target}
      title={facts?.title ?? target.title}
      {refText}
      number={itemTarget?.number}
      {settled}
      {stateWord}
      {byline}
      bind:brokenFilerAvatar
      {mergedGlyph}
      {stateMenu}
      {actionsMenu}
      shipped={foundShipped}
      timeSpent={wide.current ? null : timeSpent}
      statusInHeader={!wide.current}
      onClose={() => dialogEl?.close()}
    />
  {/if}

  <!-- Present from the first paint and written only when something is said. -->
  <div
    class="visually-hidden"
    role="status"
    aria-live="polite"
    aria-atomic="true"
    bind:this={liveHost}
  ></div>

  <!-- The right column on two columns, and above the description on one. -->
  <!-- Plain on one or two columns; the sheet's one scroll area on a phone. -->
  <div
    class="details-scroll"
    bind:this={scrollEl}
    data-reading={relatedWaits ? "" : undefined}
  >
    <div class="details-side-top">
      {#if wide.current && target && (stateMenu || target.status?.state || stateWord !== null)}
        <section
          class="details-status-section"
          aria-labelledby={statusHeadingId}
        >
          <h3 id={statusHeadingId}>Status</h3>
          <DetailsStatusPill
            chip={target.status?.state}
            {stateWord}
            {stateMenu}
            {mergedGlyph}
          />
        </section>
      {/if}

      {#if target?.status?.related}
        <RelatedBand band={target.status.related} />
      {:else if foundRelated}
        <RelatedBand band={foundRelated} />
      {/if}

      <!-- Last, as it comes with the details: nothing above it moves. -->
      {#if wide.current && timeSpent}
        <section
          class="details-status-section"
          aria-labelledby="details-time-spent"
        >
          <h3 id="details-time-spent">Time spent</h3>
          <p class="details-time">
            <span aria-hidden="true">{timeSpent.short}</span>
            <span class="visually-hidden">{timeSpent.spoken}</span>
          </p>
        </section>
      {/if}

      {#snippet autoMergeSwitch(offer: DialogAutoMergeOffer)}
        <AutoMergeButton {offer} />
      {/snippet}

      <AutomationCard
        bind:this={automationCard}
        {autoMerge}
        {autoMergeSwitch}
        hasUpdate={hasAutoUpdate}
      />

      <!-- What the pull request is waiting on or blocked by, in words. -->
      <div class="details-status-block" bind:this={statusHost} hidden></div>

      <!-- A failed action, a note at the top with the status, so the footer holds
       only its one button (#7283). -->
      <div class="details-feedback" bind:this={feedbackHost} hidden></div>
    </div>

    {#if target}
      <div class="details-body" bind:this={bodyEl}>
        <div class="details-body-fill">
          {#if phase === "loading"}
            <div class="details-skeleton" role="status">
              {#if updating}
                <span class="details-updating">{UPDATING_MESSAGE}</span>
              {:else}
                <span class="visually-hidden">Loading details</span>
              {/if}
              <span class="skeleton-line"></span>
              <span class="skeleton-line short"></span>
              <span class="skeleton-line"></span>
            </div>
          {:else if phase === "error"}
            <div class="details-error" role="alert">
              <p>{errorMessage}</p>
              {#snippet retryButton()}
                <button type="button" class="details-retry" onclick={retry}>
                  Try again
                </button>
              {/snippet}
              <LoadFailureActions
                failure={{
                  error: errorMessage,
                  forge: forgeLabel,
                  repository: target.repo,
                  pullRequest:
                    target.subject === "release" || target.subject === "issue"
                      ? undefined
                      : target.number,
                }}
                retry={retryButton}
              />
            </div>
          {:else if details}
            {#if releaseNotes}
              <DetailsDescription
                heading="Release notes"
                emptyNote="No release notes."
                scope="notes"
                body={releaseNotes}
                html={html.notes}
                collapsed={false}
                {forgeLabel}
                bind:shown={shownReaction}
              />
            {:else}
              {#if details.kind !== "pullRequest"}
                <DetailsBlockers
                  blockers={details.blockers ?? []}
                  forge={forgeId}
                  repo={target.repo}
                />
              {/if}
              <DetailsDescription
                heading="Description"
                emptyNote="No description."
                scope="description"
                body={details.description}
                html={html.description}
                collapsed={isBot}
                {forgeLabel}
                bind:shown={shownReaction}
              />
            {/if}

            {#if !releaseTarget && details.kind !== "pullRequest"}
              <DetailsSubIssues
                progress={details.subIssueProgress}
                subIssues={details.subIssues ?? []}
                forge={forgeId}
                repo={target.repo}
              />
            {/if}

            {#if !releaseTarget}
              <DetailsComments
                comments={details.comments}
                commentCount={details.commentCount}
                commentsTruncated={details.commentsTruncated}
                {html}
                {forgeId}
                {forgeLabel}
                url={target.url}
                {landedId}
                {lineNote}
                read={commentsRead}
                bind:brokenAvatars
                bind:shown={shownReaction}
              />
            {/if}
            <!-- After the content, so a failed refresh moves nothing the reader sees. -->
            {#if older}
              <p class="details-note details-older" role="status">{older}</p>
            {:else if keptCopy}
              <p
                class="details-note details-kept"
                role="status"
                data-testid="details-kept"
              >
                Showing the copy kept earlier. Reading the latest.
              </p>
            {/if}
          {/if}
        </div>
      </div>
    {/if}
  </div>

  <div class="details-side-bottom">
    <div class="details-option" bind:this={optionHost} hidden></div>

    <div class="details-footer">
      <div class="details-actions" bind:this={actionsHost}></div>
    </div>
  </div>
</dialog>

<ImageViewer bind:this={viewer} />

<style>
  .details-dialog {
    width: min(720px, calc(100vw - 32px));
    max-width: 100vw;
    max-height: 90vh;
    max-height: 90dvh;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow);
  }
  .details-dialog[open] {
    display: flex;
    flex-direction: column;
  }
  .details-dialog::backdrop {
    background: var(--backdrop);
  }
  .details-retry:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .details-body {
    /* Holds the visually hidden text inside it. Without this it is placed
       against the dialog, which then scrolls its header away when a comment
       low in the thread is scrolled into view. */
    position: relative;
    padding: 16px 18px 20px;
    overflow-y: auto;
    overflow-x: hidden;
    flex: 1 1 auto;
    min-width: 0;
    /* A swap above what the reader is looking at keeps that text in place. */
    overflow-anchor: auto;
  }
  /* Room for the skeleton and the content alike, and a dialog pinned to the
     top, so neither the swap nor a body that grows moves the header (#4194).
     A window too short for it scrolls the body inside the dialog. The phone
     sheet below already fills the screen. */
  @media (width > 760px) and (min-height: 501px) {
    .details-dialog[open] {
      margin: 4vh auto auto;
      margin-top: 4dvh;
      max-height: 92vh;
      max-height: 92dvh;
    }
  }
  /* The body takes its content's height and yields when the header and
     footer leave less, so it scrolls and the dialog never does (#6815). The
     room that holds the height steady lives one level in: it can overflow
     the body, which then scrolls, but it never pushes the footer away. */
  .details-body {
    min-height: 0;
  }
  .details-body-fill {
    min-height: min(360px, 40vh);
    min-height: min(360px, 40dvh);
  }
  /* Nothing of its own off the phone: the parts take their places in the
     dialog. The sheet below makes it the one scroll area. */
  .details-scroll {
    display: contents;
  }
  .details-body:focus-visible,
  .details-scroll:focus-visible {
    outline-offset: -2px;
  }
  .details-note {
    margin: 8px 0 0;
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .details-skeleton {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .skeleton-line {
    display: block;
    height: 12px;
    border-radius: 6px;
    background: var(--neutral-bg);
  }
  .skeleton-line.short {
    width: 55%;
  }
  .details-updating {
    color: var(--ink);
    font-size: 0.8125rem;
  }
  .details-error {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
    color: var(--critical);
    font-size: 0.8125rem;
  }
  .details-error p {
    margin: 0;
  }
  .details-retry {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 32px;
    padding: 0 14px;
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    background: var(--surface-sunken);
    color: var(--ink);
    font: inherit;
    font-size: 0.8125rem;
    text-decoration: none;
    cursor: pointer;
  }
  .details-footer {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 16px;
    padding: 12px 18px;
    border-top: 1px solid var(--border);
    background: var(--surface);
  }
  /* With no action to draw (a release, a closed item) the footer is only a
     border and padding: leave it out. */
  .details-footer:has(.details-actions:empty) {
    display: none;
  }
  /* The status block sits under the header; on the phone sheet it is the
     first thing in the one scroll area. */
  .details-status-block {
    flex: none;
    padding: 10px 18px 0;
  }
  /* Where a queued pull request stands, on one line where it fits (#8765). */
  .details-status-block :global(.details-merge-queue) {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 8px;
    margin: 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  .details-status-block :global(.details-merge-queue strong) {
    font-weight: 600;
    color: var(--ink);
  }
  .details-status-block[hidden],
  .details-option[hidden],
  .details-feedback[hidden] {
    display: none;
  }
  /* Failure lines: room for several, scrolling past a few rather than
     pushing the description off a short screen. */
  .details-feedback {
    flex: none;
    max-height: 30vh;
    overflow-y: auto;
    padding: 10px 18px 0;
  }
  .details-option {
    flex: none;
    padding: 10px 18px 0;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* The 44px target applies under 761px, the same cut as style.css, so the
     centred dialog at 700px gets it too, not just the full-height sheet. */
  @media (width <= 760px) {
    .details-retry {
      min-height: 44px;
      min-width: 44px;
    }
  }

  /* A short screen (a phone held sideways, 400% zoom): the header and footer
     are flex: none and would squeeze the body to a strip. The body keeps a
     readable height and the dialog, which scrolls, takes the rest, so the
     footer actions stay reachable by scrolling (#3271). */
  @media (max-height: 500px) {
    .details-body,
    .details-scroll {
      min-height: 150px;
    }
    .details-footer {
      /* Top only: the phone rule below owns the bottom (safe-area inset). */
      padding-top: 8px;
    }
  }

  /* The phone sheet (#6180): below 761px, the app's phone cut, and on a short
     screen whatever its width, so a phone held sideways (about 844x390) gets
     the sheet and not a dialog in a sliver of window. */
  @media (width <= 760px), (max-height: 500px) {
    .details-dialog {
      width: 100vw;
      height: 100vh;
      height: 100dvh;
      max-height: 100vh;
      max-height: 100dvh;
      border-radius: 0;
      border: none;
      box-sizing: border-box;
      padding-top: env(safe-area-inset-top, 0px);
    }
    /* The sheet is always as tall as the screen, so nothing can jump: no
       room to hold, and no overflow while the skeleton shows. */
    .details-body-fill {
      min-height: 0;
    }
    /* One scroll area between the header and the bottom bar (#6180). Its
       order: the note or failure first, then the description and comments,
       then Related, then the Automation card. The parts keep their own place
       in the markup, which the two columns above 900px need. */
    .details-scroll {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      min-width: 0;
      position: relative;
      overflow-x: hidden;
      overflow-y: auto;
      overflow-anchor: auto;
    }
    .details-scroll > .details-body {
      order: 2;
      flex: none;
      overflow: visible;
    }
    .details-side-top > .details-status-block,
    .details-side-top > .details-feedback {
      order: 1;
    }
    /* A long failure grows the one scroll area; it gets no scroll of its own. */
    .details-feedback {
      max-height: none;
      overflow: visible;
    }
    .details-side-top > :global(.related-band) {
      order: 3;
    }
    /* What is above Related is still being read, and would push its pills away
       as it arrived, under a finger going for one (#9084). */
    .details-scroll[data-reading] :global(.related-band) {
      display: none;
    }
    .details-side-top > :global(.details-automation) {
      order: 4;
    }
    /* A sticky footer: the actions at the bottom where a thumb reaches. */
    .details-footer {
      padding-bottom: max(12px, env(safe-area-inset-bottom));
    }
  }

  /* Two columns on a wide, tall window (#6179): the description and comments
     on the left, a 340px column on the right that scrolls on its own and ends
     in the footer, so the primary action stays in reach. Below 900px, or on a
     window under 501px tall, nothing changes. The same query is in the script;
     the wrappers cost nothing on one column. */
  .details-side-top,
  .details-side-bottom {
    display: contents;
  }
  @media (width >= 900px) and (min-height: 501px) {
    .details-dialog {
      width: min(1060px, 94vw);
    }
    .details-dialog[open] {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 340px;
      grid-template-rows: auto minmax(0, 1fr) auto;
      grid-template-areas:
        "header header"
        "body top"
        "body bottom";
    }
    .details-dialog > :global(.details-header) {
      grid-area: header;
    }
    .details-body {
      grid-area: body;
    }
    .details-side-top,
    .details-side-bottom {
      display: block;
      min-width: 0;
      background: var(--surface-sunken);
      border-left: 1px solid var(--border);
    }
    .details-side-top {
      grid-area: top;
      min-height: 0;
      overflow-y: auto;
      padding-bottom: 14px;
    }
    .details-side-bottom {
      grid-area: bottom;
    }
    .details-footer {
      background: transparent;
    }
    /* The band is the column's own, not a strip of its own. */
    .details-side-top > :global(.related-band) {
      background: transparent;
    }
    /* Prose keeps the markdown's own cap of 65ch, which is under the 75ch
       the ticket allows and holds a line to 80 characters or fewer. */
    .details-body :global(.markdown) {
      font-size: 0.90625rem;
    }
  }
  .details-status-section {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--pill-gap);
    padding: 14px 18px 4px;
  }
  .details-time {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--ink);
  }
  .details-status-section h3 {
    margin: 0;
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  @media (width <= 480px) {
    .details-footer {
      flex-direction: column;
      align-items: stretch;
    }
  }
</style>
