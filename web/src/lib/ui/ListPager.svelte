<!--
@component
The page buttons under a board's list: Previous, each page and Next, with a
status that stands in for the numbers on a phone (#3450). Nothing is drawn for
one page. Styled in /style.css, which the Repositories table shares.
-->
<script lang="ts">
  import { pageItems } from "./page-items.js";

  interface Props {
    page: number;
    pages: number;
    onpage: (page: number) => void;
  }

  let { page, pages, onpage }: Props = $props();

  const items = $derived(pageItems(page, pages));

  const buttons: HTMLButtonElement[] = [];
  function keep(button: HTMLButtonElement) {
    buttons.push(button);
    return () => buttons.splice(buttons.indexOf(button), 1);
  }

  // A button that goes disabled, or leaves with its page, can't keep focus
  // (#3290). The same one if it is still there and enabled, else the other end,
  // else the page shown.
  let held: HTMLButtonElement | undefined;
  let heldLabel = "";
  $effect.pre(() => {
    void [page, pages];
    held = buttons.find((button) => button === document.activeElement);
    heldLabel = held?.textContent ?? "";
  });
  $effect(() => {
    void [page, pages];
    const was = held;
    held = undefined;
    if (!was || (was.isConnected && !was.disabled)) return;
    const at = document.activeElement;
    if (at !== was && at !== document.body) return;
    const enabled = (label: string) =>
      buttons.find((b) => b.textContent === label && !b.disabled);
    const other =
      heldLabel === "Next"
        ? "Previous"
        : heldLabel === "Previous"
          ? "Next"
          : String(page);
    enabled(other)?.focus({ preventScroll: true });
  });
</script>

<!-- No whitespace between the nodes, as the board built them. -->
<!-- prettier-ignore -->
{#if pages > 1}<button
    type="button"
    class="pagination-nav"
    disabled={page <= 1}
    onclick={() => onpage(page - 1)}
    {@attach keep}>Previous</button
  ><span class="pagination-status">{`Page ${page} of ${pages}`}</span
  >{#each items as { key, page: number } (key)}{#if number === null}<span
        class="pagination-ellipsis">…</span
      >{:else}<button
        type="button"
        class={["pagination-page", { active: number === page }]}
        aria-current={number === page ? "page" : undefined}
        onclick={() => onpage(number)}
        {@attach keep}>{number}</button
      >{/if}{/each}<button
    type="button"
    class="pagination-nav"
    disabled={page >= pages}
    onclick={() => onpage(page + 1)}
    {@attach keep}>Next</button
  >{/if}
