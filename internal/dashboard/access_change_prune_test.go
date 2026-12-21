package dashboard_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type pruneCall struct {
	repos  []string
	cutoff time.Time
}

type memAccessPruner struct {
	mu    sync.Mutex
	calls []pruneCall
	err   error
}

func (m *memAccessPruner) PruneAccessChanges(_ context.Context, tracked []dashboard.Repo, cutoff time.Time) (dashboard.AccessChangesPruned, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	call := pruneCall{cutoff: cutoff}
	for _, r := range tracked {
		call.repos = append(call.repos, r.FullName)
	}
	m.calls = append(m.calls, call)

	return dashboard.AccessChangesPruned{Gone: 2, Aged: 1}, m.err
}

func (m *memAccessPruner) seen() []pruneCall {
	m.mu.Lock()
	defer m.mu.Unlock()

	return append([]pruneCall(nil), m.calls...)
}

func TestAggregator_ARefreshPrunesAccessChangesAgainstTheReposItTracks(t *testing.T) {
	t.Parallel()
	pruner := &memAccessPruner{}
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{&flakySource{forge: dashboard.ForgeGitHub}},
		dashboard.WithAccessChangePruner(pruner), dashboard.WithClock(func() time.Time { return now }))

	agg.Refresh(t.Context())

	calls := pruner.seen()
	require.Len(t, calls, 1)
	assert.Equal(t, []string{"o/r"}, calls[0].repos)
	assert.True(t, now.Add(-dashboard.AccessChangeRetention).Equal(calls[0].cutoff))
}

func TestAggregator_AccessChangePruneRunsAtMostOncePerHour(t *testing.T) {
	t.Parallel()
	pruner := &memAccessPruner{}
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{&flakySource{forge: dashboard.ForgeGitHub}},
		dashboard.WithAccessChangePruner(pruner), dashboard.WithClock(func() time.Time { return now }))

	agg.Refresh(t.Context())
	now = now.Add(59 * time.Minute)
	agg.Refresh(t.Context())
	assert.Len(t, pruner.seen(), 1)

	now = now.Add(2 * time.Minute)
	agg.Refresh(t.Context())
	assert.Len(t, pruner.seen(), 2)
}

func TestAggregator_AFailedForgeKeepsItsReposInTheAccessChangePrune(t *testing.T) {
	t.Parallel()
	pruner := &memAccessPruner{}
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, time.UTC)
	src := &flakySource{forge: dashboard.ForgeGitHub}
	agg := dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithAccessChangePruner(pruner), dashboard.WithClock(func() time.Time { return now }))
	agg.Refresh(t.Context())

	src.set(true)
	now = now.Add(2 * time.Hour)
	agg.Refresh(t.Context())

	calls := pruner.seen()
	require.Len(t, calls, 2)
	assert.Equal(t, []string{"o/r"}, calls[1].repos, "the repos carried over from the last good read still count as tracked")
}

func TestAggregator_AFailingAccessChangePruneDoesNotStopTheRefresh(t *testing.T) {
	t.Parallel()
	pruner := &memAccessPruner{err: errors.New("database is locked")}
	agg := dashboard.NewAggregator([]dashboard.Source{&flakySource{forge: dashboard.ForgeGitHub, prs: []int{1}}},
		dashboard.WithAccessChangePruner(pruner))

	agg.Refresh(t.Context())

	assert.Equal(t, []int{1}, numbers(agg.Get()))
}
