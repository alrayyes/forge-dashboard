package forgereply_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgereply"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// get returns the reply to a GET through the counting transport, read and
// closed as an SDK would leave it.
func get(t *testing.T, handler http.HandlerFunc) *http.Response {
	t.Helper()

	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	client := &http.Client{Transport: forgereply.Transport(&http.Transport{})}
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL, nil)
	require.NoError(t, err)
	resp, err := client.Do(req)
	require.NoError(t, err)
	_, _ = io.ReadAll(resp.Body)
	require.NoError(t, resp.Body.Close())

	return resp
}

func warned(resp *http.Response, err error) string {
	logs := &bytes.Buffer{}
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
	defer slog.SetDefault(previous)
	forgereply.Warn(context.Background(), dashboard.ForgeGitHub, http.MethodGet, "/x", resp, err)

	return logs.String()
}

// Not parallel: these swap the process's logger.
func TestWarn(t *testing.T) {
	nope := func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "nope") }
	whole := get(t, nope)                                                                                            //nolint:bodyclose // get closes it
	refused := get(t, func(w http.ResponseWriter, _ *http.Request) { http.Error(w, "nope", http.StatusBadGateway) }) //nolint:bodyclose // get closes it
	cutOff := get(t, func(w http.ResponseWriter, _ *http.Request) {                                                  //nolint:bodyclose // get closes it
		w.Header().Set("Content-Length", "100")
		_, _ = io.WriteString(w, "nope")
	})
	var number int
	syntax := json.Unmarshal([]byte("nope"), &number)
	wrongType := json.Unmarshal([]byte(`"one"`), &number)
	_, badTime := time.Parse(time.RFC3339, "yesterday")

	for name, err := range map[string]error{"syntax": syntax, "wrong type": wrongType, "bad time": badTime} {
		t.Run(name+" is warned about", func(t *testing.T) {
			assert.Contains(t, warned(get(t, nope), err), "body_length=4") //nolint:bodyclose // get closes it
		})
	}
	for name, tc := range map[string]struct {
		resp *http.Response
		err  error
	}{
		"no response":     {resp: nil, err: syntax},
		"an error status": {resp: refused, err: syntax},
		"a cut-off reply": {resp: cutOff, err: syntax},
		"another failure": {resp: whole, err: errors.New("unexpected status")},
	} {
		t.Run(name+" is not", func(t *testing.T) {
			assert.Empty(t, warned(tc.resp, tc.err))
		})
	}
}

// A reply that did not come through the transport still has its declared length.
func TestWarn_WithoutTheTransportUsesTheDeclaredLength(t *testing.T) {
	var number int
	resp := &http.Response{StatusCode: http.StatusOK, ContentLength: 12, Header: http.Header{}}

	assert.Contains(t, warned(resp, json.Unmarshal([]byte("nope"), &number)), "body_length=12")
}

// Two layers of a client can both see one failure.
func TestWarn_OneReplyIsWarnedAboutOnce(t *testing.T) {
	var number int
	syntax := json.Unmarshal([]byte("nope"), &number)
	resp := get(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "nope") }) //nolint:bodyclose // get closes it
	require.NotEmpty(t, warned(resp, syntax))

	assert.Empty(t, warned(resp, syntax))
}

type unreadBody struct{ read int }

func (b *unreadBody) Read(p []byte) (int, error) {
	if b.read > 0 {
		return 0, io.EOF
	}
	b.read += len(p)

	return len(p), nil
}

func (b *unreadBody) Close() error { return nil }

type replyWith struct {
	status int
	body   io.ReadCloser
}

func (r replyWith) RoundTrip(*http.Request) (*http.Response, error) {
	return &http.Response{StatusCode: r.status, Body: r.body, Header: http.Header{}}, nil
}

// readByClose is how much closing an unread body read of it.
func readByClose(t *testing.T, wrap func(http.RoundTripper) http.RoundTripper, status int) int {
	t.Helper()

	body := &unreadBody{}
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://forge.invalid", nil)
	require.NoError(t, err)
	resp, err := wrap(replyWith{status: status, body: body}).RoundTrip(req)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())

	return body.read
}

// Only a warning needs the rest of a body, and only a success can be warned
// about.
func TestClose_ReadsTheRestOnlyWhereAWarningNeedsIt(t *testing.T) {
	t.Parallel()

	t.Run("a draining transport, a success", func(t *testing.T) {
		t.Parallel()
		assert.Positive(t, readByClose(t, forgereply.DrainingTransport, http.StatusOK))
	})
	t.Run("a draining transport, an error status", func(t *testing.T) {
		t.Parallel()
		assert.Zero(t, readByClose(t, forgereply.DrainingTransport, http.StatusBadGateway))
	})
	t.Run("a counting transport", func(t *testing.T) {
		t.Parallel()
		assert.Zero(t, readByClose(t, forgereply.Transport, http.StatusOK))
	})
}

// The header is the sender's to write, so only so much of it is logged.
func TestWarn_CutsALongContentType(t *testing.T) {
	resp := get(t, func(w http.ResponseWriter, _ *http.Request) { //nolint:bodyclose // get closes it
		w.Header().Set("Content-Type", "text/"+strings.Repeat("a", 5_000))
		_, _ = io.WriteString(w, "nope")
	})
	var number int

	line := warned(resp, json.Unmarshal([]byte("nope"), &number))

	assert.Contains(t, line, "content_type=text/"+strings.Repeat("a", 123)+" ")
}
