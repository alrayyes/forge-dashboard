package github_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
)

// countingHeadServer serves one pull request whose head has the given check
// runs and statuses: the rollup counts them, and lists them when asked by
// commit. A case changes jobs and statuses between refreshes.
type countingHeadServer struct {
	jobs, statuses []map[string]any
	fails          bool
	// reads counts the requests for the commit's checks, whatever they ask for.
	reads atomic.Int32
}

func (s *countingHeadServer) node() map[string]any {
	runs := map[string]int{}
	for _, j := range s.jobs {
		state, _ := j["conclusion"].(string)
		if state == "" {
			state, _ = j["status"].(string)
		}
		runs[state]++
	}
	statuses := map[string]int{}
	for _, c := range s.statuses {
		state, _ := c["state"].(string)
		statuses[state]++
	}
	rollup := rollupFixture(githubRollupState(runs, statuses), runs, statuses)
	node := stalePRNode("CLEAN", "head", "head", rollup)
	node["commits"] = map[string]any{"nodes": []map[string]any{{"commit": map[string]any{
		"id": "C_head", "oid": "head", "statusCheckRollup": rollup,
	}}}}

	return node
}

func (s *countingHeadServer) start(t *testing.T) *github.Client {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "... on Commit") {
			s.reads.Add(1)
			if s.fails {
				writeJSON(t, w, map[string]any{"errors": []map[string]any{{"message": "boom"}}})

				return
			}
			// What either answer needs: the run behind a check run, and the
			// name and state of a status.
			assert.Contains(t, body.Query, "workflowRun")
			assert.Contains(t, body.Query, "... on StatusContext { context state }")
			writeJSON(t, w, map[string]any{"data": map[string]any{"nodes": []map[string]any{{
				"id": "C_head",
				"statusCheckRollup": map[string]any{"contexts": map[string]any{
					"nodes": append(append([]map[string]any{}, s.jobs...), s.statuses...),
				}},
			}}}})

			return
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"pullRequests": map[string]any{"nodes": []map[string]any{s.node()}},
			"issues":       map[string]any{"nodes": []map[string]any{}},
		}}})
	}))
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", "", srv.URL)
}

// repeatingHead has one job reported twice, as a check run and as a status.
func repeatingHead() *countingHeadServer {
	return &countingHeadServer{
		jobs:     []map[string]any{rollupJob("ci", "build", 1, "SUCCESS")},
		statuses: []map[string]any{statusContextNode("build", "SUCCESS")},
	}
}

// repeatingHeadWithAReplacedRun is a head with both reasons to be read: a
// cancelled run a later one replaced, and a status that repeats a run.
func repeatingHeadWithAReplacedRun() *countingHeadServer {
	return &countingHeadServer{
		jobs:     replacedJobs(),
		statuses: []map[string]any{statusContextNode("check", "SUCCESS"), statusContextNode("deploy", "SUCCESS")},
	}
}

func TestPullRequestRow_AHeadsChecksAreReadOnce(t *testing.T) {
	t.Parallel()

	t.Run("not again while the counts of a mixed head stand", func(t *testing.T) {
		t.Parallel()
		srv := repeatingHead()
		client := srv.start(t)

		first := fetchHead(t, client)
		second := fetchHead(t, client)

		assert.Equal(t, dashboard.CheckCounts{Passed: 1}, first.Checks)
		assert.Equal(t, dashboard.CheckCounts{Passed: 1}, second.Checks)
		assert.EqualValues(t, 1, srv.reads.Load())
	})

	t.Run("once for a head both mixed and with a cancelled run", func(t *testing.T) {
		t.Parallel()
		srv := repeatingHeadWithAReplacedRun()
		client := srv.start(t)

		first := fetchHead(t, client)

		assert.Equal(t, dashboard.CheckCounts{Passed: 2}, first.Checks)
		assert.Equal(t, dashboard.CISuccess, first.CI)
		assert.EqualValues(t, 1, srv.reads.Load())

		second := fetchHead(t, client)

		assert.Equal(t, first.Checks, second.Checks)
		assert.Equal(t, first.CI, second.CI)
		assert.EqualValues(t, 1, srv.reads.Load())
	})

	t.Run("again when the status counts change", func(t *testing.T) {
		t.Parallel()
		srv := repeatingHead()
		client := srv.start(t)
		fetchHead(t, client)

		srv.statuses = append(srv.statuses, statusContextNode("deploy", "FAILURE"))
		pr := fetchHead(t, client)

		assert.Equal(t, dashboard.CheckCounts{Passed: 1, Failed: 1}, pr.Checks)
		assert.EqualValues(t, 2, srv.reads.Load())
	})

	t.Run("again when the check run counts change", func(t *testing.T) {
		t.Parallel()
		srv := repeatingHead()
		srv.statuses = append(srv.statuses, statusContextNode("lint", "SUCCESS"))
		client := srv.start(t)
		assert.Equal(t, dashboard.CheckCounts{Passed: 2}, fetchHead(t, client).Checks)

		srv.jobs = append(srv.jobs, rollupJob("ci", "lint", 1, "SUCCESS"))
		pr := fetchHead(t, client)

		assert.Equal(t, dashboard.CheckCounts{Passed: 2}, pr.Checks)
		assert.EqualValues(t, 2, srv.reads.Load())
	})

	t.Run("again after a read that failed", func(t *testing.T) {
		t.Parallel()
		srv := repeatingHead()
		srv.fails = true
		client := srv.start(t)
		assert.Equal(t, dashboard.CheckCounts{Passed: 2}, fetchHead(t, client).Checks)

		srv.fails = false
		pr := fetchHead(t, client)

		assert.Equal(t, dashboard.CheckCounts{Passed: 1}, pr.Checks)
		assert.EqualValues(t, 2, srv.reads.Load())
	})
}
