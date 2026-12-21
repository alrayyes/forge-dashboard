package api_test

import (
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/alrayyes/forge-dashboard/internal/api"
)

// A webhook's URL carries its per-connection token, so no log line may carry
// the URL as written (#8186).

const webhookSecretToken = "s3cr3tWebhookToken0123456789"

var webhookRoutes = []struct{ forge, pattern string }{
	{"github", "POST /api/webhooks/github/{webhookToken}"},
	{"forgejo", "POST /api/webhooks/forgejo/{webhookToken}"},
}

func TestAccessLog_AWebhookRoute_LogsThePathWithoutItsToken(t *testing.T) {
	for _, route := range webhookRoutes {
		t.Run(route.forge, func(t *testing.T) {
			logs := withCapturedLogs(t, slog.LevelDebug)
			srv := newTestServer(t)

			resp, err := testClient(t).Post(srv.URL+"/api/webhooks/"+route.forge+"/"+webhookSecretToken, "application/json", strings.NewReader("{}"))
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()
			require.Equal(t, http.StatusNotFound, resp.StatusCode, "an unknown token")

			logged := logs.String()
			assert.NotContains(t, logged, webhookSecretToken)
			assert.Contains(t, lineWith(t, logged, "http request"), "path=/api/webhooks/"+route.forge+"/{webhookToken}")
		})
	}
}

func TestAccessLog_AWebhookRoute_AnErrorLineNeverCarriesTheToken(t *testing.T) {
	for _, route := range webhookRoutes {
		for name, handler := range map[string]http.HandlerFunc{
			"a 500": func(w http.ResponseWriter, r *http.Request) {
				api.ServerError(w, r, fmt.Errorf("look up token: %w", http.ErrAbortHandler), "could not look up webhook token")
			},
			"a panic": func(http.ResponseWriter, *http.Request) { panic("kaboom") },
		} {
			t.Run(route.forge+" "+name, func(t *testing.T) {
				logs := withCapturedLogs(t, slog.LevelDebug)
				mux := http.NewServeMux()
				mux.HandleFunc(route.pattern, handler)
				h := api.AccessLogMiddleware(nil, nil, nil, api.RecoverPanics(errorPageFixture(), api.RoutePattern(mux)))
				rec := httptest.NewRecorder()
				h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/webhooks/"+route.forge+"/"+webhookSecretToken, nil))

				require.Equal(t, http.StatusInternalServerError, rec.Code)
				logged := logs.String()
				assert.NotContains(t, logged, webhookSecretToken)
				assert.Contains(t, lineWith(t, logged, "http request"), "path=/api/webhooks/"+route.forge+"/{webhookToken}")
				assert.Contains(t, lineWith(t, logged, "http request"), "route=\""+route.pattern+"\"")
				if name == "a panic" {
					assert.Contains(t, lineWith(t, logged, "handler panicked"), "path=/api/webhooks/"+route.forge+"/{webhookToken}")
				}
			})
		}
	}
}

func TestAccessLog_AWebhookPathNoRouteMatches_StillNeverCarriesTheToken(t *testing.T) {
	for _, route := range webhookRoutes {
		t.Run(route.forge, func(t *testing.T) {
			logs := withCapturedLogs(t, slog.LevelDebug)
			srv := newTestServer(t)

			resp, err := testClient(t).Get(srv.URL + "/api/webhooks/" + route.forge + "/" + webhookSecretToken + "/extra")
			require.NoError(t, err)
			defer func() { _ = resp.Body.Close() }()

			assert.NotContains(t, logs.String(), webhookSecretToken)
		})
	}
}

func TestAccessLog_ANonWebhookRoute_LogsItsPathAsWritten(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelDebug)
	srv := newTestServer(t)

	resp, err := testClient(t).Get(srv.URL + "/api/v1/auth/registration-status")
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	assert.Contains(t, lineWith(t, logs.String(), "http request"), "path=/api/v1/auth/registration-status")
}
