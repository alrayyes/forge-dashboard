package github_test

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// pagedRuns serves commit cafef00d's check runs a page at a time, linking each
// page to the next, and counts the reads.
type pagedRuns struct {
	pages [][]map[string]any
	// laterPageStatus, when set, is what every page after the first answers.
	laterPageStatus int
	// selfLink makes the first three reads name the page just read as the next
	// one. Past those the stub ends the list, so a read with no guard finishes
	// without an error and fails the assertions at once, where a stub that
	// never ends would hang the test until its timeout.
	selfLink bool
	// etag serves every page with an ETag, and answers a revalidation with a
	// bare 304, as GitHub does.
	etag bool

	reads atomic.Int32
}

func passingRuns(n int) []map[string]any {
	runs := make([]map[string]any, 0, n)
	for i := range n {
		runs = append(runs, restRun("job-"+strconv.Itoa(i), "completed", "success"))
	}

	return runs
}

func (p *pagedRuns) serve(t *testing.T) *httptest.Server {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("/users/alrayyes/repos", func(w http.ResponseWriter, r *http.Request) {
		if page := r.URL.Query().Get("page"); page != "" && page != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{{"full_name": "alrayyes/a", "name": "a", "owner": map[string]string{"login": "alrayyes"}}})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"number": 5, "head": map[string]string{"sha": "cafef00d"}}})
	})
	mux.HandleFunc("/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{})
	})
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", p.checkRuns(t))
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", noStatuses(t))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
}

// checkRuns serves the page the request names, in the way the fields ask.
func (p *pagedRuns) checkRuns(t *testing.T) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, r *http.Request) {
		p.reads.Add(1)
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		page = max(page, 1)
		if p.laterPageStatus != 0 && page > 1 {
			w.WriteHeader(p.laterPageStatus)

			return
		}
		if p.etag {
			if r.Header.Get("If-None-Match") == `"v1"` {
				w.WriteHeader(http.StatusNotModified)

				return
			}
			w.Header().Set("ETag", `"v1"`)
		}
		if p.selfLink && p.reads.Load() <= 3 {
			w.Header().Set("Link", "<http://"+r.Host+r.URL.Path+"?page="+strconv.Itoa(page)+`>; rel="next"`)
		} else if !p.selfLink && page < len(p.pages) {
			w.Header().Set("Link", "<http://"+r.Host+r.URL.Path+"?page="+strconv.Itoa(page+1)+`>; rel="next"`)
		}
		writeJSON(t, w, map[string]any{"total_count": 0, "check_runs": p.pages[page-1]})
	}
}

func TestFetch_AFailedRunOnTheSecondPageOfCheckRunsFailsTheRowWithoutAToken(t *testing.T) {
	t.Parallel()

	forge := &pagedRuns{pages: [][]map[string]any{passingRuns(100), {restRun("late", "completed", "failure")}}}

	result := github.NewClient("", "alrayyes", forge.serve(t).URL).Fetch(t.Context())

	require.Len(t, result.PullRequests, 1)
	assert.Equal(t, dashboard.CIFailure, result.PullRequests[0].CI)
}

func TestListChecks_ListsTheRunsOfEveryPage(t *testing.T) {
	t.Parallel()

	forge := &pagedRuns{pages: [][]map[string]any{passingRuns(100), {restRun("late", "completed", "failure")}}}

	checks, err := github.NewClient("test-token", "", forge.serve(t).URL).ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.Len(t, checks, 101)
	assert.Equal(t, "late failure", namesAndStates(checks)[100])
}

func TestListChecks_ACommitOfOnePageOfRunsIsReadOnce(t *testing.T) {
	t.Parallel()

	forge := &pagedRuns{pages: [][]map[string]any{passingRuns(100)}}

	_, err := github.NewClient("test-token", "", forge.serve(t).URL).ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.EqualValues(t, 1, forge.reads.Load())
}

// A page that can't be read must not turn a failure already seen into "none".
func TestFetch_ALaterPageThatFailsKeepsAFailureFromAnEarlierPage(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		first []map[string]any
		want  dashboard.CIStatus
	}{
		"a failure on the first page": {append(passingRuns(99), restRun("early", "completed", "failure")), dashboard.CIFailure},
		"nothing failed so far":       {passingRuns(100), dashboard.CINone},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			forge := &pagedRuns{
				pages:           [][]map[string]any{tc.first, {restRun("late", "completed", "success")}},
				laterPageStatus: http.StatusInternalServerError,
			}

			result := github.NewClient("", "alrayyes", forge.serve(t).URL).Fetch(t.Context())

			require.Len(t, result.PullRequests, 1)
			assert.Equal(t, tc.want, result.PullRequests[0].CI)
		})
	}
}

// A partial list looks complete, so the list fails instead.
func TestListChecks_ALaterPageThatFailsFailsTheList(t *testing.T) {
	t.Parallel()

	forge := &pagedRuns{
		pages:           [][]map[string]any{passingRuns(100), {restRun("late", "completed", "success")}},
		laterPageStatus: http.StatusInternalServerError,
	}

	_, err := github.NewClient("test-token", "", forge.serve(t).URL).ListChecks(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
}

// A list that never reached its last page looks complete, so it fails.
func TestListChecks_AStuckNextPage_FailsInsteadOfLooping(t *testing.T) {
	t.Parallel()

	forge := &pagedRuns{pages: [][]map[string]any{passingRuns(100)}, selfLink: true}

	_, err := github.NewClient("test-token", "", forge.serve(t).URL).ListChecks(t.Context(), "alrayyes", "a", 5)

	require.Error(t, err)
	assert.LessOrEqual(t, forge.reads.Load(), int32(3))
}

// A 304 carries no Link header. The cached page's own is what says there is a
// next page.
func TestListChecks_PagesRevalidatedAs304StillLinkToTheNext(t *testing.T) {
	t.Parallel()

	forge := &pagedRuns{pages: [][]map[string]any{passingRuns(100), {restRun("late", "completed", "failure")}}, etag: true}
	client := github.NewClient("test-token", "", forge.serve(t).URL)

	_, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)
	require.NoError(t, err)
	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Len(t, checks, 101)
}
