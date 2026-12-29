package dashboard

import (
	"context"
	"slices"
	"time"
)

// ScheduledRunRerunner is implemented by a ForgeClient (or, for github.Client,
// a Source directly) that can rerun the failed jobs of one run it is given by
// id. Checked by type assertion, like DefaultBranchRerunner. A caller takes the
// id from what this server holds, never from a request.
type ScheduledRunRerunner interface {
	RerunScheduledRun(ctx context.Context, owner, name string, runID int64) error
}

// ScheduledRerunCode is why a failed scheduled run can't be rerun from here.
type ScheduledRerunCode string

// The values of components.schemas.ScheduledRerun.code.
const (
	ScheduledRerunForgeUnreachable ScheduledRerunCode = "forge_unreachable"
	ScheduledRerunRateLimited      ScheduledRerunCode = "rate_limited"
	ScheduledRerunUnsupported      ScheduledRerunCode = "rerun_unsupported"
	ScheduledRerunWorkflowDisabled ScheduledRerunCode = "workflow_disabled"
	ScheduledRerunTooOld           ScheduledRerunCode = "run_too_old"
)

// githubRerunWindow is how long GitHub lets a run be rerun for:
// https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs
const githubRerunWindow = 30 * 24 * time.Hour

// ScheduledRerun is whether one failed scheduled run can be rerun. Code and
// Reason are empty when it can.
type ScheduledRerun struct {
	RunID     int64              `json:"runId"`
	Available bool               `json:"available"`
	Code      ScheduledRerunCode `json:"code,omitempty"`
	Reason    string             `json:"reason,omitempty"`
}

// ScheduledRerunOf works out whether run can be rerun at now. turnedOff says
// its workflow is turned off, and forges is the health of every forge. It reads
// nothing from a forge, so a connection without the permission to rerun is only
// found out by asking.
//
// The age is counted from when the run last finished, the one time kept. A run
// that was rerun before may be older than that says, and GitHub then refuses.
func ScheduledRerunOf(run ScheduledRun, turnedOff bool, forges []ForgeHealth, now time.Time) ScheduledRerun {
	out := ScheduledRerun{RunID: run.RunID}
	out.Code, out.Reason = scheduledRerunBlock(run, turnedOff, HostsOf(forges, run.Forge), now)
	out.Available = out.Code == ""

	return out
}

// scheduledRerunBlock is the first thing in the way, or two empty strings. As
// in AllowedActionsOn, a health matter counts only when every host of the kind
// has it, and no host says nothing against the run.
func scheduledRerunBlock(run ScheduledRun, turnedOff bool, hosts []ForgeHealth, now time.Time) (ScheduledRerunCode, string) {
	every := func(match func(ForgeHealth) bool) bool {
		return len(hosts) > 0 && !slices.ContainsFunc(hosts, func(h ForgeHealth) bool { return !match(h) })
	}
	switch {
	case every(func(h ForgeHealth) bool { return !ClaimOf(ClaimAction, h, true).ActionsOpen }):
		return ScheduledRerunForgeUnreachable, ClaimOf(ClaimAction, hosts[0], true).Reason
	case every(func(h ForgeHealth) bool {
		lock := ActionLockOf(h, now)

		return lock != nil && slices.Contains(lock.Actions, ActionRerunChecks)
	}):
		return ScheduledRerunRateLimited, rateLimitedWords
	case every(func(h ForgeHealth) bool { return h.RerunChecksBlocked != "" }):
		return ScheduledRerunUnsupported, hosts[0].RerunChecksBlocked
	case turnedOff:
		return ScheduledRerunWorkflowDisabled, "The workflow is turned off. Turn it on at the forge to rerun it."
	case run.Forge == ForgeGitHub && !run.FinishedAt.IsZero() && now.Sub(run.FinishedAt) > githubRerunWindow:
		return ScheduledRerunTooOld, "GitHub only reruns a run for 30 days, and this one is older."
	}

	return "", ""
}
