package github

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/workflowfile"
	ghsdk "github.com/google/go-github/v75/github"
)

const workflowDir = ".github/workflows"

// ListRunnableWorkflows implements dashboard.WorkflowRunner. It lists the
// workflow directory, a conditional request that costs no rate limit while
// nothing changed, and reads a file only when its content is new. A repository
// with no workflow directory has no workflows.
func (c *Client) ListRunnableWorkflows(ctx context.Context, owner, name, ref string) ([]dashboard.RunnableWorkflow, error) {
	files, err := c.workflowFiles(ctx, owner, name, ref)
	if err != nil {
		return nil, err
	}

	workflows, err := c.workflows.Runnable(files, c.readWorkflowFile(ctx, owner, name, ref))
	if err != nil {
		//nolint:wrapcheck // the read's error is already the forge's own
		return nil, err
	}
	for i := range workflows {
		workflows[i].URL = workflowURL(owner, name, workflows[i].File)
	}

	return workflows, nil
}

// GitHub.com only, as a repo's own URL is.
func workflowURL(owner, name, file string) string {
	return fmt.Sprintf("https://github.com/%s/%s/actions/workflows/%s", owner, name, url.PathEscape(file))
}

// workflowFiles lists the workflow directory, none for a repository without.
func (c *Client) workflowFiles(ctx context.Context, owner, name, ref string) ([]workflowfile.File, error) {
	_, entries, err := c.contents(ctx, owner, name, workflowDir, ref)
	if clientErr, ok := errors.AsType[*dashboard.ClientError](err); ok && clientErr.Kind == dashboard.ForgeErrorNotFound {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	files := make([]workflowfile.File, 0, len(entries))
	for _, e := range entries {
		if e.GetType() == "file" {
			files = append(files, workflowfile.File{Name: e.GetName(), SHA: e.GetSHA()})
		}
	}

	return files, nil
}

// readWorkflowFile reads one file of the workflow directory.
func (c *Client) readWorkflowFile(ctx context.Context, owner, name, ref string) func(string) ([]byte, error) {
	return func(file string) ([]byte, error) {
		content, _, err := c.contents(ctx, owner, name, workflowDir+"/"+file, ref)
		if err != nil {
			return nil, err
		}
		// Past 1 MB GitHub sends no content, far more than a listing reads.
		if content.GetEncoding() == "none" {
			return nil, nil
		}
		text, err := content.GetContent()
		if err != nil {
			return nil, fmt.Errorf("github: read %s: %w", file, err)
		}

		return []byte(text), nil
	}
}

// contents reads one path of a repository: a file, or a directory's entries.
func (c *Client) contents(ctx context.Context, owner, name, path, ref string) (*ghsdk.RepositoryContent, []*ghsdk.RepositoryContent, error) {
	apiPath := fmt.Sprintf("/repos/%s/%s/contents/%s", owner, name, path)
	slog.Debug("github request", "method", http.MethodGet, "url", apiPath)
	file, dir, resp, err := c.restClient.Repositories.GetContents(ctx, owner, name, path, &ghsdk.RepositoryContentGetOptions{Ref: ref})
	if err != nil {
		return nil, nil, asClientError(c.restError(ctx, http.MethodGet, apiPath, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodGet, apiPath, resp)

	return file, dir, nil
}

// RunWorkflow implements dashboard.WorkflowRunner. GitHub checks the ref, the
// inputs and that the workflow can be run, and says why when it can't.
func (c *Client) RunWorkflow(ctx context.Context, owner, name string, dispatch dashboard.WorkflowDispatch) error {
	path := fmt.Sprintf("/repos/%s/%s/actions/workflows/%s/dispatches", owner, name, dispatch.Workflow)
	request := ghsdk.CreateWorkflowDispatchEventRequest{Ref: dispatch.Ref, Inputs: map[string]any{}}
	for key, value := range dispatch.Inputs {
		request.Inputs[key] = value
	}
	slog.Debug("github request", "method", http.MethodPost, "url", path)
	resp, err := c.restClient.Actions.CreateWorkflowDispatchEventByFileName(ctx, owner, name, dispatch.Workflow, request)
	if err != nil {
		return asClientError(c.restError(ctx, http.MethodPost, path, resp, err))
	}
	c.recordRESTSuccess(ctx, http.MethodPost, path, resp)

	return nil
}
