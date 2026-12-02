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
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, r *http.Request) {
		p.reads.Add(1)
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		page = max(page, 1)
		if page < len(p.pages) {
			w.Header().Set("Link", "<http://"+r.Host+r.URL.Path+"?page="+strconv.Itoa(page+1)+`>; rel="next"`)
		}
		writeJSON(t, w, map[string]any{"total_count": 0, "check_runs": p.pages[page-1]})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", noStatuses(t))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv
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
