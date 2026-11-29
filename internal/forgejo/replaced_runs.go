package forgejo

import (
	"slices"
	"strings"

	gitea "code.gitea.io/sdk/gitea"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// replacement is what a newer run took over on a pull request's head commit. A
// run is replaced when a newer run of the same workflow file, started by the
// same event, exists (dashboard.SupersededRuns, the default branch's rule, so a
// run that was only cancelled replaces nothing). The event is part of it: one
// that posts a commit status names it in the context, so runs of two events
// report side by side. Some post none, such as workflow_dispatch, schedule and
// reviews. A job of a replaced run that a commit status still points at stays:
// it is the forge's latest word for that context, as when the newer run did not
// run the job or has not reported it yet. The zero value replaces nothing.
type replacement struct {
	// runs are the ids of the replaced runs.
	runs map[int64]bool
	// standing is the (run number, position) of every job a status points at,
	// and named the run numbers some status points at.
	standing map[[2]int64]bool
	named    map[int64]bool
}

// replacementOf reads which of runs are replaced against statuses, the latest
// one of each context. All of a commit's statuses are needed: a job whose
// status was not read would look replaced.
func replacementOf(runs []*gitea.ActionWorkflowRun, statuses []*gitea.Status) replacement {
	checks := make([]dashboard.Check, len(runs))
	for i, r := range runs {
		file, _, _ := strings.Cut(r.Path, "@")
		if file != "" {
			checks[i] = dashboard.Check{RunName: file + " " + r.Event, RunNumber: r.RunNumber}
		}
		if checkStateFromWorkflowStatus(r.Status) == dashboard.CheckCancelled {
			checks[i].Run = &dashboard.RunFacts{Conclusion: dashboard.CheckConclusionCancelled}
		}
	}

	out := replacement{runs: map[int64]bool{}}
	for i, gone := range dashboard.SupersededRuns(checks) {
		if gone {
			out.runs[runs[i].ID] = true
		}
	}
	out.standing, out.named = statusedJobs(statuses)

	return out
}

// dropsRun reports a replaced run no status points at: none of it counts.
func (r replacement) dropsRun(run *gitea.ActionWorkflowRun) bool {
	return r.runs[run.ID] && !r.named[run.RunNumber]
}

// dropsJob reports a job, at position in run's job list, that no longer counts.
func (r replacement) dropsJob(run *gitea.ActionWorkflowRun, position int) bool {
	return r.runs[run.ID] && !r.standing[[2]int64{run.RunNumber, int64(position)}]
}

// current is runs without the replaced ones, whose jobs with no status are not
// waited for.
func (r replacement) current(runs []*gitea.ActionWorkflowRun) []*gitea.ActionWorkflowRun {
	return slices.DeleteFunc(slices.Clone(runs), func(run *gitea.ActionWorkflowRun) bool { return r.runs[run.ID] })
}
