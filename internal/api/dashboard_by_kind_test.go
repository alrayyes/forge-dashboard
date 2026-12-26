package api_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The API names its counts after the data, not after the web app's pages
// (#5256), so each client decides where a kind of pull request is shown.
func TestDashboard_CountsByKind(t *testing.T) {
	t.Parallel()

	repo := "alrayyes/a"
	pr := func(n int, author string, draft bool, labels ...dashboard.Label) dashboard.PullRequest {
		return dashboard.PullRequest{
			Forge: dashboard.ForgeGitHub, Repo: repo, Number: n, Author: author,
			Draft: draft, Labels: labels, CI: dashboard.CISuccess,
		}
	}
	behind := func(p dashboard.PullRequest) dashboard.PullRequest {
		p.Behind = true

		return p
	}
	release := dashboard.Label{Name: "autorelease: pending"}
	srvURL, cookie := draftsServerWith(t, []dashboard.PullRequest{
		pr(1, "ryan", false),
		pr(2, "renovate[bot]", false),
		pr(3, "renovate[bot]", false),
		pr(4, "ryan", false, release),
		pr(5, "ryan", false, release),
		pr(6, "ryan", false, release),
		pr(7, "ryan", true),
		pr(8, "renovate[bot]", true),
		pr(9, "renovate[bot]", true),
		behind(pr(10, "renovate[bot]", false)),
	})

	snap := fetchDashboardWith(t, srvURL, cookie, "")

	counts, ok := snap["countsByKind"].(map[string]any)
	require.True(t, ok, "countsByKind is always present")
	nav := snap["navCounts"].(map[string]any)
	for kind, old := range map[string]string{
		"regular": "pullRequests", "dependency": "bots", "release": "releases", "issues": "issues",
	} {
		assert.Equal(t, nav[old], counts[kind], "%s holds what navCounts.%s holds", kind, old)
	}
	for kind, total := range map[string]float64{"regular": 1, "dependency": 3, "release": 3} {
		assert.InDelta(t, total, counts[kind].(map[string]any)["total"], 0, kind)
	}
	assert.InDelta(t, 1, counts["dependency"].(map[string]any)["behindBase"], 0)

	assert.Equal(t, map[string]any{"regular": 1.0, "dependency": 2.0, "release": 0.0}, snap["hiddenDraftsByKind"])
}

// The reply carries the branch list once: the rows are about half of it.
func TestDashboard_CarriesTheMainBranchesOnce(t *testing.T) {
	t.Parallel()

	srvURL, cookie := newMainBranchesServer(t, []dashboard.MainBranch{
		branchRow("acme/a", dashboard.MainBranchPassed),
	})

	require.Eventually(t, func() bool {
		return len(mainBranchNames(t, fetchDashboard(t, srvURL, cookie))) == 1
	}, pollBudget, 10*time.Millisecond)

	snap := fetchDashboard(t, srvURL, cookie)
	assert.Contains(t, snap, "mainBranches")
	assert.NotContains(t, snap, "mainBranchPage")
}
