package api_test

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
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

func TestMaskLogText_ATokenShapeWithNoLabelInFrontOfIt_IsMasked(t *testing.T) {
	t.Parallel()

	for name, secret := range map[string]string{ //nolint:gosec // fixtures: shapes the mask must catch, none is a credential
		"a classic token":      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
		"an OAuth token":       "gho_abcdefghijklmnopqrstuvwxyz0123456789",
		"a fine-grained token": "github_pat_11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz",
		"a GitLab token":       "glpat" + "-abcdefghij1234567890", // split so a secret scanner doesn't flag the fixture
		"a 40 digit hex token": "0123456789abcdef0123456789abcdef01234567",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got := api.MaskLogText("git push to origin failed for " + secret + " after 3 tries")

			assert.NotContains(t, got, secret)
			assert.Equal(t, "git push to origin failed for [masked] after 3 tries", got)
		})
	}
}

// ghp_abcdefghijklmnopqrstuvwxyz0123456789 is a function name shaped like a
// token, so the stack a panic inside it prints carries a secret the mask has
// to take out. Nothing else in a stack can be steered to look like one.
//
//go:noinline
func ghp_abcdefghijklmnopqrstuvwxyz0123456789() { //nolint:revive // the name is the fixture
	panic("could not reach the forge: access_token=PANICSECRET")
}

func TestRecoverPanics_ASecretInThePanicValueOrTheStack_NeverReachesTheLog(t *testing.T) {
	rec, logged := loggedStack(t, func(http.ResponseWriter, *http.Request) {
		ghp_abcdefghijklmnopqrstuvwxyz0123456789()
	}, "/api/v1/pull-requests/details?forge=github&fullName=acme/widgets&number=4")

	require.Equal(t, http.StatusInternalServerError, rec.Code)
	line := lineWith(t, logged, "handler panicked")
	assert.Contains(t, line, "could not reach the forge", "the panic is still said")
	assert.NotContains(t, line, "PANICSECRET", "the panic value is masked")
	assert.Contains(t, line, "goroutine", "the stack is still there")
	assert.NotContains(t, line, "ghp_abcdefghijklmnopqrstuvwxyz0123456789", "the stack is masked")
	assert.NotContains(t, logged, "PANICSECRET", "and the access line carries it masked too")
}

func TestRecoverPanics_TheHandlerPanickedLineItselfNamesTheRouteAndTheRepository(t *testing.T) {
	_, logged := loggedStack(t, func(http.ResponseWriter, *http.Request) { panic("kaboom") },
		"/api/v1/pull-requests/details?forge=forgejo&fullName=acme/widgets&number=9")

	line := lineWith(t, logged, "handler panicked")
	assert.Contains(t, line, `route="GET /api/v1/pull-requests/details"`)
	assert.Contains(t, line, "forge=forgejo")
	assert.Contains(t, line, "repo=acme/widgets")
	assert.Contains(t, line, "number=9")
	assert.Contains(t, line, "request_id=")
}

// lineWith is the one log line that says msg.
func lineWith(t *testing.T, logged, msg string) string {
	t.Helper()

	for line := range strings.SplitSeq(logged, "\n") {
		if strings.Contains(line, "msg=\""+msg+"\"") {
			return line
		}
	}
	require.FailNow(t, "no "+msg+" line in the log", logged)

	return ""
}

func TestMaskLogText_ASessionValueInFreeText_IsMasked(t *testing.T) {
	t.Parallel()

	for _, text := range []string{
		"cookie rejected: session=abcdef0123456789 expired",
		"lookup failed for session_id: abcdef0123456789",
		`header "Session": "abcdef0123456789" is unknown`,
	} {
		got := api.MaskLogText(text)

		assert.NotContains(t, got, "abcdef0123456789", text)
		assert.Contains(t, got, "[masked]", text)
	}
	assert.Equal(t, "the session expired", api.MaskLogText("the session expired"), "a word is not a value")
}
