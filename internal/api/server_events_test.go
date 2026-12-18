package api_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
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

func TestServerEvents_ReadyzWhileDraining_IsRecordedAsInfo(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	drain := &api.Drain{}
	srv, _, _, _ := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0,
		func(d *api.Deps) { d.ServerEvents = sink; d.Drain = drain })
	drain.Start()

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL+"/readyz", nil)
	require.NoError(t, err)
	res, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	require.NoError(t, res.Body.Close())
	require.Equal(t, http.StatusServiceUnavailable, res.StatusCode)

	events := sink.events()
	require.Len(t, events, 1)
	assert.Equal(t, serverevent.SeverityInfo, events[0].Severity, "a planned restart isn't a failure")
}

func TestServerEvents_AWatchForAnUnknownStream_IsRecordedAsInfo(t *testing.T) {
	t.Parallel()

	sink := &eventSink{}
	srv, _, _, _ := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0,
		func(d *api.Deps) { d.ServerEvents = sink })
	cookie, _, _ := registerViaRealCeremony(t, srv)

	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srv.URL+"/api/v1/dashboard/stream/watch",
		strings.NewReader(`{"streamId":"ffffffff-5d2a-4e7b-9c3d-2a6f8e1b7c40","subjects":[]}`))
	require.NoError(t, err)
	req.AddCookie(cookie)
	req.Header.Set("Content-Type", "application/json")
	res, err := testClient(t).Do(req)
	require.NoError(t, err)
	require.NoError(t, res.Body.Close())
	require.Equal(t, http.StatusNotFound, res.StatusCode)

	var severities []serverevent.Severity
	for _, e := range sink.events() {
		if e.Status == http.StatusNotFound {
			severities = append(severities, e.Severity)
		}
	}
	assert.Equal(t, []serverevent.Severity{serverevent.SeverityInfo}, severities, "the page opens a new stream, so nobody has to look")
}

func TestServerEvents_WhatIsRecordedFollowsTheRouteAndTheOutcome(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name     string
		method   string
		path     string
		wantNone bool
		want     string
	}{
		{name: "an unknown path keeps its method", method: http.MethodGet, path: "/api/v1/nope/abc123", want: http.MethodGet},
		{name: "an odd method folds into OTHER", method: "BREW", path: "/api/v1/dashboard", want: "OTHER"},
		{name: "a successful page load is left out", method: http.MethodGet, path: "/login.html", wantNone: true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			sink := &eventSink{}
			srv, _, _, _ := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0,
				func(d *api.Deps) { d.ServerEvents = sink })

			req, err := http.NewRequestWithContext(t.Context(), tc.method, srv.URL+tc.path, nil)
			require.NoError(t, err)
			res, err := http.DefaultClient.Do(req)
			require.NoError(t, err)
			require.NoError(t, res.Body.Close())

			events := sink.events()
			if tc.wantNone {
				assert.Empty(t, events)

				return
			}

			require.Len(t, events, 1)
			assert.Equal(t, tc.want, events[0].Method)
			assert.NotContains(t, events[0].Subject, "abc123", "the raw path never goes in")
		})
	}
}

type failingRecorder struct{}

var errRecorderDown = errors.New("recorder down")

func (failingRecorder) Record(context.Context, serverevent.Event) error { return errRecorderDown }

func TestServerEvents_AFailingRecorderDoesNotChangeTheResponse(t *testing.T) {
	t.Parallel()

	srv, _, _, _ := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil }, false, 0,
		func(d *api.Deps) { d.ServerEvents = failingRecorder{} })

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL+"/api/v1/dashboard", nil)
	require.NoError(t, err)
	res, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	require.NoError(t, res.Body.Close())

	assert.Equal(t, http.StatusUnauthorized, res.StatusCode)
}
