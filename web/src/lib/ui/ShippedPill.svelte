<!--
@component
The release that shipped an issue or pull request (#8357): a pill that
says "Shipped in v1.4.0". A plain click opens the release dialog (#8426); a
modified click, Ctrl, Cmd, Shift or Alt, or a middle click, keeps the link to
the release on the forge, which the pill still is. A pill drawn with no
repository to read from stays a plain link. A row shows the first
release, with a "+N" after the words when a backport put it in more, and the
rest in the hover title. A dialog passes `all` and gets one pill for each.
Nothing is drawn when no release shipped it.
-->
<script lang="ts">
  import { openRelease } from "#lib/release-dialog.js";
  import {
    SHIPPED_OPEN,
    type ShippedModel,
    type ShippedOpenRequest,
  } from "../shipped-in.js";

  let {
    model,
    all = false,
    idBase = "",
  }: {
    model: ShippedModel | null;
    all?: boolean;
    /** Stable across redraws, so focus can return to the pill. Without it the
     * pill is given an id when it is first clicked. */
    idBase?: string;
  } = $props();

  let clicked = 0;
  const idOf = (i: number) => (idBase ? `${idBase}-${i}` : undefined);

  function open(
    event: MouseEvent & { currentTarget: HTMLAnchorElement },
    tag: string,
    href: string,
  ) {
    const where = model?.where;
    const plain =
      event.button === 0 &&
      !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);
    if (!where || !plain || event.defaultPrevented) return;
    event.preventDefault();
    const pill = event.currentTarget;
    if (!pill.id)
      pill.id = `shipped-pill-${++clicked}-${Math.random().toString(36).slice(2, 8)}`;
    const request: ShippedOpenRequest = {};
    pill.dispatchEvent(
      new CustomEvent(SHIPPED_OPEN, {
        bubbles: true,
        detail: request,
      }),
    );
    const show = (openerId: string) =>
      void openRelease({ ...where, tag, url: href, openerId });
    if (request.leave) request.leave(show);
    else show(pill.id);
  }
</script>

{#if model}<span class="shipped-pills" data-testid="shipped-pills">
    {#each all ? [model.first, ...model.rest] : [model.first] as pill, i (pill.href)}<a
        class="shipped-pill"
        href={pill.href}
        id={idOf(i)}
        aria-haspopup={model.where ? "dialog" : undefined}
        onclick={(event) => open(event, pill.tag, pill.href)}
        target="_blank"
        rel="noopener noreferrer"
        title={i === 0 && !all && model.rest.length > 0
          ? `${pill.title} ${model.moreTitle}.`
          : pill.title}
        data-testid="shipped-pill"
      >
        {pill.label}{#if i === 0 && !all && model.rest.length > 0}<span
            class="shipped-more"
            aria-hidden="true"
          >
            +{model.rest.length}
          </span><span class="sr-only">
            , {model.moreTitle.toLowerCase()}
          </span>{/if}
      </a>{/each}
  </span>{/if}

<style>
  .shipped-pills {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
  }
  /* 24px tall; a 44px tap target on a phone reaches past the box without
     moving the row. */
  .shipped-pill {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 24px;
    box-sizing: border-box;
    padding: 1px 8px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--neutral-bg);
    color: var(--ink-2);
    font-size: 0.75rem;
    font-weight: 600;
    white-space: nowrap;
    text-decoration: underline;
  }
  .shipped-pill:hover {
    border-color: var(--border-strong);
    color: var(--ink);
  }
  .shipped-more {
    font-variant-numeric: tabular-nums;
  }
  @media (width <= 760px) {
    .shipped-pill::after {
      content: "";
      position: absolute;
      inset: -11px -2px;
    }
  }
</style>
