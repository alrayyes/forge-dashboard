package api_test

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Every 500 and every recovered panic reaches the log with its cause and the
// repository it was about (#8174). These run the same stack the server does:
// the access log outside, the recovery in the middle, the route pattern in.

const detailsRoute = "GET /api/v1/pull-requests/details"

func loggedStack(t *testing.T, handler http.HandlerFunc, target string) (*httptest.ResponseRecorder, string) {
	t.Helper()
	logs := withCapturedLogs(t, slog.LevelDebug)
	mux := http.NewServeMux()
	mux.HandleFunc(detailsRoute, handler)
	h := api.AccessLogMiddleware(nil, nil, nil, api.RecoverPanics(errorPageFixture(), api.RoutePattern(mux)))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))

	return rec, logs.String()
}

func TestAccessLog_A500FromAHandler_LogsTheWrappedErrorAndTheSubject(t *testing.T) {
	cause := fmt.Errorf("load details: %w", fmt.Errorf("query pull_requests: %w", errors.New("disk I/O error")))

	rec, logged := loggedStack(t, func(w http.ResponseWriter, r *http.Request) {
		api.ServerError(w, r, cause, "could not load details")
	}, "/api/v1/pull-requests/details?forge=github&fullName=acme/widgets&number=7")

	require.Equal(t, http.StatusInternalServerError, rec.Code)
	assert.JSONEq(t, `{"error":"could not load details"}`, rec.Body.String(), "the visitor still sees only the message")
	assert.Contains(t, logged, "level=ERROR")
	assert.Contains(t, logged, "load details: query pull_requests: disk I/O error")
	assert.Contains(t, logged, "repo=acme/widgets")
	assert.Contains(t, logged, "forge=github")
	assert.Contains(t, logged, "number=7")
	assert.Contains(t, logged, `route="GET /api/v1/pull-requests/details"`)
}

func TestAccessLog_AnAnswerThatIsNot5xx_CarriesNoError(t *testing.T) {
	_, logged := loggedStack(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}, "/api/v1/pull-requests/details?forge=github&fullName=acme/widgets&number=7")

	assert.NotContains(t, logged, "error=")
}

func TestAccessLog_ASecretInTheError_NeverReachesTheLog(t *testing.T) {
	cause := errors.New(`exchange code: Post "https://git.example/login/oauth/access_token?code=SECRETCODE&client_secret=SECRETCLIENT": ` +
		`401 Authorization: Bearer abcdefgh12345678 token ghp_abcdefghijklmnopqrstuvwxyz0123456789 refresh_token=SECRETREFRESH`)

	_, logged := loggedStack(t, func(w http.ResponseWriter, r *http.Request) {
		api.ServerError(w, r, cause, "could not sign in")
	}, "/api/v1/pull-requests/details?forge=github&fullName=acme/widgets&number=7")

	for _, secret := range []string{"SECRETCODE", "SECRETCLIENT", "abcdefgh12345678", "ghp_abcdefghijkl", "SECRETREFRESH"} {
		assert.NotContains(t, logged, secret)
	}
	assert.Contains(t, logged, "exchange code")
	assert.Contains(t, logged, "git.example/login/oauth/access_token")
}

func TestRecoverPanics_APanic_LogsTheStackTheRouteAndTheSubject(t *testing.T) {
	rec, logged := loggedStack(t, func(http.ResponseWriter, *http.Request) {
		panic(fmt.Errorf("render card: %w", errors.New("index out of range [3] with length 2")))
	}, "/api/v1/pull-requests/details?forge=forgejo&fullName=acme/widgets&number=9&code=SECRETCODE")

	require.Equal(t, http.StatusInternalServerError, rec.Code)
	assert.Contains(t, logged, "handler panicked")
	assert.Contains(t, logged, "render card: index out of range [3] with length 2")
	assert.Contains(t, logged, "goroutine", "the stack is in the line")
	assert.Contains(t, logged, "loggedStack", "and names the handler's own frames")
	assert.Contains(t, logged, "repo=acme/widgets")
	assert.Contains(t, logged, "number=9")
	assert.NotContains(t, logged, "SECRETCODE", "a query string never reaches the log")
}

func TestRecoverPanics_APanic_IsOnTheAccessLogLineToo(t *testing.T) {
	_, logged := loggedStack(t, func(http.ResponseWriter, *http.Request) { panic("kaboom") }, "/api/v1/pull-requests/details")

	assert.Contains(t, logged, "msg=\"http request\"")
	assert.Contains(t, logged, "status=500")
	assert.Contains(t, logged, "panic: kaboom")
}

func TestMaskLogText_KeepsTheContextAroundWhatItMasks(t *testing.T) {
	t.Parallel()

	got := api.MaskLogText("forgejo GET https://u:pw@git.example/api/v1/repos/a/b/pulls/3?token=xyz: status 502")

	assert.Equal(t, "forgejo GET https://git.example/api/v1/repos/a/b/pulls/3?[masked]: status 502", got)
}
