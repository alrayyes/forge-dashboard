package dashboard

import (
	"slices"
	"sync"
	"time"
)

// runReportEvent is the webhook event that reports a workflow run from its
// start to its end.
const runReportEvent = "workflow_run"

// WorkflowRunSeen is a delivery's word that a run of a workflow changed. An
// empty Workflow says the delivery didn't name it, so it may be any of them.
type WorkflowRunSeen struct {
	Forge    Forge
	Repo     string
	Workflow string
}

// keptHistory is one workflow's kept run history: what was read, when the read
// began and whether the repo's webhooks reported runs then.
type keptHistory struct {
	history ScheduleHistory
	began   time.Time
	hooked  bool
}

// keptHistoryStore is the run histories read last, and when a delivery last
// reported a run of each workflow. In memory only, as the reads of details are:
// a restart forgets what was delivered while it was down. The zero value is
// ready.
type keptHistoryStore struct {
	mu    sync.Mutex
	reads map[WorkflowRunSeen]keptHistory
	ran   map[WorkflowRunSeen]time.Time
}

// runsReported says the repo's webhook reports runs of its workflows as they
// change. Forgejo's reports a run only once it ended.
func (a *Aggregator) runsReported(forge Forge, repo string) bool {
	if c, _ := CapabilitiesOf(forge); !c.RunsViaWebhook {
		return false
	}
	hooked := slices.ContainsFunc(a.Get().Repos, func(r Repo) bool {
		return r.Forge == forge && r.FullName == repo && r.HasWebhook
	})
	if !hooked {
		return false
	}
	reporter := a.webhookEventsFor(forge)
	if reporter == nil {
		return true
	}
	events, confirmed := reporter.WebhookEvents(repo)

	return confirmed && (slices.Contains(events, "*") || slices.Contains(events, runReportEvent))
}

// StartRunRead samples the repo's webhooks before a read of a run history that
// began at began.
func (a *Aggregator) StartRunRead(forge Forge, repo string, began time.Time) ReadStart {
	return ReadStart{Began: began, Hooked: a.runsReported(forge, repo)}
}

// KeepScheduleHistory keeps a workflow's history, read from start. A read that
// began before the kept one is ignored, and the oldest goes once there are
// more than maxKeptDetails.
func (a *Aggregator) KeepScheduleHistory(forge Forge, repo, workflow string, start ReadStart, history ScheduleHistory) {
	hooked := start.Hooked && a.runsReported(forge, repo)
	s := &a.keptHistories
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.reads == nil {
		s.reads = map[WorkflowRunSeen]keptHistory{}
	}
	key := WorkflowRunSeen{forge, repo, workflow}
	if kept, ok := s.reads[key]; ok && kept.began.After(start.Began) {
		return
	}
	s.reads[key] = keptHistory{history: history, began: start.Began, hooked: hooked}
	for len(s.reads) > maxKeptDetails {
		var oldest WorkflowRunSeen
		var oldestAt time.Time
		for k, v := range s.reads {
			if oldestAt.IsZero() || v.began.Before(oldestAt) {
				oldest, oldestAt = k, v.began
			}
		}
		delete(s.reads, oldest)
	}
}

// KeptScheduleHistory is the kept history of a workflow when it can be answered
// with: no run of the workflow was reported since its read began, and either
// the read is less than keptDetailsWindow old, or the repo's webhook has
// reported runs all along and every listed run is over.
func (a *Aggregator) KeptScheduleHistory(forge Forge, repo, workflow string) (ScheduleHistory, bool) {
	works := a.runsReported(forge, repo)
	s := &a.keptHistories
	s.mu.Lock()
	defer s.mu.Unlock()

	key := WorkflowRunSeen{forge, repo, workflow}
	kept, ok := s.reads[key]
	if !ok {
		return ScheduleHistory{}, false
	}
	settled := kept.began.Add(-detailsReadLag)
	for _, k := range []WorkflowRunSeen{key, {Forge: forge, Repo: repo}} {
		if at, seen := s.ran[k]; seen && !at.Before(settled) {
			return ScheduleHistory{}, false
		}
	}
	if !works && kept.hooked {
		// What the hook missed while it was broken stays missed once repaired.
		kept.hooked = false
		s.reads[key] = kept
	}
	if kept.hooked && !a.gapSince(forge, repo, kept.began) && !anyRunNotOver(kept.history.Runs) {
		return kept.history, true
	}

	return kept.history, a.now().Sub(kept.began) < keptDetailsWindow
}

// anyRunNotOver says a listed run can still change without a delivery saying so:
// GitHub sends no workflow_run when a run starts waiting for approval.
func anyRunNotOver(runs []HistoryRun) bool {
	return slices.ContainsFunc(runs, func(r HistoryRun) bool { return r.FinishedAt.IsZero() })
}

// RecordWorkflowRun notes that a delivery reported a run of a workflow.
func (a *Aggregator) RecordWorkflowRun(forge Forge, repo, workflow string) {
	s := &a.keptHistories
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.ran == nil {
		s.ran = map[WorkflowRunSeen]time.Time{}
	}
	s.ran[WorkflowRunSeen{forge, repo, workflow}] = a.now()
}
