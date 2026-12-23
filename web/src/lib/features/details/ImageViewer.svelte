<script lang="ts">
  // The in-dialog image viewer (#3414). An embedded image is a link to the
  // proxied file; the details dialog catches the plain click and asks this to
  // show it, and leaves a modified click (new tab, new window, download) to the
  // link. The viewer owns its own <dialog>, the image it shows and where focus
  // goes back to when it closes. The dialog closes it with `close()` when it
  // closes itself.
  import { tick } from "svelte";

  let dialogEl = $state<HTMLDialogElement>();
  let image = $state<{ src: string; alt: string } | null>(null);
  let opener: HTMLElement | null = null;

  // Show the image the link holds. Focus goes back to `from` on close: the
  // link, or the "View larger" button that stood for it.
  export async function show(
    link: HTMLAnchorElement,
    from: HTMLElement = link,
  ) {
    const img = link.firstElementChild as HTMLImageElement;
    image = { src: link.getAttribute("href") ?? img.src, alt: img.alt };
    opener = from;
    dialogEl?.showModal();
    // Close isn't in the DOM until Svelte has drawn the `{#if image}` block.
    await tick();
    dialogEl?.querySelector<HTMLElement>(".lightbox-close")?.focus();
  }

  export function close() {
    dialogEl?.close();
  }

  // A modal <dialog> inerts the page, but Tab off its last control still
  // leaves for the browser's own chrome; wrap it round instead.
  function onkeydown(event: KeyboardEvent) {
    if (event.key !== "Tab" || !dialogEl) return;
    const stops = [
      ...dialogEl.querySelectorAll<HTMLElement>("a[href], button"),
    ];
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!first || !last) return;
    const at = document.activeElement;
    if (event.shiftKey && (at === first || at === dialogEl)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && at === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function onclose() {
    image = null;
    const back = opener;
    opener = null;
    if (back?.isConnected) back.focus();
  }
</script>

<dialog
  bind:this={dialogEl}
  class="image-lightbox"
  aria-label={image?.alt || "Image"}
  {onclose}
  {onkeydown}
  onclick={(event) => {
    if (event.target === dialogEl) dialogEl?.close();
  }}
>
  {#if image}
    <h2 class="lightbox-title">{image.alt || "Image"}</h2>
    <a
      class="lightbox-original"
      href={image.src}
      target="_blank"
      rel="noopener noreferrer"
    >
      Open original in new tab<span aria-hidden="true"> &#8599;</span>
    </a>
    <button
      type="button"
      class="lightbox-close dialog-close"
      aria-label="Close"
      onclick={() => dialogEl?.close()}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M18 6 6 18" /><path d="M6 6l12 12" />
      </svg>
    </button>
    <div class="lightbox-stage">
      <img
        src={image.src}
        alt={image.alt}
        referrerpolicy="no-referrer"
        decoding="async"
      />
    </div>
  {/if}
</dialog>

<style>
  /* The image viewer (#3414): one grid whose visual order is its DOM order
     (title, original, Close, image), so Tab follows what the eye sees. */
  .image-lightbox {
    width: min(1100px, calc(100vw - 32px));
    max-width: 100vw;
    max-height: calc(100dvh - 32px);
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  .image-lightbox[open] {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: auto auto minmax(0, 1fr);
    grid-template-areas: "title title" "original close" "stage stage";
  }
  .image-lightbox::backdrop {
    background: var(--backdrop);
  }
  .lightbox-title {
    grid-area: title;
    margin: 0;
    padding: 12px 16px;
    align-self: center;
    font-size: 1rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .lightbox-close {
    grid-area: close;
    align-self: center;
    margin: 0 12px 0 0;
  }
  .lightbox-original:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .lightbox-stage {
    grid-area: stage;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 0;
    padding: 12px;
    overflow: auto;
    border-top: 1px solid var(--border);
    background: var(--surface-2, var(--surface));
  }
  .lightbox-stage img {
    display: block;
    max-width: 100%;
    max-height: calc(100dvh - 260px);
    object-fit: contain;
  }
  .lightbox-original {
    grid-area: original;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 48px;
    padding: 0 16px;
    color: var(--accent);
  }
  @media (min-width: 720px) {
    .image-lightbox[open] {
      grid-template-columns: minmax(0, 1fr) auto auto;
      grid-template-rows: auto minmax(0, 1fr);
      grid-template-areas: "title original close" "stage stage stage";
    }
  }
</style>
