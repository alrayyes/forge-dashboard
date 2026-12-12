package main

import (
	"context"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// hookFailureEvents keeps each webhook the server couldn't check, create or
// bring up to date, and each storage failure of the hook pass, as a webhook
// server event (#6741).
type hookFailureEvents struct {
	sink serverevent.Sink
}

// RecordHookFailure records f. A sink that refuses it loses the event.
func (r hookFailureEvents) RecordHookFailure(ctx context.Context, f dashboard.HookFailure) {
	attrs := map[string]string{"operation": string(f.Operation)}
	if f.Forge != "" {
		attrs["forge"] = string(f.Forge)
	}
	if f.Repo != "" {
		attrs["repo"] = f.Repo
	}
	if f.ErrorKind != "" {
		attrs["errorKind"] = string(f.ErrorKind)
	}
	_ = r.sink.Record(ctx, serverevent.Event{
		At: f.At, Type: serverevent.TypeWebhook, Severity: serverevent.SeverityWarn, Subject: "hook",
		Status: f.UpstreamStatus, Code: string(f.Outcome), Attrs: attrs,
	})
}
