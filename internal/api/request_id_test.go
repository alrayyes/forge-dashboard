package api_test

import (
	"log/slog"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const requestIDHeader = "X-Request-Id"

// answerTo makes one request and returns the answer's status and headers. The
// body is closed here, so a caller can't leave it open.
func answerTo(t *testing.T, path, sent string) (int, http.Header) {
	t.Helper()

	srv := newTestServer(t)
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL+path, nil)
	require.NoError(t, err)
	if sent != "" {
		req.Header.Set(requestIDHeader, sent)
	}

	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()

	return resp.StatusCode, resp.Header
}

const generatedID = `^[0-9a-f]{32}$`

func TestRequestID_AnAnswerCarriesOne(t *testing.T) {
	t.Parallel()

	_, header := answerTo(t, "/api/v1/auth/registration-status", "")

	assert.Regexp(t, generatedID, header.Get(requestIDHeader))
}

func TestRequestID_ARejectionCarriesOneToo(t *testing.T) {
	t.Parallel()

	status, header := answerTo(t, "/api/v1/auth/session", "")

	require.Equal(t, http.StatusUnauthorized, status)
	assert.NotEmpty(t, header.Get(requestIDHeader))
}

func TestRequestID_AWellFormedOneFromTheCallerIsKept(t *testing.T) {
	t.Parallel()

	_, header := answerTo(t, "/api/v1/auth/registration-status", "trace-1_ab")

	assert.Equal(t, "trace-1_ab", header.Get(requestIDHeader))
}

func TestRequestID_AMalformedOneIsReplacedNotEchoed(t *testing.T) {
	t.Parallel()

	for name, sent := range map[string]string{
		"spaces":   "two words",
		"markup":   "<script>x</script>",
		"too long": strings.Repeat("a", 65),
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			_, header := answerTo(t, "/api/v1/auth/registration-status", sent)

			got := header.Get(requestIDHeader)
			assert.NotEqual(t, sent, got)
			assert.Regexp(t, generatedID, got)
		})
	}
}

func TestRequestID_TheLogLineRepeatsIt(t *testing.T) {
	logs := withCapturedLogs(t, slog.LevelInfo)

	_, header := answerTo(t, "/api/v1/auth/registration-status", "")

	assert.Contains(t, logs.String(), "request_id="+header.Get(requestIDHeader))
}
