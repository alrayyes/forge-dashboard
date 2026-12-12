package api

import (
	"context"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// The codes a stream event carries: it opened, or why it ended.
const (
	streamOpened      = "opened"
	streamClientGone  = "client_gone"
	streamRestarting  = "restarting"
	streamClosed      = "closed"
	streamWriteFailed = "write_failed"
)

// streamSubject is what every stream event is about.
const streamSubject = "stream"

// recordStreamOpened records that r's live stream opened, and returns what
// records its end: the reason and how long it was open. Both carry the request
// id the answer was sent with, so they can be told apart from other tabs'
// streams and matched to the log. Nothing else of the request is kept.
func recordStreamOpened(w http.ResponseWriter, r *http.Request, events EventRecorder) func(reason string) {
	if events == nil {
		return func(string) {}
	}

	e := serverevent.Event{Type: serverevent.TypeStream, Subject: streamSubject, Actor: "anonymous"}
	if user, ok := auth.UserFromContext(r.Context()); ok {
		e.Actor = user.Username
	}
	if id := w.Header().Get(requestIDHeader); id != "" {
		e.Attrs = map[string]string{"request_id": id}
	}

	// The request's context is over by the time a stream ends.
	ctx := context.WithoutCancel(r.Context())
	record := func(code string) {
		e.Code = code
		// The recorder is a buffer that never blocks and never fails.
		_ = events.Record(ctx, e)
	}

	start := time.Now()
	record(streamOpened)

	return func(reason string) {
		e.DurationMS = time.Since(start).Milliseconds()
		if reason == streamWriteFailed {
			e.Severity = serverevent.SeverityWarn
		}
		record(reason)
	}
}
