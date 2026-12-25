package api

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// The pull request write endpoints (merge, close, auto-merge, update branch and
// the two bots' commands) all start the same way: who is asking, which pull
// request, which of the user's forges. These helpers hold that, so each
// handler is the part that differs. The order is the one every handler had:
// the caller, then the body, then the repo name, and only then the forge.

// actionTarget is the pull request a write endpoint was asked to act on, once
// its caller and body have been read.
type actionTarget struct {
	req         pullRequestActionRequest
	owner, name string
}

// readActionTarget reads which pull request the caller means and answers 400 itself
// when it can't.
func readActionTarget(w http.ResponseWriter, r *http.Request) (actionTarget, bool) {
	var req pullRequestActionRequest
	if !decodeActionBody(w, r, &req) {
		return actionTarget{}, false
	}

	return validateActionTarget(w, req)
}

// decodeActionBody reads the JSON body into into, answering 400 when it isn't
// JSON.
func decodeActionBody(w http.ResponseWriter, r *http.Request, into any) bool {
	if err := json.NewDecoder(r.Body).Decode(into); err != nil {
		writeJSON(w, http.StatusBadRequest, errorBody("invalid request body"))

		return false
	}

	return true
}

// validateActionTarget is readActionTarget once the body is decoded, for an
// endpoint whose body carries more than the target.
func validateActionTarget(w http.ResponseWriter, req pullRequestActionRequest) (actionTarget, bool) {
	if overBound(w, bound{"fullName", req.FullName, maxRepoFullNameLen}) {
		return actionTarget{}, false
	}
	if req.Number > maxPullRequestNumber {
		writeJSON(w, http.StatusBadRequest, fieldErrorBody("number", "number is too large"))

		return actionTarget{}, false
	}

	owner, name, ok := splitFullName(req.FullName)
	if !ok {
		writeJSON(w, http.StatusBadRequest, errorBody(`fullName must be "owner/repo"`))

		return actionTarget{}, false
	}

	return actionTarget{req: req, owner: owner, name: name}, true
}

// statusError is a refusal that carries the HTTP status the handler answers
// with, so a function shared with the MCP tools can fail without a
// ResponseWriter. An MCP tool reports just the message.
type statusError struct {
	status  int
	message string
	// resetsAt is when a rate-limited read's budget comes back, and nil
	// where that isn't known.
	resetsAt *time.Time
	// code is components.schemas.Error's code, empty for most refusals.
	code string
	// cause is the error behind a 5xx, which the visitor never sees but the
	// access log does (#8174). Nil where the message says all there is.
	cause error
}

func (e *statusError) Error() string { return e.message }

// write answers w with the refusal. A 5xx keeps its cause, or else its
// message, for the access log line of r.
func (e *statusError) write(w http.ResponseWriter, r *http.Request) {
	if e.status >= http.StatusInternalServerError {
		if e.cause != nil {
			noteRequestError(r.Context(), e.cause)
		} else {
			noteRequestError(r.Context(), e)
		}
	}
	e.respond(w)
}

// respond answers w with the refusal, for a refusal that is a 4xx and has no
// cause to keep.
func (e *statusError) respond(w http.ResponseWriter) {
	if e.resetsAt == nil {
		body := errorBody(e.message)
		if e.code != "" {
			body["code"] = e.code
		}
		writeJSON(w, e.status, body)

		return
	}

	writeJSON(w, e.status, rateLimitedBody{Error: e.message, ResetsAt: *e.resetsAt})
}

// rateLimitedBody is components.schemas.RateLimitedError in api/openapi.yaml
// with its reset time known.
type rateLimitedBody struct {
	Error    string    `json:"error"`
	ResetsAt time.Time `json:"resetsAt"`
}

// lookupForgeSource finds the user's source for forge, with the settings it was
// built from. Nothing saved yet is empty settings, not a failure. The
// *statusError is a 500 or 400, nil on success.
func lookupForgeSource(ctx context.Context, deps Deps, forge string) (dashboard.Source, settings.Credentials, *statusError) {
	creds, err := deps.SettingsStore.Get(ctx)
	if err != nil && !errors.Is(err, settings.ErrNotFound) {
		return nil, settings.Credentials{}, &statusError{status: http.StatusInternalServerError, message: "could not load settings", cause: err}
	}

	src, serr := pickForgeSource(deps, creds, forge)

	return src, creds, serr
}

// pickForgeSource picks the source for forge out of the ones creds builds, or a
// 400 when the user has none.
func pickForgeSource(deps Deps, creds settings.Credentials, forge string) (dashboard.Source, *statusError) {
	for _, src := range deps.BuildSources(creds) {
		if string(src.Forge()) == forge {
			return src, nil
		}
	}

	return nil, &statusError{status: http.StatusBadRequest, message: "no " + forge + " credentials saved"}
}

// forgeSource finds the signed-in user's source for forge, with the settings it
// was built from, and answers 500 or 400 itself when it can't.
func forgeSource(w http.ResponseWriter, r *http.Request, deps Deps, forge string) (dashboard.Source, settings.Credentials, bool) {
	src, creds, serr := lookupForgeSource(r.Context(), deps, forge)
	if serr != nil {
		serr.write(w, r)

		return nil, settings.Credentials{}, false
	}

	return src, creds, true
}

// capabilityFor asks src for the one optional capability a caller needs, or a
// 400 with unsupported (what the forge can't do) when it lacks it.
func capabilityFor[T any](src dashboard.Source, forge, unsupported string) (T, *statusError) {
	capability, ok := src.(T)
	if !ok {
		var none T

		return none, &statusError{status: http.StatusBadRequest, message: forge + " " + unsupported}
	}

	return capability, nil
}

// capabilityOf is capabilityFor for a handler: it answers the 400 itself.
func capabilityOf[T any](w http.ResponseWriter, src dashboard.Source, forge, unsupported string) (T, bool) {
	capability, serr := capabilityFor[T](src, forge, unsupported)
	if serr != nil {
		serr.respond(w)

		return capability, false
	}

	return capability, true
}

// guardedAction describes a pull request write whose whole job is one call on
// one optional forge capability: the server's own allowed-actions guard, then
// the forge, then 204. Auto-merge and rerunning checks are two of them.
type guardedAction[T any] struct {
	// allowed is the entry in the pull request's allowedActions that offers it.
	allowed dashboard.ActionName
	// refusal names it for the refusal classifier.
	refusal dashboard.PullRequestAction
	// unsupported is what a forge without the capability can't do, for the 400.
	unsupported string
	// failure is the log line when the forge refuses.
	failure string
	call    func(ctx context.Context, capability T, owner, name string, number int) error
	// done, when set, puts what the forge accepted on the board before the 204.
	done func(deps Deps, t actionTarget)
}

// handleGuardedAction serves a guardedAction.
func handleGuardedAction[T any](deps Deps, a guardedAction[T]) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		t, ok := readActionTarget(w, r)
		if !ok {
			return
		}
		serveGuardedAction(w, r, deps, a, t)
	}
}

// serveGuardedAction is handleGuardedAction once the target is read, for a
// handler that sends some forges elsewhere first.
func serveGuardedAction[T any](w http.ResponseWriter, r *http.Request, deps Deps, a guardedAction[T], t actionTarget) {
	if refuseIfNotAllowed(r.Context(), w, deps, a.allowed, t.req.Forge, t.req.FullName, t.req.Number, "") {
		return
	}
	src, _, ok := forgeSource(w, r, deps, t.req.Forge)
	if !ok {
		return
	}
	capability, ok := capabilityOf[T](w, src, t.req.Forge, a.unsupported)
	if !ok {
		return
	}

	err := a.call(r.Context(), capability, t.owner, t.name, t.req.Number)
	recordForgeWrite(r.Context(), deps, forgeWrite{operation: string(a.refusal), forge: t.req.Forge, repo: t.req.FullName, number: t.req.Number, err: err})
	if err != nil {
		slog.Warn(a.failure, "forge", t.req.Forge, "repo", t.req.FullName, "number", t.req.Number, "error", err)
		writeActionRefusal(r.Context(), w, capability, a.refusal, t.owner, t.name, t.req.Number, err)

		return
	}
	if a.done != nil {
		a.done(deps, t)
	}

	w.WriteHeader(http.StatusNoContent)
}
