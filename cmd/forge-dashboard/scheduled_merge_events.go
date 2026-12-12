package main

import (
	"context"
	"strconv"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// scheduledMergeEvents keeps what the server saw of the merges forges hold as
// server events (#7187).
type scheduledMergeEvents struct {
	sink serverevent.Sink
}

// RecordScheduledMerge records e. A sink that refuses the event loses it.
func (r scheduledMergeEvents) RecordScheduledMerge(ctx context.Context, e dashboard.ScheduledMergeEvent) {
	severity := serverevent.SeverityInfo
	if e.Outcome == dashboard.ScheduledMergeNotMerged {
		severity = serverevent.SeverityWarn
	}
	_ = r.sink.Record(ctx, serverevent.Event{
		At: e.At, Type: serverevent.TypeScheduledMerge, Severity: severity,
		Subject: "scheduled_merge", Code: string(e.Outcome),
		Attrs: map[string]string{
			"forge": string(e.Forge), "repo": e.Repo, "number": strconv.Itoa(e.Number),
			"head": e.HeadSHA, "mergeStatus": string(e.MergeStatus), "ci": string(e.CI),
		},
	})
}
