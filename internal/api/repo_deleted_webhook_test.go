package api_test

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// stuckRefreshSource lists one repository, and never answers a second full
// fetch until released.
type stuckRefreshSource struct {
	fetches atomic.Int64
	release chan struct{}
}

func (s *stuckRefreshSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *stuckRefreshSource) Fetch(context.Context) dashboard.Result {
	if s.fetches.Add(1) > 1 {
		<-s.release
	}

	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "demo-lab/portal"}},
	}
}

func TestGitHubWebhook_ADeletedRepositoryLeavesBeforeTheFullRefreshEnds(t *testing.T) {
	t.Parallel()

	source := &stuckRefreshSource{release: make(chan struct{})}
	srvURL, cookie, service := newTestServerWithService(t, source, shortDebounce)
	t.Cleanup(func() { close(source.release) })
	require.Eventually(t, service.FirstRefreshDone, pollBudget, 5*time.Millisecond)
	require.Len(t, service.Get().Repos, 1)
	token, secret := webhookCredentials(t, srvURL, cookie)

	deliverEvent(t, srvURL, token, secret, "repository", `{"action":"deleted","repository":{"full_name":"demo-lab/portal","name":"portal","owner":{"login":"demo-lab"}}}`)

	require.Eventually(t, func() bool { return source.fetches.Load() > 1 }, pollBudget, 5*time.Millisecond, "the delivery still asks for a full refresh")
	assert.Empty(t, service.Get().Repos)
}
