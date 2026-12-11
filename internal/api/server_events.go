package api

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// EventRecorder keeps one event of what the server did.
type EventRecorder interface {
	Record(ctx context.Context, e serverevent.Event) error
}

type routePatternKey struct{}

// withRoutePattern returns a context carrying a slot routePattern fills with
// the pattern the mux matched. The mux sets it on the request it is handed,
// and the middleware outside it holds a copy of that request, so the slot is
// the only way back out.
func withRoutePattern(ctx context.Context) (context.Context, *string) {
	slot := new(string)

	return context.WithValue(ctx, routePatternKey{}, slot), slot
}

// routePattern wraps the mux so the access log learns which route answered.
func routePattern(mux http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mux.ServeHTTP(w, r)

		if slot, ok := r.Context().Value(routePatternKey{}).(*string); ok {
			*slot = r.Pattern
		}
	})
}

// requestOutcome is what the access log middleware knows once a request ends.
type requestOutcome struct {
	pattern  string
	method   string
	status   int
	duration time.Duration
	username string
	level    slog.Level
}

// unmatchedRoute is the subject of a request no route answered, such as a
// page or an unknown path. The raw path never goes in.
const unmatchedRoute = "unmatched"

// recordRequestEvent stores one request. It keeps the route pattern, never
// the path or query, and never a header, address or body. Routine probes are
// left out unless they failed, as the access log does.
func recordRequestEvent(ctx context.Context, events EventRecorder, o requestOutcome) {
	if events == nil || o.level == slog.LevelDebug {
		return
	}

	subject := o.pattern
	if subject == "" {
		subject = unmatchedRoute
	}

	actor := o.username
	if actor == "" {
		actor = "anonymous"
	}

	severity, code := serverevent.SeverityInfo, ""

	switch {
	case o.status >= http.StatusInternalServerError:
		severity, code = serverevent.SeverityError, "server_error"
	case o.status >= http.StatusBadRequest:
		severity, code = serverevent.SeverityWarn, "client_error"
	}

	err := events.Record(context.WithoutCancel(ctx), serverevent.Event{
		Type: serverevent.TypeRequest, Severity: severity, Subject: subject, Method: o.method,
		Status: o.status, DurationMS: o.duration.Milliseconds(), Code: code, Actor: actor,
	})
	if err != nil {
		slog.Warn("server events: could not record a request", "error", err)
	}
}
