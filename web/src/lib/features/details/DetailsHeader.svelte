<script lang="ts">
  // The details dialog's header (#5182): the forge, the repository and the
  // number as plain text, the title, the status the row drew, who opened it,
  // one "Open on <forge>" button to the item on the forge (#8250), and Close. The dialog hands over what it worked out
  // and closes itself on `onClose`.
  import type { Snippet } from "svelte";
  import type { NoticedItem } from "#lib/row-marks.js";
  import NeedsYouChip from "#lib/ui/NeedsYouChip.svelte";
  import { forgeNotices } from "#lib/forge-notices.svelte.js";
  import OutsideContributorChip from "#lib/OutsideContributorChip.svelte";
  import { type Waiting, waitingDays } from "#lib/data/outside-contributor.js";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import { avatarSrc, noteImageFailed } from "#lib/ui/avatar.js";
  import { profileHref } from "#lib/data/profile-link.js";
  import { forgeToneClassOf, forgeLabelOf } from "#lib/data/forges.js";
  import { titleSegments } from "./title-code.js";
  import ExternalLinkIcon from "#lib/ui/ExternalLinkIcon.svelte";
  import ShippedPill from "#lib/ui/ShippedPill.svelte";
  import type { ShippedModel } from "#lib/ui/shipped-in.js";
  import { adopt, type Byline } from "./header.js";
  import type { TimeSpent } from "./time-spent.js";
  import DetailsStatusPill from "./DetailsStatusPill.svelte";
  import ActionsMenuButton from "#lib/ui/ActionsMenu.svelte";
  import type { ActionsMenu } from "#lib/ui/actions-menu-types.js";
  import type { StateMenu } from "#lib/issue-dialog-actions.js";

  let {
    target,
    title,
    refText,
    number,
    settled = false,
    stateWord,
    byline,
    brokenFilerAvatar = $bindable(),
    mergedGlyph,
    stateMenu,
    actionsMenu = [],
    controls,
    shipped = null,
    timeSpent = null,
    statusInHeader = true,
    onClose,
  }: {
    target: Waiting & {
      forge: string;
      repo: string;
      url: string;
      approval?: NoticedItem["approval"];
      status?: { state?: HTMLElement; attributes: HTMLElement };
    };
    title: string;
    refText: string;
    // The pull request's or issue's; a release has none.
    number?: number;
    // Closed or merged, so nothing on it waits on anyone.
    settled?: boolean;
    // null: the row drew its own chip; "": held at the chip's height.
    stateWord: string | null;
    byline: Byline | null;
    // The filer's avatar failed to load; the dialog clears it on every open.
    brokenFilerAvatar: boolean;
    mergedGlyph: Snippet;
    // Takes the status chip's place where the state can be changed (#7278).
    stateMenu?: StateMenu | null;
    // The actions kept out of the footer, behind ⋯ beside Close (#7282).
    actionsMenu?: ActionsMenu;
    // The pull request's own settings, beside its status (#6183).
    controls?: Snippet;
    // The release that shipped an item with no row behind it, so no status
    // block of its own (#8393).
    shipped?: ShippedModel | null;
    // The time logged on the issue. Two columns draw it in a section instead.
    timeSpent?: TimeSpent | null;
    // False on two columns (#6179): the state pill sits in the right column.
    statusInHeader?: boolean;
    onClose: () => void;
  } = $props();

  const forgeId = $derived(target.forge);
  const forgeLabel = $derived(forgeLabelOf(target.forge));
  // The row's "Needs you" chip (#8876).
  const needsYou = $derived(
    number === undefined || settled
      ? null
      : forgeNotices.markFor({
          forge: target.forge,
          repo: target.repo,
          number,
          approval: target.approval,
        }),
  );
</script>

<div class="details-header">
  <div class="details-heading">
    <div class="details-refs">
      <p class="details-ref">
        <span class="forge-badge {forgeToneClassOf(target.forge)}">
          <ForgeMark forge={target.forge} size={14} alone />{forgeLabel}
        </span>
      </p>
      <p class="details-reference mono">{target.repo} {refText}</p>
    </div>
    <h2 class="details-title">
      {#each titleSegments(title) as seg}{#if seg.code}<code class="title-code">
            {seg.text}
          </code>{:else}{seg.text}{/if}{/each}
    </h2>
    <!-- The status describes the title, so it follows it in the DOM and not
      only on screen (#4405). The filer shares its line when there is room. -->
    <div class="details-meta">
      {#if statusInHeader}
        <DetailsStatusPill
          chip={target.status?.state}
          {stateWord}
          {stateMenu}
          {mergedGlyph}
        />
      {/if}
      {@render controls?.()}
      {#if byline}
        {#snippet filer()}
          {const src = $derived(avatarSrc(forgeId, byline?.avatar))}
          {#if src && !brokenFilerAvatar}
            <img
              class="filer-avatar"
              {src}
              alt=""
              width="24"
              height="24"
              loading="lazy"
              referrerpolicy="no-referrer"
              onerror={() => {
                noteImageFailed(src);
                brokenFilerAvatar = true;
              }}
            />
          {/if}
          <span class="filer-name">{byline?.name}</span>
        {/snippet}
        <p class="details-author">
          <span>{byline.label}</span>
          <!-- The avatar and the name are one link to the filer's page on
            the forge, as on the row. Without an address, or for a deleted
            account, they are plain text. -->
          {#if profileHref(byline.url)}
            <a
              class="filer-link"
              href={profileHref(byline.url) ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
            >
              {@render filer()}
            </a>
          {:else}
            {@render filer()}
          {/if}
        </p>
      {/if}
      {#if timeSpent}
        <p class="details-author">
          <span>Time spent</span>
          <span class="filer-name">
            <span aria-hidden="true">{timeSpent.short}</span>
            <span class="visually-hidden">{timeSpent.spoken}</span>
          </span>
        </p>
      {/if}
      <OutsideContributorChip item={target} waiting={waitingDays(target)} />
    </div>
    {#if needsYou}
      <div class="details-needs-you">
        <NeedsYouChip label={needsYou} />
      </div>
    {/if}
    {#if target.status?.attributes.hasChildNodes()}
      <div
        class="details-attributes"
        {@attach adopt(target.status.attributes)}
      ></div>
    {:else if shipped}
      <div class="details-attributes">
        <ShippedPill model={shipped} all />
      </div>
    {/if}
  </div>
  <!-- The one link to the item on the forge (#7205, #8250), so the footer needs
  no "Open on <forge>" button. An address that is not a web address draws
  none. On a phone it sits under the title; the grid places it. -->
  {#if /^https?:\/\//i.test(target.url)}
    <a
      class="open-on-forge"
      href={target.url}
      data-forge-link
      target="_blank"
      rel="noopener noreferrer"
    >
      <ForgeMark forge={target.forge} size={16} alone />
      <span>Open on {forgeLabel}</span>
      <ExternalLinkIcon /><span class="visually-hidden">
        {" (opens in a new tab)"}
      </span>
    </a>
  {/if}
  <div class="details-buttons">
    {#if actionsMenu.length > 0}
      <ActionsMenuButton id="details-actions-button" groups={actionsMenu} />
    {/if}
    <button
      type="button"
      class="details-close dialog-close"
      aria-label="Close details"
      onclick={onClose}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M18 6 6 18" /><path d="M6 6l12 12" />
      </svg>
    </button>
  </div>
</div>

<style>
  /* The heading's parts, the button to the forge and ⋯ with Close share one
     grid: the button is beside Close on a desktop and under the title on a
     phone (#8250), and it is one element in the DOM either way. */
  .details-header {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: start;
    padding: 18px 18px 14px;
    border-bottom: 1px solid var(--border);
    flex: none;
  }
  .details-heading {
    display: contents;
  }
  .details-heading > * {
    grid-column: 1;
    min-width: 0;
    padding-inline-end: 12px;
  }
  .details-buttons {
    grid-column: 3;
    grid-row: 1;
    display: flex;
    gap: 8px;
  }
  .open-on-forge {
    grid-column: 2;
    grid-row: 1;
    margin-inline-end: 8px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    box-sizing: border-box;
    height: 32px;
    padding: 0 10px;
    border: 1px solid var(--control-border);
    border-radius: 8px;
    background: var(--surface-sunken);
    color: var(--ink);
    font-size: 0.8125rem;
    font-weight: 500;
    text-decoration: none;
    white-space: nowrap;
  }
  .open-on-forge:hover {
    border-color: var(--ink-2);
  }
  .open-on-forge:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .details-ref {
    display: flex;
    margin: 0 0 4px;
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .details-reference {
    margin: 0 0 6px;
    font-size: 0.78125rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  /* A slate-toned forge's mark takes the ink colour (white in dark,
     near-black in light); an orange one keeps the pill's orange. Forced colours use the system text. */
  .details-ref .forge-badge.tone-slate :global(.forge-mark) {
    color: var(--ink);
  }
  @media (forced-colors: active) {
    .details-ref .forge-badge.tone-slate :global(.forge-mark),
    .details-ref .forge-badge :global(.forge-mark) {
      color: CanvasText;
    }
  }
  .details-title {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .title-code {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.92em;
    font-weight: 500;
    padding: 0 0.3em;
    border-radius: 4px;
    background: var(--surface-sunken);
    overflow-wrap: normal;
    white-space: nowrap;
  }
  /* The status group, then the filer on the same line when it fits. */
  .details-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: 12px;
    row-gap: 4px;
    margin-top: 8px;
  }
  .details-meta:empty {
    display: none;
  }
  .details-author {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .filer-name {
    font-weight: 600;
    color: var(--ink);
  }
  /* One link on the avatar and the name; 24px tall at least (WCAG 2.5.8). */
  .filer-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 24px;
    color: inherit;
    text-decoration: none;
  }
  .filer-link:hover .filer-name {
    text-decoration: underline;
  }
  .filer-link:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-radius: 4px;
  }
  .filer-avatar {
    flex: none;
    box-sizing: border-box;
    width: 24px;
    height: 24px;
    border: 1px solid var(--control-border);
    border-radius: 50%;
    background: var(--avatar-backing);
    object-fit: cover;
  }
  .details-needs-you,
  .details-attributes {
    margin-top: 8px;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* On a phone the button sits under the title, a full 44px tall, and the
     grid rows hold the order: reference, title, button, status. */
  @media (width <= 760px) {
    .details-header {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .details-refs {
      grid-row: 1;
    }
    .details-title {
      grid-row: 2;
    }
    .details-meta {
      grid-column: 1 / -1;
      grid-row: 4;
    }
    .details-needs-you {
      grid-column: 1 / -1;
      grid-row: 5;
    }
    .details-attributes {
      grid-column: 1 / -1;
      grid-row: 6;
    }
    .details-buttons {
      grid-column: 2;
    }
    .open-on-forge {
      grid-column: 1 / -1;
      grid-row: 3;
      justify-self: start;
      max-width: 100%;
      min-height: 44px;
      height: auto;
      margin: 10px 0 0;
    }
  }
  /* A short window on a phone cannot spare a row for the button: it goes
     beside Close, which is 44px tall there, so the header costs nothing more. */
  @media (max-height: 500px) and (width <= 760px) {
    .details-header {
      grid-template-columns: minmax(0, 1fr) auto auto;
    }
    .details-buttons {
      grid-column: 3;
      grid-row: 1 / span 2;
      align-self: start;
    }
    .open-on-forge {
      grid-column: 2;
      grid-row: 1 / span 2;
      align-self: start;
      justify-self: auto;
      margin: 0 8px 0 0;
    }
  }
  /* Too narrow to share the row with the title and its label: only the
     icons show, and the label stays as its accessible name. */
  @media (max-height: 500px) and (width <= 560px) {
    .details-header {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .details-buttons {
      grid-column: 2;
      grid-row: 1 / span 2;
      align-self: start;
    }
    .details-refs {
      padding-inline-end: 40px;
    }
    .open-on-forge {
      grid-column: 1;
      grid-row: 1 / span 2;
      align-self: start;
      justify-self: end;
      min-width: 36px;
      min-height: 44px;
      padding-inline: 0;
      justify-content: center;
      margin: 0 4px 0 0;
    }
    .open-on-forge > span:not(.visually-hidden) {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
  @media (max-height: 500px) {
    .details-header {
      padding: 10px 18px 8px;
    }
    /* A short window cannot spare a line: the pill and the reference share
       one, as before (#3271). */
    .details-refs {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      column-gap: 10px;
      margin: 0 0 6px;
    }
    .details-refs p {
      margin: 0;
    }
  }
</style>
