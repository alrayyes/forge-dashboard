<script lang="ts">
  import { untrack } from "svelte";
  import type { Attachment } from "svelte/attachments";
  import { dismissPillTip, hidePillTip, showPillTip } from "../pill-tip.js";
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

  // A new draw brings a new badge. The one on show stays while it reads the
  // same, so what is held on it stays too.
  let shownBadge: HTMLElement | undefined;
  const badgeNode = $derived.by(() => {
    const next = pill.badge;
    if (!next || shownBadge?.outerHTML !== next.outerHTML) shownBadge = next;
    return shownBadge;
  });

  // The caller builds the badge. It goes after the text, with a space, and
  // leaves with the pill.
  function badge(node: HTMLElement | undefined): Attachment {
    return (element) => {
      if (!node) return;
      const gap = document.createTextNode(" ");
      element.append(gap, node);
      return () => {
        gap.remove();
        node.remove();
      };
    };
  }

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

{#snippet words()}{#if pill.word}<span class="linked-pr-relation">
      {pill.word}
    </span>{/if}{pill.text}{#if pill.repoRef}<span class="linked-pr-ref">
      <span class="linked-pr-repo" title={pill.repoRef.repo}>
        {pill.repoRef.repo}
      </span><span class="linked-pr-number">{pill.repoRef.number}</span>
    </span>{pill.tail}{/if}{#if pill.merged}<span class="linked-pr-merged">
      {pill.merged}
    </span>{/if}{/snippet}

<!-- The tip's listeners sit on the pill itself, so they answer a focus made
     in the turn the row is drawn. -->
{#snippet control()}{#if "href" in pill}<a
      class={pill.className}
      href={pill.href}
      target={pill.newTab ? "_blank" : undefined}
      rel={pill.newTab ? "noopener noreferrer" : undefined}
      aria-label={pill.name}
      title={pill.title}
      aria-describedby={describedBy}
      onfocus={first.tipped ? show : undefined}
      onblur={first.tipped ? hide : undefined}
      onkeydown={first.tipped ? dismiss : undefined}
      {@attach wire}
      {@attach badge(badgeNode)}
    >
      {@render words()}
    </a>{:else}<button
      type="button"
      class={pill.className}
      id={pill.id}
      aria-label={pill.name}
      title={pill.title}
      aria-describedby={describedBy}
      onclick={() => onopen?.(pill.id)}
      onfocus={first.tipped ? show : undefined}
      onblur={first.tipped ? hide : undefined}
      onkeydown={first.tipped ? dismiss : undefined}
      {@attach badge(badgeNode)}
    >
      {@render words()}
    </button>{/if}{/snippet}

{#if first.tipped}<span class="pill-tip-host">
    {@render control()}<span class="pill-tip" id={tipId} role="tooltip">
      {first.title}
    </span>
  </span>{:else}{@render control()}{/if}

<style>
  /* Only a row says the relation in its own node. The :where() names that
     node, so no other element here takes a scoping class. */
  :global(.linked-pr-relation):where(span.linked-pr-relation) {
    flex: none;
    font-weight: 700;
  }
</style>
