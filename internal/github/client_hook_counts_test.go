package github_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A hook made before the counts lacks star or fork, and one made before the
// package pills lacks package. Any one alone is enough for the next upgrade
// pass to add it.
func TestUpgradeWebhook_HookLacksOnlyACountEvent_AddsIt(t *testing.T) {
	t.Parallel()

	for _, lacking := range []string{"star", "fork", "package", "deployment_status"} {
		t.Run(lacking, func(t *testing.T) {
			t.Parallel()
			have := slices.DeleteFunc([]string{
				"pull_request", "issues", "issue_comment", "milestone",
				"pull_request_review", "pull_request_review_comment",
				"pull_request_review_thread",
				"status", "check_run",
				"push", "release", "repository", "dependabot_alert", "branch_protection_rule", "repository_ruleset", "workflow_run",
				"star", "fork", "sub_issues", "issue_dependencies", "deploy_key", "member", "package", "deployment_status",
			}, func(e string) bool { return e == lacking })
			var patched []string
			mux := http.NewServeMux()
			mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, []map[string]any{
					{"id": 7, "events": have, "config": map[string]any{"url": "https://dashboard.example/api/webhooks/github/tok123"}, "active": true},
				})
			})
			mux.HandleFunc("/repos/alrayyes/a/hooks/7", func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, http.MethodPatch, r.Method)
				var patch struct {
					Events []string `json:"events"`
				}
				assert.NoError(t, json.NewDecoder(r.Body).Decode(&patch))
				patched = patch.Events
				writeJSON(t, w, map[string]any{"id": 7, "active": true, "events": patch.Events})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			updated, err := github.NewClient("test-token", srv.URL).UpgradeWebhook(t.Context(), "alrayyes", "a", "https://dashboard.example/api/webhooks/github/tok123", "sekret")

			require.NoError(t, err)
			assert.True(t, updated)
			assert.Contains(t, patched, lacking)
		})
	}
}
