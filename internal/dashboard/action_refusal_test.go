package dashboard_test

import (
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func refusal(kind dashboard.ForgeErrorKind, text string) error {
	return &dashboard.ClientError{Kind: kind, Err: errors.New(text)}
}

func TestClassifyActionRefusal(t *testing.T) {
	t.Parallel()

	notMergeable := refusal(dashboard.ForgeErrorConflict, "github: PUT /repos/o/r/pulls/5/merge: Pull Request is not mergeable")
	headModified := refusal(dashboard.ForgeErrorConflict, "github: PUT /repos/o/r/pulls/5/merge: Head branch was modified. Review and try the merge again.")
	checkPending := refusal(dashboard.ForgeErrorConflict, `github: PUT /repos/o/r/pulls/5/merge: Required status check "ci" is expected.`)
	checkFailing := refusal(dashboard.ForgeErrorConflict, `github: PUT /repos/o/r/pulls/5/merge: Required status check "ci" is failing.`)
	review := refusal(dashboard.ForgeErrorConflict, "github: PUT /repos/o/r/pulls/5/merge: At least 1 approving review is required by reviewers with write access.")

	cases := []struct {
		name  string
		err   error
		state *dashboard.PullRequestState
		code  dashboard.ActionCode
	}{
		{"already merged", notMergeable, &dashboard.PullRequestState{Merged: true, Closed: true}, dashboard.ActionAlreadyMerged},
		{"closed unmerged", notMergeable, &dashboard.PullRequestState{Closed: true}, dashboard.ActionAlreadyClosed},
		{"conflicting", notMergeable, &dashboard.PullRequestState{Conflicting: true}, dashboard.ActionConflict},
		{"behind", notMergeable, &dashboard.PullRequestState{Behind: true}, dashboard.ActionBehind},
		{"draft", notMergeable, &dashboard.PullRequestState{Draft: true}, dashboard.ActionNotMergeable},
		{"unstable checks", notMergeable, &dashboard.PullRequestState{ChecksFailing: true}, dashboard.ActionChecksFailing},
		{"blocked, no hint", notMergeable, &dashboard.PullRequestState{Blocked: true}, dashboard.ActionBlockedByProtection},
		{"blocked, pending check text", checkPending, &dashboard.PullRequestState{Blocked: true}, dashboard.ActionChecksPending},
		{"blocked, failing check text", checkFailing, &dashboard.PullRequestState{Blocked: true}, dashboard.ActionChecksFailing},
		{"blocked, review text", review, &dashboard.PullRequestState{Blocked: true}, dashboard.ActionBlockedByProtection},
		{"open and clean, generic 405", notMergeable, &dashboard.PullRequestState{}, dashboard.ActionNotMergeable},
		{"open and clean, 409 head modified", headModified, &dashboard.PullRequestState{}, dashboard.ActionNotMergeable},
		{"re-read failed", notMergeable, nil, dashboard.ActionForgeRefused},
		{"permission needs no re-read", refusal(dashboard.ForgeErrorUnauthorized, "github: PUT x: Resource not accessible"), nil, dashboard.ActionPermission},
		{"rate limited needs no re-read", refusal(dashboard.ForgeErrorRateLimited, "github: PUT x: rate limit exceeded"), nil, dashboard.ActionRateLimited},
		{"unreachable forge", refusal(dashboard.ForgeErrorUnreachable, "github: PUT x: dial tcp: refused"), nil, dashboard.ActionUnknown},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := dashboard.ClassifyActionRefusal(tc.err, tc.state)

			assert.Equal(t, tc.code, got.Code)
			assert.NotEmpty(t, got.Message)
		})
	}
}

// Gitea/Forgejo answer a merge that branch protection holds back with 405 and
// the reason in the message. Shapes follow Gitea's ErrDisallowedToMerge; not
// verified against a live instance.
func TestClassifyActionRefusal_ForgejoProtectionReasons(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		text string
		code dashboard.ActionCode
		said string
	}{
		{"missing approvals", "forgejo: POST /repos/o/r/pulls/5/merge: not allowed to merge [reason: Does not have enough approvals yet. 0 of 1 approvals granted.]", dashboard.ActionBlockedByProtection, "review"},
		{"requested changes", "forgejo: POST /repos/o/r/pulls/5/merge: not allowed to merge [reason: There are requested changes]", dashboard.ActionBlockedByProtection, "review"},
		{"status checks", "forgejo: POST /repos/o/r/pulls/5/merge: not allowed to merge [reason: Not all required status checks successful]", dashboard.ActionChecksPending, "check"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := dashboard.ClassifyActionRefusal(refusal(dashboard.ForgeErrorConflict, tc.text), &dashboard.PullRequestState{})

			assert.Equal(t, tc.code, got.Code)
			assert.Contains(t, got.Message, tc.said)
		})
	}
}

func TestClassifyActionRefusal_ForgejoProbableConflictSaysWhatItCannotTellApart(t *testing.T) {
	t.Parallel()

	err := refusal(dashboard.ForgeErrorConflict, "forgejo: POST /repos/o/r/pulls/5/merge: Please try again later")

	got := dashboard.ClassifyActionRefusal(err, &dashboard.PullRequestState{ConflictUnconfirmed: true})

	assert.Equal(t, dashboard.ActionConflict, got.Code)
	assert.Contains(t, got.Message, "still checking")
}

// The forge's own "checking is in progress" refusal is a confirmed still
// checking, so it must not read as a conflict even when the re-read says the
// pull request is unmergeable (#3304).
func TestClassifyActionRefusal_ForgejoCheckInProgressIsNotAConflict(t *testing.T) {
	t.Parallel()

	err := refusal(dashboard.ForgeErrorConflict, "forgejo: POST /repos/o/r/pulls/5/merge: Merge conflict checking is in progress. Try again in few moments.")

	got := dashboard.ClassifyActionRefusal(err, &dashboard.PullRequestState{ConflictUnconfirmed: true})

	assert.Equal(t, dashboard.ActionChecksPending, got.Code)
	assert.Contains(t, got.Message, "Still checking for conflicts")
	assert.Contains(t, got.Message, "Try again")
}

func TestClassifyActionRefusal_UnknownKeepsTheForgesOwnReasonWithoutTheDiagnosticPrefix(t *testing.T) {
	t.Parallel()

	got := dashboard.ClassifyActionRefusal(refusal(dashboard.ForgeErrorUnknown, "github: PUT /repos/o/r/pulls/5/merge: Something odd"), nil)

	assert.Equal(t, dashboard.ActionForgeRefused, got.Code)
	assert.Equal(t, "Something odd", got.Message)
}

func TestClassifyActionRefusal_RateLimitedCarriesResetsAt(t *testing.T) {
	t.Parallel()

	reset := time.Date(2026, 10, 2, 12, 0, 0, 0, time.UTC)
	err := &dashboard.ClientError{
		Kind:      dashboard.ForgeErrorRateLimited,
		Err:       errors.New("github: PUT x: rate limit exceeded"),
		RateLimit: &dashboard.RateLimit{ResetsAt: reset},
	}

	got := dashboard.ClassifyActionRefusal(err, nil)

	require.NotNil(t, got.ResetsAt)
	assert.True(t, reset.Equal(*got.ResetsAt))
}

func TestClassifyActionRefusal_NotAClientError_IsUnknownWithAPlainMessage(t *testing.T) {
	t.Parallel()

	got := dashboard.ClassifyActionRefusal(errors.New("boom"), nil)

	assert.Equal(t, dashboard.ActionUnknown, got.Code)
	assert.Equal(t, "The forge refused this action and gave no reason.", got.Message)
}

// An unknown refusal's message is shown to a person (#796), so it is the
// forge's own sentence or a fixed plain one, never internal text.
func TestClassifyActionRefusal_UnknownMessageIsPlainWords(t *testing.T) {
	t.Parallel()

	const noReason = "The forge refused this action and gave no reason."
	cases := []struct {
		name string
		err  error
		want string
	}{
		{"a forge sentence is kept", refusal(dashboard.ForgeErrorUnknown, "github: PUT /repos/o/r/pulls/5/merge: Something odd"), "Something odd"},
		{"an API path is not shown", refusal(dashboard.ForgeErrorUnknown, "forgejo: PATCH /repos/o/r/pulls/5: 422 unprocessable"), noReason},
		{"a URL is not shown", refusal(dashboard.ForgeErrorUnknown, "forgejo: PATCH x: [Body]: see https://git.example/api/swagger"), noReason},
		{"JSON is not shown", refusal(dashboard.ForgeErrorUnknown, `forgejo: PATCH x: {"message":"nope","url":"y"}`), noReason},
		{"a branch with a slash is the forge's own words", refusal(dashboard.ForgeErrorUnknown, "github: POST x: No ref found for feature/x"), "No ref found for feature/x"},
		{"a quoted ref is kept", refusal(dashboard.ForgeErrorUnknown, "github: POST x: Branch 'release/team/1.2' not found"), "Branch 'release/team/1.2' not found"},
		{"a path in a sentence is not shown", refusal(dashboard.ForgeErrorUnknown, "github: PUT x: Nothing at /repos/o/r/pulls"), noReason},
		{"a relative API path is not shown", refusal(dashboard.ForgeErrorUnknown, "github: PUT x: Nothing at (repos/o/r/pulls)"), noReason},
		{"a host and path is not shown", refusal(dashboard.ForgeErrorUnknown, "forgejo: PATCH x: See git.example/swagger"), noReason},
		{"the client's own wrapper is not part of the forge's words", refusal(dashboard.ForgeErrorUnknown, "forgejo: POST x: refused: Workflow is disabled"), "Workflow is disabled"},
		{"a sentence of the server's own is kept, but not as the forge's", refusal(dashboard.ForgeErrorConflict, "no failed job to rerun on this branch"), "no failed job to rerun on this branch"},
		{"a host and port is not shown", refusal(dashboard.ForgeErrorUnknown, "github: PUT x: See localhost:3000/x"), noReason},
		{"a bare local host is not shown", refusal(dashboard.ForgeErrorUnknown, "github: PUT x: See localhost/x"), noReason},
		{"a path after an equals sign is not shown", refusal(dashboard.ForgeErrorUnknown, "github: PUT x: Failed with path=/var/lib/x"), noReason},
		{"a path after a colon in brackets is not shown", refusal(dashboard.ForgeErrorUnknown, "github: PUT x: Failed (see:/api/v1/x)"), noReason},
		{"a path after a host name is not shown", refusal(dashboard.ForgeErrorUnknown, "github: PUT x: Failed at x:/srv/git"), noReason},
		{"a repository path further in is not shown", refusal(dashboard.ForgeErrorUnknown, "github: PUT x: Cannot lock data/repos/o/r.git"), noReason},
		{"a repository directory on its own is not shown", refusal(dashboard.ForgeErrorUnknown, "github: PUT x: Cannot lock data/o/r.git."), noReason},
		{"a JSON array is not shown", refusal(dashboard.ForgeErrorUnknown, "github: PUT x: Errors: [\"a\",\"b\"]"), noReason},
		{"a spaced JSON array is not shown", refusal(dashboard.ForgeErrorUnknown, "github: PUT x: Errors were [ 1, 2 ]"), noReason},
		{"a branch with several slashes is kept", refusal(dashboard.ForgeErrorUnknown, "github: POST x: No ref found for feature/api/x"), "No ref found for feature/api/x"},
		{"a bracketed reason is kept", refusal(dashboard.ForgeErrorUnknown, "github: PUT x: Not allowed [reason: not enough approvals]"), "Not allowed [reason: not enough approvals]"},
		{"an empty answer says no reason", refusal(dashboard.ForgeErrorUnknown, "forgejo: PATCH x: "), noReason},
		{"an unreachable forge says it didn't answer", refusal(dashboard.ForgeErrorUnreachable, "github: PUT x: dial tcp: refused"), "The forge didn't answer. Try again in a moment."},
		{"a refused sign-in asks for a new one", refusal(dashboard.ForgeErrorSigninExpired, `forgejo: PATCH x: oauth: refresh token: invalid_grant`), dashboard.HumanizeForgeError(dashboard.ForgeErrorSigninExpired)},
		{"a merge's 404 is not rewritten as a missing route", refusal(dashboard.ForgeErrorNotFound, "forgejo: POST /repos/o/r/pulls/5/merge: refused: 404 page not found"), "refused: 404 page not found"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := dashboard.ClassifyActionRefusal(tc.err, nil)

			// The forge's own words have their own code, so a client can say
			// who refused. A fixed sentence of ours stays unknown.
			wantCode := dashboard.ActionForgeRefused
			if tc.want == noReason || slices.Contains([]string{
				"a sentence of the server's own is kept, but not as the forge's",
				"an unreachable forge says it didn't answer",
				"a refused sign-in asks for a new one",
			}, tc.name) {
				wantCode = dashboard.ActionUnknown
			}
			assert.Equal(t, wantCode, got.Code)
			assert.Equal(t, tc.want, got.Message)
		})
	}
}

// A rerun's 404 is the web server's "page not found", not a sentence the forge
// wrote, so it says what a 404 on a rerun means. Only a rerun is rewritten.
func TestClassifyActionRefusalFor_RerunNotFound(t *testing.T) {
	t.Parallel()

	const notFoundMessage = "The forge couldn't find that run, job or pull request. It may not support rerunning checks from here, or the token can't see this repository."
	// A rerun of a default branch looks up no pull request.
	const branchNotFoundMessage = "The forge couldn't find that run or job. It may not support rerunning checks from here, or the token can't see this repository."
	cases := []struct {
		name   string
		action dashboard.PullRequestAction
		err    error
		want   string
	}{
		{"a bare 404 says what it means", dashboard.PullRequestActionRerunChecks, refusal(dashboard.ForgeErrorNotFound, "forgejo: POST /repos/o/r/actions/jobs/1/rerun: refused: 404 page not found"), notFoundMessage},
		{"a branch rerun names no pull request, and the match ignores case", dashboard.PullRequestActionRerunBranchChecks, refusal(dashboard.ForgeErrorNotFound, "forgejo: POST /repos/o/r/actions/jobs/1/rerun: refused: 404 Page Not Found"), branchNotFoundMessage},
		{"a sentence the forge wrote is kept", dashboard.PullRequestActionRerunChecks, refusal(dashboard.ForgeErrorNotFound, "forgejo: POST /repos/o/r/actions/jobs/1/rerun: The repository is not found"), "The repository is not found"},
		{"a GitHub 404 doesn't blame a Forgejo version", dashboard.PullRequestActionRerunChecks, refusal(dashboard.ForgeErrorNotFound, "github: POST /repos/o/r/actions/runs/1/rerun-failed-jobs: refused: 404 page not found"), notFoundMessage},
		{"a close is left alone", dashboard.PullRequestActionClose, refusal(dashboard.ForgeErrorNotFound, "forgejo: PATCH /repos/o/r/pulls/5: refused: 404 page not found"), "refused: 404 page not found"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := dashboard.ClassifyActionRefusalFor(tc.action, tc.err, nil)

			assert.Equal(t, tc.want, got.Message)
		})
	}
}

// A rerun that restarted some jobs before the forge refused another says which
// went and which didn't, whatever the refusal was.
func TestClassifyActionRefusalFor_PartialRerunSaysWhatRestarted(t *testing.T) {
	t.Parallel()

	const partial = "Restarted build. Did not restart test, lint."
	cases := []struct {
		name   string
		action dashboard.PullRequestAction
		kind   dashboard.ForgeErrorKind
		forge  string
		want   string
	}{
		{"a permission refusal", dashboard.PullRequestActionRerunChecks, dashboard.ForgeErrorUnauthorized, "The job is already running", "Missing permission — reconnect the account or check the App permissions in Settings. " + partial},
		{"a rate limit", dashboard.PullRequestActionRerunBranchChecks, dashboard.ForgeErrorRateLimited, "The job is already running", "The forge's API rate limit is reached. Try again once it resets. " + partial},
		{"a forge's own words", dashboard.PullRequestActionRerunChecks, dashboard.ForgeErrorConflict, "The job is already running", "The job is already running. " + partial},
		{"a question", dashboard.PullRequestActionRerunChecks, dashboard.ForgeErrorConflict, "Is the job already running?", "Is the job already running? " + partial},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			err := &dashboard.ClientError{Kind: tc.kind, Err: errors.New("forgejo: POST /repos/o/r/actions/jobs/2/rerun: " + tc.forge), Partial: partial}

			got := dashboard.ClassifyActionRefusalFor(tc.action, err, nil)

			assert.Equal(t, tc.want, got.Message)
		})
	}
}

// A permission refusal on a pull request that is already merged or closed
// says so (#904), not "check your token": the forge refuses that call with a
// 403 too, and the token is fine.
func TestClassifyActionRefusal_PermissionRefusalOnAFinishedPullRequestSaysSo(t *testing.T) {
	t.Parallel()

	denied := refusal(dashboard.ForgeErrorUnauthorized, "github: PUT x: Resource not accessible by integration")
	cases := []struct {
		name  string
		state *dashboard.PullRequestState
		want  dashboard.ActionCode
	}{
		{"merged", &dashboard.PullRequestState{Merged: true, Closed: true}, dashboard.ActionAlreadyMerged},
		{"closed without merging", &dashboard.PullRequestState{Closed: true}, dashboard.ActionAlreadyClosed},
		{"still open: the token really lacks permission", &dashboard.PullRequestState{}, dashboard.ActionPermission},
		{"no re-read: still permission", nil, dashboard.ActionPermission},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionMerge, denied, tc.state)

			assert.Equal(t, tc.want, got.Code)
		})
	}
}

func TestClassifyActionRefusal_RateLimitedStaysRateLimitedWhateverTheState(t *testing.T) {
	t.Parallel()

	limited := refusal(dashboard.ForgeErrorRateLimited, "github: PUT x: rate limit exceeded")

	got := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionMerge, limited, &dashboard.PullRequestState{Merged: true})

	assert.Equal(t, dashboard.ActionRateLimited, got.Code)
}

// GitHub refuses update-branch on a pull request that changes workflow files
// unless the app has the Workflows permission (#919). "Check your token" is
// the wrong advice for that.
func TestClassifyActionRefusalFor_UpdateBranchOnWorkflowChange_SaysWhy(t *testing.T) {
	t.Parallel()

	denied := refusal(dashboard.ForgeErrorUnauthorized, "github: PUT x: Resource not accessible by integration")

	got := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionUpdateBranch, denied, &dashboard.PullRequestState{Behind: true, ChangesWorkflows: true})

	assert.Equal(t, dashboard.ActionPermission, got.Code)
	assert.Contains(t, got.Message, "workflow")
	assert.NotContains(t, got.Message, "token")
}

func TestClassifyActionRefusalFor_UpdateBranchWithoutWorkflowChange_KeepsGenericPermission(t *testing.T) {
	t.Parallel()

	denied := refusal(dashboard.ForgeErrorUnauthorized, "github: PUT x: Resource not accessible by integration")

	got := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionUpdateBranch, denied, &dashboard.PullRequestState{Behind: true})

	assert.Equal(t, "Missing permission — reconnect the account or check the App permissions in Settings.", got.Message)
}

func TestClassifyForgeRefusal_PermissionMessageReplacesTheGenericHint(t *testing.T) {
	t.Parallel()

	generic := dashboard.ClassifyForgeRefusal(&dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: errors.New("denied")})
	custom := dashboard.ClassifyForgeRefusal(&dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: errors.New("denied"), PermissionMessage: "Grant the App Webhooks."})

	assert.Contains(t, generic.Message, "reconnect the account")
	assert.Equal(t, dashboard.ActionPermission, custom.Code)
	assert.Equal(t, "Grant the App Webhooks.", custom.Message)
}

// GitHub's own 5xx arrives as the text "Server Error": it passes for a plain
// sentence, so it used to be shown as the reason. A person needs to hear that
// the forge failed and that asking again may work, for every action.
func TestClassifyActionRefusal_ForgeServerError_SaysSoAndToTryAgain(t *testing.T) {
	t.Parallel()

	for _, action := range []dashboard.PullRequestAction{
		dashboard.PullRequestActionMerge,
		dashboard.PullRequestActionClose,
		dashboard.PullRequestActionUpdateBranch,
		dashboard.PullRequestActionAutoMerge,
	} {
		t.Run(string(action), func(t *testing.T) {
			t.Parallel()

			err := &dashboard.ClientError{
				Kind:           dashboard.ForgeErrorUnknown,
				Err:            errors.New("github: PUT /repos/o/r/pulls/5/update-branch: Server Error"),
				UpstreamStatus: 500,
			}

			got := dashboard.ClassifyActionRefusalFor(action, err, nil)

			assert.Equal(t, dashboard.ActionForgeError, got.Code)
			assert.Equal(t, "The forge had a server error. Try again in a moment.", got.Message)
		})
	}
}

// A refusal without an upstream 5xx behind it is not the forge's own failure.
func TestClassifyActionRefusal_NoUpstreamStatus_IsNotAForgeServerError(t *testing.T) {
	t.Parallel()

	err := &dashboard.ClientError{
		Kind: dashboard.ForgeErrorUnknown,
		Err:  errors.New("github: PUT /repos/o/r/pulls/5/merge: Validation failed"),
	}

	got := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionMerge, err, nil)

	assert.NotEqual(t, dashboard.ActionForgeError, got.Code)
}

// The partial sentence is its own sentence, whatever the refusal ended in.
func TestClassifyActionRefusalFor_PartialRerunReadsAsItsOwnSentence(t *testing.T) {
	t.Parallel()

	const partial = "Restarted build."
	cases := []struct{ name, forge, want string }{
		{"a quote", `No such job "build"`, `No such job "build". Restarted build.`},
		{"a closing parenthesis", "The job is running (try later)", "The job is running (try later). Restarted build."},
		{"a colon", "The job is running:", "The job is running. Restarted build."},
		{"a full stop inside a quote", `The job said "no."`, `The job said "no." Restarted build.`},
		{"a full stop and a space", "The job is running. ", "The job is running. Restarted build."},
		{"a colon and a space", "The job is running: ", "The job is running. Restarted build."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			err := &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: errors.New("forgejo: POST /x: " + tc.forge), Partial: partial}

			got := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionRerunChecks, err, nil)

			assert.Equal(t, tc.want, got.Message)
		})
	}
}

// "Try again in a moment" is dropped when jobs may already be running, whichever
// way the forge failed, and kept when nothing could be.
func TestClassifyActionRefusalFor_RetryAdviceFollowsWhetherAJobMayBeRunning(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		err   *dashboard.ClientError
		stand string
	}{
		{
			"no answer, a job may have restarted",
			&dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: errors.New("forgejo: POST /x: timeout"), Partial: "job-2 may have restarted.", MayHaveRestarted: true},
			"The forge didn't answer. job-2 may have restarted.",
		},
		{
			"a gateway error, a job may have restarted",
			&dashboard.ClientError{Kind: dashboard.ForgeErrorUnknown, UpstreamStatus: 502, Err: errors.New("forgejo: POST /x: Bad Gateway"), Partial: "job-2 may have restarted.", MayHaveRestarted: true},
			"The forge had a server error. job-2 may have restarted.",
		},
		{
			"no answer, nothing could have restarted",
			&dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: errors.New("forgejo: POST /x: refused"), Partial: "Restarted job-1. Did not restart job-2."},
			"The forge didn't answer. Try again in a moment. Restarted job-1. Did not restart job-2.",
		},
		{
			"a server error, nothing could have restarted",
			&dashboard.ClientError{Kind: dashboard.ForgeErrorUnknown, UpstreamStatus: 500, Err: errors.New("forgejo: POST /x: boom"), Partial: "Restarted job-1. Did not restart job-2."},
			"The forge had a server error. Try again in a moment. Restarted job-1. Did not restart job-2.",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			got := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionRerunChecks, tc.err, nil)

			assert.Equal(t, tc.stand, got.Message)
		})
	}
}

// Closing a message for another sentence leaves an empty one empty.
func TestEndSentence_EmptyStaysEmpty(t *testing.T) {
	t.Parallel()
	assert.Empty(t, dashboard.EndSentenceForTest(""))
	assert.Empty(t, dashboard.EndSentenceForTest("  \n"))
	assert.Empty(t, dashboard.EndSentenceForTest(": "))
	assert.Equal(t, "Done.", dashboard.EndSentenceForTest("Done"))
}

// GitHub refuses update-branch with a 422 when the branch moved after the page
// loaded. The client files every 422 as a conflict, but nothing conflicts: the
// reader must not be sent to resolve one (#3171).
func TestClassifyActionRefusalFor_UpdateBranchHeadMoved_IsNotAConflict(t *testing.T) {
	t.Parallel()

	moved := &dashboard.ClientError{
		Kind: dashboard.ForgeErrorConflict,
		Err:  errors.New("github: PUT /repos/o/r/pulls/5/update-branch: expected head sha didn’t match current head ref"),
	}

	got := dashboard.ClassifyActionRefusalFor(dashboard.PullRequestActionUpdateBranch, moved, &dashboard.PullRequestState{})

	assert.Equal(t, "The branch changed while updating. Refresh and try again.", got.Message)
	assert.NotEqual(t, dashboard.ActionConflict, got.Code)
}

// forge_unreachable is the board's own answer for a row it can't confirm
// (#3994). A forge that did answer, with a 409 or any other refusal, is never
// reported that way, and neither is one that can't be reached mid-click.
func TestClassifyActionRefusal_NeverAnswersForgeUnreachable(t *testing.T) {
	t.Parallel()

	for _, kind := range []dashboard.ForgeErrorKind{
		dashboard.ForgeErrorConflict,
		dashboard.ForgeErrorUnreachable,
		dashboard.ForgeErrorUpstream,
		dashboard.ForgeErrorUnauthorized,
		dashboard.ForgeErrorRateLimited,
		dashboard.ForgeErrorNotFound,
		dashboard.ForgeErrorUnknown,
	} {
		for _, state := range []*dashboard.PullRequestState{nil, {}, {Conflicting: true}, {Behind: true}} {
			got := dashboard.ClassifyActionRefusal(refusal(kind, "github: PUT x: Pull Request is not mergeable"), state)

			assert.NotEqual(t, dashboard.ActionForgeUnreachable, got.Code, "kind %v, state %+v", kind, state)
		}
	}
}

// A forge that has no rerun route is refused with its own code, so the 409 says
// what the board's blocked action says.
func TestClassifyActionRefusalFor_RerunUnsupported_HasItsOwnCode(t *testing.T) {
	t.Parallel()

	reason := &dashboard.RerunUnsupportedError{Reason: "This Forgejo is older than version 17 and has no way to rerun checks."}
	err := &dashboard.ClientError{Kind: dashboard.ForgeErrorConflict, Err: reason}

	for _, action := range []dashboard.PullRequestAction{dashboard.PullRequestActionRerunChecks, dashboard.PullRequestActionRerunBranchChecks} {
		r := dashboard.ClassifyActionRefusalFor(action, err, nil)
		assert.Equal(t, dashboard.ActionRerunUnsupported, r.Code, action)
		assert.Equal(t, reason.Reason, r.Message, action)
	}
}
