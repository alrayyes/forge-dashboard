package api_test

import (
	"bufio"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// streamEvents is what the sink holds about live streams.
func (s *eventSink) streamEvents() []serverevent.Event {
	var got []serverevent.Event
	for _, e := range s.events() {
		if e.Type == serverevent.TypeStream {
			got = append(got, e)
		}
	}

	return got
}

// openRecordedStream serves a dashboard with a running refresh, opens its live
// stream and reads the first snapshot. leave drops the connection.
func openRecordedStream(t *testing.T, sink *eventSink, drain *api.Drain) (leave func()) {
	t.Helper()

	source := &countingSource{calls: &atomic.Int64{}}
	srv, _, _, _ := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source {
		return []dashboard.Source{source}
	}, false, 0, func(d *api.Deps) {
		d.ServerEvents = sink
		d.Drain = drain
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, `{"forgejoUrl":"https://placeholder-token.test"}`, cookie)
	require.Equal(t, http.StatusOK, status)

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL+"/api/v1/dashboard/stream", nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	req.Header.Set("X-Request-Id", "trace-12345678")
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })
	require.Equal(t, http.StatusOK, resp.StatusCode)
	awaitSnapshot(t, bufio.NewReader(resp.Body))

	return func() { _ = resp.Body.Close() }
}

func TestServerEvents_ALiveStreamIsRecordedOpeningAndClosing(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		end  func(leave func(), drain *api.Drain)
		code string
	}{
		"the client leaves":   {end: func(leave func(), _ *api.Drain) { leave() }, code: "client_gone"},
		"the server restarts": {end: func(_ func(), d *api.Drain) { d.StopStreams() }, code: "restarting"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			sink, drain := &eventSink{}, &api.Drain{}
			leave := openRecordedStream(t, sink, drain)

			opened := sink.streamEvents()
			require.Len(t, opened, 1)
			assert.Equal(t, "opened", opened[0].Code)

			tc.end(leave, drain)

			require.Eventually(t, func() bool { return len(sink.streamEvents()) == 2 }, pollBudget, 10*time.Millisecond)
			closed := sink.streamEvents()[1]
			assert.Equal(t, "stream", closed.Subject)
			assert.Equal(t, tc.code, closed.Code)
			assert.Equal(t, serverevent.SeverityInfo, closed.Severity)
			assert.Equal(t, opened[0].Actor, closed.Actor)
			assert.NotEqual(t, "anonymous", closed.Actor)
			assert.Equal(t, "trace-12345678", closed.Attrs["request_id"])
		})
	}
}
