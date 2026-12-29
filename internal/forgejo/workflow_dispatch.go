package forgejo

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/workflowfile"
)

// workflowDirs is where Forgejo looks for workflows. It uses the first one the
// repository has.
var workflowDirs = []string{".forgejo/workflows", ".gitea/workflows", ".github/workflows"}

type contentsEntry struct {
	Type     string `json:"type"`
	Name     string `json:"name"`
	SHA      string `json:"sha"`
	Encoding string `json:"encoding"`
	Content  string `json:"content"`
}

// ListRunnableWorkflows implements dashboard.WorkflowRunner. It asks for the
// workflow directories in Forgejo's order until one answers, and reads a file
// only when its content is new.
func (c *Client) ListRunnableWorkflows(ctx context.Context, owner, name, ref string) ([]dashboard.RunnableWorkflow, error) {
	c = c.withContext(ctx)

	dir, files, err := c.workflowFiles(ctx, owner, name, ref)
	if err != nil {
		return nil, err
	}
	if dir == "" {
		return []dashboard.RunnableWorkflow{}, nil
	}

	workflows, err := c.workflows.Runnable(files, c.readWorkflowFile(ctx, owner, name, dir, ref))
	if err != nil {
		//nolint:wrapcheck // the read's error is already the forge's own
		return nil, err
	}
	for i := range workflows {
		workflows[i].URL = c.workflowURL(owner, name, workflows[i].File)
	}

	return workflows, nil
}

func (c *Client) workflowURL(owner, name, file string) string {
	return fmt.Sprintf("%s/%s/%s/actions?workflow=%s", c.instanceURL, owner, name, url.QueryEscape(file))
}

// workflowFiles lists the first workflow directory the repository has, "" when
// it has none.
func (c *Client) workflowFiles(ctx context.Context, owner, name, ref string) (string, []workflowfile.File, error) {
	for _, dir := range workflowDirs {
		var entries []contentsEntry
		err := c.readContents(ctx, owner, name, dir, ref, &entries)
		if clientErr, ok := errors.AsType[*dashboard.ClientError](err); ok && clientErr.Kind == dashboard.ForgeErrorNotFound {
			continue
		}
		if err != nil {
			return "", nil, err
		}
		files := make([]workflowfile.File, 0, len(entries))
		for _, e := range entries {
			if e.Type == "file" {
				files = append(files, workflowfile.File{Name: e.Name, SHA: e.SHA})
			}
		}

		return dir, files, nil
	}

	return "", nil, nil
}

// readWorkflowFile reads one file of the workflow directory dir.
func (c *Client) readWorkflowFile(ctx context.Context, owner, name, dir, ref string) func(string) ([]byte, error) {
	return func(file string) ([]byte, error) {
		var entry contentsEntry
		if err := c.readContents(ctx, owner, name, dir+"/"+url.PathEscape(file), ref, &entry); err != nil {
			return nil, err
		}
		content, err := base64.StdEncoding.DecodeString(entry.Content)
		if err != nil {
			return nil, fmt.Errorf("forgejo: read %s: %w", file, err)
		}

		return content, nil
	}
}

// readContents decodes one path of a repository into v. It is a raw request
// because the SDK reads a directory and a file through different methods that
// lose the refusal.
func (c *Client) readContents(ctx context.Context, owner, name, path, ref string, v any) error {
	apiPath := fmt.Sprintf("/repos/%s/%s/contents/%s", owner, name, path)
	if ref != "" {
		apiPath += "?ref=" + url.QueryEscape(ref)
	}
	slog.Debug("forgejo request", "method", http.MethodGet, "url", apiPath)
	body, resp, err := c.rawRequest(ctx, http.MethodGet, apiPath, nil)
	if err != nil {
		return c.forgejoError(ctx, http.MethodGet, apiPath, resp, err)
	}
	if err := json.Unmarshal(body, v); err != nil {
		return fmt.Errorf("forgejo: unreadable reply to GET %s: %w", apiPath, err)
	}

	return nil
}

// RunWorkflow implements dashboard.WorkflowRunner. Forgejo checks the ref, the
// inputs and that the workflow can be run, and says why when it can't.
func (c *Client) RunWorkflow(ctx context.Context, owner, name string, dispatch dashboard.WorkflowDispatch) error {
	c = c.withContext(ctx)

	path := fmt.Sprintf("/repos/%s/%s/actions/workflows/%s/dispatches", owner, name, url.PathEscape(dispatch.Workflow))
	body, err := json.Marshal(struct {
		Ref    string            `json:"ref"`
		Inputs map[string]string `json:"inputs,omitempty"`
	}{dispatch.Ref, dispatch.Inputs})
	if err != nil {
		return fmt.Errorf("forgejo: encode the run request: %w", err)
	}
	slog.Debug("forgejo request", "method", http.MethodPost, "url", path)
	_, resp, err := c.rawRequest(ctx, http.MethodPost, path, bytes.NewReader(body))
	if err != nil {
		return c.forgejoError(ctx, http.MethodPost, path, resp, err)
	}

	return nil
}
