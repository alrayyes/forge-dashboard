package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// The issue write endpoints: close, reopen and comment. They are the issue
// dialog's footer, the sibling of the pull request ones. An issue has no
// allowed-actions list and no re-read to explain a refusal, so a refusal is
// classified from the forge's own answer alone (permission, rate limit,
// forge down).

// issueRereadTimeout bounds the read an accepted reopen or comment starts.
const issueRereadTimeout = 30 * time.Second

// maxIssueCommentLen is GitHub's own comment limit, which Forgejo's is not
// below. Counted in characters, like the spec's maxLength.
const maxIssueCommentLen = 65536

// issueCommentRequest matches components.schemas.IssueCommentRequest.
type issueCommentRequest struct {
	pullRequestActionRequest

	Body string `json:"body"`
}

// issueCloseRequest matches components.schemas.IssueCloseRequest.
type issueCloseRequest struct {
	pullRequestActionRequest

	Reason dashboard.IssueCloseReason `json:"reason"`
}

// handleIssueClose closes the named issue, saying why where the forge records
// that.
func handleIssueClose(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req issueCloseRequest
		if !decodeActionBody(w, r, &req) {
			return
		}
		t, ok := validateActionTarget(w, req.pullRequestActionRequest)
		if !ok {
			return
		}
		switch req.Reason {
		case "":
		case dashboard.IssueCompleted, dashboard.IssueNotPlanned:
			// An unknown forge is left for forgeSource to refuse.
			if caps, known := dashboard.CapabilitiesOf(dashboard.Forge(t.req.Forge)); known && !caps.IssueCloseReasons {
				writeJSON(w, http.StatusBadRequest, fieldErrorBody("reason", t.req.Forge+" doesn't record why an issue was closed"))

				return
			}
		default:
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("reason", "reason must be completed or not_planned"))

			return
		}

		runIssueStateAction(w, r, deps, t, "doesn't support closing issues", "issue close failed",
			func(ctx context.Context, c dashboard.IssueCloser, owner, name string, number int) error {
				return c.CloseIssue(ctx, owner, name, number, req.Reason)
			},
			func(_ context.Context, deps Deps, t actionTarget) {
				deps.Service.MarkIssueClosed(dashboard.Forge(t.req.Forge), t.req.FullName, t.req.Number)
				dropClosedNotice(deps, dashboard.Forge(t.req.Forge), t.req.FullName, t.req.Number)
			})
	}
}

// handleIssueReopen reopens the named issue: the undo for handleIssueClose.
func handleIssueReopen(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		t, ok := readActionTarget(w, r)
		if !ok {
			return
		}
		runIssueStateAction(w, r, deps, t, "doesn't support reopening issues", "issue reopen failed",
			func(ctx context.Context, c dashboard.IssueReopener, owner, name string, number int) error {
				return c.ReopenIssue(ctx, owner, name, number)
			},
			func(ctx context.Context, deps Deps, t actionTarget) {
				// A close held the issue off the board.
				deps.Service.Unsettle(dashboard.Forge(t.req.Forge), t.req.FullName, t.req.Number)
				rereadIssueRepo(ctx, deps, t)
			})
	}
}

// runIssueStateAction makes one state change on an already validated issue.
func runIssueStateAction[C any](w http.ResponseWriter, r *http.Request, deps Deps, t actionTarget,
	unsupported, logMessage string,
	call func(ctx context.Context, c C, owner, name string, number int) error,
	done func(ctx context.Context, deps Deps, t actionTarget),
) {
	src, _, ok := forgeSource(w, r, deps, t.req.Forge)
	if !ok {
		return
	}
	capability, ok := capabilityOf[C](w, src, t.req.Forge, unsupported)
	if !ok {
		return
	}

	if err := call(r.Context(), capability, t.owner, t.name, t.req.Number); err != nil {
		refuseIssueAction(w, logMessage, t, err)

		return
	}
	done(r.Context(), deps, t)

	w.WriteHeader(http.StatusNoContent)
}

// handleIssueComment posts a comment on the named issue. The dialog's "Close
// with a comment" calls this first and Close second, so a failure of either
// half is known to the page and nothing is posted twice.
func handleIssueComment(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req issueCommentRequest
		if !decodeActionBody(w, r, &req) {
			return
		}
		t, ok := validateActionTarget(w, req.pullRequestActionRequest)
		if !ok {
			return
		}
		if strings.TrimSpace(req.Body) == "" {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("body", "body must not be empty"))

			return
		}
		if utf8.RuneCountInString(req.Body) > maxIssueCommentLen {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("body", "body is too long"))

			return
		}
		src, _, ok := forgeSource(w, r, deps, t.req.Forge)
		if !ok {
			return
		}
		commenter, ok := capabilityOf[dashboard.IssueCommenter](w, src, t.req.Forge, "doesn't support commenting on issues")
		if !ok {
			return
		}

		if err := commenter.CommentIssue(r.Context(), t.owner, t.name, t.req.Number, req.Body); err != nil {
			refuseIssueAction(w, "issue comment failed", t, err)

			return
		}
		rereadIssueRepo(r.Context(), deps, t)

		w.WriteHeader(http.StatusNoContent)
	}
}

// rereadIssueRepo reads the issue's repo again without holding up the answer.
// The read outlives the request. A forge that can't read one repo on its own
// shows the change at its next pass.
func rereadIssueRepo(ctx context.Context, deps Deps, t actionTarget) {
	ctx, cancel := context.WithTimeout(apistats.WithKind(context.WithoutCancel(ctx), apistats.KindUserAction), issueRereadTimeout)
	go func() {
		defer cancel()
		deps.Service.RefreshRepo(ctx, dashboard.Forge(t.req.Forge), t.owner, t.name, t.req.FullName)
	}()
}

// refuseIssueAction answers a refused issue write with the shared ActionError.
func refuseIssueAction(w http.ResponseWriter, logMessage string, t actionTarget, err error) {
	slog.Warn(logMessage, "forge", t.req.Forge, "repo", t.req.FullName, "number", t.req.Number, "error", err)

	refusal := dashboard.ClassifyForgeRefusal(err)
	if clientErr, ok := errors.AsType[*dashboard.ClientError](err); ok && clientErr.Kind == dashboard.ForgeErrorNotFound {
		refusal.Message = "The forge couldn't find this issue, or the token can't see it."
	}
	writeRefusal(w, clientErrorStatus(err), refusal, err, "forge", t.req.Forge, "repo", t.req.FullName, "number", t.req.Number)
}
