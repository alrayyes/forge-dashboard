package github_test

import (
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const resourceLimitMessage = "Resource limits for this query exceeded."

// refuseWhen answers GitHub's resource-limit error for each batch too heavy
// says is.
func refuseWhen(tooHeavy func(names []string) bool) func([]string) map[string]any {
	return func(names []string) map[string]any {
		if !tooHeavy(names) {
			return nil
		}

		return map[string]any{"type": "RESOURCE_LIMITS_EXCEEDED", "message": resourceLimitMessage}
	}
}

// plainClient has no webhook path, so every refresh is a full one.
func (s *appIncrementalServer) plainClient() *github.Client {
	c, err := github.NewAppClient(1, testInstallationID, testAppPrivateKeyPEM, s.srv.URL)
	require.NoError(s.t, err)

	return c
}

func mainBranchNames(result dashboard.Result) []string {
	names := make([]string, 0, len(result.MainBranches))
	for _, b := range result.MainBranches {
		names = append(names, b.FullName)
	}

	return names
}

func assertNoBatchSentTwice(t *testing.T, batches [][]string) {
	t.Helper()
	seen := map[string]bool{}
	for _, b := range batches {
		key := strings.Join(b, ",")
		assert.False(t, seen[key], "batch %s was sent twice", key)
		seen[key] = true
	}
}

// A batch GitHub refuses as too heavy is read again in halves (#6364). The
// error is recognised by its type or, since GitHub does not document one, by
// its message.
func TestAppFetch_ARefusedBatchIsReadInHalves(t *testing.T) {
	t.Parallel()

	for name, entry := range map[string]map[string]any{
		"type and message": {"type": "RESOURCE_LIMITS_EXCEEDED", "message": resourceLimitMessage},
		"message only":     {"message": resourceLimitMessage},
		"type only":        {"type": "RESOURCE_LIMITS_EXCEEDED", "message": "Too much."},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			s := newAppIncrementalServer(t, "a", "b", "c", "d", "e")
			s.refuse = func(names []string) map[string]any {
				if len(names) > 2 {
					return entry
				}

				return nil
			}

			result := s.plainClient().Fetch(t.Context())

			require.True(t, result.Health.Reachable)
			assert.Empty(t, result.FailedRepos)
			assert.ElementsMatch(t,
				[]string{"alrayyes/a", "alrayyes/b", "alrayyes/c", "alrayyes/d", "alrayyes/e"},
				mainBranchNames(result))
			assertNoBatchSentTwice(t, s.batches)
		})
	}
}

// A repo refused even on its own keeps its last rows; the rest is read.
func TestAppFetch_ARepoRefusedOnItsOwnIsAFailedRepo(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b", "c", "d")
	s.refuse = refuseWhen(func(names []string) bool { return slices.Contains(names, "c") })

	result := s.plainClient().Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Equal(t, []dashboard.FailedRepo{{FullName: "alrayyes/c", PullRequests: true, Issues: true, MainBranch: true}}, result.FailedRepos)
	assert.Equal(t, 4, result.Health.RepoCount, "the refused repo is still tracked")
	repoRow(t, result.Repos, "alrayyes/c")
	assert.ElementsMatch(t, []string{"alrayyes/a", "alrayyes/b", "alrayyes/d"}, mainBranchNames(result))
	assertNoBatchSentTwice(t, s.batches)
}

// With nothing readable at all the refresh fails, after a bounded number of
// requests.
func TestAppFetch_EveryRepoRefusedFailsTheRefresh(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b", "c", "d")
	s.refuse = refuseWhen(func([]string) bool { return true })

	result := s.plainClient().Fetch(t.Context())

	assert.False(t, result.Health.Reachable)
	assert.Equal(t, dashboard.ForgeErrorUnknown, result.Health.ErrorKind)
	require.NotNil(t, result.Failed)
	assert.Equal(t, dashboard.FailedRequestQuerying, result.Failed.Request)
	assert.Len(t, s.batches, 7, "4, then 2+2, then 1+1+1+1")
}

func TestAppFetch_AnotherQueryErrorIsNotSplit(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b")
	s.refuse = func([]string) map[string]any { return map[string]any{"message": "Something went wrong."} }

	result := s.plainClient().Fetch(t.Context())

	assert.False(t, result.Health.Reachable)
	assert.Len(t, s.batches, 1)
}

// A partial refresh splits too, and a refused changed repo does not fail it
// while the skipped ones still stand.
func TestAppFetch_Incremental_ARefusedChangedRepoDoesNotFailTheRefresh(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b")
	client := s.client()
	client.Fetch(t.Context())
	s.reset()
	s.pushedAt["a"] = "2026-02-01T00:00:00Z"
	s.refuse = refuseWhen(func([]string) bool { return true })

	result := client.Fetch(dashboard.WithIncremental(t.Context()))

	require.True(t, result.Health.Reachable)
	assert.Equal(t, []string{"alrayyes/b"}, result.Unchanged)
	require.Len(t, result.FailedRepos, 1)
	assert.Equal(t, "alrayyes/a", result.FailedRepos[0].FullName)

	// Not stamped as read, so the next refresh asks again.
	s.reset()
	s.refuse = nil
	client.Fetch(dashboard.WithIncremental(t.Context()))
	assert.Equal(t, [][]string{{"a"}}, s.batches)
}

// testClock is a clock a test moves by hand.
type testClock struct{ nanos atomic.Int64 }

func (c *testClock) now() time.Time          { return time.Unix(0, c.nanos.Load()) }
func (c *testClock) advance(d time.Duration) { c.nanos.Add(int64(d)) }

func failedNames(result dashboard.Result) []string {
	names := make([]string, 0, len(result.FailedRepos))
	for _, f := range result.FailedRepos {
		names = append(names, f.FullName)
	}

	return names
}

// A repo refused on its own is not asked for again for a while, so one heavy
// repo does not cost the same refused queries on every refresh. Later it is
// tried alone, and goes back into the batches once it passes.
func TestAppFetch_ARefusedRepoIsLeftOutForAWhile(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b", "c", "d")
	s.refuse = refuseWhen(func(names []string) bool { return slices.Contains(names, "c") })
	clock := &testClock{}
	client := s.plainClient()
	client.SetClock(clock.now)
	client.Fetch(t.Context())
	s.reset()

	result := client.Fetch(t.Context())

	assert.Equal(t, [][]string{{"a", "b", "d"}}, s.batches)
	assert.Equal(t, []string{"alrayyes/c"}, failedNames(result))
	assert.Equal(t, 4, result.Health.RepoCount)

	clock.advance(61 * time.Minute)
	s.reset()
	client.Fetch(t.Context())
	assert.Equal(t, [][]string{{"a", "b", "d"}, {"c"}}, s.batches, "tried again on its own")

	clock.advance(61 * time.Minute)
	s.reset()
	s.refuse = nil
	result = client.Fetch(t.Context())
	assert.Empty(t, result.FailedRepos)

	s.reset()
	client.Fetch(t.Context())
	assert.Equal(t, [][]string{{"a", "b", "c", "d"}}, s.batches)
}

// A batch size that had to shrink is kept for a while, then the full size is
// tried again.
func TestAppFetch_TheBatchSizeThatWorkedIsRemembered(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b", "c", "d")
	s.refuse = refuseWhen(func(names []string) bool { return len(names) > 2 })
	clock := &testClock{}
	client := s.plainClient()
	client.SetClock(clock.now)
	client.Fetch(t.Context())
	s.reset()

	client.Fetch(t.Context())
	assert.Equal(t, [][]string{{"a", "b"}, {"c", "d"}}, s.batches)

	clock.advance(61 * time.Minute)
	s.reset()
	s.refuse = nil
	client.Fetch(t.Context())
	assert.Equal(t, [][]string{{"a", "b", "c", "d"}}, s.batches)
}

// A refresh has a deadline, so splitting stops while there is time to return
// what was read; the next refresh goes on from what was learned.
func TestAppFetch_SplittingStopsBeforeTheDeadlineAndGoesOnNextTime(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b", "c", "d", "e", "f", "g", "h")
	clock := &testClock{}
	s.refuse = refuseWhen(func(names []string) bool {
		if !slices.Contains(names, "g") {
			return false
		}
		clock.advance(40 * time.Second)

		return true
	})
	client := s.plainClient()
	client.SetClock(clock.now)

	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Equal(t, [][]string{
		{"a", "b", "c", "d", "e", "f", "g", "h"},
		{"a", "b", "c", "d"},
		{"e", "f", "g", "h"},
		{"e", "f"},
		{"g", "h"},
	}, s.batches, "no query after 90 seconds")
	assert.Equal(t, []string{"alrayyes/g", "alrayyes/h"}, failedNames(result))

	client.Fetch(t.Context())
	s.reset()
	result = client.Fetch(t.Context())

	assert.Equal(t, []string{"alrayyes/g"}, failedNames(result))
	for _, b := range s.batches {
		assert.NotContains(t, b, "g", "no refused query once the heavy repo is known")
	}
}

// A batch too slow to answer within one request's time is split like a refused
// one, not sent again unchanged.
func TestAppFetch_ABatchThatTimesOutIsSplit(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b")
	s.stall = func(names []string) bool { return len(names) > 1 }
	client := s.plainClient()
	client.SetRequestTimeout(200 * time.Millisecond)

	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Empty(t, result.FailedRepos)
	assert.Equal(t, [][]string{{"a", "b"}}, s.stalled)
	assert.Equal(t, [][]string{{"a"}, {"b"}}, s.batches)
}

// A repo that never answers in time costs only its own rows, also once it is
// tried again on its own.
func TestAppFetch_ARepoThatKeepsTimingOutDoesNotFailTheRefresh(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a", "b")
	s.stall = func(names []string) bool { return slices.Contains(names, "b") }
	clock := &testClock{}
	client := s.plainClient()
	client.SetClock(clock.now)
	client.SetRequestTimeout(200 * time.Millisecond)
	client.Fetch(t.Context())
	clock.advance(61 * time.Minute)

	result := client.Fetch(t.Context())

	require.True(t, result.Health.Reachable)
	assert.Equal(t, []string{"alrayyes/b"}, failedNames(result))
}
