package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// timedIssue serves alrayyes/a#5 with events on its timeline and times as its
// tracked time endpoint, and counts the reads of the latter.
func timedIssue(t *testing.T, events []any, times http.HandlerFunc) (*httptest.Server, *atomic.Int32) {
	t.Helper()
	var asked atomic.Int32
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "body": "Body.", "state": "open"})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5/reactions", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []any{}) })
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5/comments", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []any{}) })
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5/timeline", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") == "1" {
			writeJSON(t, w, events)

			return
		}
		writeJSON(t, w, []any{})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5/times", func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		times(w, r)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return srv, &asked
}

func timeEvent(kind string) map[string]any { return map[string]any{"type": kind} }

// pagedTimes serves entries of 60 seconds each, size to a page, saying how many
// there are in all.
func pagedTimes(t *testing.T, total, size int) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, r *http.Request) {
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		entries := []any{}
		for i := (page - 1) * size; i < min(page*size, total); i++ {
			entries = append(entries, map[string]any{"id": i + 1, "time": 60})
		}
		w.Header().Set("X-Total-Count", strconv.Itoa(total))
		writeJSON(t, w, entries)
	}
}

func TestGetIssueDetails_AddsUpTheTimeSpent(t *testing.T) {
	t.Parallel()

	for _, kind := range []string{"add_time_manual", "stop_tracking", "delete_time_manual"} {
		t.Run(kind, func(t *testing.T) {
			t.Parallel()

			// Forgejo can be set to give shorter pages than asked for.
			srv, asked := timedIssue(t, []any{timeEvent(kind)}, pagedTimes(t, 3, 2))

			got, err := forgejo.NewClient(srv.URL, "test-token").GetIssueDetails(t.Context(), "alrayyes", "a", 5)

			require.NoError(t, err)
			assert.EqualValues(t, 180, got.TimeSpentSeconds)
			assert.EqualValues(t, 2, asked.Load(), "no read past the last entry")
		})
	}
}

// The timeline is read anyway, and names every time logged, so an issue with
// none costs no request.
func TestGetIssueDetails_AsksForNoTimesWhereTheTimelineHasNone(t *testing.T) {
	t.Parallel()

	srv, asked := timedIssue(t, []any{timeEvent("start_tracking"), timeEvent("cancel_tracking"), timeEvent("label")}, pagedTimes(t, 1, 50))

	got, err := forgejo.NewClient(srv.URL, "test-token").GetIssueDetails(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Zero(t, got.TimeSpentSeconds)
	assert.Zero(t, asked.Load())
}

// A thread longer than the timeline read could have logged time further on.
func TestGetIssueDetails_AsksForTimesWhereTheTimelineWasCutShort(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5/times", pagedTimes(t, 2, 50))
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5/timeline", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []any{timeEvent("label")})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "body": "Body.", "state": "open"})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5/reactions", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []any{}) })
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5/comments", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []any{}) })
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	got, err := forgejo.NewClient(srv.URL, "test-token").GetIssueDetails(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.EqualValues(t, 120, got.TimeSpentSeconds)
}

// Forgejo takes a negative entry to correct the time, so a total can come to
// nothing or less, which is no time spent.
func TestGetIssueDetails_LeavesOutATotalOfZeroOrLess(t *testing.T) {
	t.Parallel()

	cases := map[string][]int{"below zero": {60, -120}, "zero": {60, -60}}
	for name, seconds := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			srv, _ := timedIssue(t, []any{timeEvent("add_time_manual")}, func(w http.ResponseWriter, _ *http.Request) {
				entries := []any{}
				for i, s := range seconds {
					entries = append(entries, map[string]any{"id": i + 1, "time": s})
				}
				w.Header().Set("X-Total-Count", strconv.Itoa(len(entries)))
				writeJSON(t, w, entries)
			})

			got, err := forgejo.NewClient(srv.URL, "test-token").GetIssueDetails(t.Context(), "alrayyes", "a", 5)

			require.NoError(t, err)
			assert.Zero(t, got.TimeSpentSeconds)
		})
	}
}

// Time spent is an issue's, so a number that is a pull request asks for none,
// even where its timeline shows time logged.
func TestGetIssueDetails_AsksForNoTimesForAPullRequest(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	var asked atomic.Int32
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "body": "Body.", "state": "open", "pull_request": map[string]any{"merged": false}})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5/reactions", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []any{}) })
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5/comments", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []any{}) })
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/5/reviews", func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, []any{}) })
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5/timeline", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") == "1" {
			writeJSON(t, w, []any{timeEvent("add_time_manual")})

			return
		}
		writeJSON(t, w, []any{})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues/5/times", func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		pagedTimes(t, 1, 50)(w, r)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	got, err := forgejo.NewClient(srv.URL, "test-token").GetIssueDetails(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	require.NotNil(t, got.PullRequest)
	assert.Zero(t, got.TimeSpentSeconds)
	assert.Zero(t, asked.Load())
}

// A total that is only part of the time would be wrong, and so would failing
// the whole dialog over it.
func TestGetIssueDetails_LeavesTheTimeOutWhereItCannotBeRead(t *testing.T) {
	t.Parallel()

	cases := map[string]http.HandlerFunc{
		// What Forgejo answers for a repository with time tracking off.
		"tracking off": func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNotFound) },
		"forge error":  func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusInternalServerError) },
		"unreadable":   func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("{")) },
		"too many":     pagedTimes(t, 501, 50),
		"later page fails": func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Query().Get("page") != "1" {
				w.WriteHeader(http.StatusInternalServerError)

				return
			}
			pagedTimes(t, 3, 2)(w, r)
		},
	}
	for name, times := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			srv, _ := timedIssue(t, []any{timeEvent("add_time_manual")}, times)

			got, err := forgejo.NewClient(srv.URL, "test-token").GetIssueDetails(t.Context(), "alrayyes", "a", 5)

			require.NoError(t, err)
			assert.Zero(t, got.TimeSpentSeconds)
			assert.Equal(t, "Body.", got.Description.Text)
		})
	}
}
