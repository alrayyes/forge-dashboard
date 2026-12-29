package api

import (
	"context"
	"errors"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
)

// forgeWrite is one write the user asked the forge to make, for the server
// events (#6741): the facts of it, never the forge's own error text, which can
// name an address or a token.
type forgeWrite struct {
	operation string
	forge     string
	repo      string
	// number is the pull request, zero for a write that is about none.
	number int
	// milestone is the milestone, zero for a write that is about none. It is
	// not number, which names a pull request.
	milestone int
	// run is the run a cancel is about, zero otherwise.
	run int64
	// command is which of a bot's commands was sent, empty otherwise.
	command string
	err     error
}

// recordForgeWrite keeps w as a forge-call event: Info when the forge did it,
// Warn when it did not. A missing recorder loses the event, as it does
// anywhere else.
func recordForgeWrite(ctx context.Context, deps Deps, w forgeWrite) {
	// Nothing written is nothing to report.
	if deps.ServerEvents == nil || !dashboard.Sent(w.err) {
		return
	}
	attrs := map[string]string{"forge": w.forge, "repo": w.repo, "initiator": "user"}
	if w.number > 0 {
		attrs["number"] = strconv.Itoa(w.number)
	}
	if w.milestone > 0 {
		attrs["milestone"] = strconv.Itoa(w.milestone)
	}
	if w.run > 0 {
		attrs["run"] = strconv.FormatInt(w.run, 10)
	}
	if w.command != "" {
		attrs["command"] = w.command
	}
	if w.operation == "update_branch" && w.err != nil {
		attrs["conflict_named"] = strconv.FormatBool(namedConflict(w.err))
	}
	e := serverevent.Event{
		At: time.Now(), Type: serverevent.TypeForgeCall, Severity: serverevent.SeverityInfo,
		Subject: w.operation, Code: "done", Attrs: attrs,
	}
	if w.err != nil {
		e.Severity, e.Code = serverevent.SeverityWarn, "failed"
	}
	_ = deps.ServerEvents.Record(ctx, e)
}

// namedConflict says whether a refusal named a merge conflict itself.
func namedConflict(err error) bool {
	clientErr, ok := errors.AsType[*dashboard.ClientError](err)

	return ok && clientErr.ConflictNamed
}
