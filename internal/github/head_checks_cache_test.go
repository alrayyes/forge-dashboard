package github_test

import (
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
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

// countingHeadServer serves one pull request whose head has the given check
// runs and statuses: the rollup counts them, and lists them when asked by
// commit. A case changes jobs and statuses between refreshes.
type countingHeadServer struct {
	jobs, statuses []map[string]any
	fails          bool
	// rerunAtRead, once, is what the check runs are by the time they are read:
	// a rerun that started after the list query.
	rerunAtRead []map[string]any
	// statusesAtRead, once, is what the statuses are by the time they are read.
	statusesAtRead []map[string]any
	// reversed turns round the order the counts are listed in. A read by commit
	// lists them the other way round from the list query.
	reversed bool
	// reads counts the requests for the commit's checks, whatever they ask for.
	reads atomic.Int32
}

func (s *countingHeadServer) contexts() []map[string]any {
	return append(append([]map[string]any{}, s.jobs...), s.statuses...)
}

func (s *countingHeadServer) node() map[string]any {
	runs, statuses := countsOfContexts(s.contexts())
	rollup := rollupFixture(githubRollupState(runs, statuses), runs, statuses)
	contexts, _ := rollup["contexts"].(map[string]any)
	contexts["checkRunCountsByState"] = orderedCounts(runs, s.reversed)
	contexts["statusContextCountsByState"] = orderedCounts(statuses, s.reversed)
	node := stalePRNode("CLEAN", "head", "head", rollup)
	node["commits"] = map[string]any{"nodes": []map[string]any{{"commit": map[string]any{
		"id": "C_head", "oid": "head", "statusCheckRollup": rollup,
	}}}}

	return node
}

// countsOfContexts is how GitHub counts a commit's check runs and statuses.
func countsOfContexts(nodes []map[string]any) (runs, statuses map[string]int) {
	runs, statuses = map[string]int{}, map[string]int{}
	for _, n := range nodes {
		if n["__typename"] == "StatusContext" {
			state, _ := n["state"].(string)
			statuses[state]++

			continue
		}
		state, _ := n["conclusion"].(string)
		if state == "" {
			state, _ = n["status"].(string)
		}
		runs[state]++
	}

	return runs, statuses
}

// orderedCounts is stateCounts in the order of the state names, or its reverse.
func orderedCounts(counts map[string]int, reversed bool) []map[string]any {
	states := slices.Sorted(maps.Keys(counts))
	if reversed {
		slices.Reverse(states)
	}
	out := make([]map[string]any, 0, len(states))
	for _, state := range states {
		out = append(out, map[string]any{"state": state, "count": counts[state]})
	}

	return out
}

// commitNode is a commit as a read by id answers: its checks, and the counts
// of them.
func commitNode(id string, nodes []map[string]any, reversed bool) map[string]any {
	runs, statuses := countsOfContexts(nodes)

	return map[string]any{"id": id, "statusCheckRollup": map[string]any{"contexts": map[string]any{
		"checkRunCountsByState":      orderedCounts(runs, reversed),
		"statusContextCountsByState": orderedCounts(statuses, reversed),
		"nodes":                      nodes,
	}}}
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
			// The counts that say whether the answer may be kept.
			assert.Contains(t, body.Query, "checkRunCountsByState { state count }")
			assert.Contains(t, body.Query, "statusContextCountsByState { state count }")
			nodes := s.contexts()
			if s.rerunAtRead != nil {
				nodes = append(append([]map[string]any{}, s.rerunAtRead...), s.statuses...)
				s.rerunAtRead = nil
			}
			if s.statusesAtRead != nil {
				nodes = append(append([]map[string]any{}, s.jobs...), s.statusesAtRead...)
				s.statusesAtRead = nil
			}
			writeJSON(t, w, map[string]any{"data": map[string]any{
				"nodes": []map[string]any{commitNode("C_head", nodes, !s.reversed)},
			}})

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

	t.Run("again after a read whose counts had moved on", func(t *testing.T) {
		t.Parallel()
		srv := repeatingHead()
		srv.rerunAtRead = []map[string]any{rollupJob("ci", "build", 2, "")}
		client := srv.start(t)
		fetchHead(t, client)

		// The rerun has passed, so the list query counts what it did before.
		pr := fetchHead(t, client)

		assert.Equal(t, dashboard.CheckCounts{Passed: 1}, pr.Checks)
		assert.EqualValues(t, 2, srv.reads.Load())

		fetchHead(t, client)

		assert.EqualValues(t, 2, srv.reads.Load())
	})

	t.Run("again after a read where only the status counts had moved on", func(t *testing.T) {
		t.Parallel()
		srv := repeatingHead()
		srv.statusesAtRead = []map[string]any{statusContextNode("build", "PENDING")}
		client := srv.start(t)
		fetchHead(t, client)

		// The status passed again, so the list query counts what it did before.
		pr := fetchHead(t, client)

		assert.Equal(t, dashboard.CheckCounts{Passed: 1}, pr.Checks)
		assert.EqualValues(t, 2, srv.reads.Load())

		fetchHead(t, client)

		assert.EqualValues(t, 2, srv.reads.Load())
	})

	t.Run("not again when GitHub lists the same counts in another order", func(t *testing.T) {
		t.Parallel()
		srv := repeatingHead()
		srv.jobs = append(srv.jobs, rollupJob("ci", "docs", 1, "SKIPPED"))
		srv.statuses = append(srv.statuses, statusContextNode("deploy", "FAILURE"))
		client := srv.start(t)
		first := fetchHead(t, client)

		srv.reversed = true
		second := fetchHead(t, client)

		assert.Equal(t, first.Checks, second.Checks)
		assert.EqualValues(t, 1, srv.reads.Load())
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

// A status posted on a head says nothing about which of its runs were
// replaced, so that answer stands while a new read is failing.
func TestPullRequestRow_AReplacedRunStaysGoneWhenTheNextReadFails(t *testing.T) {
	t.Parallel()

	t.Run("after only the status counts changed", func(t *testing.T) {
		t.Parallel()
		srv := repeatingHeadWithAReplacedRun()
		client := srv.start(t)
		fetchHead(t, client)

		srv.statuses = append(srv.statuses, statusContextNode("scan", "PENDING"))
		srv.fails = true
		pr := fetchHead(t, client)

		// The repeat stays counted twice, as the failed read left it.
		assert.Equal(t, dashboard.CheckCounts{Passed: 3, Waiting: 1}, pr.Checks)
		assert.Equal(t, dashboard.CIPending, pr.CI)

		srv.fails = false
		pr = fetchHead(t, client)

		assert.Equal(t, dashboard.CheckCounts{Passed: 2, Waiting: 1}, pr.Checks)
		assert.EqualValues(t, 3, srv.reads.Load())
	})

	t.Run("not after the check run counts changed", func(t *testing.T) {
		t.Parallel()
		srv := repeatingHeadWithAReplacedRun()
		client := srv.start(t)
		fetchHead(t, client)

		srv.jobs = append(srv.jobs, rollupJob("ci", "e2e", 1, "CANCELLED"))
		srv.fails = true
		pr := fetchHead(t, client)

		assert.Equal(t, 2, cancelledCount(t, pr.Checks))
	})
}

// manyHeadsServer serves one pull request for each commit id, each with a job
// reported twice, and records the ids each read by commit asked for.
type manyHeadsServer struct {
	ids []string
	// failFrom fails the read whose first id it is.
	failFrom string
	// refuse answers that read, when set, in place of a plain error.
	refuse func(*testing.T, http.ResponseWriter)
	asked  [][]string
}

func (s *manyHeadsServer) start(t *testing.T) *github.Client {
	t.Helper()

	checks := repeatingHead().contexts()
	runs, statuses := countsOfContexts(checks)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "... on Commit") {
			raw, _ := body.Variables["ids"].([]any)
			ids := make([]string, len(raw))
			nodes := make([]map[string]any, len(raw))
			for i, id := range raw {
				ids[i], _ = id.(string)
				nodes[i] = commitNode(ids[i], checks, false)
			}
			s.asked = append(s.asked, ids)
			if ids[0] == s.failFrom {
				if s.refuse != nil {
					s.refuse(t, w)

					return
				}
				writeJSON(t, w, map[string]any{"errors": []map[string]any{{"message": "boom"}}})

				return
			}
			writeJSON(t, w, map[string]any{"data": map[string]any{"nodes": nodes}})

			return
		}
		prs := make([]map[string]any, len(s.ids))
		for i, id := range s.ids {
			rollup := rollupFixture("SUCCESS", runs, statuses)
			node := stalePRNode("CLEAN", id, id, rollup)
			node["number"] = i + 1
			node["commits"] = map[string]any{"nodes": []map[string]any{{"commit": map[string]any{
				"id": id, "oid": id, "statusCheckRollup": rollup,
			}}}}
			prs[i] = node
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"pullRequests": map[string]any{"nodes": prs},
			"issues":       map[string]any{"nodes": []map[string]any{}},
		}}})
	}))
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", "", srv.URL)
}

// passedByNumber is how many checks each pull request's row counts as passed.
func passedByNumber(t *testing.T, client *github.Client) map[int]int {
	t.Helper()

	prs, _, err := client.FetchRepo(t.Context(), "alrayyes", "a", "alrayyes/a")
	require.NoError(t, err)
	out := make(map[int]int, len(prs))
	for _, p := range prs {
		out[p.Number] = p.Checks.Passed
	}

	return out
}

func TestPullRequestRows_HeadsAreReadInChunks(t *testing.T) {
	t.Parallel()

	ids := make([]string, 100)
	for i := range ids {
		ids[i] = fmt.Sprintf("C_%d", i)
	}
	srv := &manyHeadsServer{ids: ids, failFrom: "C_25"}
	client := srv.start(t)

	first := passedByNumber(t, client)

	require.Len(t, first, 100)
	for number, passed := range first {
		want := 1
		if number > 25 && number <= 50 {
			want = 2 // its read failed, so the repeat stays counted
		}
		assert.Equal(t, want, passed, "pull request %d", number)
	}
	// GitHub answers 502 or 504 for 100 large heads in one query.
	assert.Equal(t, [][]string{ids[:25], ids[25:50], ids[50:75], ids[75:]}, srv.asked)

	srv.failFrom, srv.asked = "", nil
	second := passedByNumber(t, client)

	for number, passed := range second {
		assert.Equal(t, 1, passed, "pull request %d", number)
	}
	assert.Equal(t, [][]string{ids[25:50]}, srv.asked)
}

// A query sent into a limited account, or at a server asking to be left alone,
// is only refused again.
func TestPullRequestRows_ARateLimitEndsTheHeadRead(t *testing.T) {
	t.Parallel()

	refusals := map[string]func(*testing.T, http.ResponseWriter){
		"as an error in the reply": func(t *testing.T, w http.ResponseWriter) {
			t.Helper()
			writeJSON(t, w, map[string]any{"errors": []map[string]any{{"type": "RATE_LIMITED", "message": "slow down"}}})
		},
		"as a refused request": func(_ *testing.T, w http.ResponseWriter) {
			w.Header().Set("Retry-After", "60")
			w.WriteHeader(http.StatusForbidden)
		},
		"as a server error asking to wait": func(_ *testing.T, w http.ResponseWriter) {
			w.Header().Set("Retry-After", "60")
			w.WriteHeader(http.StatusServiceUnavailable)
		},
	}
	for name, refuse := range refusals {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ids := make([]string, 100)
			for i := range ids {
				ids[i] = fmt.Sprintf("C_%d", i)
			}
			srv := &manyHeadsServer{ids: ids, failFrom: "C_25", refuse: refuse}
			client := srv.start(t)
			github.SetRetryWaitForTest(client, func(time.Duration) {})

			first := passedByNumber(t, client)

			// A server error is sent again before it is given up on.
			assert.Equal(t, [][]string{ids[:25], ids[25:50]}, slices.CompactFunc(srv.asked, slices.Equal))
			assert.Equal(t, 1, first[25], "read before the refusal")
			assert.Equal(t, 2, first[26], "refused")
			assert.Equal(t, 2, first[100], "not asked for")

			srv.failFrom, srv.asked = "", nil
			second := passedByNumber(t, client)

			assert.Equal(t, [][]string{ids[25:50], ids[50:75], ids[75:]}, srv.asked)
			assert.Equal(t, 1, second[100])
		})
	}
}

// A query GitHub gave up on says nothing about the next one.
func TestPullRequestRows_AGatewayErrorDoesNotEndTheHeadRead(t *testing.T) {
	t.Parallel()
	ids := make([]string, 100)
	for i := range ids {
		ids[i] = fmt.Sprintf("C_%d", i)
	}
	srv := &manyHeadsServer{ids: ids, failFrom: "C_25", refuse: func(_ *testing.T, w http.ResponseWriter) {
		w.WriteHeader(http.StatusBadGateway)
	}}
	client := srv.start(t)
	github.SetRetryWaitForTest(client, func(time.Duration) {})

	first := passedByNumber(t, client)

	// The refused query is sent three times before it is given up on.
	assert.Equal(t, [][]string{ids[:25], ids[25:50], ids[25:50], ids[25:50], ids[50:75], ids[75:]}, srv.asked)
	assert.Equal(t, 2, first[26], "gave up on")
	assert.Equal(t, 1, first[100], "read after it")
}

func TestPullRequestRows_AHeadTwoPullRequestsShareIsAskedForOnce(t *testing.T) {
	t.Parallel()
	srv := &manyHeadsServer{ids: []string{"C_shared", "C_shared"}}

	passed := passedByNumber(t, srv.start(t))

	assert.Equal(t, map[int]int{1: 1, 2: 1}, passed)
	assert.Equal(t, [][]string{{"C_shared"}}, srv.asked)
}
