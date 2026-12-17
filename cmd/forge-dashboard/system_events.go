package main

import (
	"context"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// serveRecorded runs serve between two system events (#6741), so a reader can
// tell a restart from a guess. Each happens once a process, so neither needs
// coalescing. The error serve ends with is left out of the event, as it can
// name an address.
func serveRecorded(ctx context.Context, sink serverevent.Sink, version string, started time.Time, serve func(context.Context) error) error {
	record := func(e serverevent.Event) {
		e.Type, e.Subject, e.Attrs = serverevent.TypeSystem, "server", map[string]string{"version": version}
		// The buffer never blocks, and the stop is recorded after the signal
		// has cancelled ctx.
		_ = sink.Record(context.WithoutCancel(ctx), e)
	}

	record(serverevent.Event{Code: "starting"})
	err := serve(ctx)
	stop := serverevent.Event{Code: "stopped", DurationMS: time.Since(started).Milliseconds()}
	if err != nil {
		stop.Severity, stop.Code = serverevent.SeverityError, "failed"
	}
	record(stop)

	return err
}

// recordDraining records that the server was told to stop and has begun to
// answer /readyz 503 on purpose, so the events after it read as a restart and
// not as a fault. It happens once a process.
func recordDraining(ctx context.Context, sink serverevent.Sink, version string) {
	// The buffer never blocks; the signal has cancelled ctx by now.
	_ = sink.Record(context.WithoutCancel(ctx), serverevent.Event{
		Type: serverevent.TypeSystem, Subject: "server", Code: "draining",
		Attrs: map[string]string{"version": version},
	})
}
