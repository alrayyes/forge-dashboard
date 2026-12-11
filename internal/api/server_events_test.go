package api_test

import (
	"context"
	"fmt"
	"net/http"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// eventSink collects the events the server records.
type eventSink struct {
	mu  sync.Mutex
	got []serverevent.Event
}

func (s *eventSink) Record(_ context.Context, e serverevent.Event) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.got = append(s.got, e)

	return nil
}

func (s *eventSink) events() []serverevent.Event {
	s.mu.Lock()
	defer s.mu.Unlock()

	return append([]serverevent.Event(nil), s.got...)
}

func TestServerEvents_ARejectedRequestIsRecordedByRoutePatternAndNothingElse(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	srv, _, _, _ := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0,
		func(d *api.Deps) { d.ServerEvents = sink })

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet,
		srv.URL+"/api/v1/dashboard?token=query-secret&email=someone@example.com", nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer bearer-secret")
	req.Header.Set("X-Hub-Signature-256", "sha256=webhook-secret")
	req.Header.Set("Cookie", "session=cookie-secret")

	res, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	require.NoError(t, res.Body.Close())

	events := sink.events()
	require.Len(t, events, 1)
	e := events[0]
	assert.Equal(t, serverevent.TypeRequest, e.Type)
	assert.Equal(t, "GET /api/v1/dashboard", e.Subject, "the route pattern, not the path or query")
	assert.Equal(t, http.MethodGet, e.Method)
	assert.Equal(t, http.StatusUnauthorized, e.Status)
	assert.Equal(t, serverevent.SeverityWarn, e.Severity)
	assert.Equal(t, "anonymous", e.Actor)

	everything := fmt.Sprintf("%+v", e)
	for _, secret := range []string{"query-secret", "someone@example.com", "bearer-secret", "webhook-secret", "cookie-secret", "token=", "127.0.0.1"} {
		assert.NotContains(t, everything, secret)
	}
}

func TestServerEvents_RoutineProbesAreNotRecorded(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	srv, _, _, _ := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0,
		func(d *api.Deps) { d.ServerEvents = sink })

	for _, path := range []string{"/healthz", "/readyz", "/api/v1/status"} {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL+path, nil)
		require.NoError(t, err)
		res, err := http.DefaultClient.Do(req)
		require.NoError(t, err)
		require.NoError(t, res.Body.Close())
	}

	assert.Empty(t, sink.events(), "a probe the page polls all day would fill the bound with nothing")
}
