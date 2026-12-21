package forgejo_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A hook made before the counts has every event but fork, and gets it on the
// next upgrade pass.
func TestUpgradeWebhook_HookLacksOnlyFork_AddsIt(t *testing.T) {
	t.Parallel()

	events := []string{
		"pull_request", "issues", "issue_comment", "pull_request_comment",
		"pull_request_review_comment", "pull_request_review_approved",
		"pull_request_review_rejected", "push", "delete",
		"action_run_failure", "action_run_success", "release", "package",
	}
	var patches int
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"id": 7, "type": "forgejo", "events": events, "config": map[string]string{"url": hookTarget}, "active": true},
		})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/hooks/7", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPatch, r.Method)
		patches++
		var patch struct {
			Events []string `json:"events"`
		}
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&patch))
		events = patch.Events
		w.WriteHeader(http.StatusOK)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	updated, err := forgejo.NewClient(srv.URL, "test-token").UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.NoError(t, err)
	assert.True(t, updated)
	assert.Equal(t, 1, patches)
	assert.Contains(t, events, "fork")
}

// A hook made before the package pills has every event but package, and gets it
// on the next upgrade pass.
func TestUpgradeWebhook_HookLacksOnlyPackage_AddsIt(t *testing.T) {
	t.Parallel()

	events := []string{
		"pull_request", "issues", "issue_comment", "pull_request_comment",
		"pull_request_review_comment", "pull_request_review_approved",
		"pull_request_review_rejected", "push", "delete",
		"action_run_failure", "action_run_success", "release", "fork",
	}
	var patches int
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/hooks", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") != "1" {
			writeJSON(t, w, []map[string]any{})

			return
		}
		writeJSON(t, w, []map[string]any{
			{"id": 7, "type": "forgejo", "events": events, "config": map[string]string{"url": hookTarget}, "active": true},
		})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/hooks/7", func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPatch, r.Method)
		patches++
		var patch struct {
			Events []string `json:"events"`
		}
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&patch))
		events = patch.Events
		w.WriteHeader(http.StatusOK)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	updated, err := forgejo.NewClient(srv.URL, "test-token").UpgradeWebhook(t.Context(), "alrayyes", "a", hookTarget, "sekret")

	require.NoError(t, err)
	assert.True(t, updated)
	assert.Equal(t, 1, patches)
	assert.Contains(t, events, "package")
}
