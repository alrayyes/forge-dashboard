package dashboard_test

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// expiringSource is a countingSource that remembers answers it can be told to
// drop.
type expiringSource struct {
	countingSource
	expired atomic.Int32
}

func (s *expiringSource) ExpireCached() { s.expired.Add(1) }

func expiringFixture(t *testing.T) (*dashboard.Service, *expiringSource) {
	t.Helper()

	src := &expiringSource{health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true}}
	m := dashboard.NewService(time.Hour)
	t.Cleanup(m.Stop)
	m.SetForceRefreshCooldown(time.Minute)
	m.Ensure(t.Context(), []dashboard.Source{src})
	require.Eventually(t, m.FirstRefreshDone, time.Second, 5*time.Millisecond)

	return m, src
}

func TestService_ForceReread_ExpiresWhatTheSourcesRemember(t *testing.T) {
	t.Parallel()
	m, src := expiringFixture(t)

	m.ForceReread(t.Context())

	assert.Equal(t, int32(1), src.expired.Load())
}

func TestService_ForceReread_InsideTheCooldown_ExpiresNothingMore(t *testing.T) {
	t.Parallel()
	m, src := expiringFixture(t)
	m.ForceReread(t.Context())

	m.ForceReread(t.Context())

	assert.Equal(t, int32(1), src.expired.Load())
}

func TestService_ForceRefresh_ExpiresNothing(t *testing.T) {
	t.Parallel()
	m, src := expiringFixture(t)

	m.ForceRefresh(t.Context())

	assert.Zero(t, src.expired.Load(), "the page's read after an action keeps the cached answers")
}

func TestService_RefreshNow_ExpiresNothing(t *testing.T) {
	t.Parallel()
	m, src := expiringFixture(t)

	m.RefreshNow(t.Context())

	assert.Zero(t, src.expired.Load(), "only a person's click reads again what is still fresh")
}

// cachingForgeClient lists one repo with a default branch, and records what it
// is told to expire and asked to wait for.
type cachingForgeClient struct {
	fakeForgeClient
	expired []string
	settled *dashboard.Advisories
	awaits  atomic.Int32
}

func (c *cachingForgeClient) ReadMainBranch(_ context.Context, _ dashboard.RepoRef) (dashboard.MainBranch, error) {
	return dashboard.MainBranch{Advisories: &dashboard.Advisories{State: dashboard.AdvisoriesKnown, Count: 3}}, nil
}

func (c *cachingForgeClient) ExpireCached(repos []string) { c.expired = repos }

func (c *cachingForgeClient) AwaitAdvisories(_ context.Context, _ string) (*dashboard.Advisories, bool) {
	c.awaits.Add(1)

	return c.settled, c.settled != nil
}

func cachingClient() *cachingForgeClient {
	return &cachingForgeClient{repos: []dashboard.RepoRef{{Owner: "o", Name: "r", FullName: "o/r"}}}
}

func TestGenericSource_ExpireCached_NamesTheReposItListed(t *testing.T) {
	t.Parallel()
	client := cachingClient()
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 1)
	source.Fetch(t.Context())

	source.ExpireCached()

	assert.Equal(t, []string{"o/r"}, client.expired)
}

func TestGenericSource_Fetch_CarriesTheAdvisoriesReadWhileItRan(t *testing.T) {
	t.Parallel()
	client := cachingClient()
	client.settled = &dashboard.Advisories{State: dashboard.AdvisoriesKnown, Count: 1}

	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 1)
	source.ExpireCached()

	result := source.Fetch(t.Context())

	require.Len(t, result.MainBranches, 1)
	assert.Equal(t, 1, result.MainBranches[0].Advisories.Count)
}

func TestGenericSource_Fetch_WithNothingToWaitFor_KeepsTheRowsAdvisories(t *testing.T) {
	t.Parallel()

	result := dashboard.NewGenericSource(dashboard.ForgeForgejo, cachingClient(), 1).Fetch(t.Context())

	require.Len(t, result.MainBranches, 1)
	assert.Equal(t, 3, result.MainBranches[0].Advisories.Count)
}

func TestGenericSource_Fetch_WaitsOnlyOnTheFetchThatFollowsAClick(t *testing.T) {
	t.Parallel()
	client := cachingClient()
	source := dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 1)

	source.Fetch(t.Context())
	source.ExpireCached()
	source.Fetch(t.Context())
	source.Fetch(t.Context())

	assert.Equal(t, int32(1), client.awaits.Load(), "a scheduled pass never waits")
}
