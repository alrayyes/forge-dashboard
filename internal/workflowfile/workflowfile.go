// Package workflowfile reads a repository's workflow files for what can be run
// by hand. Both forges write them the same way.
package workflowfile

import (
	"slices"
	"sync"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"go.yaml.in/yaml/v3"
)

// Parse reads a workflow file, and reports false for one that
// can't be run by hand, including one that isn't readable YAML.
func Parse(file string, content []byte) (dashboard.RunnableWorkflow, bool) {
	var doc struct {
		Name string    `yaml:"name"`
		On   yaml.Node `yaml:"on"`
	}
	if err := yaml.Unmarshal(content, &doc); err != nil {
		return dashboard.RunnableWorkflow{}, false
	}
	trigger, ok := dispatchTrigger(&doc.On)
	if !ok {
		return dashboard.RunnableWorkflow{}, false
	}
	wf := dashboard.RunnableWorkflow{File: file, Name: doc.Name, Inputs: []dashboard.WorkflowInput{}}
	if wf.Name == "" {
		wf.Name = file
	}
	declared := mappingValue(trigger, "inputs")
	if declared == nil || declared.Kind != yaml.MappingNode {
		return wf, true
	}
	for i := 0; i+1 < len(declared.Content); i += 2 {
		wf.Inputs = append(wf.Inputs, workflowInput(declared.Content[i].Value, declared.Content[i+1]))
	}

	return wf, true
}

// dispatchTrigger finds workflow_dispatch in any of the three forms of "on",
// and returns what it is set to, nil when it has no settings.
func dispatchTrigger(on *yaml.Node) (*yaml.Node, bool) {
	const event = "workflow_dispatch"
	switch on.Kind {
	case yaml.ScalarNode:
		return nil, on.Value == event
	case yaml.SequenceNode:
		return nil, slices.ContainsFunc(on.Content, func(n *yaml.Node) bool { return n.Value == event })
	case yaml.MappingNode:
		value := mappingValue(on, event)

		return value, value != nil
	case yaml.DocumentNode, yaml.AliasNode:
	}

	return nil, false
}

func mappingValue(node *yaml.Node, key string) *yaml.Node {
	if node == nil || node.Kind != yaml.MappingNode {
		return nil
	}
	for i := 0; i+1 < len(node.Content); i += 2 {
		if node.Content[i].Value == key {
			return node.Content[i+1]
		}
	}

	return nil
}

func workflowInput(name string, node *yaml.Node) dashboard.WorkflowInput {
	var declared struct {
		Description string   `yaml:"description"`
		Required    bool     `yaml:"required"`
		Type        string   `yaml:"type"`
		Options     []string `yaml:"options"`
	}
	// A setting of the wrong shape is left out; the forge judges the run.
	_ = node.Decode(&declared)
	input := dashboard.WorkflowInput{Name: name, Description: declared.Description, Required: declared.Required, Type: declared.Type, Options: declared.Options}
	if input.Type == "" {
		input.Type = "string"
	}
	// The text as written, since a default may be a boolean or a number.
	if value := mappingValue(node, "default"); value != nil && value.Kind == yaml.ScalarNode && value.Tag != "!!null" {
		input.Default = value.Value
	}

	return input
}

// File is one entry of a workflow directory. SHA names its content.
type File struct {
	Name string
	SHA  string
}

// Bounds on what one repository can make a listing read, and on what the cache
// keeps.
const (
	maxWorkflowFiles    = 100
	maxCachedWorkflows  = 2000
	maxWorkflowFileSize = 512 << 10
)

// Cache remembers what each version of a workflow file declares, so a
// listing fetches only files that changed. The zero value is ready.
type Cache struct {
	mu   sync.Mutex
	seen map[File]*dashboard.RunnableWorkflow
}

// Runnable is the workflows among files that can be run by hand, in the order
// given, calling read for each one not seen at this SHA before.
func (c *Cache) Runnable(files []File, read func(file string) ([]byte, error)) ([]dashboard.RunnableWorkflow, error) {
	out := []dashboard.RunnableWorkflow{}
	fetched := 0
	for _, f := range files {
		if !dashboard.IsWorkflowFile(f.Name) || fetched == maxWorkflowFiles {
			continue
		}
		fetched++
		wf, err := c.load(f, read)
		if err != nil {
			return nil, err
		}
		if wf != nil {
			out = append(out, *wf)
		}
	}

	return out, nil
}

func (c *Cache) load(f File, read func(string) ([]byte, error)) (*dashboard.RunnableWorkflow, error) {
	c.mu.Lock()
	wf, ok := c.seen[f]
	c.mu.Unlock()
	if ok {
		return wf, nil
	}

	content, err := read(f.Name)
	if err != nil {
		return nil, err
	}
	if len(content) <= maxWorkflowFileSize {
		if parsed, runnable := Parse(f.Name, content); runnable {
			wf = &parsed
		}
	}

	c.mu.Lock()
	defer c.mu.Unlock()
	if c.seen == nil || len(c.seen) >= maxCachedWorkflows {
		c.seen = map[File]*dashboard.RunnableWorkflow{}
	}
	c.seen[f] = wf

	return wf, nil
}
