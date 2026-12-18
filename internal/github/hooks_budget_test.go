package github_test

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The hooks endpoints spend a budget of their own. Spending it mustn't stop
// calls on the core one.
func TestClient_ASpentHooksBudgetStillSendsCoreCalls(t *testing.T) {
	t.Parallel()
	var core atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/hooks") {
			core.Add(1)
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{}`))

			return
		}
		w.Header().Set("X-RateLimit-Limit", "500")
		w.Header().Set("X-RateLimit-Remaining", "0")
		w.Header().Set("X-RateLimit-Reset", strconv.FormatInt(time.Now().Add(time.Hour).Unix(), 10))
		w.Header().Set("X-RateLimit-Resource", "webhook_deliveries")
		_, _ = w.Write([]byte(`[]`))
	}))
	t.Cleanup(srv.Close)
	client := github.NewClient("test-token", "", srv.URL)
	client.SetWebhookPath("/hook")

	_, _ = client.HasWebhook(t.Context(), "alrayyes", "a")
	_ = client.CommentPullRequest(t.Context(), "alrayyes", "a", 1, "hello")

	assert.Equal(t, int32(1), core.Load())
}

func TestNewBearerClient_ReadsHooks(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`[]`))
	}))
	t.Cleanup(srv.Close)
	client := github.NewBearerClient(func() (string, error) { return "user-token", nil }, "alrayyes", srv.URL)
	client.SetWebhookPath("/hook")

	has, err := client.HasWebhook(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.False(t, has)
}

func TestClient_ASpentCoreBudgetIsStillHonoured(t *testing.T) {
	t.Parallel()
	var sent atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		sent.Add(1)
		w.Header().Set("X-RateLimit-Limit", "5000")
		w.Header().Set("X-RateLimit-Remaining", "0")
		w.Header().Set("X-RateLimit-Reset", strconv.FormatInt(time.Now().Add(time.Hour).Unix(), 10))
		w.Header().Set("X-RateLimit-Resource", "core")
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{}`))
	}))
	t.Cleanup(srv.Close)
	client := github.NewClient("test-token", "", srv.URL)

	_ = client.CommentPullRequest(t.Context(), "alrayyes", "a", 1, "hello")
	err := client.CommentPullRequest(t.Context(), "alrayyes", "a", 1, "again")

	require.Error(t, err)
	assert.Equal(t, int32(1), sent.Load())
}
