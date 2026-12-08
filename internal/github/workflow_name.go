package github

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"sync"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	ghsdk "github.com/google/go-github/v75/github"
)

// A REST workflow run's name is its workflow's, unless the workflow sets
// "run-name:": then the name and the display title are both that title. Where
// the two match, the workflow itself is asked. They also match for a scheduled
// or dispatched run with no "run-name:", which costs the same one read.

// nameInRun is the workflow's name when the run itself says it, else "".
func nameInRun(run *ghsdk.WorkflowRun) string {
	if run.GetName() == run.GetDisplayTitle() {
		return ""
	}

	return run.GetName()
}

// workflowNames keeps the names read, keyed by the workflow's API path.
type workflowNames struct {
	mu    sync.Mutex
	known map[string]string
}

// nameWorkflows fills in the workflow of each check whose run didn't say it.
// It costs one request per such workflow, once for this Client: a name read is
// kept. A failed read leaves the check without one, and the next list asks
// again.
func (c *Client) nameWorkflows(ctx context.Context, owner, name string, checks []dashboard.Check) {
	failed := map[int64]bool{}
	for i := range checks {
		id := checks[i].WorkflowID
		if checks[i].Workflow != "" || id == 0 || failed[id] {
			continue
		}
		checks[i].Workflow = c.workflowName(ctx, owner, name, id)
		failed[id] = checks[i].Workflow == ""
	}
}

// workflowName is the name of workflow id, or "" when it can't be read.
func (c *Client) workflowName(ctx context.Context, owner, name string, id int64) string {
	path := fmt.Sprintf("/repos/%s/%s/actions/workflows/%d", owner, name, id)
	c.workflowNames.mu.Lock()
	known, ok := c.workflowNames.known[path]
	c.workflowNames.mu.Unlock()
	if ok {
		return known
	}

	slog.Debug("github request", "method", http.MethodGet, "url", path)
	workflow, resp, err := c.restClient.Actions.GetWorkflowByID(ctx, owner, name, id)
	if err != nil {
		// Through restError so a rate limit is recorded as for any other call.
		slog.Debug("github workflow unreadable", "path", path, "error", c.restError(ctx, http.MethodGet, path, resp, err))

		return ""
	}
	c.recordRESTSuccess(ctx, http.MethodGet, path, resp)

	c.workflowNames.mu.Lock()
	defer c.workflowNames.mu.Unlock()
	if c.workflowNames.known == nil {
		c.workflowNames.known = map[string]string{}
	}
	c.workflowNames.known[path] = workflow.GetName()

	return workflow.GetName()
}
