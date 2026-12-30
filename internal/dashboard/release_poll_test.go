package dashboard_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type releaseSource struct {
	fakeSource

	releases []dashboard.PublishedRelease
	err      error
	reads    int
}

func (s *releaseSource) ReadsReleases() bool { return true }

func (s *releaseSource) ListReleases(context.Context, string, string) ([]dashboard.PublishedRelease, error) {
	s.reads++

	return s.releases, s.err
}

type memoryReleases struct {
	reads map[string]dashboard.ReleaseRead
	saved map[string][]dashboard.PublishedRelease
}

func (m *memoryReleases) key(forge dashboard.Forge, repo string) string {
	return string(forge) + "/" + repo
}

func (m *memoryReleases) ReleaseReads(context.Context) ([]dashboard.ReleaseRead, error) {
	var reads []dashboard.ReleaseRead
	for _, r := range m.reads {
		reads = append(reads, r)
	}

	return reads, nil
}

func (m *memoryReleases) Releases(context.Context) ([]dashboard.PublishedRelease, error) {
	var releases []dashboard.PublishedRelease
	for _, saved := range m.saved {
		releases = append(releases, saved...)
	}

	return releases, nil
}

func (m *memoryReleases) StartReleaseRead(_ context.Context, forge dashboard.Forge, repo string) error {
	if _, ok := m.reads[m.key(forge, repo)]; !ok {
		m.reads[m.key(forge, repo)] = dashboard.ReleaseRead{Forge: forge, Repo: repo}
	}

	return nil
}

func (m *memoryReleases) SaveReleaseRead(_ context.Context, forge dashboard.Forge, repo string, releases []dashboard.PublishedRelease, at time.Time) error {
	m.reads[m.key(forge, repo)] = dashboard.ReleaseRead{Forge: forge, Repo: repo, ReadAt: at, ListedAt: at}
	m.saved[m.key(forge, repo)] = releases

	return nil
}

func (m *memoryReleases) FailReleaseRead(_ context.Context, forge dashboard.Forge, repo string) error {
	read := m.reads[m.key(forge, repo)]
	read.Forge, read.Repo, read.Failed = forge, repo, true
	m.reads[m.key(forge, repo)] = read

	return nil
}

func backfillFixture(t *testing.T, source *releaseSource) (*dashboard.Aggregator, *memoryReleases) {
	t.Helper()

	source.result = dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r"}},
	}
	agg := dashboard.NewAggregator([]dashboard.Source{source})
	agg.Refresh(t.Context())

	return agg, &memoryReleases{reads: map[string]dashboard.ReleaseRead{}, saved: map[string][]dashboard.PublishedRelease{}}
}

func TestBackfillReleases_ReadsEachRepositoryOnce(t *testing.T) {
	t.Parallel()

	source := &releaseSource{releases: []dashboard.PublishedRelease{{Tag: "v1"}}}
	agg, store := backfillFixture(t, source)

	first := agg.BackfillReleases(t.Context(), store)
	second := agg.BackfillReleases(t.Context(), store)

	assert.Zero(t, first, "nothing is left unread")
	assert.Zero(t, second)
	assert.Equal(t, 1, source.reads)
	require.Len(t, store.saved["github/o/r"], 1)
}

func TestBackfillReleases_AFailedReadIsReportedAndTriedAgain(t *testing.T) {
	t.Parallel()

	source := &releaseSource{err: errors.New("boom")}
	agg, store := backfillFixture(t, source)

	agg.BackfillReleases(t.Context(), store)
	failed := store.reads["github/o/r"]
	source.err = nil
	agg.BackfillReleases(t.Context(), store)

	assert.True(t, failed.Failed)
	assert.False(t, store.reads["github/o/r"].Failed)
	assert.Equal(t, 2, source.reads)
}
