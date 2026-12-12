package main

import (
	"context"
	"strconv"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// The adapter takes the decisions too: the dashboard looks for this at run time,
// so a mismatch would otherwise lose them quietly.
var _ dashboard.AutomationDecisionRecorder = automationWriteEvents{}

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
