package dashboard

import (
	"testing"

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

	out = BlockByForgeKind(allowedActions(pr, nil), []ForgeHealth{old, current}, ForgeForgejo)
	assert.Nil(t, blockOf(t, out, ActionRerunChecks), "one host with the route keeps the button, as the web did")
}
