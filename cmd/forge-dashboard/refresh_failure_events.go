package main

import (
	"context"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// refreshFailureEvents keeps each failed full refresh as a forge-call server
// event (#6741). It is the adapter between the dashboard's port and the event
// store, so the dashboard knows nothing of either the store or its words.
type refreshFailureEvents struct {
	sink serverevent.Sink
}

// RecordRefreshFailure records f. A sink that refuses it loses the event, as it
// does for any other: the refresh must not wait on its own log.
func (r refreshFailureEvents) RecordRefreshFailure(ctx context.Context, f dashboard.RefreshFailure) {
	_ = r.sink.Record(ctx, serverevent.Event{
		At: f.At, Type: serverevent.TypeForgeCall, Severity: serverevent.SeverityWarn, Subject: "refresh",
		Status: f.UpstreamStatus, Code: string(f.ErrorKind), Attrs: refreshFailureAttrs(f),
	})
}

// refreshFailureAttrs are the facts of f, leaving out what it doesn't have.
func refreshFailureAttrs(f dashboard.RefreshFailure) map[string]string {
	attrs := map[string]string{"forge": string(f.Forge)}
	for k, v := range map[string]string{
		"errorKind": string(f.ErrorKind), "error": f.Error, "path": string(f.Path),
		"request": string(f.Request), "fault": string(f.Fault),
	} {
		if v != "" {
			attrs[k] = v
		}
	}
	if f.UpstreamStatus != 0 {
		attrs["upstreamStatus"] = strconv.Itoa(f.UpstreamStatus)
	}
	if f.Consecutive != 0 {
		attrs["consecutive"] = strconv.Itoa(f.Consecutive)
	}
	if f.LastReadAt != nil {
		attrs["lastReadAt"] = f.LastReadAt.UTC().Format(time.RFC3339)
	}
	if f.Installation != 0 {
		attrs["installation"] = strconv.FormatInt(f.Installation, 10)
	}

	return attrs
}
