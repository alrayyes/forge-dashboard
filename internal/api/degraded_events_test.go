package api_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func degradedEventsOf(sink *eventSink) []serverevent.Event {
	var out []serverevent.Event
	for _, e := range sink.events() {
		if e.Type == serverevent.TypeDegraded {
			out = append(out, e)
		}
	}

	return out
}

// A read the board can do without leaves the answer a success, so only this
// event says something was missing from it.
func TestDegradedEvents_AStoreReadTheBoardDoesWithoutIsRecordedOnce(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	srv, _, _, _, db, _ := newTestServerWithDatabase(t, noSources, false, 0,
		func(d *api.Deps) { d.ServerEvents = sink })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	_, err := db.ExecContext(t.Context(), `DROP TABLE ignored_repos`)
	require.NoError(t, err)

	// A page asks again and again.
	for range 3 {
		resp := doJSON(t, http.MethodGet, srv.URL+"/api/v1/dashboard", "", cookie)
		require.NoError(t, resp.Body.Close())
		require.Equal(t, http.StatusOK, resp.StatusCode)
	}

	got := degradedEventsOf(sink)
	require.Len(t, got, 1)
	assert.Equal(t, serverevent.SeverityWarn, got[0].Severity)
	assert.Equal(t, "ignored_repos", got[0].Subject)
	assert.Equal(t, "failed", got[0].Code)
	assert.Empty(t, got[0].Attrs, "the error's own text is left out")
}
