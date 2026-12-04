package github_test

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// unreportedChecksServer serves one open pull request whose GitHub rollup is
// SUCCESS and whose merge state is mergeState, on a base branch that requires
// the contexts in required while the head has only reported the runs named in
// reported (alrayyes/scaffold-deb-package#25: five required, one reported).
// It counts the check-run lookups so a test can assert on caching.
func unreportedChecksServer(t *testing.T, mergeState string, required, reported []string, lookups *atomic.Int32, statuses ...string) *httptest.Server {
	t.Helper()

	runs := make([]map[string]any, 0, len(reported))
	for _, name := range reported {
		runs = append(runs, map[string]any{"name": name, "status": "completed", "conclusion": "success"})
	}

	return checksServerWithRuns(t, mergeState, required, runs, lookups, statuses...)
}

// unfinishedRun is a check run that exists but hasn't completed (queued or
// in_progress), as a push leaves most of a pipeline for a while.
func unfinishedRun(name, status string) map[string]any {
	return map[string]any{"name": name, "status": status}
}

// completedRun is a check run that finished successfully.
func completedRun(name string) map[string]any {
	return map[string]any{"name": name, "status": "completed", "conclusion": "success"}
}

// checksServerWithRuns is unreportedChecksServer with the head commit's check
// runs given as they are, so a run can be queued or in progress. A status is
// "context" for a successful one, or "context=pending" for one still pending.
// GitHub's rollup is SUCCESS: it can lag the runs right after a push.
func checksServerWithRuns(t *testing.T, mergeState string, required []string, runs []map[string]any, lookups *atomic.Int32, statuses ...string) *httptest.Server {
	t.Helper()

	srv := httptest.NewServer(checksMux(t, mergeState, required, runs, lookups, statuses...))
	t.Cleanup(srv.Close)

	return srv
}

// checksMux is checksServerWithRuns' handler, for a test that adds a route.
func checksMux(t *testing.T, mergeState string, required []string, runs []map[string]any, lookups *atomic.Int32, statuses ...string) *http.ServeMux {
	t.Helper()
	reported := make([]string, 0, len(runs))
	for _, r := range runs {
		reported = append(reported, r["name"].(string))
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "behindBy") {
			writeJSON(t, w, map[string]any{"data": map[string]any{}})

			return
		}
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes": []map[string]any{{
							"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "ADMIN",
							"owner": map[string]any{"login": "alrayyes"},
							"pullRequests": map[string]any{"nodes": []map[string]any{{
								"number": 25, "title": "bump", "url": "https://github.com/alrayyes/a/pull/25",
								"isDraft": false, "author": map[string]any{"login": "dependabot"},
								"labels":    map[string]any{"nodes": []map[string]any{}},
								"createdAt": "2026-10-12T12:27:00Z", "updatedAt": "2026-10-12T12:28:00Z",
								"mergeStateStatus": mergeState, "headRefOid": "cafef00d", "baseRefName": "main",
								"commits": map[string]any{"nodes": []map[string]any{
									{"commit": map[string]any{"statusCheckRollup": rollupFixture("SUCCESS", map[string]int{"SUCCESS": len(reported)}, nil)}},
								}},
							}}},
							"issues": map[string]any{"nodes": []map[string]any{}},
						}},
					},
				},
			},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/branches/main/protection/required_status_checks", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"strict": false, "contexts": required})
	})
	mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		lookups.Add(1)
		writeJSON(t, w, map[string]any{"total_count": len(runs), "check_runs": runs})
	})

	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		list := make([]map[string]any, 0, len(statuses))
		for _, status := range statuses {
			name, state, _ := strings.Cut(status, "=")
			if state == "" {
				state = "success"
			}
			list = append(list, map[string]any{"context": name, "state": state})
		}
		writeJSON(t, w, map[string]any{"state": "success", "statuses": list})
	})

	return mux
}

// heldRunsServer is a blocked pull request whose required checks never
// reported because its workflow runs finished as action_required, held for a
// maintainer to approve. They create no check runs, so GitHub's rollup holds
// only what did run (alrayyes/forge-dashboard#1908).
func heldRunsServer(t *testing.T, held int) *httptest.Server {
	t.Helper()

	var lookups atomic.Int32
	mux := checksMux(t, "BLOCKED", []string{"check", "ci"},
		[]map[string]any{completedRun("check")}, &lookups)
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, r *http.Request) {
		runs := []map[string]any{}
		if r.URL.Query().Get("head_sha") == "cafef00d" {
			for range held {
				runs = append(runs, map[string]any{"name": "ci", "status": "completed", "conclusion": "action_required"})
			}
		}
		writeJSON(t, w, map[string]any{"total_count": len(runs), "workflow_runs": runs})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

func TestFetch_RequiredCheckMissingBecauseRunsAwaitApproval_IsAwaitingApproval(t *testing.T) {
	t.Parallel()

	result := github.NewClient("test-token", "", heldRunsServer(t, 4).URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.True(t, result.PullRequests[0].AwaitingWorkflowApproval,
		"four held runs are why the required checks never reported")
	assert.True(t, result.PullRequests[0].FailingOnlyForApproval,
		"held runs are the only failure, which the menu's Failed count relies on")
	assert.Equal(t, dashboard.ApprovalWaitWaiting, result.PullRequests[0].RunAwaitingApproval)
}

// A failed workflow-runs read says nothing about held runs, which the rollup
// cannot see, so the answer is unknown, not no.
func TestFetch_RequiredCheckMissingAndRunsUnreadable_RunAwaitingApprovalIsUnknown(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	mux := checksMux(t, "BLOCKED", []string{"check", "ci"},
		[]map[string]any{completedRun("check")}, &lookups)
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "forbidden", http.StatusForbidden)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.ApprovalWaitUnknown, result.PullRequests[0].RunAwaitingApproval)
}

func TestFetch_RequiredCheckMissingBecauseRunsAwaitApproval_IsNotPending(t *testing.T) {
	t.Parallel()

	result := github.NewClient("test-token", "", heldRunsServer(t, 4).URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CIFailure, result.PullRequests[0].CI,
		"nothing is running, so it counts as failing like any other held run")
}

func TestFetch_HeldRunLookupFails_StaysPending(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	mux := checksMux(t, "BLOCKED", []string{"check", "ci"},
		[]map[string]any{completedRun("check")}, &lookups)
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, `{"message":"boom"}`, http.StatusInternalServerError)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CIPending, result.PullRequests[0].CI)
}

func TestFetch_FailedHeldRunLookup_IsNotAskedAgainOnTheNextPoll(t *testing.T) {
	t.Parallel()

	var asked atomic.Int32
	var lookups atomic.Int32
	mux := checksMux(t, "BLOCKED", []string{"check", "ci"},
		[]map[string]any{completedRun("check")}, &lookups)
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		asked.Add(1)
		http.Error(w, `{"message":"Resource not accessible"}`, http.StatusForbidden)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	client := github.NewClient("test-token", "", srv.URL)

	client.Fetch(t.Context())
	client.Fetch(t.Context())

	assert.Equal(t, int32(1), asked.Load())
}

func TestFetch_HeldRunAnswer_IsNotAskedAgainOnTheNextPoll(t *testing.T) {
	t.Parallel()

	var asked atomic.Int32
	var lookups atomic.Int32
	mux := checksMux(t, "BLOCKED", []string{"check", "ci"},
		[]map[string]any{completedRun("check")}, &lookups)
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		asked.Add(1)
		writeJSON(t, w, map[string]any{"total_count": 1, "workflow_runs": []map[string]any{{"name": "ci", "conclusion": "action_required"}}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	client := github.NewClient("test-token", "", srv.URL)

	client.Fetch(t.Context())
	client.Fetch(t.Context())

	assert.Equal(t, int32(1), asked.Load())
}

func TestFetch_RequiredCheckMissingWithNoHeldRuns_StaysPendingAndNotAwaiting(t *testing.T) {
	t.Parallel()

	result := github.NewClient("test-token", "", heldRunsServer(t, 0).URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CIPending, result.PullRequests[0].CI)
	assert.False(t, result.PullRequests[0].AwaitingWorkflowApproval)
}

func TestFetch_RequiredCheckNotYetReported_IsPending(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	srv := unreportedChecksServer(t, "BLOCKED",
		[]string{"build", "check", "commits", "prose", "secrets"}, []string{"check"}, &lookups)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CIPending, result.PullRequests[0].CI,
		"GitHub's rollup counts only contexts that exist, so four required checks that haven't started must keep it pending")
}

func TestFetch_EveryRequiredCheckReported_StaysSuccess(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	srv := unreportedChecksServer(t, "BLOCKED",
		[]string{"build", "check"}, []string{"build", "check", "extra"}, &lookups)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CISuccess, result.PullRequests[0].CI)
}

// The row can name what it is waiting on: the required checks nothing has
// reported (#4442).
func TestFetch_RequiredCheckNotYetReported_NamesIt(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	srv := unreportedChecksServer(t, "BLOCKED",
		[]string{"build", "check", "secrets"}, []string{"check"}, &lookups)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, []string{"build", "secrets"}, result.PullRequests[0].PendingChecks)
}

func TestFetch_EveryRequiredCheckReported_NamesNothing(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	srv := unreportedChecksServer(t, "BLOCKED", []string{"build"}, []string{"build"}, &lookups)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Empty(t, result.PullRequests[0].PendingChecks)
}

func TestFetch_CleanPullRequest_SkipsTheRequiredChecksLookup(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	srv := unreportedChecksServer(t, "CLEAN", []string{"build", "check"}, []string{"check"}, &lookups)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CISuccess, result.PullRequests[0].CI,
		"GitHub says CLEAN, so every required check has passed; no extra requests")
	assert.Zero(t, lookups.Load())
}

func TestFetch_CompleteRequiredChecks_AreNotLookedUpAgainForTheSameCommit(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	srv := unreportedChecksServer(t, "BLOCKED", []string{"check"}, []string{"check"}, &lookups)
	client := github.NewClient("test-token", "", srv.URL)

	client.Fetch(t.Context())
	client.Fetch(t.Context())

	assert.EqualValues(t, 1, lookups.Load(), "a commit whose required checks all reported can't regress")
}

// A required commit status (codecov/patch, a third-party CI) reports beside
// the Actions runs. It is a reported context, not a missing one.
func TestFetch_RequiredStatusContextBesideCheckRuns_CountsAsReported(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	srv := unreportedChecksServer(t, "BLOCKED",
		[]string{"check", "codecov/patch"}, []string{"check"}, &lookups, "codecov/patch")

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CISuccess, result.PullRequests[0].CI)
}

func TestFetch_RequiredStatusContextNotYetReported_IsPending(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	srv := unreportedChecksServer(t, "BLOCKED",
		[]string{"check", "codecov/patch"}, []string{"check"}, &lookups)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CIPending, result.PullRequests[0].CI)
}

// endlessGiveUp is where an "endless" list finally ends, so a missing cap fails
// a test instead of hanging it.
const endlessGiveUp = 50

// partialRequiredServer is unreportedChecksServer for the cases it can't
// express: protection that fails, and check runs spread over two pages.
type partialRequiredServer struct {
	protectionFails atomic.Bool
	// protectionMissing answers GitHub's 404 for a branch with no classic rule.
	protectionMissing atomic.Bool
	// checkRunsFail answers the check-run lookup with a server error.
	checkRunsFail atomic.Bool
	// endlessRuns and endlessStatuses make that list answer with a next page
	// for ever, counting the requests in runPages and statusPages.
	endlessRuns     bool
	endlessStatuses bool
	runPages        atomic.Int32
	statusPages     atomic.Int32
	protectionCalls *atomic.Int32
	protection      []string
	rulesets        []string
	pages           [][]string
	// The pull request's shape, for the fallback that applies when the required
	// contexts can't be read (#1311). Zero values are an open, non-draft
	// Dependabot pull request that GitHub blocks, with no review outstanding.
	mergeState     string
	reviewDecision string
	author         string
	draft          bool
}

func (p *partialRequiredServer) start(t *testing.T) *httptest.Server {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, "behindBy") {
			writeJSON(t, w, map[string]any{"data": map[string]any{}})

			return
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{
			"rateLimit": map[string]any{"limit": 5000, "remaining": 5000, "resetAt": "2026-09-14T16:00:00Z"},
			"viewer": map[string]any{"repositories": map[string]any{
				"pageInfo": map[string]any{"hasNextPage": false},
				"nodes": []map[string]any{{
					"name": "a", "isArchived": false, "isFork": false, "viewerPermission": "ADMIN",
					"owner":        map[string]any{"login": "alrayyes"},
					"pullRequests": map[string]any{"nodes": []map[string]any{p.pullRequest()}},
					"issues":       map[string]any{"nodes": []map[string]any{}},
				}},
			}},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/branches/main/protection/required_status_checks", func(w http.ResponseWriter, _ *http.Request) {
		if p.protectionCalls != nil {
			p.protectionCalls.Add(1)
		}
		if p.protectionMissing.Load() {
			http.Error(w, `{"message":"Branch not protected"}`, http.StatusNotFound)

			return
		}
		if p.protectionFails.Load() {
			http.Error(w, `{"message":"boom"}`, http.StatusInternalServerError)

			return
		}
		writeJSON(t, w, map[string]any{"strict": false, "contexts": p.protection})
	})
	mux.HandleFunc("/repos/alrayyes/a/rules/branches/main", p.rulesetsHandler(t))
	var base string
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", p.checkRunsHandler(t, &base))
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		if p.statusPages.Add(1) <= endlessGiveUp && p.endlessStatuses {
			w.Header().Set("Link", `<`+base+`/repos/alrayyes/a/commits/cafef00d/status?page=2>; rel="next"`)
		}
		writeJSON(t, w, map[string]any{"state": "success", "statuses": []map[string]any{}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	base = srv.URL

	return srv
}

func (p *partialRequiredServer) pullRequest() map[string]any {
	mergeState, author := p.mergeState, p.author
	if mergeState == "" {
		mergeState = "BLOCKED"
	}
	if author == "" {
		author = "dependabot"
	}
	pr := map[string]any{
		"number": 25, "title": "bump", "url": "https://github.com/alrayyes/a/pull/25",
		"isDraft": p.draft, "author": map[string]any{"login": author},
		"labels":    map[string]any{"nodes": []map[string]any{}},
		"createdAt": "2026-10-12T12:27:00Z", "updatedAt": "2026-10-12T12:28:00Z",
		"mergeStateStatus": mergeState, "headRefOid": "cafef00d", "baseRefName": "main",
		"commits": map[string]any{"nodes": []map[string]any{
			{"commit": map[string]any{"statusCheckRollup": rollupFixture("SUCCESS", map[string]int{"SUCCESS": 1}, nil)}},
		}},
	}
	if p.reviewDecision != "" {
		pr["reviewDecision"] = p.reviewDecision
	}

	return pr
}

func (p *partialRequiredServer) rulesetsHandler(t *testing.T) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, _ *http.Request) {
		rules := []map[string]any{}
		if len(p.rulesets) > 0 {
			checks := make([]map[string]any, 0, len(p.rulesets))
			for _, name := range p.rulesets {
				checks = append(checks, map[string]any{"context": name})
			}
			rules = append(rules, map[string]any{"type": "required_status_checks", "parameters": map[string]any{"required_status_checks": checks}})
		}
		writeJSON(t, w, rules)
	}
}

// checkRunsHandler serves p.pages one per request, linking to the next page.
func (p *partialRequiredServer) checkRunsHandler(t *testing.T, base *string) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, r *http.Request) {
		if p.checkRunsFail.Load() {
			http.Error(w, `{"message":"boom"}`, http.StatusInternalServerError)

			return
		}
		if n := p.runPages.Add(1); p.endlessRuns {
			if n > endlessGiveUp {
				writeJSON(t, w, map[string]any{"total_count": 0, "check_runs": []map[string]any{}})

				return
			}
			w.Header().Set("Link", `<`+*base+`/repos/alrayyes/a/commits/cafef00d/check-runs?page=2>; rel="next"`)
			writeJSON(t, w, map[string]any{"total_count": 1, "check_runs": []map[string]any{completedRun("check")}})

			return
		}
		page := 1
		if n, err := strconv.Atoi(r.URL.Query().Get("page")); err == nil {
			page = n
		}
		if page < len(p.pages) {
			w.Header().Set("Link", `<`+*base+`/repos/alrayyes/a/commits/cafef00d/check-runs?page=`+strconv.Itoa(page+1)+`>; rel="next"`)
		}
		runs := []map[string]any{}
		for _, name := range p.pages[page-1] {
			runs = append(runs, map[string]any{"name": name, "status": "completed", "conclusion": "success"})
		}
		writeJSON(t, w, map[string]any{"total_count": len(runs), "check_runs": runs})
	}
}

// A lookup that failed leaves the required set partial. The commit must not be
// remembered as complete on that evidence, or the context the failed lookup
// would have named is never checked again for that commit.
func TestFetch_RequiredLookupThatFailed_NeverMarksACommitComplete(t *testing.T) {
	t.Parallel()

	srvData := &partialRequiredServer{protection: []string{"check", "codecov/patch"}, rulesets: []string{"check"}, pages: [][]string{{"check"}}, reviewDecision: "REVIEW_REQUIRED"}
	srvData.protectionFails.Store(true)
	srv := srvData.start(t)
	client := github.NewClient("test-token", "", srv.URL)

	first := client.Fetch(t.Context())
	require.Len(t, first.PullRequests, 1)
	assert.Equal(t, dashboard.CISuccess, first.PullRequests[0].CI, "all the known required checks reported")

	srvData.protectionFails.Store(false)
	client.ExpirePartialRequiredContexts()
	second := client.Fetch(t.Context())

	require.Len(t, second.PullRequests, 1)
	assert.Equal(t, dashboard.CIPending, second.PullRequests[0].CI,
		"protection now answers and names codecov/patch, which never reported")
}

// A required check past the first page of check runs is reported, not missing.
func TestFetch_RequiredCheckOnTheSecondPageOfRuns_CountsAsReported(t *testing.T) {
	t.Parallel()

	srvData := &partialRequiredServer{protection: []string{"deploy"}, pages: [][]string{{"build", "lint"}, {"deploy"}}}
	srv := srvData.start(t)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CISuccess, result.PullRequests[0].CI)
}

// Branch protection that can't be read (no admin scope) must not be asked
// again on every poll for every blocked pull request: a partial answer is
// remembered briefly, just never as a reason to call a commit complete.
func TestFetch_UnreadableProtection_IsNotAskedAgainOnTheNextPoll(t *testing.T) {
	t.Parallel()

	var protectionCalls atomic.Int32
	srvData := &partialRequiredServer{protection: []string{"check"}, rulesets: []string{"check"}, pages: [][]string{{"check"}}, reviewDecision: "REVIEW_REQUIRED"}
	srvData.protectionFails.Store(true)
	srvData.protectionCalls = &protectionCalls
	srv := srvData.start(t)
	client := github.NewClient("test-token", "", srv.URL)

	client.Fetch(t.Context())
	client.Fetch(t.Context())

	assert.EqualValues(t, 1, protectionCalls.Load())
}

// A poll that hits the remembered partial answer must still treat it as
// partial. Otherwise the cache hit marks the commit complete, and a protection
// rule that starts answering later is never consulted for that commit.
func TestFetch_PartialAnswerServedFromTheCache_StillNeverMarksACommitComplete(t *testing.T) {
	t.Parallel()

	srvData := &partialRequiredServer{protection: []string{"check", "codecov/patch"}, rulesets: []string{"check"}, pages: [][]string{{"check"}}, reviewDecision: "REVIEW_REQUIRED"}
	srvData.protectionFails.Store(true)
	srv := srvData.start(t)
	client := github.NewClient("test-token", "", srv.URL)

	client.Fetch(t.Context())
	cached := client.Fetch(t.Context())
	require.Len(t, cached.PullRequests, 1)
	assert.Equal(t, dashboard.CISuccess, cached.PullRequests[0].CI, "the second poll is served from the cache")

	srvData.protectionFails.Store(false)
	client.ExpirePartialRequiredContexts()
	third := client.Fetch(t.Context())

	require.Len(t, third.PullRequests, 1)
	assert.Equal(t, dashboard.CIPending, third.PullRequests[0].CI,
		"the cache hit must not have marked the commit complete")
}

// GitHub's rollup can say SUCCESS for a moment after a push, counting only the
// jobs that finished. A required check that is queued or running has not
// reported a result, so the pull request is still pending (#1311).
func TestFetch_RequiredCheckQueuedOrRunning_IsPending(t *testing.T) {
	t.Parallel()

	for _, status := range []string{"queued", "in_progress"} {
		t.Run(status, func(t *testing.T) {
			t.Parallel()

			var lookups atomic.Int32
			srv := checksServerWithRuns(t, "BLOCKED", []string{"check", "lint", "test"},
				[]map[string]any{completedRun("check"), unfinishedRun("lint", status), unfinishedRun("test", "queued")}, &lookups)

			result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

			require.Len(t, result.PullRequests, 1)
			assert.Equal(t, dashboard.CIPending, result.PullRequests[0].CI,
				"lint is %s, so it has not reported", status)
		})
	}
}

func TestFetch_UnfinishedRequiredCheck_IsNotRememberedAsComplete(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	srv := checksServerWithRuns(t, "BLOCKED", []string{"check", "lint"},
		[]map[string]any{completedRun("check"), unfinishedRun("lint", "queued")}, &lookups)
	client := github.NewClient("test-token", "", srv.URL)

	client.Fetch(t.Context())
	client.Fetch(t.Context())

	assert.EqualValues(t, 2, lookups.Load(), "a commit still waiting on a required check is looked at again")
}

func TestFetch_RequiredStatusStillPending_IsPending(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	srv := checksServerWithRuns(t, "BLOCKED", []string{"build", "codecov/patch"},
		[]map[string]any{completedRun("build")}, &lookups, "codecov/patch=pending")

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CIPending, result.PullRequests[0].CI)
}

// Two workflows can each have a job with the same name. The one that finished
// must not hide the one still queued.
func TestFetch_SameNamedRequiredRunStillQueued_IsPending(t *testing.T) {
	t.Parallel()

	var lookups atomic.Int32
	srv := checksServerWithRuns(t, "BLOCKED", []string{"check"},
		[]map[string]any{completedRun("check"), unfinishedRun("check", "queued")}, &lookups)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CIPending, result.PullRequests[0].CI)
}

// Without admin on the repository the required contexts can't be read, so the
// check above can't tell a required check that hasn't started from one that
// passed. GitHub's own answer is then the evidence: a rollup of SUCCESS beside
// BLOCKED, with no draft, review or conflict explaining it, can only be a
// required check that hasn't reported (#1311, alrayyes/forge-dashboard#1631).
func fetchUnreadable(t *testing.T, p *partialRequiredServer) dashboard.PullRequest {
	t.Helper()

	p.protectionFails.Store(true)
	srv := p.start(t)
	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())
	require.Len(t, result.PullRequests, 1)

	return result.PullRequests[0]
}

func TestFetch_BlockedWithUnreadableRequiredChecks_IsPending(t *testing.T) {
	t.Parallel()

	cases := map[string]*partialRequiredServer{
		"no review decision": {pages: [][]string{{"secrets", "check"}}},
		"approved":           {pages: [][]string{{"check"}}, reviewDecision: "APPROVED"},
		"renovate":           {pages: [][]string{{"check"}}, author: "renovate[bot]"},
		"partly readable":    {protection: []string{"check"}, pages: [][]string{{"check"}}},
	}
	for name, p := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, dashboard.CIPending, fetchUnreadable(t, p).CI,
				"nothing but a required check can block it, and it can't be read")
		})
	}
}

func TestFetch_BlockedWithUnreadableRequiredChecks_StaysPassedWhenSomethingElseBlocks(t *testing.T) {
	t.Parallel()

	cases := map[string]*partialRequiredServer{
		"review required":   {pages: [][]string{{"check"}}, reviewDecision: "REVIEW_REQUIRED"},
		"changes requested": {pages: [][]string{{"check"}}, reviewDecision: "CHANGES_REQUESTED"},
		"draft":             {pages: [][]string{{"check"}}, draft: true},
		"clean":             {pages: [][]string{{"check"}}, mergeState: "CLEAN"},
		"behind":            {pages: [][]string{{"check"}}, mergeState: "BEHIND"},
		"dirty":             {pages: [][]string{{"check"}}, mergeState: "DIRTY"},
	}
	for name, p := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, dashboard.CISuccess, fetchUnreadable(t, p).CI)
		})
	}
}

// The fallback guesses; it must not be remembered. A poll that still sees
// SUCCESS beside BLOCKED reads pending again, which a commit wrongly marked
// complete would not. The pill flips once GitHub stops saying BLOCKED.
func TestFetch_UnreadableFallback_IsNotRememberedAsComplete(t *testing.T) {
	t.Parallel()

	p := &partialRequiredServer{pages: [][]string{{"check"}}}
	p.protectionFails.Store(true)
	srv := p.start(t)
	client := github.NewClient("test-token", "", srv.URL)

	first := client.Fetch(t.Context())
	require.Len(t, first.PullRequests, 1)
	assert.Equal(t, dashboard.CIPending, first.PullRequests[0].CI)

	second := client.Fetch(t.Context())
	require.Len(t, second.PullRequests, 1)
	assert.Equal(t, dashboard.CIPending, second.PullRequests[0].CI, "still blocked, still unverified")
}

func TestFetch_UnreadableFallback_FlipsWhenGitHubStopsBlocking(t *testing.T) {
	t.Parallel()

	p := &partialRequiredServer{pages: [][]string{{"check"}}}
	p.protectionFails.Store(true)
	srv := p.start(t)
	client := github.NewClient("test-token", "", srv.URL)
	client.Fetch(t.Context())

	p.mergeState = "CLEAN"
	second := client.Fetch(t.Context())

	require.Len(t, second.PullRequests, 1)
	assert.Equal(t, dashboard.CISuccess, second.PullRequests[0].CI)
}

// A branch whose protection and rulesets could be read, and require nothing,
// has no required check to wait for: BLOCKED comes from somewhere else.
func TestFetch_ReadableAndNothingRequired_StaysPassed(t *testing.T) {
	t.Parallel()

	p := &partialRequiredServer{protection: []string{}, rulesets: []string{}, pages: [][]string{{"check"}}}
	p.protectionMissing.Store(true)
	srv := p.start(t)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CISuccess, result.PullRequests[0].CI)
}

// Required contexts that were read, but a check-run lookup that failed (rate
// limit, 5xx): the evidence is missing, not the permission, so the rollup stands.
func TestFetch_ReadableRequiredButCheckRunLookupFails_KeepsTheRollup(t *testing.T) {
	t.Parallel()

	p := &partialRequiredServer{protection: []string{"check"}, pages: [][]string{{"check"}}}
	p.checkRunsFail.Store(true)
	srv := p.start(t)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CISuccess, result.PullRequests[0].CI)
}

// A required set that can be read in full and has reported wins over the
// fallback: GitHub blocking for another reason isn't a missing check.
func TestFetch_ReadableRequiredChecksAllReported_BeatsTheFallback(t *testing.T) {
	t.Parallel()

	p := &partialRequiredServer{protection: []string{"check"}, pages: [][]string{{"check"}}}
	srv := p.start(t)

	result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CISuccess, result.PullRequests[0].CI)
}
