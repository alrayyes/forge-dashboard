package github_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// secretAlert is one alert as a server that ignored hide_secret would send it.
func secretAlert(validity string) map[string]any {
	return map[string]any{ //nolint:gosec // a made-up value the reader must drop
		"number": 7, "state": "open", "created_at": "2026-12-20T14:12:00Z",
		"html_url":    "https://github.com/alrayyes/a/security/secret-scanning/1",
		"secret_type": "github_personal_access_token", "secret_type_display_name": "GitHub Personal Access Token",
		"validity": validity, "secret": "ghp_must_never_leave_the_reply",
	}
}

// secretRequests records each request made for alerts.
type secretRequests struct {
	mu   sync.Mutex
	seen []*http.Request
}

func (s *secretRequests) add(r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.seen = append(s.seen, r.Clone(r.Context()))
}

func (s *secretRequests) all() []*http.Request {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.seen
}

func secretClient(t *testing.T, handler http.HandlerFunc) *github.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/secret-scanning/alerts", handler)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", srv.URL)
}

func TestReadSecretAlerts_AsksForNoSecretAndKeepsNone(t *testing.T) {
	t.Parallel()

	var requests secretRequests
	client := secretClient(t, func(w http.ResponseWriter, r *http.Request) {
		requests.add(r)
		w.Header().Set("ETag", `"one"`)
		writeJSON(t, w, []map[string]any{secretAlert("active")})
	})

	got, err := client.ReadSecretAlerts(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Equal(t, []dashboard.SecretAlert{{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a", Number: 7, SecretType: "GitHub Personal Access Token",
		Validity: dashboard.SecretActive, CreatedAt: time.Date(2026, 12, 20, 14, 12, 0, 0, time.UTC),
		URL: "https://github.com/alrayyes/a/security/secret-scanning/1",
	}}, got)
	sent := requests.all()
	require.Len(t, sent, 1)
	assert.Equal(t, "/repos/alrayyes/a/secret-scanning/alerts", sent[0].URL.Path)
	assert.Equal(t, "true", sent[0].URL.Query().Get("hide_secret"))
	assert.Equal(t, "open", sent[0].URL.Query().Get("state"))
	encoded, err := json.Marshal(got)
	require.NoError(t, err)
	assert.NotContains(t, string(encoded), "must_never_leave")
}

func TestReadSecretAlerts_IsReusedUntilADeliveryAndNeverRevalidated(t *testing.T) {
	t.Parallel()

	var requests secretRequests
	client := secretClient(t, func(w http.ResponseWriter, r *http.Request) {
		requests.add(r)
		w.Header().Set("ETag", `"one"`)
		writeJSON(t, w, []map[string]any{secretAlert("unknown")})
	})
	read := func() {
		_, err := client.ReadSecretAlerts(t.Context(), "alrayyes", "a")
		require.NoError(t, err)
	}

	read()
	read()
	require.Len(t, requests.all(), 1)
	client.Forget(dashboard.Fact{Kind: dashboard.FactSecretAlert, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"})
	read()

	sent := requests.all()
	require.Len(t, sent, 2)
	assert.Empty(t, sent[1].Header.Get("If-None-Match"), "the body must never be in the ETag cache")
}

func TestReadSecretAlerts_AnAnswerADeliveryOvertookIsAskedAgain(t *testing.T) {
	t.Parallel()

	var (
		requests secretRequests
		client   *github.Client
	)
	client = secretClient(t, func(w http.ResponseWriter, r *http.Request) {
		requests.add(r)
		if len(requests.all()) == 1 {
			client.Forget(dashboard.Fact{Kind: dashboard.FactSecretAlert, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/a"})
		}
		writeJSON(t, w, []map[string]any{})
	})

	for range 2 {
		_, err := client.ReadSecretAlerts(t.Context(), "alrayyes", "a")
		require.NoError(t, err)
	}

	assert.Len(t, requests.all(), 2)
}

func TestReadSecretAlerts_WhereItCannotBeReadThereAreNone(t *testing.T) {
	t.Parallel()

	for name, status := range map[string]int{
		"switched off or unavailable": http.StatusNotFound,
		"permission not accepted":     http.StatusForbidden,
		"no credential":               http.StatusUnauthorized,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			var requests secretRequests
			client := secretClient(t, func(w http.ResponseWriter, r *http.Request) {
				requests.add(r)
				w.WriteHeader(status)
				writeJSON(t, w, map[string]any{"message": "no"})
			})

			for range 2 {
				got, err := client.ReadSecretAlerts(t.Context(), "alrayyes", "a")
				require.ErrorIs(t, err, dashboard.ErrReadRefused)
				assert.Empty(t, got)
			}
			assert.Len(t, requests.all(), 1)
		})
	}
}

func TestReadSecretAlerts_ACancelledReadIsNotRemembered(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithCancel(t.Context())
	var requests secretRequests
	client := secretClient(t, func(w http.ResponseWriter, r *http.Request) {
		requests.add(r)
		if len(requests.all()) == 1 {
			cancel()
			<-r.Context().Done()

			return
		}
		writeJSON(t, w, []map[string]any{secretAlert("active")})
	})

	_, err := client.ReadSecretAlerts(ctx, "alrayyes", "a")
	require.Error(t, err)
	got, err := client.ReadSecretAlerts(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Len(t, got, 1)
}

func TestReadSecretAlerts_AFailedReadKeepsTheLastAnswer(t *testing.T) {
	t.Parallel()

	var mu sync.Mutex
	failing := false
	client := secretClient(t, func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if failing {
			w.WriteHeader(http.StatusBadGateway)

			return
		}
		writeJSON(t, w, []map[string]any{secretAlert("inactive")})
	})
	_, err := client.ReadSecretAlerts(t.Context(), "alrayyes", "a")
	require.NoError(t, err)
	mu.Lock()
	failing = true
	mu.Unlock()
	client.ExpireCached()

	got, err := client.ReadSecretAlerts(t.Context(), "alrayyes", "a")

	require.Error(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, dashboard.SecretInactive, got[0].Validity)
}
