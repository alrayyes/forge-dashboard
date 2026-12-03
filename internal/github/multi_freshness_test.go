package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func twoInstallations() (*dashboard.Aggregator, *swapSource, *swapSource) {
	alice := &swapSource{res: answered("alice/a", 4000)}
	acme := &swapSource{res: answered("acme/b", 100)}
	multi := multiOf(
		github.Member{ID: 1, Account: "alice", Source: alice},
		github.Member{ID: 2, Account: "acme", Source: acme},
	)

	return dashboard.NewAggregator([]dashboard.Source{multi}), alice, acme
}

func githubHealth(t *testing.T, agg *dashboard.Aggregator) dashboard.ForgeHealth {
	t.Helper()
	snap := agg.Get()
	require.Len(t, snap.Forges, 1)

	return snap.Forges[0]
}

// Every installation failing makes the forge stale, and every repo of every
// installation is old (#4977).
func TestMulti_EveryInstallationFailingCountsEveryRepoOld(t *testing.T) {
	agg, alice, acme := twoInstallations()
	agg.Refresh(t.Context())
	alice.res, acme.res = failed(dashboard.ForgeErrorUnreachable), failed(dashboard.ForgeErrorUnreachable)

	agg.Refresh(t.Context())

	h := githubHealth(t, agg)
	require.NotNil(t, h.StaleSince)
	assert.Equal(t, 2, h.StaleRepoCount)
	require.NotNil(t, h.FreshestReadAt)
	assert.Equal(t, *h.StaleSince, *h.FreshestReadAt)
}

// One installation failing leaves the forge current with that one named, so
// there is no staleSince to qualify.
func TestMulti_OneInstallationFailingIsNotAStaleForge(t *testing.T) {
	agg, _, acme := twoInstallations()
	agg.Refresh(t.Context())
	acme.res = failed(dashboard.ForgeErrorUnreachable)

	agg.Refresh(t.Context())

	h := githubHealth(t, agg)
	require.True(t, h.Reachable)
	require.Len(t, h.FailedInstallations, 1)
	assert.Nil(t, h.StaleSince)
	assert.Zero(t, h.StaleRepoCount)
	assert.Nil(t, h.FreshestReadAt)
}
