<script lang="ts">
  import type { Attachment } from "svelte/attachments";
  import { dismissPillTip, hidePillTip, showPillTip } from "../pill-tip.js";
  import type { PillModel } from "./pill-model.js";

  let { pill, onopen }: { pill: PillModel; onopen: (id: string) => void } =
    $props();

  const uid = $props.id();
  const tipId = `pill-tip-${uid}`;

  // The caller builds the badge. It goes after the text, with a space, and
  // leaves with the pill.
  function badge(node: HTMLElement | undefined): Attachment {
    return (button) => {
      if (!node) return;
      const gap = document.createTextNode(" ");
      button.append(gap, node);
      return () => {
        gap.remove();
        node.remove();
      };
    };
  }
</script>

<!-- The tip's listeners sit on the button itself, so they answer a focus made
     in the turn the row is drawn. -->
{#snippet button(tipped: boolean)}<button
    type="button"
    class={pill.className}
    id={pill.id}
    aria-label={pill.name}
    title={pill.title}
    aria-describedby={tipped ? tipId : undefined}
    onclick={() => onopen(pill.id)}
    onfocus={tipped
      ? (e) => showPillTip(e.currentTarget, e.currentTarget.parentElement!)
      : undefined}
    onblur={tipped
      ? (e) => hidePillTip(e.currentTarget.parentElement!)
      : undefined}
    onkeydown={tipped
      ? (e) => dismissPillTip(e.currentTarget.parentElement!, e)
      : undefined}
    {@attach badge(pill.badge)}
  >
    {#if pill.word}<span class="linked-pr-relation">
        {pill.word}
      </span>{/if}{pill.text}{#if pill.repoRef}<span class="linked-pr-ref">
        <span class="linked-pr-repo" title={pill.repoRef.repo}>
          {pill.repoRef.repo}
        </span><span class="linked-pr-number">{pill.repoRef.number}</span>
      </span>{pill.tail}{/if}{#if pill.merged}<span class="linked-pr-merged">
        {pill.merged}
      </span>{/if}
  </button>{/snippet}

{#if pill.tipped}<span class="pill-tip-host">
    {@render button(true)}<span class="pill-tip" id={tipId} role="tooltip">
      {pill.title}
    </span>
  </span>{:else}{@render button(false)}{/if}

<style>
  /* Only a row says the relation in its own node. The :where() names that
     node, so no other element here takes a scoping class. */
  :global(.linked-pr-relation):where(span.linked-pr-relation) {
    flex: none;
    font-weight: 700;
  }
</style>
