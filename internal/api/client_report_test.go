package api_test

import (
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/ratelimit"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const clientReportPath = "/api/v1/client-errors"

func TestClientReport_RequiresASession(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	resp := doJSON(t, http.MethodPost, srv.URL+clientReportPath, `{"message":"TypeError: x"}`, nil)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusUnauthorized, resp.StatusCode)
}

func TestClientReport_APersonalTokenIsRefused(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)
	token := createTestAPIToken(t, srv.URL, sessionCookie)

	resp := doWithBearer(t, http.MethodPost, srv.URL+clientReportPath, `{"message":"TypeError: x"}`, token)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusForbidden, resp.StatusCode)
}

// Not parallel: it swaps the global slog default.
func TestClientReport_LogsOneWarnLineWithTheFields(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelInfo)
	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPost, srv.URL+clientReportPath, `{
		"message":"TypeError: x is undefined",
		"frame":"render (/_app/immutable/nodes/3.abc.js:10:5)",
		"route":"/pull-requests.html",
		"appVersion":"23.1.0",
		"requestId":"req-1234"
	}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	line := onlyLine(t, logs.String())
	assert.Contains(t, line, "level=WARN")
	assert.Contains(t, line, `message="TypeError: x is undefined"`)
	assert.Contains(t, line, "frame=\"render (/_app/immutable/nodes/3.abc.js:10:5)\"")
	assert.Contains(t, line, "route=/pull-requests.html")
	assert.Contains(t, line, "app_version=23.1.0")
	assert.Contains(t, line, "failed_request_id=req-1234")
	assert.Contains(t, line, "request_id=", "the report's own id, to find it in the access log")
}

// Not parallel: it swaps the global slog default.
func TestClientReport_MasksSecretsAndKeepsEachFieldOnOneLine(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelInfo)
	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPost, srv.URL+clientReportPath, `{
		"message":"fetch failed https://u:pw@host/x?code=abc123secret token=hunter2hunter2\nlevel=ERROR forged",
		"frame":"f (https://host/a.js?sig=zzz:1:2)",
		"route":"/a?token=zzz"
	}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	out := logs.String()
	line := onlyLine(t, out)
	for _, secret := range []string{"abc123secret", "hunter2", "u:pw", "sig=zzz", "token=zzz"} {
		assert.NotContains(t, line, secret)
	}
	assert.NotContains(t, strings.TrimSpace(line), "\n", "a newline in a field must not start a forged line")
}

// Not parallel: it swaps the global slog default.
func TestClientReport_DropsARequestIdThatIsNotTheDashboardsShape(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelInfo)
	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPost, srv.URL+clientReportPath,
		`{"message":"boom","requestId":"bad id\nlevel=ERROR"}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	assert.NotContains(t, onlyLine(t, logs.String()), "failed_request_id")
}

func TestClientReport_NeedsAMessage(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	for _, body := range []string{`{}`, `{"message":"  "}`, `not json`} {
		resp := doJSON(t, http.MethodPost, srv.URL+clientReportPath, body, sessionCookie)
		_ = resp.Body.Close()
		assert.Equal(t, http.StatusBadRequest, resp.StatusCode, body)
	}
}

func TestClientReport_ABodyOverTheCapIsRefused(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPost, srv.URL+clientReportPath,
		`{"message":"`+strings.Repeat("a", 5<<10)+`"}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()

	assert.Equal(t, http.StatusRequestEntityTooLarge, resp.StatusCode)
}

func TestClientReport_TheCapIsExactlyFourKiB(t *testing.T) {
	t.Parallel()

	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)
	const wrapper = `{"message":""}`
	body := func(size int) string {
		return `{"message":"` + strings.Repeat("a", size-len(wrapper)) + `"}`
	}

	atCap := doJSON(t, http.MethodPost, srv.URL+clientReportPath, body(4096), sessionCookie)
	_ = atCap.Body.Close()
	overCap := doJSON(t, http.MethodPost, srv.URL+clientReportPath, body(4097), sessionCookie)
	_ = overCap.Body.Close()

	assert.Equal(t, http.StatusNoContent, atCap.StatusCode, "4096 bytes is allowed")
	assert.Equal(t, http.StatusRequestEntityTooLarge, overCap.StatusCode, "4097 bytes is not")
}

// Not parallel: it swaps the global slog default.
func TestClientReport_ControlCharactersBecomeSpaces(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelInfo)
	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodPost, srv.URL+clientReportPath,
		`{"message":"a\u0007b\tc\r\nd","frame":"f\u0001g"}`, sessionCookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	line := onlyLine(t, logs.String())
	assert.Contains(t, line, `message="a b c  d"`)
	assert.Contains(t, line, `frame="f g"`)
}

// Not parallel: it swaps the global slog default.
func TestClientReport_FieldsAreCutToTheirLength(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelInfo)
	srv := newTestServer(t)
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)
	long := strings.Repeat("a", 400)

	resp := doJSON(t, http.MethodPost, srv.URL+clientReportPath,
		`{"message":"`+long+`","frame":"`+long+`","route":"/`+long+`","appVersion":"`+long+`"}`,
		sessionCookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	line := onlyLine(t, logs.String())
	assert.Contains(t, line, "message="+strings.Repeat("a", 299)+"…")
	assert.Contains(t, line, "frame="+strings.Repeat("a", 299)+"…")
	assert.Contains(t, line, "route=/"+strings.Repeat("a", 198)+"…")
	assert.Contains(t, line, "app_version="+strings.Repeat("a", 63)+"…")
	assert.NotContains(t, line, strings.Repeat("a", 300), "no field keeps more than its length")
}

func TestClientReport_AClientOverItsAllowanceGets429WithRetryAfter(t *testing.T) {
	t.Parallel()

	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) {
		d.ClientReportLimiter = ratelimit.New(2, time.Hour, time.Now)
	})
	sessionCookie, _, _ := registerViaRealCeremony(t, srv)

	var last *http.Response
	for range 3 {
		last = doJSON(t, http.MethodPost, srv.URL+clientReportPath, `{"message":"boom"}`, sessionCookie)
		_ = last.Body.Close()
	}

	assert.Equal(t, http.StatusTooManyRequests, last.StatusCode)
	assert.NotEmpty(t, last.Header.Get("Retry-After"))
}

// onlyLine is the one line of logs that holds msg, failing when there is not
// exactly one.
func onlyLine(t *testing.T, logs string) string {
	t.Helper()

	var found []string
	for line := range strings.SplitSeq(logs, "\n") {
		if strings.Contains(line, `msg="client exception"`) {
			found = append(found, line)
		}
	}
	require.Len(t, found, 1, "client exception log lines in:\n%s", logs)

	return found[0]
}
