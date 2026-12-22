package api

import (
	"context"
	"log/slog"
	"maps"
	"net/http"
	"strings"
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
		body := copySubjectBody(r)
		// Deferred, so a handler that panics still tells the recovery layer
		// and the access log which route and repository it was serving.
		defer func() {
			if slot, ok := r.Context().Value(routePatternKey{}).(*string); ok {
				*slot = r.Pattern
			}
			if slot, ok := r.Context().Value(requestSubjectKey{}).(*map[string]string); ok {
				*slot = requestSubject(r, body)
			}
		}()
		mux.ServeHTTP(w, r)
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
	// ownEvent says the handler recorded the request as an event of its own.
	ownEvent bool
	// subject is the repository the request named, as event attributes.
	subject map[string]string
	// response is the message and code of a failed answer's JSON body.
	response map[string]string
}

type ownEventKey struct{}

// withOwnEventSlot returns a context carrying a slot a handler sets with
// markOwnEvent, read back the way the route pattern is.
func withOwnEventSlot(ctx context.Context) (context.Context, *bool) {
	slot := new(bool)

	return context.WithValue(ctx, ownEventKey{}, slot), slot
}

// markOwnEvent says the request has its own event, so it needs no request one.
func markOwnEvent(ctx context.Context) {
	if slot, ok := ctx.Value(ownEventKey{}).(*bool); ok {
		*slot = true
	}
}

type probeMissKey struct{}

// withProbeMissSlot returns a context carrying a slot a handler sets with
// markProbeMiss, read back the way the own-event slot is.
func withProbeMissSlot(ctx context.Context) (context.Context, *bool) {
	slot := new(bool)

	return context.WithValue(ctx, probeMissKey{}, slot), slot
}

// markProbeMiss says a 404 answered a cached probe: the dialog asked for what
// is kept, nothing was, and it goes on to read live. That's expected, not a
// failure (#8117).
func markProbeMiss(ctx context.Context) {
	if slot, ok := ctx.Value(probeMissKey{}).(*bool); ok {
		*slot = true
	}
}

// unmatchedRoute is the subject of a request no route answered, such as a
// page or an unknown path. The raw path never goes in.
const unmatchedRoute = "unmatched"

// recordRequestEvent stores one request. It keeps the route pattern, never
// the path or query, and never a header, address or body; of those it takes
// only the forge, repository and pull request a signed-in request named. Routine probes are
// left out unless they failed, as the access log does, and so is a read of
// the events themselves, which would otherwise record itself into them. A
// request its handler recorded as an event of its own, as a webhook delivery
// is, gets none here, whatever answered it: one that never got that far, such
// as after a panic, still does.
func recordRequestEvent(ctx context.Context, events EventRecorder, o requestOutcome) {
	quiet := isPageRoute(o.pattern) || o.pattern == serverEventsPattern || o.pattern == serverEventFacetsPattern
	if events == nil || o.ownEvent || o.level == slog.LevelDebug || (o.status < http.StatusBadRequest && quiet) {
		return
	}

	subject := o.pattern
	if subject == "" {
		subject = unmatchedRoute
	}

	// What a request nobody signed in for names isn't kept.
	actor, attrs := o.username, o.subject
	if actor == "" {
		actor, attrs = "anonymous", nil
	}

	if len(o.response) > 0 {
		merged := make(map[string]string, len(attrs)+len(o.response))
		maps.Copy(merged, attrs)
		maps.Copy(merged, o.response)
		attrs = merged
	}

	severity, code := serverevent.SeverityInfo, ""

	switch {
	case o.level <= slog.LevelInfo:
		// The access log already judged this answer expected, as the drain's
		// readyz 503 or a watch for a dropped stream: it stays an info event
		// with no code.
	case o.status >= http.StatusInternalServerError:
		severity, code = serverevent.SeverityError, "server_error"
	case o.status >= http.StatusBadRequest:
		severity, code = serverevent.SeverityWarn, "client_error"
	}

	// The recorder is a buffer that never blocks and never fails, so an
	// error here has nowhere to go; the buffer logs its own write failures.
	_ = events.Record(context.WithoutCancel(ctx), serverevent.Event{
		Type: serverevent.TypeRequest, Severity: severity, Subject: subject, Method: knownMethod(o.method),
		Status: o.status, DurationMS: o.duration.Milliseconds(), Code: code, Actor: actor, Attrs: attrs,
	})
}

// otherMethod stands for any HTTP method the server doesn't know, so a client
// can't mint a new stored value with each request.
const otherMethod = "OTHER"

// knownMethod keeps the standard methods and folds the rest into OTHER.
func knownMethod(m string) string {
	switch m {
	case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut,
		http.MethodPatch, http.MethodDelete, http.MethodOptions:
		return m
	default:
		return otherMethod
	}
}

// isPageRoute reports whether a pattern serves a page or a static file: a
// successful one is left out, since a page load fetches many and would push
// the requests worth reading out of the bound. A failed one is still kept.
func isPageRoute(pattern string) bool {
	method, path, ok := strings.Cut(pattern, " ")
	if !ok || method != http.MethodGet {
		return false
	}

	switch path {
	case "/", "/{$}", "/setup":
		return true
	}

	return !strings.HasPrefix(path, "/api/") && strings.Contains(path[strings.LastIndex(path, "/"):], ".")
}
