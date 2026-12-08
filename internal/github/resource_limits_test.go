package github_test

import (
	"slices"
	"strings"
	"testing"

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
