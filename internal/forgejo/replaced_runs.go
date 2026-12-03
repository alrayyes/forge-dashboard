package forgejo

import (
	"slices"
	"strings"
	"time"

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
// run the job or has not reported it yet. So does a failed job run again after
// every run that replaced it had stopped (readRanAgain). A job can also be taken over on its
// own, whatever became of its run (outdate). The zero value replaces nothing.
type replacement struct {
	// runs are the ids of the replaced runs.
	runs map[int64]bool
	// standing is the (run number, position) of every job a status points at,
	// and named the run numbers some status points at.
	standing map[[2]int64]bool
	named    map[int64]bool
	// ranAgain is when the latest attempt of a job that was run again started,
	// by (run number, position), and revived the jobs of replaced runs that
	// count again for it. Both are filled by readRanAgain.
	ranAgain map[[2]int64]time.Time
	revived  map[[2]int64]bool
	// outdated is the (run number, position) of every job outdate took over.
	outdated map[[2]int64]bool
}

// workflowKey is what a newer run has to share with an older one to take
// anything over from it: the workflow file and the event. It is empty for a run
// that names no file, which nothing is taken over from.
func workflowKey(r *gitea.ActionWorkflowRun) string {
	file, _, _ := strings.Cut(r.Path, "@")
	if file == "" {
		return ""
	}

	return file + " " + r.Event
}

// newerRunsOf is the runs of run's workflow and event with a higher number. A
// run with no number, from an older Forgejo, has none.
func newerRunsOf(run *gitea.ActionWorkflowRun, runs []*gitea.ActionWorkflowRun) []*gitea.ActionWorkflowRun {
	key := workflowKey(run)
	if key == "" || run.RunNumber == 0 {
		return nil
	}

	return slices.DeleteFunc(slices.Clone(runs), func(r *gitea.ActionWorkflowRun) bool {
		return r.RunNumber <= run.RunNumber || workflowKey(r) != key
	})
}

// replacementOf reads which of runs are replaced against statuses, the latest
// one of each context. All of a commit's statuses are needed: a job whose
// status was not read would look replaced.
func replacementOf(runs []*gitea.ActionWorkflowRun, statuses []*gitea.Status) replacement {
	checks := make([]dashboard.Check, len(runs))
	for i, r := range runs {
		if key := workflowKey(r); key != "" {
			checks[i] = dashboard.Check{RunName: key, RunNumber: r.RunNumber}
		}
		if checkStateFromWorkflowStatus(r.Status) == dashboard.CheckCancelled {
			checks[i].Run = &dashboard.RunFacts{Conclusion: dashboard.CheckConclusionCancelled}
		}
	}

	out := replacement{runs: map[int64]bool{}, outdated: map[[2]int64]bool{}, ranAgain: map[[2]int64]time.Time{}, revived: map[[2]int64]bool{}}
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
	return r.outdated[[2]int64{run.RunNumber, int64(position)}] || r.replacedJob(run, position)
}

// replacedJob is dropsJob for a job that went with its run.
func (r replacement) replacedJob(run *gitea.ActionWorkflowRun, position int) bool {
	key := [2]int64{run.RunNumber, int64(position)}

	return r.runs[run.ID] && !r.standing[key] && !r.revived[key]
}

// outdate takes over single jobs a newer run of the same workflow and event
// reported again, which a partly cancelled run needs: it reads as cancelled, so
// it replaces no run (#5284). jobs holds the job lists read, by run id. A job
// that failed goes when a newer one of its name passed and no status points at
// the older one any more, as one does after it ran again. A job skipped both
// times goes whatever points at it: Forgejo writes no new status when a job's
// state and description are unchanged, so the status still names the older one.
// A newer run that had stopped before the job was run again takes nothing.
// A job cancelled or not reported since says nothing, and neither does a name
// two jobs of a run share, as they share a status context too. Nothing goes
// when the statuses were not read whole.
func (r replacement) outdate(runs []*gitea.ActionWorkflowRun, jobs map[int64][]*gitea.ActionWorkflowJob) {
	if r.standing == nil {
		return
	}
	for _, run := range runs {
		newer := newerRunsOf(run, runs)
		for name, position := range soleJobs(jobs[run.ID]) {
			key := [2]int64{run.RunNumber, int64(position)}
			state := checkStateFromWorkflowStatus(jobs[run.ID][position].Status)
			var since dashboard.CheckState
			switch {
			case state == dashboard.CheckFailure && !r.standing[key]:
				since = dashboard.CheckSuccess
			case state == dashboard.CheckSkipped:
				since = dashboard.CheckSkipped
			default:
				continue
			}
			if slices.ContainsFunc(newer, func(n *gitea.ActionWorkflowRun) bool {
				at, ok := soleJobs(jobs[n.ID])[name]

				return ok && !r.replacedJob(n, at) && !r.ranAgainAfter(key, n) && checkStateFromWorkflowStatus(jobs[n.ID][at].Status) == since
			}) {
				r.outdated[key] = true
			}
		}
	}
}

// soleJobs is the position of each job whose name no other job in jobs has.
func soleJobs(jobs []*gitea.ActionWorkflowJob) map[string]int {
	count := map[string]int{}
	for _, j := range jobs {
		count[j.Name]++
	}
	out := map[string]int{}
	for position, j := range jobs {
		if count[j.Name] == 1 {
			out[j.Name] = position
		}
	}

	return out
}

// current is runs without the replaced ones, whose jobs with no status are not
// waited for.
func (r replacement) current(runs []*gitea.ActionWorkflowRun) []*gitea.ActionWorkflowRun {
	return slices.DeleteFunc(slices.Clone(runs), func(run *gitea.ActionWorkflowRun) bool { return r.runs[run.ID] })
}
