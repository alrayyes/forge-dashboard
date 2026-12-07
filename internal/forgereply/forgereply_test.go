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
	whole := get(t, func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "nope") })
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
			assert.Contains(t, warned(whole, err), "body_length=4")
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
