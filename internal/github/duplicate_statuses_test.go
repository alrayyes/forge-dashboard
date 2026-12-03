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

// repeatServer serves one pull request whose head counts the given check runs
// and statuses, and lists the checks it is asked for by commit.
type repeatServer struct {
	runs, statuses map[string]int
	nodes          []map[string]any
	fails          bool
	reads          atomic.Int32
}

func (s *repeatServer) start(t *testing.T) *github.Client {
	t.Helper()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "... on Commit") {
			s.reads.Add(1)
			if s.fails {
				writeJSON(t, w, map[string]any{"errors": []map[string]any{{"message": "boom"}}})

				return
			}
			assert.Equal(t, []any{"C_head"}, body.Variables["ids"])
			writeJSON(t, w, map[string]any{"data": map[string]any{"nodes": []map[string]any{{
				"id":                "C_head",
				"statusCheckRollup": map[string]any{"contexts": map[string]any{"nodes": s.nodes}},
			}}}})

			return
		}
		assert.NotContains(t, body.Query, "contexts(first: 100)", "the repository query asks for counts only")
		rollup := rollupFixture(githubRollupState(s.runs, s.statuses), s.runs, s.statuses)
		node := stalePRNode("CLEAN", "head", "head", rollup)
		node["commits"] = map[string]any{"nodes": []map[string]any{{"commit": map[string]any{
			"id": "C_head", "oid": "head", "statusCheckRollup": rollup,
		}}}}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"pullRequests": map[string]any{"nodes": []map[string]any{node}},
			"issues":       map[string]any{"nodes": []map[string]any{}},
		}}})
	}))
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", "", srv.URL)
}

func checkRunNode(name, conclusion string) map[string]any {
	return map[string]any{"__typename": "CheckRun", "name": name, "status": "COMPLETED", "conclusion": conclusion}
}

func statusContextNode(name, state string) map[string]any {
	return map[string]any{"__typename": "StatusContext", "context": name, "state": state}
}

func TestPullRequestRow_AStatusThatRepeatsACheckRun(t *testing.T) {
	t.Parallel()

	t.Run("counts it once", func(t *testing.T) {
		t.Parallel()
		srv := &repeatServer{
			runs: map[string]int{"SUCCESS": 1}, statuses: map[string]int{"SUCCESS": 1},
			nodes: []map[string]any{checkRunNode("check", "SUCCESS"), statusContextNode("check", "SUCCESS")},
		}

		pr := fetchHead(t, srv.start(t))

		assert.Equal(t, dashboard.CheckCounts{Passed: 1}, pr.Checks)
		assert.EqualValues(t, 1, srv.reads.Load())
	})

	t.Run("counts both when the read fails", func(t *testing.T) {
		t.Parallel()
		srv := &repeatServer{runs: map[string]int{"SUCCESS": 1}, statuses: map[string]int{"SUCCESS": 1}, fails: true}

		pr := fetchHead(t, srv.start(t))

		assert.Equal(t, dashboard.CheckCounts{Passed: 2}, pr.Checks)
	})

	t.Run("is not read for a head with no status", func(t *testing.T) {
		t.Parallel()
		srv := &repeatServer{runs: map[string]int{"SUCCESS": 2}}

		pr := fetchHead(t, srv.start(t))

		assert.Equal(t, dashboard.CheckCounts{Passed: 2}, pr.Checks)
		assert.Zero(t, srv.reads.Load())
	})

	t.Run("is not read for a head with no check run", func(t *testing.T) {
		t.Parallel()
		srv := &repeatServer{statuses: map[string]int{"SUCCESS": 2}}

		fetchHead(t, srv.start(t))

		assert.Zero(t, srv.reads.Load())
	})

	t.Run("reads only the first 100 checks, so fewer than it counts", func(t *testing.T) {
		t.Parallel()
		nodes := []map[string]any{checkRunNode("check", "SUCCESS"), statusContextNode("check", "SUCCESS")}
		srv := &repeatServer{runs: map[string]int{"SUCCESS": 150}, statuses: map[string]int{"SUCCESS": 2}, nodes: nodes}

		pr := fetchHead(t, srv.start(t))

		assert.Equal(t, dashboard.CheckCounts{Passed: 151}, pr.Checks)
	})
}
