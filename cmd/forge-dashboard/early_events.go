package main

import (
	"context"
	"fmt"
	"maps"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// earlyWindow is how long after the process starts an event counts as part of
// the restart: every open page reconnects and the server reads again what it
// had before.
const earlyWindow = 2 * time.Minute

// earlySink tags the events recorded just after a start with
// `attrs.after_start`, so the burst a restart causes stays in the log as data
// and a reader can still tell it apart from a real failure (#7762). The
// system events that mark the start and stop are left as they are.
type earlySink struct {
	next    serverevent.Sink
	started time.Time
	window  time.Duration
	now     func() time.Time
}

func newEarlySink(next serverevent.Sink, started time.Time, window time.Duration, now func() time.Time) *earlySink {
	return &earlySink{next: next, started: started, window: window, now: now}
}

// Record passes e on, tagged when it falls inside the window.
func (s *earlySink) Record(ctx context.Context, e serverevent.Event) error {
	if e.Type != serverevent.TypeSystem && s.early(e) {
		// A copy, so the map the recorder passed in is never changed.
		attrs := make(map[string]string, len(e.Attrs)+1)
		maps.Copy(attrs, e.Attrs)
		attrs["after_start"] = "true"
		e.Attrs = attrs
		// A slow listing is expected while every open page asks again, so only
		// one that failed is left to warn about.
		if e.Subject == "list_checks" && e.Code == "slow" && attrs["outcome"] == "listed" {
			e.Severity = serverevent.SeverityInfo
		}
	}

	if err := s.next.Record(ctx, e); err != nil {
		return fmt.Errorf("tag early event: %w", err)
	}

	return nil
}

func (s *earlySink) early(e serverevent.Event) bool {
	at := e.At
	if at.IsZero() {
		at = s.now()
	}

	return at.Sub(s.started) < s.window
}
