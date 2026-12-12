package github_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type checkFailures []dashboard.HookFailure

func (c *checkFailures) RecordHookFailure(_ context.Context, f dashboard.HookFailure) {
	*c = append(*c, f)
}

func TestFetch_WebhookCheckFailureReachesTheHookFailureRecorder(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"data": map[string]any{
				"viewer": map[string]any{
					"repositories": map[string]any{
						"pageInfo": map[string]any{"hasNextPage": false},
						"nodes":    []map[string]any{repoNodeWithOwnerName()},
					},
				},
			},
		})
	})
	mux.HandleFunc("/repos/alrayyes/a/hooks", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	client := github.NewClient("test-token", "", srv.URL)
	client.SetWebhookPath("/api/webhooks/github/tok123")
	got := &checkFailures{}
	agg := dashboard.NewAggregator([]dashboard.Source{client}, dashboard.WithHookFailureRecorder(got))

	agg.Refresh(t.Context())

	require.Len(t, *got, 1)
	f := (*got)[0]
	assert.Equal(t, dashboard.HookVerify, f.Operation)
	assert.Equal(t, dashboard.HookUnavailable, f.Outcome)
	assert.Equal(t, "alrayyes/a", f.Repo)
	assert.Equal(t, http.StatusBadGateway, f.UpstreamStatus)
}
