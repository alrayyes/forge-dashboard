<!--
@component
The question asked before a waiting run or deployment is approved, and what
came of the last answer. It draws nothing where there is neither.
-->
<script lang="ts">
  import ExternalLinkIcon from "#lib/ui/ExternalLinkIcon.svelte";
  import type { HeldRun } from "#lib/approve-run.js";
  import { compareUrl } from "#lib/approve-run.js";
  import { forgeLabelOf } from "#lib/data/forges.js";
  import type { ApprovalFlow } from "#lib/data/approving.svelte.js";
  import { runNames } from "#lib/data/approvals.js";

  let {
    flow,
    forge,
    repoUrl,
    base,
    branch,
    onyes,
    oncancel,
  }: {
    flow: ApprovalFlow;
    forge: string;
    repoUrl: string;
    // A pull request's base branch; a branch line has none.
    base?: string;
    // Set on a branch line; the question names it.
    branch?: string;
    onyes: (event: MouseEvent) => void;
    oncancel: (event: MouseEvent) => void;
  } = $props();

  const runs = $derived<HeldRun[]>(flow.question ?? []);
  const deploymentUrl = $derived(runs[0]?.deploymentUrl);
  const shas = $derived(
    [...new Set(runs.map((r) => r.headSha))].map((full) => ({
      full,
      short: full.slice(0, 7),
      href: compareUrl(repoUrl, {
        base,
        sha: full,
        headOwner: runs.find((r) => r.headSha === full)?.headOwner,
      }),
    })),
  );
</script>

{#if flow.question}
  <div class="needs-you-ask">
    <p>
      <strong>
        Approve {runs.length > 1 ? `${runs.length} runs: ` : ""}{runNames(
          runs,
        )}?
      </strong>
      {#if deploymentUrl}
        It deploys to every environment that’s waiting for you.
        <a href={deploymentUrl} target="_blank" rel="noopener noreferrer">
          See which on {forgeLabelOf(forge)}
          <ExternalLinkIcon />
        </a>
      {:else}
        {runs.length === 1 ? "It runs" : "They run"} the code
        {branch ? `on ${branch}` : "from this pull request"} at
        {#each shas as sha (sha.full)}<code>{sha.short}</code>{/each}. Check the
        changes first, above all in the workflow files.
        {#each shas as sha (sha.full)}
          <a href={sha.href} target="_blank" rel="noopener noreferrer">
            See the changes <ExternalLinkIcon />
          </a>
        {/each}
      {/if}
    </p>
    <span class="needs-you-ask-actions">
      <button type="button" class="needs-you-yes" onclick={onyes}>
        Yes, approve {runs.length === 1 ? "run" : `${runs.length} runs`}
      </button>
      <button type="button" onclick={oncancel}>Not now</button>
    </span>
  </div>
{/if}
{#if flow.withdrawn}
  <p class="needs-you-withdrawn" tabindex="-1">
    {flow.withdrawn}
  </p>
{/if}
{#if flow.failure}
  <p class="needs-you-failed" role="alert">{flow.failure}</p>
{/if}

<style>
  p {
    margin: 6px 0 0;
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }
  a {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 24px;
    color: var(--accent-text);
  }
  .needs-you-ask-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  button {
    min-height: 32px;
    padding: 0 14px;
    border: 1px solid var(--control-border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
  }
  .needs-you-yes {
    border-color: var(--warning);
    background: var(--warning);
    color: var(--ci-ink-on-fill);
  }
  .needs-you-withdrawn {
    color: var(--ink-2);
  }
  .needs-you-failed {
    color: var(--critical-text, var(--critical));
  }
  @media (max-width: 760px) {
    button {
      min-width: 44px;
      min-height: 44px;
    }
  }
</style>
