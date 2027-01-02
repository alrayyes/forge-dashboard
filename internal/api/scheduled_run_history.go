package api

import (
	"context"
	"net/http"
	"time"
	"unicode/utf8"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// scheduledRunHistory is one scheduled workflow's run history as the API and
// the MCP tool answer it.
type scheduledRunHistory struct {
	Workflow        string                     `json:"workflow"`
	URL             string                     `json:"url"`
	DefaultBranch   string                     `json:"defaultBranch,omitempty"`
	OlderRunsUnread bool                       `json:"olderRunsUnread"`
	Items           []scheduledRunHistoryEntry `json:"items"`
}

type scheduledRunHistoryEntry struct {
	ID         int64                        `json:"id"`
	Trigger    dashboard.ScheduleRunTrigger `json:"trigger"`
	Status     dashboard.ScheduleRunStatus  `json:"status"`
	URL        string                       `json:"url"`
	Commit     string                       `json:"commit"`
	CreatedAt  *time.Time                   `json:"createdAt"`
	StartedAt  *time.Time                   `json:"startedAt"`
	FinishedAt *time.Time                   `json:"finishedAt"`
	Actor      string                       `json:"actor,omitempty"`
	Branch     string                       `json:"branch,omitempty"`
}

// resolveScheduledRunHistoryFor reads one scheduled workflow's run history, for
// a repository on the board only. Shared by handleScheduledRunHistory and the
// MCP get_scheduled_run_history tool so the two can't drift.
//
// A kept history answers while no delivery reported a run of the workflow since
// it was read.
func resolveScheduledRunHistoryFor(ctx context.Context, deps Deps, forge, fullName, workflow string) (scheduledRunHistory, *statusError) {
	var none scheduledRunHistory
	if len(workflow) > maxWorkflowFileLen || !dashboard.IsWorkflowFile(workflow) {
		return none, &statusError{status: http.StatusBadRequest, message: "workflow must be a workflow's file name, such as nightly.yml"}
	}
	owner, name, ok := splitFullName(fullName)
	if !ok || utf8.RuneCountInString(fullName) > maxRepoFullNameLen {
		return none, &statusError{status: http.StatusBadRequest, message: `fullName must be "owner/repo"`}
	}
	src, _, serr := lookupForgeSource(ctx, deps, forge)
	if serr != nil {
		return none, serr
	}
	historian, serr := capabilityFor[dashboard.ScheduleHistorian](src, forge, "doesn't support reading workflow runs")
	if serr != nil {
		return none, serr
	}
	if !trackedRepository(ctx, deps, forge, fullName) {
		return none, &statusError{status: http.StatusNotFound, message: untrackedMessage}
	}

	f := dashboard.Forge(forge)
	history, kept := deps.Service.KeptScheduleHistory(f, fullName, workflow)
	if !kept {
		start := deps.Service.StartRunRead(f, fullName, time.Now())
		var err error
		history, err = historian.WorkflowRunHistory(ctx, owner, name, workflow)
		if err != nil {
			warnReadFailed("scheduled run history fetch failed", src, owner, name, "forge", forge, "repo", fullName, "workflow", workflow, "error", err)

			return none, forgeReadErrorFor(ctx, deps, src, owner, name, err)
		}
		deps.Service.KeepScheduleHistory(f, fullName, workflow, start, history)
	}

	return scheduledRunHistoryOf(workflow, defaultBranchOf(deps, f, fullName), history), nil
}

// defaultBranchOf is the repository's default branch as the board has it, empty
// when it doesn't.
func defaultBranchOf(deps Deps, forge dashboard.Forge, fullName string) string {
	for _, b := range deps.Service.Get().MainBranches {
		if b.Forge == forge && b.FullName == fullName {
			return b.Branch
		}
	}

	return ""
}

func scheduledRunHistoryOf(workflow, defaultBranch string, history dashboard.ScheduleHistory) scheduledRunHistory {
	out := scheduledRunHistory{
		Workflow: workflow, URL: history.URL, DefaultBranch: defaultBranch,
		OlderRunsUnread: history.OlderRunsUnread, Items: make([]scheduledRunHistoryEntry, 0, len(history.Runs)),
	}
	for _, r := range history.Runs {
		out.Items = append(out.Items, scheduledRunHistoryEntry{
			ID: r.ID, Trigger: r.Trigger, Status: r.Status, URL: r.URL, Commit: r.Commit,
			CreatedAt: timeOrNil(r.CreatedAt), StartedAt: timeOrNil(r.StartedAt), FinishedAt: timeOrNil(r.FinishedAt),
			Actor: r.Actor, Branch: r.Branch,
		})
	}

	return out
}

// handleScheduledRunHistory serves resolveScheduledRunHistoryFor over HTTP. A
// GET that writes nothing to a forge.
func handleScheduledRunHistory(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		history, serr := resolveScheduledRunHistoryFor(r.Context(), deps, q.Get("forge"), q.Get("fullName"), q.Get("workflow"))
		if serr != nil {
			serr.write(w, r)

			return
		}

		writeJSON(w, http.StatusOK, history)
	}
}
