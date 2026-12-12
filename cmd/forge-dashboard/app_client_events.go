package main

import (
	"context"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// appClientFailureWindow is how often a GitHub App installation client that
// cannot be built is recorded: every source build tries each of them again.
const appClientFailureWindow = 5 * time.Minute

// appClientFailures keeps those failures as auth server events (#6741), with
// no installation id and no error text.
type appClientFailures struct {
	coalescer *serverevent.Coalescer
}

func newAppClientFailures(sink serverevent.Sink, now func() time.Time) *appClientFailures {
	return &appClientFailures{coalescer: serverevent.NewCoalescer(sink, appClientFailureWindow, now)}
}

// record records one failure. A nil receiver records nothing.
func (f *appClientFailures) record(ctx context.Context) {
	if f == nil {
		return
	}

	// The buffer this records into never blocks and never fails.
	_ = f.coalescer.Record(ctx, "client_failed", serverevent.Event{
		Type: serverevent.TypeAuth, Severity: serverevent.SeverityWarn, Subject: "installations",
		Code: "client_failed", Attrs: map[string]string{"provider": "github"},
	})
}
