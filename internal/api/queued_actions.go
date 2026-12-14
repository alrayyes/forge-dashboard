package api

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

var errCouldNotLoadQueuedActions = errors.New("could not load queued actions")

// queuedBotRebase asks for whichever rebase the pull request's bot takes. It
// is turned into that action before anything is stored, so the queue, the
// runner and a client listing it only ever see the bot's own action.
const queuedBotRebase dashboard.ActionName = "bot_rebase"

// queuedActionRequest matches components.schemas.QueuedActionRequest.
type queuedActionRequest struct {
	Action   dashboard.ActionName `json:"action"`
	Forge    string               `json:"forge"`
	FullName string               `json:"fullName"`
	Number   int                  `json:"number"`
}

// handleQueuedActionsList implements GET /api/v1/queued-actions: the signed-in
// queue, waiting and finished. There is one queue per instance.
func handleQueuedActionsList(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		items, err := resolveQueuedActionsFor(r.Context(), deps)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, errorBody(err.Error()))

			return
		}

		writeJSON(w, http.StatusOK, items)
	}
}

// queuedActionsResponse is what the list_queued_actions MCP tool returns: the
// endpoint's array under a key, since an MCP tool's structured output is an
// object.
type queuedActionsResponse struct {
	QueuedActions []dashboard.QueuedAction `json:"queuedActions"`
}

// resolveQueuedActionsFor is the instance's queue, shared by the HTTP handler
// and the MCP tool so both answer the same.
// The store returns an empty, never nil, slice, so nothing queued encodes as [].
func resolveQueuedActionsFor(ctx context.Context, deps Deps) ([]dashboard.QueuedAction, error) {
	items, err := deps.SettingsStore.QueuedActions(ctx)
	if err != nil {
		slog.Error("could not list queued actions", "error", err)

		return nil, errCouldNotLoadQueuedActions
	}

	return publicQueuedActions(items), nil
}

// handleQueuedActionsCreate implements POST /api/v1/queued-actions (#756). It
// stores the intent and does nothing on the forge: the scheduler runs it once
// the forge's budget is back, after re-reading the pull request.
//
// Every refusal here is for a reason that keeps the unattended write safe:
// only the safe, idempotent actions are queueable, the forge must really be
// limited (otherwise the action can simply be taken), and the pull request
// must be on this user's board and offer the action now.
func handleQueuedActionsCreate(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req queuedActionRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

			return
		}
		if !validQueuedActionRequest(w, req) {
			return
		}

		if req.Action == queuedBotRebase {
			action, ok := botRebaseAction(w, r, deps, req)
			if !ok {
				return
			}
			req.Action = action
		}

		pr, runAt, ok := queueableTarget(r, w, deps, req)
		if !ok {
			return
		}
		now := time.Now()

		item, created, err := deps.SettingsStore.EnqueueQueuedAction(r.Context(), dashboard.QueuedAction{
			Action: req.Action, Forge: pr.Forge, Repo: req.FullName, Number: req.Number,
			Status: dashboard.QueuedWaiting, RunAt: runAt.UTC(), CreatedAt: now.UTC(),
		})
		if err != nil {
			slog.Error("could not queue action", "error", err)
			recordAutomationDecision(r.Context(), deps, dashboard.AutomationDecision{
				By: dashboard.AutomationQueuedAction, Outcome: dashboard.DecisionNotQueued, Reason: "store_failed",
				Forge: pr.Forge, Repo: req.FullName, Number: req.Number, Action: req.Action,
			})
			writeJSON(w, http.StatusInternalServerError, errorBody("could not queue the action"))

			return
		}
		if !created {
			writeJSON(w, http.StatusOK, publicQueuedAction(item))

			return
		}

		deps.Service.QueuedActionsChanged()
		writeJSON(w, http.StatusCreated, publicQueuedAction(item))
	}
}

// botRebaseAction is the rebase the bot that opened the pull request takes. It
// refuses as the bot-rebase endpoint does, and answers itself when it does.
func botRebaseAction(w http.ResponseWriter, r *http.Request, deps Deps, req queuedActionRequest) (dashboard.ActionName, bool) {
	if _, found := deps.Service.FindPullRequest(dashboard.Forge(req.Forge), req.FullName, req.Number); !found {
		writeNotOnBoard(w)

		return "", false
	}
	bot, ok := botOfTarget(w, r, deps, actionTarget{
		req: pullRequestActionRequest{Forge: req.Forge, FullName: req.FullName, Number: req.Number},
	})
	if !ok {
		return "", false
	}
	if !dashboard.BotSupports(bot, dashboard.Forge(req.Forge), dashboard.BotRebase) {
		writeUnsupported(w, bot, dashboard.BotRebase)

		return "", false
	}
	if bot == dashboard.BotDependabot {
		return dashboard.ActionDependabotRebase, true
	}

	return dashboard.ActionRenovateRebase, true
}

// queueableTarget finds the pull request on the board and checks it can
// wait for the reset: its forge really is limited, it is behind, and it offers
// the action. It answers 404 or 409 itself when not, and gives back when the
// forge's budget returns.
func queueableTarget(r *http.Request, w http.ResponseWriter, deps Deps, req queuedActionRequest) (dashboard.PullRequest, time.Time, bool) {
	pr, found := deps.Service.FindPullRequest(dashboard.Forge(req.Forge), req.FullName, req.Number)
	if !found {
		writeNotOnBoard(w)

		return dashboard.PullRequest{}, time.Time{}, false
	}
	runAt, limited := dashboard.RateLimitedUntil(deps.Service.Get(), pr.Forge, time.Now())
	switch {
	case !limited:
		writeQueueRefusal(w, dashboard.ActionNotRateLimited, "The forge isn't rate limited. Do this now instead of queueing it.")
	case !pr.Behind:
		writeQueueRefusal(w, dashboard.ActionAlreadyUpToDate, "Already up to date with the base branch.")
	case refuseIfNotAllowed(r.Context(), w, deps, req.Action, req.Forge, req.FullName, req.Number, ""):
	default:
		return pr, runAt, true
	}

	return dashboard.PullRequest{}, time.Time{}, false
}

// writeNotOnBoard answers 404 for a pull request the board doesn't hold.
func writeNotOnBoard(w http.ResponseWriter) {
	writeJSON(w, http.StatusNotFound, errorBody("that pull request isn't on your board"))
}

// validQueuedActionRequest answers 400 itself for a request that can never be
// queued, whatever the board says. The action check comes first so Merge and
// Close are refused as such, not as a bad repo name.
func validQueuedActionRequest(w http.ResponseWriter, req queuedActionRequest) bool {
	if req.Action != queuedBotRebase && !dashboard.QueueableAction(req.Action) {
		writeJSON(w, http.StatusBadRequest, errorBody("action must be update_branch, bot_rebase, dependabot_rebase or renovate_rebase; merge and close can't be queued"))

		return false
	}
	if overBound(w, bound{"fullName", req.FullName, maxRepoFullNameLen}) {
		return false
	}
	if req.Number > maxPullRequestNumber {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("number", "number is too large"))

		return false
	}
	if _, _, ok := splitFullName(req.FullName); !ok {
		writeJSON(w, http.StatusBadRequest, errorBody(`fullName must be "owner/repo"`))

		return false
	}

	return true
}

// writeQueueRefusal answers 409 with the shared ActionError.
func writeQueueRefusal(w http.ResponseWriter, code dashboard.ActionCode, message string) {
	writeJSON(w, http.StatusConflict, actionErrorBody{Error: message, Code: string(code), Message: message})
}

// handleQueuedActionsCancel implements DELETE /api/v1/queued-actions/{id}: it
// removes a waiting item so nothing runs, or clears a finished one. An id that
// is someone else's is indistinguishable from one that doesn't exist.
func handleQueuedActionsCancel(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		found, err := deps.SettingsStore.CancelQueuedAction(r.Context(), r.PathValue("id"))
		if err != nil {
			slog.Error("could not cancel queued action", "error", err)
			writeJSON(w, http.StatusInternalServerError, errorBody("could not cancel the queued action"))

			return
		}
		if !found {
			writeJSON(w, http.StatusNotFound, errorBody("no such queued action"))

			return
		}

		deps.Service.QueuedActionsChanged()
		w.WriteHeader(http.StatusNoContent)
	}
}
