package dashboard_test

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

func TestService_SetHiddenPullRequests_TheRefreshHoldsThem(t *testing.T) {
	t.Parallel()
	src := &heldSeeingSource{}
	hidden := &hiddenSet{}
	hidden.set(hideA1)
	svc := dashboard.NewService(5 * time.Millisecond)
	svc.SetHiddenPullRequests(hidden)
	t.Cleanup(svc.Stop)

	svc.Ensure(t.Context(), []dashboard.Source{src})

	require.Eventually(t, src.held.Load, 5*time.Second, 5*time.Millisecond)
}
