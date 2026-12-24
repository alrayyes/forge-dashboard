package api_test

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A request the browser cancelled is not a server failure (#8424). The store
// call returns context.Canceled, the handler answers 500 to nobody, and that
// must not reach the audit log or the log at error. Everything else stays one.

const cancelledRoute = "GET /api/v1/milestones"

// serveFailing runs a handler that fails with err through the access log, with
// a request whose context is ctx, and returns what the log and the audit log kept.
func serveFailing(ctx context.Context, t *testing.T, err error) (string, int) {
	t.Helper()
	logs := withCapturedLogs(t, slog.LevelDebug)
	sink := &eventSink{}
	mux := http.NewServeMux()
	mux.HandleFunc(cancelledRoute, func(w http.ResponseWriter, r *http.Request) {
		api.LogRequestFailure(r.Context(), "could not list milestones", err)
		api.ServerError(w, r, err, "could not list milestones")
	})
	h := api.AccessLogMiddleware(nil, sink, nil, api.RoutePattern(mux))
	req := httptest.NewRequest(http.MethodGet, "/api/v1/milestones", nil).WithContext(ctx)
	h.ServeHTTP(httptest.NewRecorder(), req)

	return logs.String(), len(sink.events())
}

func cancelledContext() context.Context {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	return ctx
}

func TestAccessLog_AClientThatWentAway_IsNeitherAnErrorNorAnAuditEvent(t *testing.T) {
	logged, events := serveFailing(cancelledContext(), t, fmt.Errorf("list milestones: %w", context.Canceled))

	assert.NotContains(t, logged, "level=ERROR")
	assert.Zero(t, events, "a cancelled request is not recorded")
}

func TestAccessLog_ARealStoreFailureOnALiveRequest_StaysA500Error(t *testing.T) {
	logged, events := serveFailing(context.Background(), t, errors.New("disk I/O error"))

	assert.Contains(t, logged, "level=ERROR")
	assert.Equal(t, 1, events)
}

func TestAccessLog_ARealFailureWhileTheClientLeaves_StaysAnError(t *testing.T) {
	logged, events := serveFailing(cancelledContext(), t, errors.New("disk I/O error"))

	assert.Contains(t, logged, "level=ERROR")
	assert.Equal(t, 1, events)
}

func TestAccessLog_ACancelThatIsNotTheClients_StaysAnError(t *testing.T) {
	// A store that cancels its own work leaves the request's context alive.
	logged, events := serveFailing(context.Background(), t, fmt.Errorf("list: %w", context.Canceled))

	assert.Contains(t, logged, "level=ERROR")
	assert.Equal(t, 1, events)
}

func TestAccessLog_ADeadlineExceeded_StaysAnError(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 0)
	defer cancel()
	require.ErrorIs(t, ctx.Err(), context.DeadlineExceeded)

	logged, events := serveFailing(ctx, t, fmt.Errorf("list: %w", context.DeadlineExceeded))

	assert.Contains(t, logged, "level=ERROR")
	assert.Equal(t, 1, events)
}

func TestAccessLog_A500WithNoErrorNotedForACancelledRequest_IsNotRecorded(t *testing.T) {
	// The sign-in check answers 500 without noting an error; the context says why.
	sink := &eventSink{}
	h := api.AccessLogMiddleware(nil, sink, nil, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "internal error", http.StatusInternalServerError)
	}))
	req := httptest.NewRequest(http.MethodGet, "/api/v1/settings", nil).WithContext(cancelledContext())
	h.ServeHTTP(httptest.NewRecorder(), req)

	assert.Empty(t, sink.events())
}
