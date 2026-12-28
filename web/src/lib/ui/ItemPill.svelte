<script lang="ts">
  import { untrack } from "svelte";
  import type { Attachment } from "svelte/attachments";
  import {
    dismissPillTip,
    hidePillTip,
    showPillTip,
    touchPillTip,
  } from "../pill-tip.js";
  import CheckGlyphs from "./CheckGlyphs.svelte";
  import CiPill from "./CiPill.svelte";
  import KindIcon from "./KindIcon.svelte";
  import type { CiPillDraw } from "./ci-pill-model.js";
  import Marked from "./Marked.svelte";
  import type { LinkPillModel, PillModel } from "./pill-model.js";

  let {
    pill,
    born,
    tipLost = false,
    onopen,
  }: {
    pill: PillModel | LinkPillModel;
    // A pill that is drawn again keeps what it was first given: its
    // listeners, its tip and the tip's words. `born` is that first draw, for a
    // pill that was out of the page until now.
    born?: PillModel | LinkPillModel;
    // An earlier draw took the pill's description away; it stays away.
    tipLost?: boolean;
    onopen?: (id: string) => void;
  } = $props();

  const first = untrack(() => born ?? pill);
  const uid = $props.id();
  const tipId = `pill-tip-${uid}`;
  // `tipLost` is read first, so every draw reads it, one with no tip included:
  // that is when the caller's record of it is brought up to date.
  const describedBy = $derived(
    !tipLost && first.tipped && pill.tipped ? tipId : undefined,
  );

  // A new draw brings a new badge. The one on show stays while it says the
  // same, so what is held on it stays too.
  let shownBadge: CiPillDraw | undefined;
  const badge = $derived.by(() => {
    const next = pill.badge;
    if (!next || JSON.stringify(shownBadge) !== JSON.stringify(next))
      shownBadge = next;
    return shownBadge;
  });

  // An issue row's pipeline: the state's glyph in its colour, the word hidden.
  const glyph = $derived(pill.glyph);
  // A bare number after its lead word is drawn as a link, not a chip.
  const cls = $derived(
    "ref" in pill && pill.ref ? `${pill.className} linked-ref` : pill.className,
  );

  const wire: Attachment<HTMLAnchorElement> = (link) => {
    if ("wire" in first) untrack(() => first.wire?.(link));
  };

  const show = (e: FocusEvent & { currentTarget: Element }) =>
    showPillTip(e.currentTarget, e.currentTarget.parentElement!);
  const hide = (e: Event & { currentTarget: Element }) =>
    hidePillTip(e.currentTarget.parentElement!);
  const dismiss = (e: KeyboardEvent & { currentTarget: Element }) =>
    dismissPillTip(e.currentTarget.parentElement!, e);
</script>

{#snippet inner()}{#if pill.word}<span class="linked-pr-relation">
      {pill.word}
    </span>{/if}{#if pill.marks?.length}<span class="linked-pr-text">
      <Marked text={pill.text} ranges={pill.marks} />
    </span>{:else}{pill.text}{/if}{#if pill.repoRef}<span class="linked-pr-ref">
      <span class="linked-pr-repo" title={pill.repoRef.repo}>
        {pill.repoRef.repo}
      </span><span class="linked-pr-number">{pill.repoRef.number}</span>
    </span>{pill.tail}{/if}{#if pill.merged}<span class="linked-pr-merged">
      {pill.merged}
    </span>{/if}{/snippet}

<!-- A closed issue's text is struck through and the word says why, so the
     state is not carried by the line alone. -->
{#snippet words()}{#if pill.closed}<span class="linked-pr-struck">
      {@render inner()}
    </span>{" "}<span class="linked-pr-closed">
      {pill.closed}
    </span>{:else}{@render inner()}{/if}{/snippet}

<!-- The pipeline goes after the text, with a space. -->
{#snippet ci()}{#if badge}{#key badge}{" "}<CiPill
        model={badge.model}
        earlier={badge.earlier}
        announce={false}
      />{/key}{/if}{/snippet}

<!-- The glyph is the pill's last node, after a space like the pill's. The
     word is hidden text, so colour and shape are never the only cue. -->
{#snippet state()}{#if glyph}{" "}<span
      class="ci-glyph {glyph.model.classes.replace(/^ci-pill\s*/, '')}"
    >
      <CheckGlyphs state={glyph.model.glyph} /><span class="sr-only">
        {glyph.model.word}
      </span>
    </span>{/if}{/snippet}

<!-- First in the pill, outside the struck-through words. -->
{#snippet kindIcon()}{#if pill.kind}<KindIcon kind={pill.kind} />{/if}{/snippet}

<!-- The tip's listeners sit on the pill itself, so they answer a focus made
     in the turn the row is drawn. -->
{#snippet control()}{#if "href" in pill}<a
      class={cls}
      href={pill.href}
      target={pill.newTab ? "_blank" : undefined}
      rel={pill.newTab ? "noopener noreferrer" : undefined}
      aria-label={pill.name}
      title={"ref" in pill && pill.ref ? undefined : pill.title}
      aria-describedby={describedBy}
      onfocus={first.tipped ? show : undefined}
      onblur={first.tipped ? hide : undefined}
      onkeydown={first.tipped ? dismiss : undefined}
      {@attach wire}
    >
      {@render kindIcon()}{@render words()}{@render ci()}{@render state()}
    </a>{:else}<button
      type="button"
      class={cls}
      id={pill.id}
      aria-label={pill.name}
      title={"ref" in pill && pill.ref ? undefined : pill.title}
      aria-describedby={describedBy}
      onclick={() => onopen?.(pill.id)}
      onfocus={first.tipped ? show : undefined}
      onblur={first.tipped ? hide : undefined}
      onkeydown={first.tipped ? dismiss : undefined}
    >
      {@render kindIcon()}{@render words()}{@render ci()}{@render state()}
    </button>{/if}{/snippet}

{#if first.tipped}<span
    class={["pill-tip-host", { "ref-host": "ref" in first && first.ref }]}
    {@attach touchPillTip}
  >
    {@render control()}<span class="pill-tip" id={tipId} role="tooltip">
      {first.title}
    </span>
  </span>{:else}{@render control()}{/if}

<style>
  /* The relation, once, before an issue row's pills. */
  :global(.linked-pr-lead) {
    flex: none;
    align-self: center;
    font-size: 0.6875rem;
    font-weight: 700;
    color: var(--ink-2);
  }
  /* "Closes" changes the item, so it reads stronger; "Refs" only points. */
  :global(.linked-pr-lead.strong) {
    color: var(--ink);
  }
  :global(.linked-pr-lead.muted) {
    font-weight: 500;
    color: var(--ink-3);
  }
  /* The linked pull request's pipeline on an issue row: the state's own glyph
     in its colour. The hidden word and the glyph's shape carry the state, so
     colour is never the only cue. The inks are the CI pill's own. */
  :global(.ci-glyph) {
    display: inline-flex;
    align-items: center;
    align-self: center;
    vertical-align: middle;
    color: var(--ink-2);
  }
  :global(.ci-glyph .check-glyph) {
    width: 14px;
    height: 14px;
  }
  /* The arc turns inside its own box, not the box itself: a turning square
     swings its corners past the 14px the pill reserves (#7672). */
  :global(.ci-glyph .check-glyph-arc) {
    animation: none;
  }
  :global(.ci-glyph .check-glyph-arc path) {
    transform-origin: 8px 8px;
    animation: check-spin 1.2s linear infinite;
  }
  :global(.ci-glyph.success) {
    color: var(--good);
  }
  :global(.ci-glyph.failure) {
    color: var(--critical);
  }
  :global(.ci-glyph.pending),
  :global(.ci-glyph.awaiting) {
    color: var(--warning);
  }
  :global(.ci-glyph.pending.queued) {
    color: var(--queued);
  }
  :global(.ci-glyph.none) {
    color: var(--ink-3);
  }
  /* Only a row says the relation in its own node. The :where() names that
     node, so no other element here takes a scoping class. */
  :global(.linked-pr-relation):where(span.linked-pr-relation) {
    flex: none;
    font-weight: 700;
  }
</style>
