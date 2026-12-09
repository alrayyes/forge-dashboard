package main

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/require"
)

// heldSeeingSource says whether a fetch's context marks o/a#1 as held.
type heldSeeingSource struct{ held atomic.Bool }

func (s *heldSeeingSource) Forge() dashboard.Forge { return dashboard.ForgeForgejo }

func (s *heldSeeingSource) Fetch(ctx context.Context) dashboard.Result {
	_, held := dashboard.HeldPullRequest(ctx, dashboard.ForgeForgejo, "o/a", 1)
	s.held.Store(held)

	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true},
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeForgejo, FullName: "o/a"}},
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeForgejo, Repo: "o/a", Number: 1}},
	}
}

func TestNewService_HiddenPullRequestsAreHeldByTheRefresh(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	require.NoError(t, store.HidePullRequest(t.Context(), string(dashboard.ForgeForgejo), "o/a", 1, time.Time{}))
	src := &heldSeeingSource{}
	svc := newService(store, 5*time.Millisecond, time.Hour)
	t.Cleanup(svc.Stop)

	svc.Ensure(t.Context(), []dashboard.Source{src})

	require.Eventually(t, src.held.Load, 5*time.Second, 5*time.Millisecond)
}
