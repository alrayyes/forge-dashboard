package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// The bot rebase tools run the endpoints' own handlers in this process, so a
// call gets the same guards, the same refusal codes and the same forge request
// as POST /api/v1/pull-requests/bot-rebase, with nothing to keep in step.

// botRebaseInput is request_pull_request_bot_rebase's argument shape, the same
// four fields as the endpoint's body.
type botRebaseInput struct {
	Forge    string `json:"forge" jsonschema:"the forge the pull request lives on: github or forgejo"`
	FullName string `json:"fullName" jsonschema:"the repository as owner/repo"`
	Number   int    `json:"number" jsonschema:"the pull request number"`
	Action   string `json:"action" jsonschema:"rebase, or recreate (Dependabot only)"`
}

// addBotRebaseTools registers the two tools that talk to a dependency bot.
func addBotRebaseTools(server *mcp.Server, deps Deps) {
	mcp.AddTool(server, &mcp.Tool{
		Name: "request_pull_request_bot_rebase",
		Description: "Ask the dependency bot that opened a pull request to rebase it, or with " +
			"action recreate to build it again from scratch (Dependabot only). This writes to " +
			"the forge: a Dependabot command is a comment on the pull request, and a Renovate " +
			"rebase ticks the rebase box or adds your rebase label. The server reads the bot " +
			"off the pull request's author. It refuses with not_mergeable when the pull request " +
			"isn't a bot's or isn't on your dashboard, unsupported when the bot has no such " +
			"action, and the endpoint's other codes otherwise. Take forge, fullName and number " +
			"from get_dashboard.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input botRebaseInput) (*mcp.CallToolResult, botRebaseInput, error) {
		if err := callActionHandler(ctx, handlePullRequestBotRebase(deps), input); err != nil {
			return nil, botRebaseInput{}, err
		}

		return nil, input, nil
	})

	mcp.AddTool(server, &mcp.Tool{
		Name: "cancel_pull_request_bot_rebase",
		Description: "Take back a rebase asked of Renovate by unticking the rebase box. This " +
			"writes to the forge. A Dependabot comment can't be unsent, so that is refused " +
			"with unsupported, and not_mergeable says there is nothing to take back. Take " +
			"forge, fullName and number from get_dashboard.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, input pullRequestRefInput) (*mcp.CallToolResult, pullRequestRefInput, error) {
		if err := callActionHandler(ctx, handlePullRequestBotRebaseCancel(deps), input); err != nil {
			return nil, pullRequestRefInput{}, err
		}

		return nil, input, nil
	})
}

// callActionHandler posts body to h and turns a refusal into an error that
// reads "code: message", or just the message where the endpoint gives no code.
// ctx is the tool call's, which carries the signed-in user.
func callActionHandler(ctx context.Context, h http.Handler, body any) error {
	_, err := runActionHandler(ctx, h, body, nil)

	return err
}

// runActionHandler is callActionHandler for a tool that needs the answer too.
// prepare, when set, fills in what a route would, such as a path value.
func runActionHandler(ctx context.Context, h http.Handler, body any, prepare func(*http.Request)) (*bufferedResponse, error) {
	raw, err := json.Marshal(body)
	if err != nil {
		return nil, fmt.Errorf("encode request: %w", err)
	}
	req, err := http.NewRequestWithContext(apistats.WithKind(ctx, apistats.KindUserAction), http.MethodPost, "/", bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("build request: %w", err)
	}

	if prepare != nil {
		prepare(req)
	}

	res := &bufferedResponse{header: http.Header{}, status: http.StatusOK}
	h.ServeHTTP(res, req)
	if res.status < http.StatusBadRequest {
		return res, nil
	}

	var refusal actionErrorBody
	if err := json.Unmarshal(res.Bytes(), &refusal); err != nil || refusal.Error == "" {
		return nil, &actionRefusedError{message: http.StatusText(res.status)}
	}

	return nil, &actionRefusedError{code: refusal.Code, message: refusal.Error}
}

// actionRefusedError is an endpoint's refusal as a tool reports it.
type actionRefusedError struct{ code, message string }

func (e *actionRefusedError) Error() string {
	if e.code == "" {
		return e.message
	}

	return e.code + ": " + e.message
}

// bufferedResponse keeps what a handler answered, for callActionHandler.
type bufferedResponse struct {
	bytes.Buffer

	header http.Header
	status int
}

func (r *bufferedResponse) Header() http.Header    { return r.header }
func (r *bufferedResponse) WriteHeader(status int) { r.status = status }
