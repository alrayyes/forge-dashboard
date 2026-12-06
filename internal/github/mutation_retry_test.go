package github_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// mutationServer answers the lookup a mutation needs and hands the mutation
// itself to reply, counting how often it arrives.
func mutationServer(t *testing.T, mutation string, reply func(http.ResponseWriter)) (string, *atomic.Int32) {
	t.Helper()

	var sent atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body := readGraphQLRequest(t, r)
		if strings.Contains(body.Query, mutation) {
			sent.Add(1)
			reply(w)

			return
		}
		writeJSON(t, w, map[string]any{"data": map[string]any{"repository": map[string]any{
			"mergeCommitAllowed": true,
			"pullRequest":        map[string]any{"id": "PR_kwABC"},
		}}})
	}))
	t.Cleanup(srv.Close)

	return srv.URL, &sent
}

func cutOff(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Length", "1000")
	_, _ = w.Write([]byte(`{"data":`))
}

func gatewayError(status int) func(http.ResponseWriter) {
	return func(w http.ResponseWriter) { w.WriteHeader(status) }
}

// A mutation may have been applied before its reply was lost, so it is sent
// once: a second send would answer "already enabled" for an action that worked.
func TestAutoMergeMutations_AFailedReplyIsNotSentAgain(t *testing.T) {
	t.Parallel()

	replies := map[string]func(http.ResponseWriter){
		"cut off":             cutOff,
		"bad gateway":         gatewayError(http.StatusBadGateway),
		"service unavailable": gatewayError(http.StatusServiceUnavailable),
		"gateway timeout":     gatewayError(http.StatusGatewayTimeout),
	}
	mutations := map[string]func(*testing.T, *github.Client) error{
		"enablePullRequestAutoMerge": func(t *testing.T, c *github.Client) error {
			t.Helper()

			return c.EnableAutoMerge(t.Context(), "alrayyes", "a", 5)
		},
		"disablePullRequestAutoMerge": func(t *testing.T, c *github.Client) error {
			t.Helper()

			return c.DisableAutoMerge(t.Context(), "alrayyes", "a", 5)
		},
	}
	for replyName, reply := range replies {
		for mutation, run := range mutations {
			t.Run(mutation+"/"+replyName, func(t *testing.T) {
				t.Parallel()

				url, sent := mutationServer(t, mutation, reply)

				require.Error(t, run(t, github.NewClient("token", "", url)))
				assert.EqualValues(t, 1, sent.Load())
			})
		}
	}
}
