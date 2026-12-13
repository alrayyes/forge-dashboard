package api_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const eventLogPath = "/api/v1/server-events"

type eventLogBody struct {
	Events     []map[string]any `json:"events"`
	Cut        bool             `json:"cut"`
	Earliest   string           `json:"earliest"`
	NextBefore string           `json:"nextBefore"`
}

func (b eventLogBody) subjects() []string {
	out := []string{}
	for _, e := range b.Events {
		subject, _ := e["subject"].(string)
		out = append(out, subject)
	}

	return out
}

// eventLog is a server that keeps its events in a real store, holding what
// seed records, all in one millisecond.
func eventLog(t *testing.T, seed ...serverevent.Event) (string, *http.Cookie, *serverevent.Store) {
	t.Helper()

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "events.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	store, err := serverevent.NewStore(db, serverevent.DefaultLimits(), nil)
	require.NoError(t, err)
	require.NoError(t, store.Init(t.Context()))

	forge := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(forge.Close)
	srv, cookie := imagesServer(t, forge, func(d *api.Deps) { d.ServerEvents, d.ServerEventLog = store, store })

	// Signing in was recorded; the test wants only its own events.
	_, err = db.ExecContext(t.Context(), `DELETE FROM server_events`)
	require.NoError(t, err)
	at := time.Now().Add(-time.Minute).Truncate(time.Millisecond)
	for _, e := range seed {
		e.At = at
		require.NoError(t, store.Record(context.Background(), e))
	}

	return srv, cookie, store
}

func forgeEvent(subject string, severity serverevent.Severity) serverevent.Event {
	return serverevent.Event{Type: serverevent.TypeForgeCall, Severity: severity, Subject: subject, Code: "done"}
}

func readEventLog(t *testing.T, srv string, cookie *http.Cookie, query string) eventLogBody {
	t.Helper()

	req, got := record(t, http.MethodGet, srv+eventLogPath+query, cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	var body eventLogBody
	require.NoError(t, json.Unmarshal(got.body, &body))

	return body
}

func TestServerEventLog_PagesBackThroughOneMillisecond(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t,
		forgeEvent("merge", serverevent.SeverityInfo),
		forgeEvent("close", serverevent.SeverityInfo),
		forgeEvent("reopen", serverevent.SeverityInfo))

	newest := readEventLog(t, srv, cookie, "?limit=2")
	older := readEventLog(t, srv, cookie, "?limit=2&before="+newest.NextBefore)

	assert.Equal(t, [][]string{{"close", "reopen"}, {"merge"}}, [][]string{newest.subjects(), older.subjects()})
	assert.True(t, newest.Cut)
	assert.Empty(t, older.NextBefore)
}

func TestServerEventLog_Filters(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t,
		forgeEvent("merge", serverevent.SeverityInfo),
		forgeEvent("close", serverevent.SeverityWarn),
		forgeEvent("image", serverevent.SeverityWarn),
		serverevent.Event{Type: serverevent.TypeStream, Subject: "stream", Severity: serverevent.SeverityError})
	hourAgo := time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)

	for query, want := range map[string][]string{
		"?type=forge_call":             {"merge", "close", "image"},
		"?subject=merge&subject=image": {"merge", "image"},
		"?minSeverity=warn":            {"close", "image", "stream"},
		"?minSeverity=error":           {"stream"},
		"?since=" + hourAgo:            {"merge", "close", "image", "stream"},
		"?until=" + hourAgo:            {},
	} {
		assert.Equal(t, want, readEventLog(t, srv, cookie, query).subjects(), query)
	}
}

func TestServerEventLog_AnEventLeavesEmptyFieldsOut(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t, forgeEvent("merge", serverevent.SeverityWarn))

	body := readEventLog(t, srv, cookie, "")

	require.Len(t, body.Events, 1)
	assert.ElementsMatch(t, []string{"id", "at", "type", "severity", "subject", "code"}, keysOf(body.Events[0]))
	assert.Equal(t, "warn", body.Events[0]["severity"])
	assert.Regexp(t, `^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$`, body.Events[0]["at"])
}

func keysOf(m map[string]any) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}

	return out
}

func TestServerEventLog_ASuccessfulReadIsNotRecorded(t *testing.T) {
	t.Parallel()
	srv, cookie, store := eventLog(t)

	readEventLog(t, srv, cookie, "")

	page, err := store.Read(t.Context(), serverevent.Query{})
	require.NoError(t, err)
	assert.Empty(t, page.Events)
}

func TestServerEventLog_ARefusedReadIsRecorded(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		query    string
		signedIn bool
		status   int
	}{
		"nobody signed in":  {status: http.StatusUnauthorized},
		"unknown type":      {query: "?type=nope", signedIn: true, status: http.StatusBadRequest},
		"unknown severity":  {query: "?minSeverity=loud", signedIn: true, status: http.StatusBadRequest},
		"a time that isn't": {query: "?since=yesterday", signedIn: true, status: http.StatusBadRequest},
		"a zero limit":      {query: "?limit=0", signedIn: true, status: http.StatusBadRequest},
		"a made-up cursor":  {query: "?before=nonsense", signedIn: true, status: http.StatusBadRequest},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srv, cookie, store := eventLog(t)
			if !tc.signedIn {
				cookie = nil
			}

			_, got := record(t, http.MethodGet, srv+eventLogPath+tc.query, cookie)

			require.Equal(t, tc.status, got.status, string(got.body))
			page, err := store.Read(t.Context(), serverevent.Query{Type: serverevent.TypeRequest})
			require.NoError(t, err)
			require.Len(t, page.Events, 1)
		})
	}
}

func TestServerEventLog_TheMCPToolReadsTheSameEvents(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t,
		forgeEvent("merge", serverevent.SeverityInfo),
		forgeEvent("close", serverevent.SeverityWarn))

	session := connectMCP(t, srv, createAPIToken(t, srv, cookie))
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name: "get_server_events", Arguments: map[string]any{"type": "forge_call", "minSeverity": "warn"},
	})

	require.NoError(t, err)
	require.False(t, result.IsError)
	body, _ := plainStructured(t, result).(map[string]any)
	events, _ := body["events"].([]any)
	require.Len(t, events, 1)
	assert.Equal(t, "close", events[0].(map[string]any)["subject"])
}

func TestServerEventLog_WithholdsAPrivateHost(t *testing.T) {
	t.Parallel()

	for host, kept := range map[string]bool{
		"192.168.1.10": false, "100.64.0.1": false, "::1": false, "forge": false,
		"git.internal": false, "nas.local": false, "192.168.1.10.": false,
		"git.example.com": true, "93.184.215.14": true,
	} {
		t.Run(host, func(t *testing.T) {
			t.Parallel()
			refused := forgeEvent("image", serverevent.SeverityInfo)
			refused.Attrs = map[string]string{"forge": "github", "host": host}
			srv, cookie, _ := eventLog(t, refused)

			got := readEventLog(t, srv, cookie, "")

			require.Len(t, got.Events, 1)
			_, has := got.Events[0]["attrs"].(map[string]any)["host"]
			assert.Equal(t, kept, has)
		})
	}
}

func TestServerEventLog_CutsAnyLimitOverTheCap(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t, forgeEvent("merge", serverevent.SeverityInfo))

	got := readEventLog(t, srv, cookie, "?limit=99999999999999999999")

	assert.Len(t, got.Events, 1)
}

func TestServerEventLog_FiltersSystemAndDegradedEvents(t *testing.T) {
	t.Parallel()
	srv, cookie, _ := eventLog(t,
		serverevent.Event{Type: serverevent.TypeSystem, Subject: "server", Code: "starting"},
		serverevent.Event{Type: serverevent.TypeDegraded, Subject: "ignored_repos", Code: "failed"})

	assert.Equal(t, []string{"server"}, readEventLog(t, srv, cookie, "?type=system").subjects())
	assert.Equal(t, []string{"ignored_repos"}, readEventLog(t, srv, cookie, "?type=degraded").subjects())
}
