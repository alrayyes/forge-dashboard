package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestActionName_Public_DoesNotNameTheBot(t *testing.T) {
	t.Parallel()

	for stored, want := range map[dashboard.ActionName]dashboard.ActionName{
		"dependabot_rebase":      "bot_rebase",
		"renovate_rebase":        "bot_rebase",
		"dependabot_recreate":    "bot_recreate",
		"cancel_renovate_rebase": "cancel_bot_rebase",
		"update_branch":          "update_branch",
		"merge":                  "merge",
	} {
		assert.Equal(t, want, stored.Public(), stored)
	}
}

func TestWithActionLocks_NamesEachLockedActionOnce(t *testing.T) {
	t.Parallel()
	now := time.Now()

	forges := dashboard.WithActionLocks([]dashboard.ForgeHealth{{
		Forge: dashboard.ForgeForgejo, Reachable: true,
		RateLimitREST: &dashboard.RateLimit{Limit: 5000, Remaining: 0, ResetsAt: now.Add(time.Hour)},
	}}, now)

	require.NotNil(t, forges[0].ActionLock)
	assert.Equal(t, []dashboard.ActionName{
		"merge", "close", "update_branch", "auto_merge", "cancel_auto_merge",
		"bot_rebase", "bot_recreate", "cancel_bot_rebase", "rerun_checks", "cancel_run",
	}, forges[0].ActionLock.Actions)
}

// An account the settings name as Renovate's can also be Dependabot's, and
// both rebases would now read the same, so only one is offered.
func TestAllowedActions_APullRequestMatchingBothBots_OffersOneRebase(t *testing.T) {
	t.Parallel()
	pr := ghPR(func(p *dashboard.PullRequest) { p.Author = "dependabot[bot]" })

	got := summaryWith(pr, []string{"dependabot[bot]"})

	assert.Contains(t, got, "dependabot_rebase")
	assert.NotContains(t, got, "renovate_rebase")
}
