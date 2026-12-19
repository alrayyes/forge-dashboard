package main

import (
	"context"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// branchStatusEvents keeps each change to a default branch's status, and each
// read of one the board dropped as too old, as system server events (#7919).
// An event holds names, statuses and times, never a check's output.
type branchStatusEvents struct {
	sink serverevent.Sink
}

// RecordBranchStatusChange records c. A sink that refuses it loses the event.
func (r branchStatusEvents) RecordBranchStatusChange(ctx context.Context, c dashboard.BranchStatusChange) {
	_ = r.sink.Record(ctx, serverevent.Event{
		At: c.At, Type: serverevent.TypeSystem, Severity: serverevent.SeverityInfo, Subject: "branch_status", Code: "changed",
		Attrs: map[string]string{
			"forge": string(c.Forge), "repo": c.Repo, "branch": c.Branch,
			"from": string(c.From), "to": string(c.To), "source": c.Source,
		},
	})
}

// RecordBranchStatusDiscard records d.
func (r branchStatusEvents) RecordBranchStatusDiscard(ctx context.Context, d dashboard.BranchStatusDiscard) {
	attrs := map[string]string{
		"forge": string(d.Forge), "repo": d.Repo, "branch": d.Branch, "source": d.Source,
		"keptSource": d.KeptSource, "observedAt": d.At.UTC().Format(time.RFC3339),
	}
	if !d.KeptAt.IsZero() {
		attrs["keptAt"] = d.KeptAt.UTC().Format(time.RFC3339)
	}
	_ = r.sink.Record(ctx, serverevent.Event{
		At: d.At, Type: serverevent.TypeSystem, Severity: serverevent.SeverityInfo, Subject: "branch_status", Code: "discarded", Attrs: attrs,
	})
}
