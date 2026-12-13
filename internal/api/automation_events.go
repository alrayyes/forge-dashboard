package api

import (
	"context"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// AutomationDecisionEvent is d as a server event: Info for what was decided,
// Warn for what failed or stopped.
func AutomationDecisionEvent(d dashboard.AutomationDecision) serverevent.Event {
	attrs := map[string]string{"forge": string(d.Forge), "repo": d.Repo}
	for k, v := range map[string]string{"action": string(d.Action), "reason": d.Reason, "job": d.Job} {
		if v != "" {
			attrs[k] = v
		}
	}
	if d.Number > 0 {
		attrs["number"] = strconv.Itoa(d.Number)
	}
	severity := serverevent.SeverityWarn
	switch d.Outcome { //nolint:exhaustive // every other outcome is a failure
	case dashboard.DecisionArmed, dashboard.DecisionCleared, dashboard.DecisionSkipped,
		dashboard.DecisionPostponed, dashboard.DecisionWaiting:
		severity = serverevent.SeverityInfo
	}

	return serverevent.Event{
		At: d.At, Type: serverevent.TypeAutomation, Severity: severity,
		Subject: string(d.By), Code: string(d.Outcome), Attrs: attrs,
	}
}

// recordAutomationDecision keeps a decision a request led the server to. A
// missing recorder loses the event, as it does anywhere else.
func recordAutomationDecision(ctx context.Context, deps Deps, d dashboard.AutomationDecision) {
	if deps.ServerEvents == nil {
		return
	}
	d.At = time.Now()
	_ = deps.ServerEvents.Record(context.WithoutCancel(ctx), AutomationDecisionEvent(d))
}

// recordRequestedIntent records what became of the user's request to arm or
// clear an app-held auto-merge: done when err is nil, undone otherwise.
func recordRequestedIntent(ctx context.Context, deps Deps, t actionTarget, done, undone dashboard.DecisionOutcome, err error) {
	d := dashboard.AutomationDecision{
		By: dashboard.AutomationAutoMerge, Outcome: done, Reason: "requested",
		Forge: dashboard.Forge(t.req.Forge), Repo: t.req.FullName, Number: t.req.Number,
	}
	if err != nil {
		d.Outcome = undone
	}
	recordAutomationDecision(ctx, deps, d)
}
