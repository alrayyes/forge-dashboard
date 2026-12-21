<script lang="ts">
  // The details dialog's header (#5182): the forge, the repository and the
  // number as one link to the forge (#7277), the title, the status the row
  // drew, who opened it, and Close. The dialog hands over what it worked out
  // and closes itself on `onClose`.
  import type { Snippet } from "svelte";
  import AttrChip from "#lib/ui/AttrChip.svelte";
  import OutsideContributorChip from "#lib/OutsideContributorChip.svelte";
  import type { Authorship } from "#lib/data/outside-contributor.js";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import { avatarSrc, noteImageFailed } from "#lib/avatar.js";
  import { profileHref } from "#lib/profile-link.js";
  import { forgeToneClassOf, forgeLabelOf } from "#lib/forges.js";
  import { titleSegments } from "#lib/title-code.js";
  import ExternalLinkIcon from "#lib/ExternalLinkIcon.svelte";
  import { adopt, STATE_WORDS, type Byline } from "./header.js";
  import StateMenuPill from "./StateMenu.svelte";
  import ActionsMenuButton from "./ActionsMenu.svelte";
  import type { ActionsMenu } from "./actions-menu.js";
  import type { StateMenu } from "#lib/issue-dialog-actions.js";

  let {
    target,
    title,
    refText,
    stateWord,
    byline,
    brokenFilerAvatar = $bindable(),
    mergedGlyph,
    stateMenu,
    actionsMenu = [],
    controls,
    onClose,
  }: {
    target: Authorship & {
      forge: string;
      repo: string;
      url: string;
      status?: { state?: HTMLElement; attributes: HTMLElement };
    };
    title: string;
    refText: string;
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
    onClose: () => void;
  } = $props();

  const forgeId = $derived(target.forge);
  const forgeLabel = $derived(forgeLabelOf(target.forge));
</script>

<div class="details-header">
  <div class="details-heading">
    <div class="details-refs">
      <p class="details-ref">
        <span class="forge-badge {forgeToneClassOf(target.forge)}">
          <ForgeMark forge={target.forge} size={14} alone />{forgeLabel}
        </span>
      </p>
      <!-- One link to the item on the forge (#7277), so the footer needs no
      "Open on <forge>" button. The pill above stays outside it. An address
      that is not a web address leaves the reference as plain text. -->
      <p class="details-reference mono">
        {#if /^https?:\/\//i.test(target.url)}
          <a
            class="ref-link"
            href={target.url}
            data-forge-link
            target="_blank"
            rel="noopener noreferrer"
          >
            {target.repo}
            {refText}<ExternalLinkIcon /><span class="visually-hidden">
              {" (opens in a new tab)"}
            </span>
          </a>
        {:else}
          {target.repo} {refText}
        {/if}
      </p>
    </div>
    <h2 class="details-title">
      {#each titleSegments(title) as seg}{#if seg.code}<code class="title-code">
            {seg.text}
          </code>{:else}{seg.text}{/if}{/each}
    </h2>
    <!-- The status describes the title, so it follows it in the DOM and not
      only on screen (#4405). The filer shares its line when there is room. -->
    <div class="details-meta">
      {#if stateMenu}
        <div class="details-status"><StateMenuPill menu={stateMenu} /></div>
      {/if}
      {#if target.status?.state}
        <!-- Hidden under the menu, never removed: its chips are pruned once
          they leave the page. -->
        <div
          class="details-status"
          hidden={!!stateMenu && !stateMenu.alongside}
          {@attach adopt(target.status.state)}
        ></div>
      {:else if !stateMenu && stateWord !== null}
        <div class="details-status">
          <div
            class="details-state"
            role={stateWord ? "group" : undefined}
            aria-label={stateWord ? "Status" : undefined}
            aria-hidden={stateWord ? undefined : true}
          >
            <AttrChip
              name={stateWord === STATE_WORDS.merged
                ? "merged-pill"
                : !stateWord
                  ? "held"
                  : undefined}
              label={stateWord || "Open"}
              glyph={stateWord === STATE_WORDS.merged ? mergedGlyph : undefined}
            />
          </div>
        </div>
      {/if}
      {@render controls?.()}
      {#if byline}
        {#snippet filer()}
          {@const src = avatarSrc(forgeId, byline?.avatar)}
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
      <OutsideContributorChip item={target} />
    </div>
    {#if target.status?.attributes.hasChildNodes()}
      <div
        class="details-attributes"
        {@attach adopt(target.status.attributes)}
      ></div>
    {/if}
  </div>
  <div class="details-buttons">
    {#if actionsMenu.length > 0}
      <ActionsMenuButton groups={actionsMenu} />
    {/if}
    <button
      type="button"
      class="details-close"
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
  .details-buttons {
    flex: none;
    display: flex;
    gap: 8px;
  }
  .details-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 18px 18px 14px;
    border-bottom: 1px solid var(--border);
    flex: none;
  }
  .details-heading {
    min-width: 0;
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
  .details-close {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface-sunken);
    color: var(--ink-2);
    cursor: pointer;
  }
  .details-close:hover {
    color: var(--ink);
  }
  .details-close:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .details-status {
    margin: 0;
  }
  .details-status :global(.details-state) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .details-attributes {
    margin-top: 8px;
  }
  .ref-link {
    color: var(--accent);
    overflow-wrap: anywhere;
  }
  /* The header links are small text where colour alone would be the cue. */
  .ref-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 24px;
    min-width: 24px;
    max-width: 100%;
    text-decoration: underline;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @media (width <= 760px) {
    .details-close {
      width: 44px;
      height: 44px;
    }
    .ref-link {
      min-height: 44px;
      min-width: 44px;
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
  /* The same short window on a phone: the link keeps its 44px target but
     lends 10px above and below to the layout, over the header's padding and
     the title's line, so the row costs what a plain line costs. Positioned,
     it paints over the title and takes the taps there. */
  @media (max-height: 500px) and (width <= 760px) {
    .details-refs {
      margin-bottom: 2px;
    }
    .details-refs .ref-link {
      position: relative;
      margin-block: -10px;
    }
  }
</style>
