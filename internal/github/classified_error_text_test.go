package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// assertMappedHealthError checks the field holds the mapped wording for the
// kind and none of the request or reply text (#5611).
func assertMappedHealthError(t *testing.T, result dashboard.Result, kind dashboard.ForgeErrorKind, leaks ...string) {
	t.Helper()

	require.False(t, result.Health.Reachable)
	require.Equal(t, kind, result.Health.ErrorKind)
	assert.Equal(t, dashboard.HumanizeForgeError(kind), result.Health.Error)
	for _, leak := range append(leaks, "alrayyes", "127.0.0.1", "/graphql", "/users/") {
		assert.NotContains(t, result.Health.Error, leak)
	}
}

func TestFetch_ClassifiedFailureServesMappedWordingNotReplyText(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		status  int
		headers map[string]string
		message string
		kind    dashboard.ForgeErrorKind
	}{
		"unauthorized": {http.StatusUnauthorized, nil, "Bad credentials for alrayyes", dashboard.ForgeErrorUnauthorized},
		"forbidden":    {http.StatusForbidden, nil, "Repository access blocked for alrayyes", dashboard.ForgeErrorUnauthorized},
		"not found":    {http.StatusNotFound, nil, "Could not find alrayyes", dashboard.ForgeErrorNotFound},
		"rate limited": {http.StatusTooManyRequests, map[string]string{"Retry-After": "42"}, "Slow down alrayyes", dashboard.ForgeErrorRateLimited},
		"rate limited by remaining": {
			http.StatusForbidden, map[string]string{"X-RateLimit-Remaining": "0"}, "Limit hit for alrayyes", dashboard.ForgeErrorRateLimited,
		},
		"conflict": {http.StatusConflict, nil, "Conflict for alrayyes", dashboard.ForgeErrorConflict},
		"unknown":  {http.StatusBadRequest, nil, "Invalid request for alrayyes", dashboard.ForgeErrorUnknown},
	}
	paths := map[string]func(url string) *github.Client{
		"graphql": func(url string) *github.Client { return github.NewClient("test-token", "", url) },
		"rest":    func(url string) *github.Client { return github.NewClient("", "alrayyes", url) },
	}

	for name, tt := range tests {
		for pathName, newClient := range paths {
			t.Run(name+"/"+pathName, func(t *testing.T) {
				t.Parallel()

				handler := func(w http.ResponseWriter, _ *http.Request) {
					for k, v := range tt.headers {
						w.Header().Set(k, v)
					}
					w.WriteHeader(tt.status)
					writeJSON(t, w, map[string]string{"message": tt.message})
				}
				mux := http.NewServeMux()
				mux.HandleFunc("/graphql", handler)
				mux.HandleFunc("/users/alrayyes/repos", handler)
				srv := httptest.NewServer(mux)
				defer srv.Close()

				result := newClient(srv.URL).Fetch(t.Context())

				assertMappedHealthError(t, result, tt.kind, tt.message, srv.URL)
			})
		}
	}
}

func TestFetch_QueryLevelFailureServesMappedWordingNotReplyText(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		errType string
		kind    dashboard.ForgeErrorKind
	}{
		"unauthorized": {"FORBIDDEN", dashboard.ForgeErrorUnauthorized},
		"not found":    {"NOT_FOUND", dashboard.ForgeErrorNotFound},
		"rate limited": {"RATE_LIMITED", dashboard.ForgeErrorRateLimited},
		"unknown":      {"SOMETHING_ELSE", dashboard.ForgeErrorUnknown},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			mux := http.NewServeMux()
			mux.HandleFunc("/graphql", func(w http.ResponseWriter, _ *http.Request) {
				writeJSON(t, w, map[string]any{"errors": []map[string]any{{
					"type": tt.errType, "message": "Denied for alrayyes", "extensions": map[string]string{"type": tt.errType},
				}}})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			result := github.NewClient("test-token", "", srv.URL).Fetch(t.Context())

			assertMappedHealthError(t, result, tt.kind, "Denied", srv.URL)
		})
	}
}

func TestFetch_TransportFailureServesMappedWordingNotAddress(t *testing.T) {
	t.Parallel()

	// Port 1 needs root to bind, so the connection is refused (#1897).
	tests := map[string]*github.Client{
		"graphql": github.NewClient("test-token", "", "http://127.0.0.1:1"),
		"rest":    github.NewClient("", "alrayyes", "http://127.0.0.1:1"),
	}
	for name, client := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			assertMappedHealthError(t, client.Fetch(t.Context()), dashboard.ForgeErrorUnreachable, "http://", "refused")
		})
	}
}
