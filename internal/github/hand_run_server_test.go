package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
)

// handRunServer lists runs as the runs of nightly.yml started by hand.
func handRunServer(t *testing.T, runs ...map[string]any) *github.Client {
	t.Helper()

	mux := http.NewServeMux()
	mux.HandleFunc("GET /repos/alrayyes/a/actions/workflows/nightly.yml/runs", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "workflow_dispatch", r.URL.Query().Get("event"))
		assert.Equal(t, "1", r.URL.Query().Get("per_page"))
		assert.Equal(t, "main", r.URL.Query().Get("branch"))
		writeJSON(t, w, map[string]any{"total_count": len(runs), "workflow_runs": runs})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", srv.URL)
}
