package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// The pull request action tools run the endpoints' own handlers, like the bot
// rebase tools, so the guards, the refusal codes and the forge requests are the
// API's own.

// mergePullRequestInput is merge_pull_request's argument shape, the body of
// POST /api/v1/pull-requests/merge.
type mergePullRequestInput struct {
	Forge           string `json:"forge" jsonschema:"the forge the pull request lives on: github or forgejo"`
	FullName        string `json:"fullName" jsonschema:"the repository as owner/repo"`
	Number          int    `json:"number" jsonschema:"the pull request number"`
	ExpectedHeadSHA string `json:"expectedHeadSha,omitempty" jsonschema:"merge only if this is still the head commit (headSha in get_dashboard); omitted merges the current head"`
	DeleteBranch    bool   `json:"deleteBranch,omitempty" jsonschema:"also delete the source branch once the merge has landed"`
}

// mergePullRequestOutput is what merge_pull_request answers. BranchDeletion is
// there only when deleteBranch asked for one.
type mergePullRequestOutput struct {
	Merged         bool                `json:"merged"`
	Queued         bool                `json:"queued,omitempty" jsonschema:"true when the pull request was added to the merge queue and hasn't merged yet"`
	BranchDeletion *branchDeletionBody `json:"branchDeletion,omitempty"`
}

// updateBranchOutput is what update_pull_request_branch answers. Scheduled is
// the endpoint's 202.
type updateBranchOutput struct {
	Scheduled bool `json:"scheduled" jsonschema:"true when the forge runs the update as a background job"`
}

// hidePullRequestInput is hide_pull_request's argument shape, the body of
// POST /api/v1/pull-requests/hide.
type hidePullRequestInput struct {
	Forge    string `json:"forge" jsonschema:"the forge the pull request lives on: github or forgejo"`
	FullName string `json:"fullName" jsonschema:"the repository as owner/repo"`
	Number   int    `json:"number" jsonschema:"the pull request number"`
	Days     *int   `json:"days,omitempty" jsonschema:"how many days to hide it for, 1 to 365; omitted hides it until it is restored"`
}

// pullRequestActionTool describes a tool that posts one pull request's
// reference to an endpoint and answers that reference back.
type pullRequestActionTool struct {
	name, description string
	destructive       bool
	idempotent        bool
	handler           http.HandlerFunc
}

// addForgeWriteTools registers the tools that act on a pull request through
// its endpoint's handler.
func addForgeWriteTools(server *mcp.Server, deps Deps) {
	addBotRebaseTools(server, deps)
	addRetryAutoUpdateTool(server, deps)
	addPullRequestActionTools(server, deps)
	addActionTools(server, deps)
}

// addPullRequestActionTools registers the tools behind the pull request
// buttons.
func addPullRequestActionTools(server *mcp.Server, deps Deps) {
	for _, tool := range pullRequestActionTools(deps) {
		mcp.AddTool(server, &mcp.Tool{
			Name:        tool.name,
			Description: tool.description,
			Annotations: actionAnnotations(tool.destructive, tool.idempotent),
		}, func(ctx context.Context, _ *mcp.CallToolRequest, input pullRequestRefInput) (*mcp.CallToolResult, pullRequestRefInput, error) {
			if err := callActionHandler(ctx, tool.handler, input); err != nil {
				return nil, pullRequestRefInput{}, err
			}

			return nil, input, nil
		})
	}
	addMergePullRequestTool(server, deps)
	addUpdateBranchTool(server, deps)
	addHidePullRequestTool(server, deps)
}

func actionAnnotations(destructive, idempotent bool) *mcp.ToolAnnotations {
	return &mcp.ToolAnnotations{DestructiveHint: &destructive, IdempotentHint: idempotent}
}

func pullRequestActionTools(deps Deps) []pullRequestActionTool {
	return []pullRequestActionTool{
		{
			name: "enable_pull_request_auto_merge",
			description: "Arm auto-merge on a pull request, so it merges once its checks pass. " +
				"On GitHub this writes to the forge; on Forgejo this app keeps the intent and " +
				"merges from its background pass. The merge that follows can't be undone. " +
				"Refused with the board's code (auto_merge_not_allowed, ready_to_merge, " +
				"conflict and so on) as the endpoint refuses it. Take forge, fullName and " +
				"number from get_dashboard.",
			destructive: true,
			handler:     handlePullRequestAutoMerge(deps),
		},
		{
			name: "cancel_pull_request_auto_merge",
			description: "Take auto-merge back off a pull request, so it isn't merged by " +
				"itself. This can write to the forge. On Forgejo, cancelling what was never " +
				"armed succeeds; on GitHub it is refused. Take forge, fullName and number " +
				"from get_dashboard.",
			handler: handlePullRequestAutoMergeCancel(deps),
		},
		{
			name: "close_pull_request",
			description: "Close a pull request without merging it. This writes to the forge. " +
				"reopen_pull_request undoes it while the head branch still exists. Refused " +
				"with the endpoint's codes, such as already_merged. Take forge, fullName and " +
				"number from get_dashboard.",
			destructive: true,
			handler:     handlePullRequestClose(deps),
		},
		{
			name: "reopen_pull_request",
			description: "Reopen a pull request that was closed without merging. This writes " +
				"to the forge, which refuses a merged pull request or one whose head branch " +
				"is gone. get_dashboard lists only open pull requests, so keep the forge, " +
				"fullName and number from before the close.",
			handler: handlePullRequestReopen(deps),
		},
		{
			name: "rerun_pull_request_checks",
			description: "Rerun the failed jobs of a pull request's checks. This writes to " +
				"the forge and uses CI time. Refused when there is nothing to rerun. Take " +
				"forge, fullName and number from get_dashboard.",
			handler: handlePullRequestRerunChecks(deps),
		},
		{
			name: "unhide_pull_request",
			description: "Show a hidden pull request on the dashboard again. This changes " +
				"only this app's own setting, and a pull request that isn't hidden is not an " +
				"error. get_dashboard leaves hidden pull requests out, so keep the forge, " +
				"fullName and number from when it was hidden.",
			idempotent: true,
			handler:    handlePullRequestUnhide(deps),
		},
	}
}

func addMergePullRequestTool(server *mcp.Server, deps Deps) {
	handler := handlePullRequestMerge(deps)
	mcp.AddTool(server, &mcp.Tool{
		Name: "merge_pull_request",
		Description: "Merge a pull request with the repository's default merge method. This " +
			"writes to the forge and can't be undone. Read the pull request first, and pass " +
			"expectedHeadSha so a later push isn't merged unseen (refused with head_moved). " +
			"deleteBranch also deletes the source branch; branchDeletion says what happened " +
			"to it, and the merge stands whatever it says. Refused with the board's or the " +
			"forge's code, such as conflict, checks_failing or blocked_by_protection. On a " +
			"branch with a merge queue the pull request is added to the queue instead " +
			"(queued true, merged false) and its branch is kept. Take " +
			"forge, fullName and number from get_dashboard.",
		Annotations: actionAnnotations(true, false),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input mergePullRequestInput) (*mcp.CallToolResult, mergePullRequestOutput, error) {
		res, err := runActionHandler(ctx, handler, input)
		if err != nil {
			return nil, mergePullRequestOutput{}, err
		}
		if res.status == http.StatusAccepted {
			return nil, mergePullRequestOutput{Queued: true}, nil
		}
		out := mergePullRequestOutput{Merged: true}
		if res.status == http.StatusOK && res.Len() > 0 {
			if err := json.Unmarshal(res.Bytes(), &out); err != nil {
				return nil, mergePullRequestOutput{}, fmt.Errorf("read merge answer: %w", err)
			}
		}

		return nil, out, nil
	})
}

func addUpdateBranchTool(server *mcp.Server, deps Deps) {
	handler := handlePullRequestUpdateBranch(deps)
	mcp.AddTool(server, &mcp.Tool{
		Name: "update_pull_request_branch",
		Description: "Bring a pull request's branch up to date with its base branch. This " +
			"writes to the forge: it adds commits to the head branch. scheduled true means " +
			"the forge runs it in the background. Refused with already_up_to_date, conflict " +
			"and the endpoint's other codes. A bot's pull request that updates through its " +
			"own rebase is refused: use request_pull_request_bot_rebase. Take forge, " +
			"fullName and number from get_dashboard.",
		Annotations: actionAnnotations(false, false),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input pullRequestRefInput) (*mcp.CallToolResult, updateBranchOutput, error) {
		res, err := runActionHandler(ctx, handler, input)
		if err != nil {
			return nil, updateBranchOutput{}, err
		}

		return nil, updateBranchOutput{Scheduled: res.status == http.StatusAccepted}, nil
	})
}

func addHidePullRequestTool(server *mcp.Server, deps Deps) {
	handler := handlePullRequestHide(deps)
	mcp.AddTool(server, &mcp.Tool{
		Name: "hide_pull_request",
		Description: "Hide a pull request from the dashboard, for some days or until it is " +
			"restored with unhide_pull_request. This changes only this app's own setting " +
			"and writes nothing to a forge. A repeat call replaces the earlier choice. A " +
			"Dependabot or Renovate pull request is refused: close it instead. Take forge, " +
			"fullName and number from get_dashboard.",
		Annotations: actionAnnotations(false, true),
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input hidePullRequestInput) (*mcp.CallToolResult, hidePullRequestInput, error) {
		if err := callActionHandler(ctx, handler, input); err != nil {
			return nil, hidePullRequestInput{}, err
		}

		return nil, input, nil
	})
}
