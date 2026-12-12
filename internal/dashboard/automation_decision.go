package dashboard

import (
	"context"
	"sync"
	"time"
)

// DecisionOutcome is what an automation decided, or what it failed to do.
type DecisionOutcome string

// The outcomes recorded.
const (
	DecisionArmed     DecisionOutcome = "armed"
	DecisionCleared   DecisionOutcome = "cleared"
	DecisionSkipped   DecisionOutcome = "skipped"
	DecisionFailed    DecisionOutcome = "failed"
	DecisionRefused   DecisionOutcome = "refused"
	DecisionPostponed DecisionOutcome = "postponed"
	DecisionWaiting   DecisionOutcome = "waiting"
	// The rest are changes the server meant to make to what it keeps, and
	// couldn't.
	DecisionNotArmed       DecisionOutcome = "not_armed"
	DecisionNotCleared     DecisionOutcome = "not_cleared"
	DecisionNotQueued      DecisionOutcome = "not_queued"
	DecisionNotRescheduled DecisionOutcome = "not_rescheduled"
	DecisionNotRecorded    DecisionOutcome = "not_recorded"
	DecisionNotAdvanced    DecisionOutcome = "not_advanced"
	DecisionNotEnded       DecisionOutcome = "not_ended"
)

// AutomationDecision is one thing an automation decided that is no write to a
// forge: those are AutomationWrite.
type AutomationDecision struct {
	At      time.Time
	By      Automation
	Outcome DecisionOutcome
	Forge   Forge
	Repo    string
	Number  int
	// Action is the queued action, empty otherwise.
	Action ActionName
	// Reason is a fixed word, never an error's text.
	Reason string
	// Job is the merge-stack job, empty otherwise.
	Job string
}

// AutomationDecisionRecorder is an AutomationWriteRecorder that also takes the
// decisions. It must not block.
type AutomationDecisionRecorder interface {
	RecordAutomationDecision(ctx context.Context, d AutomationDecision)
}

// decisionGuard remembers the repeatable decisions recorded lately.
type decisionGuard struct {
	mu   sync.Mutex
	seen map[AutomationDecision]time.Time
}

// repeatable are the outcomes a refresh or retry loop can reach again and
// again. Each of the others happens once, so every one is news.
var repeatable = map[DecisionOutcome]bool{
	DecisionPostponed: true, DecisionWaiting: true, DecisionNotCleared: true,
	DecisionNotRescheduled: true, DecisionNotRecorded: true, DecisionNotAdvanced: true, DecisionNotEnded: true,
}

// repeats says whether d was already recorded within the window, and notes it
// otherwise.
func (g *decisionGuard) repeats(d AutomationDecision) bool {
	at := d.At
	d.At = time.Time{}

	g.mu.Lock()
	defer g.mu.Unlock()
	for k, seen := range g.seen {
		if at.Sub(seen) >= automationRepeatWindow {
			delete(g.seen, k)
		}
	}
	if !repeatable[d.Outcome] {
		return false
	}
	if _, ok := g.seen[d]; ok {
		return true
	}
	if g.seen == nil {
		g.seen = map[AutomationDecision]time.Time{}
	}
	g.seen[d] = at

	return false
}

// recordDecision hands d to the recorder, if it takes decisions. One made
// while the call is being cut off is left out: the server stopping is no
// failure of the automation.
func (a *Aggregator) recordDecision(ctx context.Context, d AutomationDecision) {
	r, ok := a.automationWrites.(AutomationDecisionRecorder)
	if !ok || ctx.Err() != nil {
		return
	}
	d.At = a.now()
	if a.automationDecisions.repeats(d) {
		return
	}
	r.RecordAutomationDecision(ctx, d)
}
