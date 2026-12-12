package api_test

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (s *eventSink) mcpCalls() []serverevent.Event {
	var calls []serverevent.Event
	for _, e := range s.events() {
		if e.Type == serverevent.TypeMCPCall {
			calls = append(calls, e)
		}
	}

	return calls
}

func newMCPEventServer(t *testing.T) (*httptest.Server, *eventSink) {
	t.Helper()

	sink := &eventSink{}
	srv, _, _, _ := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0,
		func(d *api.Deps) { d.ServerEvents = sink })

	return srv, sink
}

func TestMCPCallEvents_AToolCallNamesTheToolAndWhoCalledIt(t *testing.T) {
	t.Parallel()

	srv, sink := newMCPEventServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	session := connectMCP(t, srv.URL, createAPIToken(t, srv.URL, cookie))

	_, err := session.ListTools(t.Context(), nil)
	require.NoError(t, err)
	assert.Empty(t, sink.mcpCalls(), "only a tool call is an MCP-call event")

	_, err = session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_version"})
	require.NoError(t, err)

	calls := sink.mcpCalls()
	require.Len(t, calls, 1)
	assert.Equal(t, "get_version", calls[0].Subject)
	assert.Equal(t, "done", calls[0].Code)
	assert.Equal(t, serverevent.SeverityInfo, calls[0].Severity)
	assert.NotEmpty(t, calls[0].Actor)
	assert.NotEqual(t, "anonymous", calls[0].Actor)
	assert.False(t, calls[0].At.IsZero())
}

func TestMCPCallEvents_AFailedCallIsAWarningAndKeepsNoArgument(t *testing.T) {
	t.Parallel()

	srv, sink := newMCPEventServer(t)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	session := connectMCP(t, srv.URL, createAPIToken(t, srv.URL, cookie))

	res, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name:      "get_server_events",
		Arguments: map[string]any{"type": "someone@example.com"},
	})
	require.NoError(t, err)
	require.True(t, res.IsError)
	_, err = session.CallTool(t.Context(), &mcp.CallToolParams{Name: "bearer-secret"})
	require.Error(t, err)

	calls := sink.mcpCalls()
	require.Len(t, calls, 2)
	assert.Equal(t, "get_server_events", calls[0].Subject)
	assert.Equal(t, "unknown", calls[1].Subject, "a name the server doesn't serve is the caller's own text")
	for _, e := range calls {
		assert.Equal(t, "failed", e.Code)
		assert.Equal(t, serverevent.SeverityWarn, e.Severity)
		everything := fmt.Sprintf("%+v", e)
		assert.NotContains(t, everything, "someone@example.com")
		assert.NotContains(t, everything, "bearer-secret")
	}
}

func postMCP(t *testing.T, url, authorization, body string) int {
	t.Helper()

	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, url+"/api/v1/mcp", strings.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	if authorization != "" {
		req.Header.Set("Authorization", authorization)
	}
	res, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	_, err = io.Copy(&bytes.Buffer{}, res.Body)
	require.NoError(t, err)
	require.NoError(t, res.Body.Close())

	return res.StatusCode
}

func TestMCPCallEvents_ARefusedToolCallIsRecorded(t *testing.T) {
	t.Parallel()

	call := func(name string) string {
		return `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"` + name +
			`","arguments":{"note":"query-secret"}}}`
	}

	for name, tc := range map[string]struct {
		authorization, body, subject string
	}{
		"no credential":         {"", call("get_dashboard"), "get_dashboard"},
		"a token nobody issued": {"Bearer bearer-secret", call("get_settings"), "get_settings"},
		"a tool nobody serves":  {"", call("webhook-secret"), "unknown"},
		"inside a batch":        {"", "[" + call("get_version") + "]", "get_version"},
		"a very large body":     {"", call("get_version") + strings.Repeat(" ", 512*1024), "get_version"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			srv, sink := newMCPEventServer(t)
			assert.Equal(t, http.StatusUnauthorized, postMCP(t, srv.URL, tc.authorization, tc.body))

			calls := sink.mcpCalls()
			require.Len(t, calls, 1)
			assert.Equal(t, tc.subject, calls[0].Subject)
			assert.Equal(t, "refused", calls[0].Code)
			assert.Equal(t, serverevent.SeverityWarn, calls[0].Severity)
			assert.Equal(t, "anonymous", calls[0].Actor)
			everything := fmt.Sprintf("%+v", calls[0])
			for _, secret := range []string{"query-secret", "bearer-secret", "webhook-secret"} {
				assert.NotContains(t, everything, secret)
			}
		})
	}
}

func TestMCPCallEvents_ARefusedRequestThatCallsNoToolIsNotOne(t *testing.T) {
	t.Parallel()

	srv, sink := newMCPEventServer(t)
	for _, body := range []string{`{"jsonrpc":"2.0","id":1,"method":"initialize"}`, `not json`, ""} {
		assert.Equal(t, http.StatusUnauthorized, postMCP(t, srv.URL, "", body))
	}

	assert.Empty(t, sink.mcpCalls())
}
