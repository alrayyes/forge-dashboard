package dashboard

import (
	"context"
	"errors"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// ActionCode is why a pull request action was refused. The set grows, so a
// client treats a code it doesn't know like unknown. Every constant here is
// listed in components.schemas.ActionError.code (a test checks).
type ActionCode string

// The codes, one per reason a client can act on differently.
const (
	ActionAlreadyMerged       ActionCode = "already_merged"
	ActionAlreadyClosed       ActionCode = "already_closed"
	ActionNotMergeable        ActionCode = "not_mergeable"
	ActionConflict            ActionCode = "conflict"
	ActionBehind              ActionCode = "behind"
	ActionChecksPending       ActionCode = "checks_pending"
	ActionChecksFailing       ActionCode = "checks_failing"
	ActionBlockedByProtection ActionCode = "blocked_by_protection"
	// The next four belong to one action each.
	ActionAlreadyUpToDate     ActionCode = "already_up_to_date"
	ActionAutoMergeNotAllowed ActionCode = "auto_merge_not_allowed"
	ActionReadyToMerge        ActionCode = "ready_to_merge"
	ActionLabelMissing        ActionCode = "label_missing"
	ActionPermission          ActionCode = "permission"
	ActionRateLimited         ActionCode = "rate_limited"
	// ActionForgeError: the forge failed on its own side (a 5xx), so nothing
	// is wrong with the request and asking again may work.
	ActionForgeError ActionCode = "forge_error"
	ActionStacked    ActionCode = "stacked"
	// ActionHeadMoved: the head is not the commit the caller asked to merge.
	ActionHeadMoved ActionCode = "head_moved"
	// ActionStatusUnknown: the forge hasn't said yet whether the pull request
	// merges. It passes by itself, so a client can show it as a wait (#4666).
	ActionStatusUnknown ActionCode = "status_unknown"
	// ActionForgeUnreachable: the forge can't be asked, so the row is an
	// earlier answer and no action can run until it can (#3994).
	ActionForgeUnreachable ActionCode = "forge_unreachable"
	// ActionAlreadyRequested: a Renovate rebase is already asked for (its
	// rebase-check box is ticked), so asking again does nothing.
	ActionAlreadyRequested ActionCode = "already_requested"
	// ActionNotRateLimited: queueing an action only makes sense while the
	// forge is rate limited (#756); otherwise it can be taken directly.
	ActionNotRateLimited ActionCode = "not_rate_limited"
	// ActionNotOpen: a queued action found its pull request gone from the
	// board when the reset came, merged or closed meanwhile.
	ActionNotOpen ActionCode = "not_open"
	// ActionNotReopenable: the forge won't reopen a closed pull request,
	// usually because its head branch was deleted or rewritten since.
	ActionNotReopenable ActionCode = "not_reopenable"
	// ActionDependabotUnavailable: the forge's credential can't send
	// Dependabot commands (a GitHub App with no linked account).
	ActionDependabotUnavailable ActionCode = "dependabot_unavailable"
	// ActionRerunUnsupported: the forge has no route to rerun checks (a
	// Forgejo older than version 17).
	ActionRerunUnsupported ActionCode = "rerun_unsupported"
	// ActionRunTooLarge: a run has more jobs than the dashboard can read, so it
	// can't tell which failed. Asking again gives the same answer.
	ActionRunTooLarge ActionCode = "run_too_large"
	// ActionUnsupported: the dependency bot has no such action (Renovate
	// has no recreate) or doesn't run on that forge (Dependabot on Forgejo).
	ActionUnsupported ActionCode = "unsupported"
	// ActionForgeRefused: no code fits and the message is the forge's own
	// sentence, so a client can say the forge said it.
	ActionForgeRefused ActionCode = "forge_refused"
	ActionUnknown      ActionCode = "unknown"
)

// ActionRefusal is the classified outcome of a refused action. Message is
// short plain words safe to show a person. ResetsAt is set only for
// ActionRateLimited, and only when the forge said when. MergedBy and MergedAt
// are set only for ActionAlreadyMerged, each only when the forge said.
type ActionRefusal struct {
	Code     ActionCode
	Message  string
	ResetsAt *time.Time
	MergedBy string
	MergedAt *time.Time
}

// PullRequestState is a live re-read of one pull request, just enough to
// explain why an action on it was refused. Forge-neutral: GitHub fills the
// flags from mergeable_state, Forgejo (which has no equivalent) only knows
// merged, closed, draft and an overall not-mergeable verdict, which it
// reports as ConflictUnconfirmed or, for an empty diff, Blocked.
type PullRequestState struct {
	Merged bool
	// MergedBy is the login of whoever merged it, and MergedAt when. Empty and
	// nil when the forge doesn't say.
	MergedBy      string
	MergedAt      *time.Time
	Closed        bool
	Draft         bool
	Conflicting   bool
	Behind        bool
	Blocked       bool
	ChecksFailing bool
	// ConflictUnconfirmed is set when the forge says the pull request isn't
	// mergeable but can't say why. Forgejo's mergeable flag is false for a
	// conflict, and equally while it is still checking or when the check
	// errored, so a conflict is the probable cause and not a proven one.
	ConflictUnconfirmed bool
	// ChangesWorkflows is set when the pull request changes a file under
	// .github/workflows/. GitHub won't update such a branch for an app
	// without the Workflows permission (#919).
	ChangesWorkflows bool
}

// PullRequestStateReader is implemented by a ForgeClient (or, for
// github.Client, a Source directly) that can re-read one pull request's
// current state — checked via a type assertion, the same optional-
// capability pattern PullRequestMerger uses.
type PullRequestStateReader interface {
	ReadPullRequestState(ctx context.Context, owner, name string, number int) (PullRequestState, error)
}

// forgeDiagnosticPrefix is the "github: PUT /path: " wrapper every forge
// client puts in front of the forge's own text.
var forgeDiagnosticPrefix = regexp.MustCompile(`^(?:github|forgejo): \S+ \S+: (.+)$`)

// ForgeMessage returns the forge's own reason with the diagnostic prefix
// stripped, for showing next to the button it explains.
func ForgeMessage(err error) string {
	msg := err.Error()
	if m := forgeDiagnosticPrefix.FindStringSubmatch(msg); m != nil {
		return m[1]
	}

	return msg
}

// ClassifyForgeRefusal classifies a refused forge call that has no pull
// request to re-read, such as creating a webhook on a repo (#762). It shares
// the permission and rate-limit codes with pull request actions, so a client
// handles one set. A repo the forge can't find gets code unknown with its own
// plain message, since a webhook ensure is the only caller that needs it.
func ClassifyForgeRefusal(err error) ActionRefusal {
	if r, ok := refusalFromKind(err); ok {
		return r
	}
	if clientErr, ok := errors.AsType[*ClientError](err); ok && clientErr.Kind == ForgeErrorNotFound {
		return ActionRefusal{Code: ActionUnknown, Message: "The forge couldn't find this repo, or the token can't see it."}
	}

	return unknownRefusal(err, ForgeMessage(err))
}

// PullRequestAction names the action that was refused, since the same
// state says different things about different actions: a conflicting PR
// explains a refused Merge or Update branch, but not a refused Close.
type PullRequestAction string

// The actions that answer a refusal with an ActionRefusal.
const (
	PullRequestActionMerge           PullRequestAction = "merge"
	PullRequestActionClose           PullRequestAction = "close"
	PullRequestActionReopen          PullRequestAction = "reopen"
	PullRequestActionUpdateBranch    PullRequestAction = "update_branch"
	PullRequestActionAutoMerge       PullRequestAction = "auto_merge"
	PullRequestActionCancelAutoMerge PullRequestAction = "cancel_auto_merge"
	PullRequestActionDependabot      PullRequestAction = "dependabot"
	PullRequestActionRenovateRebase  PullRequestAction = "renovate_rebase"
	// PullRequestActionCancelRenovateRebase clears Renovate's rebase box.
	PullRequestActionCancelRenovateRebase PullRequestAction = "cancel_renovate_rebase"
	PullRequestActionRerunChecks          PullRequestAction = "rerun_checks"
	// PullRequestActionCancelRun is the cancel of one Actions run. It names a
	// run, not a pull request, but it fails the same ways.
	PullRequestActionCancelRun PullRequestAction = "cancel_run"
	// PullRequestActionApproveRun is the approval of one waiting run.
	PullRequestActionApproveRun PullRequestAction = "approve_run"
	// PullRequestActionRerunBranchChecks is the rerun of a default branch's
	// failed checks. It has no pull request, but it fails the same ways.
	PullRequestActionRerunBranchChecks PullRequestAction = "rerun_branch_checks"
	// PullRequestActionRunWorkflow is running a workflow by hand. It has no
	// pull request either.
	PullRequestActionRunWorkflow PullRequestAction = "run_workflow"
)

// ClassifyActionRefusal classifies a refused Merge; see
// ClassifyActionRefusalFor.
func ClassifyActionRefusal(actionErr error, state *PullRequestState) ActionRefusal {
	return ClassifyActionRefusalFor(PullRequestActionMerge, actionErr, state)
}

// ClassifyActionRefusalFor maps a refused action plus a re-read of the pull
// request's state onto the shared code set. state is nil when it wasn't
// (or couldn't be) read; the result is then ActionUnknown carrying the
// forge's own message, except for refusals that need no re-read: a
// permission or rate-limit refusal says all there is to say by itself, and
// so does an Update branch conflict or an auto-merge refusal whose forge
// text names the reason.
func ClassifyActionRefusalFor(action PullRequestAction, actionErr error, state *PullRequestState) ActionRefusal {
	r := classifyActionRefusal(action, actionErr, state)
	if action == PullRequestActionRerunChecks || action == PullRequestActionRerunBranchChecks {
		if clientErr, ok := errors.AsType[*ClientError](actionErr); ok && clientErr.Partial != "" {
			if clientErr.MayHaveRestarted {
				// "Try again" would read oddly beside jobs that may be running.
				r.Message = strings.TrimSuffix(r.Message, " "+retryAdvice)
			}
			r.Message = strings.TrimSpace(endSentence(r.Message) + " " + clientErr.Partial)
		}
	}

	return r
}

// endSentence closes msg with a full stop so another sentence can follow. A
// message already ending in one, past any closing quotes or brackets, is kept,
// and a trailing colon, semicolon or comma gives way to the stop.
func endSentence(msg string) string {
	msg = strings.TrimRight(msg, " \t\r\n")
	trimmed := strings.TrimRight(msg, "\"')]}\u201d\u2019")
	if strings.HasSuffix(trimmed, ".") || strings.HasSuffix(trimmed, "?") || strings.HasSuffix(trimmed, "!") {
		return msg
	}

	msg = strings.TrimRight(msg, ":;, ")
	if msg == "" {
		return ""
	}

	return msg + "."
}

// RerunUnsupportedError marks a rerun refused because the forge has no way to
// do it, so the refusal answers ActionRerunUnsupported, the code the board
// lists the action blocked with. Reason is the sentence a person reads.
type RerunUnsupportedError struct{ Reason string }

func (e *RerunUnsupportedError) Error() string { return e.Reason }

// RunTooLargeError marks a rerun refused because a run's jobs could not all be
// listed, so no failed job could be told from the rest. The refusal answers
// ActionRunTooLarge. Reason is the sentence a person reads.
type RunTooLargeError struct{ Reason string }

func (e *RunTooLargeError) Error() string { return e.Reason }

// ApprovalNotAllowedError marks an approval refused before GitHub was asked to
// make it, because the person isn't a reviewer of anything waiting or can't
// read what is. Reason is the sentence a person reads.
type ApprovalNotAllowedError struct{ Reason string }

func (e *ApprovalNotAllowedError) Error() string { return e.Reason }

// ApprovalStaleError marks an approval of a run that is not for what the person
// looked at, so nothing was approved. Reason is the sentence a person reads.
type ApprovalStaleError struct{ Reason string }

func (e *ApprovalStaleError) Error() string { return e.Reason }

var errApprovalNotAllowed = errors.New("the person may not approve what is waiting")

// Unwrap answers the refusal as the permission refusal it is.
func (e *ApprovalNotAllowedError) Unwrap() error {
	return &ClientError{Kind: ForgeErrorUnauthorized, Err: errApprovalNotAllowed}
}

func classifyActionRefusal(action PullRequestAction, actionErr error, state *PullRequestState) ActionRefusal {
	if stale, ok := errors.AsType[*ApprovalStaleError](actionErr); ok {
		return ActionRefusal{Code: ActionHeadMoved, Message: stale.Reason}
	}
	if notAllowed, ok := errors.AsType[*ApprovalNotAllowedError](actionErr); ok {
		return ActionRefusal{Code: ActionPermission, Message: notAllowed.Reason}
	}
	if tooLarge, ok := errors.AsType[*RunTooLargeError](actionErr); ok {
		return ActionRefusal{Code: ActionRunTooLarge, Message: tooLarge.Reason}
	}
	if unsupported, ok := errors.AsType[*RerunUnsupportedError](actionErr); ok {
		return ActionRefusal{Code: ActionRerunUnsupported, Message: unsupported.Reason}
	}
	// A rate limit comes first: it needs no re-read, and a re-read under it
	// would be limited too.
	if r, ok := refusalFromKind(actionErr); ok && r.Code == ActionRateLimited {
		return r
	}
	// A pull request already merged or closed comes before a permission
	// refusal (#904): the forge refuses that call with a 403 as well, and
	// "check your token" would send the user the wrong way.
	if r, ok := refusalFromFinishedState(action, state); ok {
		return r
	}
	if errors.Is(actionErr, ErrHeadMoved) {
		return HeadMovedRefusal()
	}
	// Ahead of the kind below, which would call this a passing server error.
	if errors.Is(actionErr, ErrNothingToMerge) {
		return ActionRefusal{Code: ActionAlreadyUpToDate, Message: nothingToMergeMessage}
	}
	if errors.Is(actionErr, ErrEnqueueRefused) {
		return refusalFromMergeQueue(actionErr)
	}
	if r, ok := refusalFromWorkflowChange(action, actionErr, state); ok {
		return r
	}
	if r, ok := refusalFromKind(actionErr); ok {
		return r
	}

	return classifyByAction(action, actionErr, ForgeMessage(actionErr), state)
}

// classifyByAction is the part of the classification that depends on which
// action was refused.
func classifyByAction(action PullRequestAction, actionErr error, forgeText string, state *PullRequestState) ActionRefusal {
	switch action {
	case PullRequestActionMerge:
		if state != nil {
			return classifyMergeRefusal(forgeText, state)
		}
	case PullRequestActionUpdateBranch:
		return classifyUpdateBranchRefusal(actionErr, forgeText, state)
	case PullRequestActionAutoMerge:
		return classifyAutoMergeRefusal(actionErr, forgeText)
	case PullRequestActionRenovateRebase:
		if clientErr, ok := errors.AsType[*ClientError](actionErr); ok && clientErr.Kind == ForgeErrorNotFound && state != nil {
			// The pull request itself was just re-read, so what's missing is
			// the label: Forgejo takes an existing label's ID.
			return ActionRefusal{Code: ActionLabelMissing, Message: "The rebase label doesn't exist on this repo. Create it there first."}
		}
	case PullRequestActionReopen:
		if r, ok := classifyReopenRefusal(actionErr); ok {
			return r
		}
	case PullRequestActionRerunChecks, PullRequestActionRerunBranchChecks:
		if r, ok := rerunNotFound(action, actionErr, forgeText); ok {
			return r
		}
	case PullRequestActionClose, PullRequestActionCancelAutoMerge, PullRequestActionDependabot, PullRequestActionCancelRun, PullRequestActionCancelRenovateRebase, PullRequestActionApproveRun, PullRequestActionRunWorkflow:
	}

	return unknownRefusal(actionErr, forgeText)
}

// rerunNotFound says what a rerun's 404 means. "404 page not found" is the web
// server's, not a sentence the forge wrote for a person. A rerun is the one
// action that meets it. The sentence names no forge or version: the 404 can
// come from a forge with no rerun route (a Gitea, an old Forgejo), or from a
// run that is gone or a repository the token can't see, on any forge. A
// sentence the forge did write is kept. A rerun of a default branch looks up no
// pull request, so its sentence names none.
func rerunNotFound(action PullRequestAction, actionErr error, forgeText string) (ActionRefusal, bool) {
	clientErr, ok := errors.AsType[*ClientError](actionErr)
	if !ok || clientErr.Kind != ForgeErrorNotFound {
		return ActionRefusal{}, false
	}
	if isPlainSentence(forgeText) && !strings.Contains(strings.ToLower(forgeText), "page not found") {
		return ActionRefusal{}, false
	}

	if action == PullRequestActionRerunBranchChecks {
		return ActionRefusal{Code: ActionUnknown, Message: branchNotFoundMessage}, true
	}

	return ActionRefusal{Code: ActionUnknown, Message: notFoundMessage}, true
}

// classifyReopenRefusal says a refused Reopen is one the forge won't do. Only
// an answer from the forge that refuses the request counts (a conflict, or a
// 4xx such as GitHub's 422 that has no kind of its own). A pull request the
// forge can't find, an unreachable forge, a reply that can't be read and an
// error that isn't a forge answer at all fall through to the generic answer, so the dialog keeps its
// Retry instead of dropping Reopen.
func classifyReopenRefusal(actionErr error) (ActionRefusal, bool) {
	clientErr, ok := errors.AsType[*ClientError](actionErr)
	if !ok || clientErr.UnreadableReply {
		return ActionRefusal{}, false
	}

	if clientErr.Kind != ForgeErrorConflict && clientErr.Kind != ForgeErrorUnknown {
		return ActionRefusal{}, false
	}

	return ActionRefusal{Code: ActionNotReopenable, Message: notReopenableMessage}, true
}

const (
	notReopenableMessage = "The forge won't reopen this pull request. Usually its branch was deleted or rewritten after it was closed: restore the branch on the forge, then try again."
	notFoundMessage      = "The forge couldn't find that run, job or pull request. It may not support rerunning checks from here, or the token can't see this repository."
	// A default branch's rerun looks up no pull request, so it names none.
	branchNotFoundMessage = "The forge couldn't find that run or job. It may not support rerunning checks from here, or the token can't see this repository."
	noReasonMessage       = "The forge refused this action and gave no reason."
	noAnswerMessage       = "The forge didn't answer."
	retryAdvice           = "Try again in a moment."
	unreachableMessage    = noAnswerMessage + " " + retryAdvice
	forgeFailedMessage    = "The forge had a server error. " + retryAdvice
	nothingToMergeMessage = "Nothing left to merge: the change is already on the base branch. Close this pull request."
	maxPlainMessageSize   = 200
)

// unknownRefusal is the answer when no code fits. Its message is shown to a
// person (#796), so it is the forge's own sentence when that reads as one,
// and a fixed plain sentence otherwise: never an internal prefix, an API
// path, a URL or JSON. The raw text stays in the error, for the server log.
func unknownRefusal(actionErr error, forgeText string) ActionRefusal {
	if clientErr, ok := errors.AsType[*ClientError](actionErr); ok {
		if clientErr.Kind == ForgeErrorUnreachable {
			return ActionRefusal{Code: ActionUnknown, Message: unreachableMessage}
		}
		// Nothing was sent, so there is no sentence of the forge's to show.
		if clientErr.Kind == ForgeErrorSigninExpired {
			return ActionRefusal{Code: ActionUnknown, Message: HumanizeForgeError(clientErr.Kind)}
		}
		// Forgejo's client says "refused: why"; the why is the forge's.
		// What is left has to read as a sentence too.
		if isPlainSentence(forgeText) {
			said := forgeText
			if why := strings.TrimPrefix(forgeText, "refused: "); isPlainSentence(why) {
				said = why
			}
			// A client wraps what a forge answered with the request it made.
			// Without that wrapper the sentence is one of this server's own.
			code := ActionUnknown
			if forgeDiagnosticPrefix.MatchString(actionErr.Error()) {
				code = ActionForgeRefused
			}

			return ActionRefusal{Code: code, Message: said}
		}
	}

	return ActionRefusal{Code: ActionUnknown, Message: noReasonMessage}
}

// isPlainSentence reports whether text reads as words for a person: not
// empty, short, opening with a letter, and free of the marks that give away an API path, a URL or
// a JSON body.
func isPlainSentence(text string) bool {
	text = strings.TrimSpace(text)
	if text == "" || len(text) > maxPlainMessageSize {
		return false
	}

	// A status line such as "422 unprocessable" or "[Body]: x" isn't a
	// sentence either, so it has to open with a letter.
	if first, _ := utf8.DecodeRuneInString(text); !unicode.IsLetter(first) {
		return false
	}

	// What ForgeMessage couldn't strip: an internal prefix with nothing
	// after it.
	lower := strings.ToLower(text)
	for _, prefix := range []string{"dashboard:", "forgejo:", "github:"} {
		if strings.HasPrefix(lower, prefix) {
			return false
		}
	}

	return !strings.ContainsAny(text, "{}") && !jsonArray.MatchString(text) && !namesAPath(text)
}

// jsonArray matches the opening of an array of strings or numbers. A bracketed
// remark, such as "[reason: ...]", is not one.
var jsonArray = regexp.MustCompile(`\[\s*["\[\d]`)

// namesAPath reports whether text holds an API path, a file path or an address.
// A slash alone is not one: a branch such as feature/x has it too.
func namesAPath(text string) bool {
	// A URL, or a path that follows a colon or an equals sign.
	if strings.Contains(text, ":/") || strings.Contains(text, "=/") {
		return true
	}
	for word := range strings.FieldsSeq(text) {
		word = strings.Trim(word, "\"'()[]<>`.,;:")
		segments := strings.Split(word, "/")
		if len(segments) == 1 {
			continue
		}
		// "" is a leading slash. A dot or a colon makes it a host.
		first := segments[0]
		if first == "" || first == "api" || first == "localhost" || strings.ContainsAny(first, ".:") {
			return true
		}
		if slices.Contains(segments, "repos") || strings.HasSuffix(word, ".git") {
			return true
		}
	}

	return false
}

// refusalFromWorkflowChange explains a permission refusal of Update branch on
// a pull request that changes workflow files: the cause is the app's missing
// Workflows permission, which no change in Settings can fix (#919).
func refusalFromWorkflowChange(action PullRequestAction, actionErr error, state *PullRequestState) (ActionRefusal, bool) {
	if action != PullRequestActionUpdateBranch || state == nil || !state.ChangesWorkflows {
		return ActionRefusal{}, false
	}
	if clientErr, ok := errors.AsType[*ClientError](actionErr); !ok || clientErr.Kind != ForgeErrorUnauthorized {
		return ActionRefusal{}, false
	}

	return ActionRefusal{Code: ActionPermission, Message: "GitHub won't let this app update a branch that changes workflow files. The app needs the Workflows permission, or update the branch by hand."}, true
}

// refusalFromKind is the part every action shares that the forge's error
// kind alone decides, with no re-read.
func refusalFromKind(actionErr error) (ActionRefusal, bool) {
	clientErr, ok := errors.AsType[*ClientError](actionErr)
	if !ok {
		return ActionRefusal{}, false
	}
	switch clientErr.Kind {
	case ForgeErrorRateLimited:
		r := ActionRefusal{Code: ActionRateLimited, Message: rateLimitedWords}
		if clientErr.RateLimit != nil && !clientErr.RateLimit.ResetsAt.IsZero() {
			at := clientErr.RateLimit.ResetsAt
			r.ResetsAt = &at
		}

		return r, true
	case ForgeErrorUnauthorized:
		if clientErr.PermissionMessage != "" {
			return ActionRefusal{Code: ActionPermission, Message: clientErr.PermissionMessage}, true
		}

		return ActionRefusal{Code: ActionPermission, Message: "Missing permission — reconnect the account or check the App permissions in Settings."}, true
	}
	if clientErr.ForgeFailed() {
		return ActionRefusal{Code: ActionForgeError, Message: forgeFailedMessage}, true
	}

	return ActionRefusal{}, false
}

func classifyMergeRefusal(forgeText string, state *PullRequestState) ActionRefusal {
	lower := strings.ToLower(forgeText)
	// Forgejo's own answer while it checks for conflicts: confirmed still
	// checking, so it outranks the flags, which read as a conflict (#3304).
	if strings.Contains(lower, "checking is in progress") {
		return ActionRefusal{Code: ActionChecksPending, Message: "Still checking for conflicts. Try again in a moment."}
	}
	if r, ok := refusalFromFlags(state); ok {
		return r
	}

	if strings.Contains(lower, "approval") || strings.Contains(lower, "requested change") {
		return ActionRefusal{Code: ActionBlockedByProtection, Message: "Blocked by branch protection: a required review is missing."}
	}
	if strings.Contains(lower, "status check") {
		if strings.Contains(lower, "fail") {
			return ActionRefusal{Code: ActionChecksFailing, Message: "A required check is failing. Fix it, then merge."}
		}

		return ActionRefusal{Code: ActionChecksPending, Message: "A required check hasn't finished. Merge once it passes."}
	}
	if state.Blocked {
		return ActionRefusal{Code: ActionBlockedByProtection, Message: "Blocked by branch protection: a required review or check is missing."}
	}
	if strings.Contains(lower, "not mergeable") {
		return ActionRefusal{Code: ActionNotMergeable, Message: "No longer mergeable. Refresh to see the current state."}
	}

	return ActionRefusal{Code: ActionNotMergeable, Message: forgeText}
}

// classifyUpdateBranchRefusal reads the forge's own answer: GitHub says
// 422 for a conflict (mapped to ForgeErrorConflict by the client, #702) and
// Forgejo says 409. "Nothing new on the base" is checked first because it
// is a 422 too.
func classifyUpdateBranchRefusal(actionErr error, forgeText string, state *PullRequestState) ActionRefusal {
	lower := strings.ToLower(forgeText)
	if strings.Contains(lower, "no new commits") || strings.Contains(lower, "up to date") || strings.Contains(lower, "up-to-date") {
		return ActionRefusal{Code: ActionAlreadyUpToDate, Message: "The branch is already up to date with its base."}
	}
	conflictKind := false
	if clientErr, ok := errors.AsType[*ClientError](actionErr); ok {
		conflictKind = clientErr.Kind == ForgeErrorConflict
	}
	// A 422 too, but the branch only moved after the page loaded (a push, or
	// another update): nothing conflicts, and a page known to conflict says so.
	if strings.Contains(lower, "expected head sha") && (state == nil || !state.Conflicting) {
		return ActionRefusal{Code: ActionUnknown, Message: "The branch changed while updating. Refresh and try again."}
	}
	if conflictKind || (state != nil && state.Conflicting) {
		return ActionRefusal{Code: ActionConflict, Message: "Can't update cleanly. Resolve the conflict on the forge."}
	}

	return unknownRefusal(actionErr, forgeText)
}

// classifyAutoMergeRefusal reads the messages GitHub's
// enablePullRequestAutoMerge mutation answers with; it has no status or
// error type of its own to go by.
func classifyAutoMergeRefusal(actionErr error, forgeText string) ActionRefusal {
	lower := strings.ToLower(forgeText)
	switch {
	case strings.Contains(lower, "auto merge is not allowed") || strings.Contains(lower, "auto-merge is not allowed"):
		return ActionRefusal{Code: ActionAutoMergeNotAllowed, Message: "Auto-merge isn't allowed for this pull request. Turn it on in the repo's settings."}
	case strings.Contains(lower, "is in clean status"):
		return ActionRefusal{Code: ActionReadyToMerge, Message: "This pull request is already ready to merge, so there's nothing for auto-merge to wait for. Use Merge instead."}
	case strings.Contains(lower, "is in unstable status"):
		return ActionRefusal{Code: ActionChecksPending, Message: "GitHub reports this pull request as unstable: a non-required check is still running or has failed. Try again once it settles."}
	case strings.Contains(lower, "protected branch rules not configured"):
		return ActionRefusal{Code: ActionBlockedByProtection, Message: "Auto-merge needs a branch protection rule with a required check or review on the base branch."}
	}

	return unknownRefusal(actionErr, forgeText)
}

// refusalFromFlags is the part of the classification the re-read alone
// decides, without the forge's own text.
func refusalFromFlags(state *PullRequestState) (ActionRefusal, bool) {
	switch {
	case state.Conflicting:
		return ActionRefusal{Code: ActionConflict, Message: "Merge conflict. Resolve it on the forge, then merge."}, true
	case state.ConflictUnconfirmed:
		return ActionRefusal{Code: ActionConflict, Message: "Probably a merge conflict: the forge says this isn't mergeable but not why, and says the same while it is still checking. Refresh in a moment; if it stays, resolve the conflict on the forge."}, true
	case state.Behind:
		return ActionRefusal{Code: ActionBehind, Message: "Behind the base branch. Bring it up to date, then merge."}, true
	case state.Draft:
		return ActionRefusal{Code: ActionNotMergeable, Message: "Draft pull request. Mark it ready for review to merge."}, true
	case state.ChecksFailing:
		return ActionRefusal{Code: ActionChecksFailing, Message: "A check is failing. Fix it, then merge."}, true
	}

	return ActionRefusal{}, false
}

// refusalFromFinishedState is the answer for a pull request found already
// merged or closed, whatever the forge's own refusal said. False when state
// is nil (no re-read) or the pull request is still open. A Reopen is asked of
// a closed pull request, so for it only a merge counts.
func refusalFromFinishedState(action PullRequestAction, state *PullRequestState) (ActionRefusal, bool) {
	switch {
	case state == nil:
		return ActionRefusal{}, false
	case state.Merged:
		return ActionRefusal{Code: ActionAlreadyMerged, Message: "This pull request was already merged.", MergedBy: state.MergedBy, MergedAt: state.MergedAt}, true
	case state.Closed && action != PullRequestActionReopen:
		return ActionRefusal{Code: ActionAlreadyClosed, Message: "This pull request was closed without merging."}, true
	}

	return ActionRefusal{}, false
}
