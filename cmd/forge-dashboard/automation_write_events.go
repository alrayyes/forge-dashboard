package main

import (
	"context"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// The adapter takes the decisions too: the dashboard looks for this at run time,
// so a mismatch would otherwise lose them quietly.
var (
	_ dashboard.AutomationDecisionRecorder = automationWriteEvents{}
	_ dashboard.BranchStatusRecorder       = automationWriteEvents{}
)

// automationWriteEvents keeps each write the server made to a forge on its own
// as a forge-call server event (#6741), shaped like the ones a user's writes
// make, with what did it as the initiator.
type automationWriteEvents struct {
	sink serverevent.Sink
}

// RecordAutomationWrite records w. The forge's own error text is left out, as
// it can name an address or a token. A sink that refuses the event loses it.
func (r automationWriteEvents) RecordAutomationWrite(ctx context.Context, w dashboard.AutomationWrite) {
	e := serverevent.Event{
		At: w.At, Type: serverevent.TypeForgeCall, Severity: serverevent.SeverityInfo,
		Subject: w.Operation, Code: "done",
		Attrs: map[string]string{
			"forge": string(w.Forge), "repo": w.Repo, "number": strconv.Itoa(w.Number), "initiator": string(w.By),
		},
	}
	if w.Command != "" {
		e.Attrs["command"] = w.Command
	}
	if w.Err != nil {
		e.Severity, e.Code = serverevent.SeverityWarn, "failed"
	}
	_ = r.sink.Record(ctx, e)
}

// RecordAutomationDecision records d.
func (r automationWriteEvents) RecordAutomationDecision(ctx context.Context, d dashboard.AutomationDecision) {
	_ = r.sink.Record(ctx, api.AutomationDecisionEvent(d))
}

// RecordBranchStatus records c as a branch_status event (#7919): the status it
// went from and to, what read it and when that read began. A check's name or
// output is never part of it.
func (r automationWriteEvents) RecordBranchStatus(ctx context.Context, c dashboard.BranchStatusChange) {
	code := "changed"
	if c.Discarded {
		code = "discarded"
	}
	attrs := map[string]string{
		"forge": string(c.Forge), "repo": c.Repo, "branch": c.Branch,
		"from": string(c.From), "to": string(c.To), "source": string(c.Source),
	}
	for k, t := range map[string]time.Time{"observed_at": c.ObservedAt, "held_observed_at": c.HeldObservedAt} {
		if !t.IsZero() {
			attrs[k] = t.UTC().Format("2006-01-02T15:04:05.000Z")
		}
	}
	_ = r.sink.Record(ctx, serverevent.Event{
		At: c.At, Type: serverevent.TypeBranchStatus, Severity: serverevent.SeverityInfo,
		Subject: "main_branch", Code: code, Attrs: attrs,
	})
}
