package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func blockOf(t *testing.T, actions []ActionAvailability, name ActionName) *Blocked {
	t.Helper()

	for _, a := range actions {
		if a.Action == name {
			return a.Blocked
		}
	}
	require.Failf(t, "action not listed", "%s", name)

	return nil
}

func TestBlockByForgeKind_DependabotCommandsCarryTheirReason(t *testing.T) {
	t.Parallel()

	pr := PullRequest{Forge: ForgeGitHub, Repo: "o/r", Number: 1, Author: "dependabot[bot]", Behind: true, CI: CISuccess, MergeStatus: MergeMergeable}
	const why = "Dependabot ignores GitHub Apps."
	blocked := ForgeHealth{Forge: ForgeGitHub, Reachable: true, DependabotCommandsBlocked: why}
	open := ForgeHealth{Forge: ForgeGitHub, Reachable: true}

	t.Run("every host of the kind blocks", func(t *testing.T) {
		t.Parallel()

		out := BlockByForgeKind(allowedActions(pr, nil), []ForgeHealth{blocked, blocked}, ForgeGitHub)
		for _, name := range []ActionName{ActionDependabotRebase, ActionDependabotRecreate} {
			b := blockOf(t, out, name)
			require.NotNil(t, b, name)
			assert.Equal(t, ActionDependabotUnavailable, b.Code)
			assert.Equal(t, why, b.Message)
		}
		for _, a := range out {
			assert.False(t, a.Primary && a.Blocked != nil, "%s is primary and blocked", a.Action)
		}
	})
	t.Run("one host that can send them keeps them open", func(t *testing.T) {
		t.Parallel()

		out := BlockByForgeKind(allowedActions(pr, nil), []ForgeHealth{blocked, open}, ForgeGitHub)
		assert.Nil(t, blockOf(t, out, ActionDependabotRecreate))
	})
	t.Run("a kind with no health entry says nothing against its rows", func(t *testing.T) {
		t.Parallel()

		out := BlockByForgeKind(allowedActions(pr, nil), nil, ForgeGitHub)
		assert.Nil(t, blockOf(t, out, ActionDependabotRecreate))
	})
	t.Run("an action blocked for its own reason keeps it", func(t *testing.T) {
		t.Parallel()

		actions := allowedActions(pr, nil)
		for i := range actions {
			if actions[i].Action == ActionDependabotRebase {
				actions[i].Blocked = &Blocked{Code: ActionBlockedByProtection, Message: "held"}
			}
		}
		out := BlockByForgeKind(actions, []ForgeHealth{blocked}, ForgeGitHub)
		assert.Equal(t, ActionBlockedByProtection, blockOf(t, out, ActionDependabotRebase).Code)
	})
}

func TestBlockByForgeKind_RerunChecksCarryTheirReason(t *testing.T) {
	t.Parallel()

	pr := PullRequest{Forge: ForgeForgejo, Repo: "o/r", Number: 1, Author: "alice", CI: CIFailure, MergeStatus: MergeMergeable}
	const why = "This Forgejo is older than version 17 and can't rerun checks."
	old := ForgeHealth{Forge: ForgeForgejo, Reachable: true, RerunChecksBlocked: why}
	current := ForgeHealth{Forge: ForgeForgejo, Reachable: true}

	out := BlockByForgeKind(allowedActions(pr, nil), []ForgeHealth{old}, ForgeForgejo)
	b := blockOf(t, out, ActionRerunChecks)
	require.NotNil(t, b)
	assert.Equal(t, ActionRerunUnsupported, b.Code)
	assert.Equal(t, why, b.Message)
	for _, a := range out {
		if a.Action == ActionRerunChecks {
			assert.False(t, a.Primary, "a blocked rerun is no longer the primary action")
		}
	}

	out = BlockByForgeKind(allowedActions(pr, nil), []ForgeHealth{old, current}, ForgeForgejo)
	assert.Nil(t, blockOf(t, out, ActionRerunChecks), "one host with the route keeps the button, as the web did")
}

func TestBlockByForgeKind_ForgeUnreachableWinsOverTheKindBlocks(t *testing.T) {
	t.Parallel()

	since := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	down := ForgeHealth{
		Forge: ForgeGitHub, StaleSince: &since,
		DependabotCommandsBlocked: "Dependabot ignores GitHub Apps.",
		RerunChecksBlocked:        "No rerun route.",
	}
	pr := PullRequest{Forge: ForgeGitHub, Repo: "o/r", Number: 1, Author: "dependabot[bot]", Behind: true, CI: CIFailure, MergeStatus: MergeMergeable}

	out := BlockByForgeKind(AllowedActionsOn(pr, nil, ForgeHealthOf([]ForgeHealth{down}, ForgeGitHub)), []ForgeHealth{down}, ForgeGitHub)
	require.NotEmpty(t, out)
	for _, a := range out {
		require.NotNil(t, a.Blocked, a.Action)
		assert.Equal(t, ActionForgeUnreachable, a.Blocked.Code, a.Action)
	}
}

func TestBlockByForgeKind_UnknownHostsBlockNothing(t *testing.T) {
	t.Parallel()

	pr := PullRequest{Forge: ForgeGitHub, Repo: "o/r", Number: 1, Author: "dependabot[bot]", Behind: true, CI: CISuccess, MergeStatus: MergeMergeable}
	// A host whose answer isn't known carries no reason, same as one that can.
	unknown := ForgeHealth{Forge: ForgeGitHub, Reachable: true}
	blocked := ForgeHealth{Forge: ForgeGitHub, Reachable: true, DependabotCommandsBlocked: "Dependabot ignores GitHub Apps."}

	for name, hosts := range map[string][]ForgeHealth{
		"alone":                    {unknown},
		"mixed with a blocked":     {unknown, blocked},
		"blocked listed first":     {blocked, unknown},
		"two unknown, one blocked": {unknown, blocked, unknown},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			out := BlockByForgeKind(allowedActions(pr, nil), hosts, ForgeGitHub)
			assert.Nil(t, blockOf(t, out, ActionDependabotRebase))
			assert.Nil(t, blockOf(t, out, ActionDependabotRecreate))
		})
	}
}
