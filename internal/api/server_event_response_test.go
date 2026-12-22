package api_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A request that ends 4xx or 5xx with a JSON error body keeps the body's
// message and code on its event, so the audit dialog can say why (#8220).

// responseEventFor serves one request through the access log with handler and
// returns the one event it recorded.
func responseEventFor(t *testing.T, handler http.HandlerFunc) serverevent.Event {
	t.Helper()
	sink := &eventSink{}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/v1/pull-requests/rerun-checks", handler)
	h := api.AccessLogMiddleware(nil, sink, nil, api.RoutePattern(mux))
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/v1/pull-requests/rerun-checks", nil))

	events := sink.events()
	require.Len(t, events, 1)

	return events[0]
}

func respondWith(status int, contentType, body string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", contentType)
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}
}

func TestServerEvents_A409WithAJSONBody_KeepsItsMessageAndCode(t *testing.T) {
	t.Parallel()

	e := responseEventFor(t, respondWith(http.StatusConflict, "application/json",
		`{"error":"checks are already running","code":"already_running"}`+"\n"))

	assert.Equal(t, "checks are already running", e.Attrs["response_message"])
	assert.Equal(t, "already_running", e.Attrs["response_code"])
}

func TestServerEvents_ABodyWithoutACode_KeepsTheMessageOnly(t *testing.T) {
	t.Parallel()

	e := responseEventFor(t, respondWith(http.StatusInternalServerError, "application/json", `{"error":"could not load settings"}`))

	assert.Equal(t, "could not load settings", e.Attrs["response_message"])
	assert.NotContains(t, e.Attrs, "response_code")
}

func TestServerEvents_AnAnswerThatIsNotAJSONFailure_KeepsNoResponse(t *testing.T) {
	t.Parallel()

	for name, h := range map[string]http.HandlerFunc{
		"a 2xx":            respondWith(http.StatusOK, "application/json", `{"error":"not an error"}`),
		"an html page":     respondWith(http.StatusBadGateway, "text/html", `<p>{"error":"x"}</p>`),
		"html with json":   respondWith(http.StatusBadGateway, "text/html", `{"error":"x"}`),
		"plain with json":  respondWith(http.StatusBadGateway, "text/plain; charset=utf-8", `{"error":"x"}`),
		"no content type":  respondWith(http.StatusBadGateway, "", `{"error":"x"}`),
		"a json array":     respondWith(http.StatusBadRequest, "application/json", `["x"]`),
		"broken json":      respondWith(http.StatusBadRequest, "application/json", `{"error":`),
		"a non-text error": respondWith(http.StatusBadRequest, "application/json", `{"error":{"a":1},"code":7}`),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			e := responseEventFor(t, h)
			assert.NotContains(t, e.Attrs, "response_message")
			assert.NotContains(t, e.Attrs, "response_code")
		})
	}
}

func TestServerEvents_TheResponseIsCutStrippedAndMasked(t *testing.T) {
	t.Parallel()

	long := strings.Repeat("é", 300)
	body := `{"error":"line one\u0000\u001b[31m\n line two Bearer abcdef123456 ` + long + `","code":"` + strings.Repeat("c", 300) + `"}`
	e := responseEventFor(t, respondWith(http.StatusBadRequest, "application/json", body))

	msg := e.Attrs["response_message"]
	assert.LessOrEqual(t, len(msg), serverevent.MaxFieldLength)
	assert.LessOrEqual(t, len(e.Attrs["response_code"]), serverevent.MaxFieldLength)
	assert.NotContains(t, msg, "abcdef123456", "a bearer credential is masked as in the logs")
	for _, r := range msg {
		assert.False(t, r < 0x20 || r == 0x7f, "no control character survives: %q", r)
	}
	assert.True(t, strings.HasPrefix(msg, "line one"), msg)
}

func TestServerEvents_ASecretSplitByAControlCharacterIsStillMasked(t *testing.T) {
	t.Parallel()

	for name, body := range map[string]string{ //nolint:gosec // made-up secrets, the point of the test
		"a bearer value": `{"error":"bad Bearer\u0000abcdef1234567890xyz"}`,
		"a password":     `{"error":"password\u0000=hunter22222"}`,
		"a tab":          `{"error":"bad Bearer\u0009abcdef1234567890xyz password\u001b=hunter22222"}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			e := responseEventFor(t, respondWith(http.StatusBadRequest, "application/json", body))
			msg := e.Attrs["response_message"]
			assert.NotContains(t, msg, "abcdef1234567890xyz")
			assert.NotContains(t, msg, "hunter22222")
		})
	}
}

func TestServerEvents_AHugeBodyIsNotKept(t *testing.T) {
	t.Parallel()

	body := `{"error":"` + strings.Repeat("x", 1<<20) + `"}`
	e := responseEventFor(t, respondWith(http.StatusBadRequest, "application/json", body))

	assert.NotContains(t, e.Attrs, "response_message", "a body past the read bound is dropped, not half-parsed")
}
