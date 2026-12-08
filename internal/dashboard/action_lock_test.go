package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var lockNow = time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)

func lockBudget(remaining int, resetsIn time.Duration) *dashboard.RateLimit {
	return &dashboard.RateLimit{Limit: 5000, Remaining: remaining, ResetsAt: lockNow.Add(resetsIn)}
}

// refused is a forge whose last refresh was refused for the rate limit.
func refused(graphQL, rest *dashboard.RateLimit) dashboard.ForgeHealth {
	since := lockNow.Add(-time.Hour)

	return dashboard.ForgeHealth{
		Forge: dashboard.ForgeGitHub, ErrorKind: dashboard.ForgeErrorRateLimited, StaleSince: &since,
		RateLimitGraphQL: graphQL, RateLimitREST: rest,
	}
}

func blockedCodes(actions []dashboard.ActionAvailability) map[dashboard.ActionName]dashboard.ActionCode {
	out := map[dashboard.ActionName]dashboard.ActionCode{}
	for _, a := range actions {
		if a.Blocked != nil {
			out[a.Action] = a.Blocked.Code
		}
	}

	return out
}

func TestAllowedActionsOn_SpentBudgetLocksOnlyWhatItBlocks(t *testing.T) {
	t.Parallel()

	spent, left := lockBudget(0, time.Hour), lockBudget(100, time.Hour)
	// A behind pull request lists Merge, Close, Update branch and Enable
	// auto-merge.
	pr := ghPR(func(p *dashboard.PullRequest) { p.Behind = true })
	all := []dashboard.ActionName{dashboard.ActionMerge, dashboard.ActionClose, dashboard.ActionUpdateBranch, dashboard.ActionAutoMerge}

	for name, tc := range map[string]struct {
		graphQL, rest *dashboard.RateLimit
		locked        []dashboard.ActionName
		open          []dashboard.ActionName
	}{
		"GraphQL spent": {spent, left, []dashboard.ActionName{dashboard.ActionAutoMerge}, []dashboard.ActionName{dashboard.ActionMerge, dashboard.ActionClose, dashboard.ActionUpdateBranch}},
		"REST spent":    {left, spent, []dashboard.ActionName{dashboard.ActionMerge, dashboard.ActionClose, dashboard.ActionUpdateBranch}, []dashboard.ActionName{dashboard.ActionAutoMerge}},
		"both spent":    {spent, spent, all, nil},
		"reset passed":  {lockBudget(0, -time.Second), lockBudget(0, -time.Second), nil, all},
	} {
		reachable := dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RateLimitGraphQL: tc.graphQL, RateLimitREST: tc.rest}
		for state, h := range map[string]dashboard.ForgeHealth{"reachable": reachable, "refused refresh": refused(tc.graphQL, tc.rest)} {
			got := blockedCodes(dashboard.AllowedActionsOn(pr, nil, lockNow, h))
			for _, a := range tc.locked {
				assert.Equal(t, dashboard.ActionRateLimited, got[a], "%s, %s: %s", name, state, a)
			}
			for _, a := range tc.open {
				assert.NotContains(t, got, a, "%s, %s: %s", name, state, a)
			}
		}
	}
}

func TestAllowedActionsOn_ABlockedActionKeepsItsOwnReason(t *testing.T) {
	t.Parallel()

	pr := ghPR(func(p *dashboard.PullRequest) { p.Draft = true })
	h := refused(lockBudget(0, time.Hour), lockBudget(0, time.Hour))

	want := blockedCodes(dashboard.AllowedActions(pr, nil))[dashboard.ActionMerge]
	assert.Equal(t, want, blockedCodes(dashboard.AllowedActionsOn(pr, nil, lockNow, h))[dashboard.ActionMerge])
}

func TestAllowedActionsOn_ASpentHostIsOutweighedByOneThatIsNot(t *testing.T) {
	t.Parallel()

	spent := dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RateLimitREST: lockBudget(0, time.Hour)}
	free := dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true}

	down := dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub}

	assert.Empty(t, blockedCodes(dashboard.AllowedActionsOn(ghPR(nil), nil, lockNow, spent, free)))
	assert.Empty(t, blockedCodes(dashboard.AllowedActionsOn(ghPR(nil), nil, lockNow, down, free)))
}

func TestActionLockOf(t *testing.T) {
	t.Parallel()

	spent, left := lockBudget(0, time.Hour), lockBudget(100, time.Hour)
	soon := lockBudget(0, time.Minute)

	t.Run("nothing", func(t *testing.T) {
		t.Parallel()
		assert.Nil(t, dashboard.ActionLockOf(dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RateLimitREST: left}, lockNow))
		assert.Nil(t, dashboard.ActionLockOf(refused(nil, left), lockNow))
	})
	t.Run("GraphQL", func(t *testing.T) {
		t.Parallel()
		l := dashboard.ActionLockOf(refused(spent, left), lockNow)
		require.NotNil(t, l)
		assert.Equal(t, dashboard.LockGraphQL, l.Scope)
		assert.Equal(t, dashboard.ActionRateLimited, l.Code)
		assert.Equal(t, []dashboard.ActionName{dashboard.ActionAutoMerge, dashboard.ActionCancelAutoMerge}, l.Actions)
		assert.Equal(t, spent.ResetsAt, *l.ResetsAt)
	})
	t.Run("REST", func(t *testing.T) {
		t.Parallel()
		l := dashboard.ActionLockOf(refused(left, spent), lockNow)
		require.NotNil(t, l)
		assert.Equal(t, dashboard.LockREST, l.Scope)
		assert.Contains(t, l.Actions, dashboard.ActionMerge)
		assert.NotContains(t, l.Actions, dashboard.ActionAutoMerge)
	})
	t.Run("both, dated by the first reset", func(t *testing.T) {
		t.Parallel()
		l := dashboard.ActionLockOf(refused(spent, soon), lockNow)
		require.NotNil(t, l)
		assert.Equal(t, dashboard.LockAll, l.Scope)
		assert.Equal(t, soon.ResetsAt, *l.ResetsAt)
	})
	t.Run("a forge that holds no merges of its own spends REST for everything", func(t *testing.T) {
		t.Parallel()
		l := dashboard.ActionLockOf(dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RateLimitREST: spent}, lockNow)
		require.NotNil(t, l)
		assert.Equal(t, dashboard.LockAll, l.Scope)
	})
	t.Run("a forge that did not answer", func(t *testing.T) {
		t.Parallel()
		down := refused(nil, left)
		down.ErrorKind = dashboard.ForgeErrorUnreachable
		for name, h := range map[string]dashboard.ForgeHealth{
			"unreachable":             down,
			"refused with no budgets": refused(nil, nil),
			"starting":                {Forge: dashboard.ForgeGitHub, Starting: true},
		} {
			l := dashboard.ActionLockOf(h, lockNow)
			require.NotNil(t, l, name)
			assert.Equal(t, dashboard.LockAll, l.Scope, name)
			assert.Equal(t, dashboard.ActionForgeUnreachable, l.Code, name)
			assert.Nil(t, l.ResetsAt, name)
		}
	})
}

func TestClaimOf_ARefusedRefreshOpensActionsButKeepsTheRowsOld(t *testing.T) {
	t.Parallel()

	h := refused(lockBudget(0, time.Hour), lockBudget(100, time.Hour))
	action := dashboard.ClaimOf(dashboard.ClaimAction, h, true)
	assert.True(t, action.ActionsOpen)
	assert.Equal(t, dashboard.ClaimCarriedOver, action.State)
	state := dashboard.ClaimOf(dashboard.ClaimState, h, true)
	assert.False(t, state.ActionsOpen)
	assert.Equal(t, dashboard.ClaimCarriedOver, state.State)
}
