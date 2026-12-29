package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// The milestone write endpoints: close and reopen. Both change the state only.
// Closing a milestone leaves its open issues open, in that milestone.

// handleMilestoneClose closes the named milestone.
func handleMilestoneClose(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		runMilestoneStateAction(w, r, deps, dashboard.MilestoneClosed, forgeWrite{operation: "close_milestone"})
	}
}

// handleMilestoneReopen reopens the named milestone: the undo for
// handleMilestoneClose.
func handleMilestoneReopen(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		runMilestoneStateAction(w, r, deps, dashboard.MilestoneOpen, forgeWrite{operation: "reopen_milestone"})
	}
}

// runMilestoneStateAction sets one milestone's state, records the write and
// shows the new state without waiting for a forge read.
func runMilestoneStateAction(w http.ResponseWriter, r *http.Request, deps Deps, state dashboard.MilestoneState, write forgeWrite) {
	t, ok := readActionTarget(w, r)
	if !ok {
		return
	}
	if t.req.Number < 1 {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("number", "number must be a positive integer"))

		return
	}
	src, _, ok := forgeSource(w, r, deps, t.req.Forge)
	if !ok {
		return
	}
	setter, ok := capabilityOf[dashboard.MilestoneStateSetter](w, src, t.req.Forge, "doesn't support closing or reopening milestones")
	if !ok {
		return
	}

	err := setter.SetMilestoneState(r.Context(), t.owner, t.name, t.req.Number, state)
	write.forge, write.repo, write.milestone, write.err = t.req.Forge, t.req.FullName, t.req.Number, err
	recordForgeWrite(r.Context(), deps, write)
	if err != nil {
		refuseMilestoneAction(w, write.operation, t, err)

		return
	}
	showMilestoneState(r.Context(), deps, t, state)

	w.WriteHeader(http.StatusNoContent)
}

// showMilestoneState stores what the forge accepted and pushes it. The write
// is made whether or not the caller is still waiting, so storing it must not
// stop with the request.
func showMilestoneState(ctx context.Context, deps Deps, t actionTarget, state dashboard.MilestoneState) {
	forge := dashboard.Forge(t.req.Forge)
	ctx = context.WithoutCancel(ctx)
	repo, err := deps.SettingsStore.MilestoneRepoName(ctx, forge, t.req.FullName)
	if err == nil {
		err = deps.SettingsStore.SetMilestoneState(ctx, forge, repo, t.req.Number, state, time.Now())
	}
	if err != nil {
		slog.Warn("storing a milestone's state failed", "forge", forge, "repo", repo, "number", t.req.Number, "error", err)
	}
	// A kept milestone dialog page still says the old state.
	deps.Service.RecordDetailsDoubt(forge, repo)
	deps.Service.MilestonesChanged()
	deps.Service.Republish()
}

// refuseMilestoneAction answers a refused milestone write with the shared
// ActionError.
func refuseMilestoneAction(w http.ResponseWriter, operation string, t actionTarget, err error) {
	slog.Warn("milestone state change failed",
		"operation", operation, "forge", t.req.Forge, "repo", t.req.FullName, "number", t.req.Number, "error", err)

	refusal := dashboard.ClassifyForgeRefusal(err)
	if clientErr, ok := errors.AsType[*dashboard.ClientError](err); ok && clientErr.Kind == dashboard.ForgeErrorNotFound {
		refusal.Message = "The forge couldn't find this milestone, or the token can't see it."
	}
	writeRefusal(w, clientErrorStatus(err), refusal, err, "forge", t.req.Forge, "repo", t.req.FullName, "number", t.req.Number)
}
