<script lang="ts">
  // One audit event with every stored field, in the pull request dialog's
  // style: a native modal, so focus is trapped, Escape and the close button
  // close it and focus goes back to the row's button. The target is a link to
  // the item's forge page; the page's link rule (#7205) closes this dialog and
  // opens the pull request dialog in its place.
  import type { Schema } from "./data/api";
  import type { AuditIconName } from "./audit-event-label";
  import AuditIcon from "./AuditIcon.svelte";
  import { eventSections, type ChecksTarget } from "./audit-event-dialog";
  import { outcomeView, utcOffset } from "./audit-log-view";
  import ForgeBadge from "./ui/ForgeBadge.svelte";
  import { formatClock } from "./time.svelte";

  type ServerEvent = Schema<"ServerEvent">;
  type Target = {
    text: string;
    href: string;
    forge: string;
    link: boolean;
    checks: ChecksTarget | null;
  };

  let {
    zone,
    heading,
    targetOf,
    openChecks,
    copy,
    copiedKey,
  }: {
    zone: string;
    heading: (e: ServerEvent) => { label: string; icon: AuditIconName };
    targetOf: (e: ServerEvent) => Target;
    openChecks: (ev: MouseEvent, checks: ChecksTarget) => void;
    copy: (e: ServerEvent) => void;
    copiedKey: number | "all" | null;
  } = $props();

  let dialog: HTMLDialogElement;
  let event = $state<ServerEvent | null>(null);
  let opener: HTMLElement | null = null;

  export function open(next: ServerEvent, from: HTMLElement | null) {
    event = next;
    opener = from;
    dialog.showModal();
  }

  const ago = (at: string) => {
    const s = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 1000));
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return `${Math.floor(s / 86400)} d ago`;
  };
  const stamp = (at: string) => {
    const date = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(at));
    const offset = utcOffset(zone, new Date(at)).replace("UTC", "");
    return `${date} ${formatClock(at, zone, true)} ${offset}`;
  };

  const monoLabels = new Set(["Route", "Time", "Repository", "Number"]);
  const words = $derived(event ? heading(event) : null);
  const copied = $derived(!!event && copiedKey === event.id);
  const outcome = $derived(event ? outcomeView(event) : null);
  const target = $derived(event ? targetOf(event) : null);
  const sections = $derived(
    event ? eventSections(event, { time: stamp(event.at) }) : [],
  );
  const kind = $derived(
    event?.type === "forge_call"
      ? "Forge action"
      : event?.type === "request"
        ? "API request"
        : (event?.type ?? ""),
  );
</script>

<dialog
  bind:this={dialog}
  class="ae-dialog"
  aria-labelledby="ae-title"
  onclose={() => {
    const back = opener;
    opener = null;
    if (back?.isConnected) back.focus();
  }}
  onclick={(e) => {
    if (e.target === dialog) dialog.close();
  }}
>
  {#if event && outcome && words}
    <div class="ae-header">
      <div class="ae-top">
        <span class="ae-pill tone-{outcome.tone}">
          <svg
            viewBox="0 0 16 16"
            width="12"
            height="12"
            aria-hidden="true"
            focusable="false"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            {#if outcome.shape === "check"}
              <path d="m3 8.5 3.5 3.5L13 4.5" />
            {:else if outcome.shape === "triangle"}
              <path d="M8 2.5 14 13H2zM8 6.5v3M8 11.3v.2" />
            {:else if outcome.shape === "cross"}
              <path d="m4 4 8 8M12 4l-8 8" />
            {:else}
              <!-- An outcome this build doesn't know: the tag shape. -->
              <path d="M2.5 2.5h5l6 6-5 5-6-6zM5.5 5.5v.1" />
            {/if}
          </svg>
          {outcome.label}
        </span>
        <span class="ae-kind">{kind}</span>
        <button
          type="button"
          class="ae-close"
          aria-label="Close"
          onclick={() => dialog.close()}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path
              d="m4 4 8 8M12 4l-8 8"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
            />
          </svg>
        </button>
      </div>
      <h2 id="ae-title"><AuditIcon name={words.icon} />{words.label}</h2>
      {#if target?.text}
        <p class="ae-target">
          {#if target.link}
            <a
              href={target.href}
              data-forge-link={target.checks ? "" : undefined}
              onclick={target.checks
                ? (ev) => openChecks(ev, target.checks!)
                : undefined}
            >
              {target.text}
            </a>
          {:else}
            {target.text}
          {/if}
          {#if target.forge && event.attrs?.repo}
            <ForgeBadge forge={target.forge} />
          {/if}
        </p>
      {:else if event.type === "request"}
        <p class="ae-note">
          No linked pull request: requests record the route, not the target.
        </p>
      {/if}
    </div>
    <div class="ae-body">
      {#each sections as section (section.title)}
        <section aria-labelledby="ae-{section.title}">
          <h3 id="ae-{section.title}">{section.title}</h3>
          <dl>
            {#each section.rows as row (row.label)}
              <div>
                <dt>{row.label}</dt>
                <dd>
                  <span class:mono={monoLabels.has(row.label)}>
                    {row.value}
                  </span>
                  {#if row.code && row.code !== row.value}
                    <code>{row.code}</code>
                  {/if}
                  {#if row.label === "Time"}
                    <span class="ae-ago">{ago(event.at)}</span>
                  {/if}
                </dd>
              </div>
            {/each}
          </dl>
        </section>
      {/each}
    </div>
    <div class="ae-footer">
      <button type="button" class="ae-btn" onclick={() => copy(event!)}>
        {copied ? "Copied" : "Copy as JSON"}
      </button>
      {#if target?.link && event.attrs?.number}
        <a class="ae-btn primary" href={target.href}>Open pull request</a>
      {/if}
      <p class="sr-only" role="status">{copied ? "Copied" : ""}</p>
    </div>
  {/if}
</dialog>

<style>
  .ae-dialog {
    width: min(32rem, calc(100vw - 2rem));
    max-height: calc(100dvh - 4rem);
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 0.75rem;
    background: var(--surface);
    color: var(--ink);
    overflow: auto;
  }
  .ae-dialog::backdrop {
    background: rgb(0 0 0 / 0.6);
  }
  .ae-header,
  .ae-body section,
  .ae-footer {
    padding: 0.9rem 1rem;
  }
  .ae-footer {
    padding-bottom: calc(0.9rem + env(safe-area-inset-bottom, 0px));
  }
  .ae-body section {
    border-top: 1px solid var(--border);
  }
  .ae-top {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .ae-kind {
    font-size: 0.8rem;
    color: var(--ink-3);
    flex: 1;
  }
  .ae-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border-radius: 999px;
    padding: 0.1rem 0.6rem;
    font-size: 0.8rem;
    border: 1px solid currentColor;
  }
  .ae-pill.tone-good {
    color: var(--good);
    background: var(--good-bg);
  }
  .ae-pill.tone-warn {
    color: var(--warning);
    background: var(--warning-bg);
  }
  .ae-pill.tone-bad {
    color: var(--critical);
    background: var(--critical-bg);
  }
  .ae-pill.tone-neutral {
    color: var(--ink-2);
    background: var(--surface-2, transparent);
  }
  .ae-close {
    min-width: 44px;
    min-height: 44px;
    border: 1px solid var(--border);
    border-radius: 0.5rem;
    background: transparent;
    color: inherit;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin: 0.4rem 0 0.2rem;
    font-size: 1.15rem;
    overflow-wrap: anywhere;
  }
  h3 {
    margin: 0 0 0.5rem;
    font-size: 0.7rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ink-3);
  }
  .ae-target,
  .ae-note {
    margin: 0;
    font-size: 0.9rem;
    color: var(--ink-3);
  }
  dl {
    margin: 0;
    border: 1px solid var(--border);
    border-radius: 0.5rem;
    padding: 0.4rem 0.75rem;
  }
  dl > div {
    display: grid;
    grid-template-columns: 7rem 1fr;
    gap: 0.5rem;
    padding: 0.25rem 0;
  }
  dt {
    color: var(--ink-3);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  code {
    margin-left: 0.3rem;
    padding: 0 0.35rem;
    border: 1px solid var(--border);
    border-radius: 0.3rem;
    font-size: 0.8rem;
  }
  .mono {
    font-family: ui-monospace, monospace;
  }
  .ae-ago {
    margin-left: 0.3rem;
    font-size: 0.8rem;
    color: var(--ink-3);
  }
  .ae-footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
    border-top: 1px solid var(--border);
  }
  .ae-btn {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: 0 1rem;
    border: 1px solid var(--border);
    border-radius: 0.5rem;
    background: transparent;
    color: inherit;
    text-decoration: none;
    font: inherit;
  }
  a.ae-btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-ink);
  }
  @media (max-width: 40rem) {
    .ae-dialog {
      width: 100vw;
      max-width: 100vw;
      margin: auto 0 0;
      border-radius: 0.75rem 0.75rem 0 0;
    }
  }
</style>
