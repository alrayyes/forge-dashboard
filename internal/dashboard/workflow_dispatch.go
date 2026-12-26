package dashboard

import (
	"context"
	"strings"
)

// WorkflowInput is one value a workflow asks for when it is run by hand.
type WorkflowInput struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Required    bool   `json:"required"`
	Default     string `json:"default,omitempty"`
	// Type is the forge's own word: string, boolean, choice, number or
	// environment. A workflow that names none asks for a string.
	Type    string   `json:"type"`
	Options []string `json:"options,omitempty"`
}

// RunnableWorkflow is a workflow with a workflow_dispatch trigger.
type RunnableWorkflow struct {
	// File is the workflow's file name, which is what runs it.
	File string `json:"file"`
	Name string `json:"name"`
	// URL is the workflow's page on its forge.
	URL    string          `json:"url"`
	Inputs []WorkflowInput `json:"inputs"`
}

// WorkflowDispatch is one request to run a workflow on a branch or tag.
type WorkflowDispatch struct {
	Workflow string
	Ref      string
	Inputs   map[string]string
}

// WorkflowRunner lists and starts the workflows of a repository that can be
// run by hand. ref is the branch or tag the workflow files are read from, ""
// for the default branch.
type WorkflowRunner interface {
	ListRunnableWorkflows(ctx context.Context, owner, name, ref string) ([]RunnableWorkflow, error)
	RunWorkflow(ctx context.Context, owner, name string, dispatch WorkflowDispatch) error
}

// IsWorkflowFile reports whether name is a workflow's file name alone, with no
// directory or anything else that would change the address it is put into.
func IsWorkflowFile(name string) bool {
	stem, ok := strings.CutSuffix(name, ".yml")
	if !ok {
		stem, ok = strings.CutSuffix(name, ".yaml")
	}

	return ok && stem != "" && !strings.ContainsAny(name, `/\?#%`)
}
