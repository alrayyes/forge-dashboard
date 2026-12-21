package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Forgejo dates a due date in the server's own timezone: late on the 24th at
// -11:00 or early on it at +14:00 is still the 24th.
func TestListOpenIssues_CarriesTheDueDate(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{
			{"number": 1, "due_date": "2026-12-24T23:59:59-11:00"},
			{"number": 2, "due_date": "2026-12-24T00:00:00+14:00"},
			{"number": 3, "due_date": nil},
		})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	issues, err := forgejo.NewClient(srv.URL, "test-token").ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, issues, 3)
	due := "2026-12-24"
	assert.Equal(t, &due, issues[0].DueOn)
	assert.Equal(t, &due, issues[1].DueOn)
	assert.Nil(t, issues[2].DueOn)
}

// Forgejo's dependencies are not read yet, so its rows show no blocked-by chip.
func TestListOpenIssues_CarriesNoBlockers(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"number": 1}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	issues, err := forgejo.NewClient(srv.URL, "test-token").ListOpenIssues(t.Context(), "alrayyes", "a", "alrayyes/a")

	require.NoError(t, err)
	require.Len(t, issues, 1)
	assert.Nil(t, issues[0].BlockedBy)
}

func TestGetMilestoneIssues_CarriesTheDueDate(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/milestones/42", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"id": 42, "title": "v2.0", "state": "open"})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/issues", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-Total-Count", "1")
		writeJSON(t, w, []map[string]any{{"number": 3, "state": "open", "due_date": "2026-12-24T23:59:59Z"}})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	read, err := forgejo.NewClient(srv.URL, "test-token").
		GetMilestoneIssues(t.Context(), "alrayyes", "a", 42, dashboard.MilestoneIssuesOpen, "", 30)

	require.NoError(t, err)
	require.Len(t, read.Items, 1)
	due := "2026-12-24"
	assert.Equal(t, &due, read.Items[0].DueOn)
}
