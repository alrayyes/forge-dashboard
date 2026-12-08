package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// stampsOf is what a saved board keeps of result: each repo's stamp.
func stampsOf(result dashboard.Result) map[string]dashboard.RepoStamp {
	out := map[string]dashboard.RepoStamp{}
	for _, r := range result.Repos {
		if r.ReadStamp.Token != "" {
			out[r.FullName] = r.ReadStamp
		}
	}

	return out
}

// restarted is a new client given what an earlier one's full read left behind.
func restarted(t *testing.T, s *incrementalServer) *github.Client {
	t.Helper()
	stamps := stampsOf(s.client().Fetch(t.Context()))
	require.NotEmpty(t, stamps)
	s.reset()
	c := s.client()
	c.RestoreStamps(stamps)

	return c
}

func TestFetch_RestoredStamps_NothingChanged_NoRepoIsRead(t *testing.T) {
	t.Parallel()
	s := newIncrementalServer(t, "a", "b")
	client := restarted(t, s)

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.ElementsMatch(t, []string{"alrayyes/a", "alrayyes/b"}, result.Unchanged)
	assert.Zero(t, s.listings)
	assert.Empty(t, s.batches)
}

func TestFetch_RestoredStamps_ARepoThatMoved_IsReadWithAllItsIssues(t *testing.T) {
	t.Parallel()
	s := newIncrementalServer(t, "a", "b")
	client := restarted(t, s)
	s.pushedAt["b"] = "2026-02-01T00:00:00Z"

	client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Equal(t, [][]string{{"b"}}, s.batches)
	assert.Equal(t, []any{nil}, s.sinces, "nothing was kept to merge a partial issue read into")
}

func TestFetch_RestoredStamps_ASkippedRepoKeepsItsReadTime(t *testing.T) {
	t.Parallel()
	s := newIncrementalServer(t, "a")
	first := stampsOf(s.client().Fetch(t.Context()))
	client := s.client()
	client.RestoreStamps(first)

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Equal(t, first, stampsOf(result))
}

func TestFetch_RestoredStamps_TheNextFullPassDoesNotReadRepoByRepo(t *testing.T) {
	t.Parallel()
	s := newIncrementalServer(t, "a", "b", "c")
	client := restarted(t, s)
	s.pushedAt["a"] = "2026-02-01T00:00:00Z"
	client.Fetch(dashboard.WithIncremental(t.Context()))
	s.reset()
	singles := 0
	s.onSingle = func() { singles++ }

	client.Fetch(t.Context())

	assert.Equal(t, 1, s.listings)
	assert.Zero(t, singles)
}

func TestFetch_RestoredStamps_FromAnotherCredential_AreIgnored(t *testing.T) {
	t.Parallel()
	s := newIncrementalServer(t, "a")
	before := s.client()
	before.SetStats(nil, "token:old")
	stamps := stampsOf(before.Fetch(t.Context()))
	s.reset()
	client := s.client()
	client.SetStats(nil, "token:new")
	client.RestoreStamps(stamps)

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Empty(t, result.Unchanged)
}

func TestFetch_RestoredStamps_UnreadableTokensAreIgnored(t *testing.T) {
	t.Parallel()
	s := newIncrementalServer(t, "a")
	client := s.client()
	client.RestoreStamps(map[string]dashboard.RepoStamp{"alrayyes/a": {Token: "not a stamp"}})

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Empty(t, result.Unchanged)
}

func TestFetch_Stamps_OnlyForReposThatCouldBeSkipped(t *testing.T) {
	t.Parallel()
	s := newIncrementalServer(t, "a", "b")
	s.noHook["b"] = true

	result := s.client().Fetch(t.Context())

	stamps := stampsOf(result)
	assert.Contains(t, stamps, "alrayyes/a")
	assert.NotContains(t, stamps, "alrayyes/b")
}

func TestFetch_Stamps_NotForARepoThatWasNotRead(t *testing.T) {
	t.Parallel()
	s := newIncrementalServer(t, "a", "b")
	client := restarted(t, s)
	s.pushedAt["b"] = "2026-02-01T00:00:00Z"
	s.missing["b"] = true

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	assert.NotContains(t, stampsOf(result), "alrayyes/b")
}

func TestMulti_RestoreStamps_ReachesItsMembers(t *testing.T) {
	t.Parallel()
	s := newIncrementalServer(t, "a")
	stamps := stampsOf(s.client().Fetch(t.Context()))
	multi := github.NewMulti([]github.Member{{ID: 1, Source: s.client()}})
	multi.RestoreStamps(stamps)

	result := multi.Fetch(dashboard.WithIncremental(t.Context()))

	assert.Equal(t, []string{"alrayyes/a"}, result.Unchanged)
}
