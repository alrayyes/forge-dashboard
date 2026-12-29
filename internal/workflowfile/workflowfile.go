// Package workflowfile reads a repository's workflow files for what can be run
// by hand. Both forges write them the same way.
package workflowfile

import (
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"go.yaml.in/yaml/v3"
)

// Bounds on what one workflow puts into a listing. YAML lets a file name one
// long value many times over, so the file's size alone doesn't bound it.
const (
	maxInputs      = 100
	maxOptions     = 100
	maxValue       = 255
	maxDescription = 1024
	// maxInputText is what all of a workflow's inputs may hold together.
	// Inputs past it are left out.
	maxInputText = 32 << 10
)

// Parse reads a workflow file, and reports false for one that
// can't be run by hand, including one that isn't readable YAML.
//
// It reads the node tree by hand. Decoding into Go values compares every key
// of a mapping with every other to find repeats, which a big file makes slow,
// and both forges refuse a repeated key anyway.
func Parse(file string, content []byte) (dashboard.RunnableWorkflow, bool) {
	var doc yaml.Node
	if err := yaml.Unmarshal(content, &doc); err != nil || len(doc.Content) == 0 {
		return dashboard.RunnableWorkflow{}, false
	}
	root := resolve(doc.Content[0])
	trigger, ok := dispatchTrigger(mappingValue(root, "on"))
	if !ok {
		return dashboard.RunnableWorkflow{}, false
	}
	wf := dashboard.RunnableWorkflow{File: file, Name: cut(text(mappingValue(root, "name")), maxValue), Inputs: []dashboard.WorkflowInput{}}
	if wf.Name == "" {
		wf.Name = file
	}
	wf.Inputs = workflowInputs(mappingValue(trigger, "inputs"))

	return wf, true
}

// workflowInputs reads the declared inputs, in the file's order, up to the
// bounds above. An input whose name is too long can't be sent back to the
// forge as it is, so it is left out.
func workflowInputs(declared *yaml.Node) []dashboard.WorkflowInput {
	inputs := []dashboard.WorkflowInput{}
	if declared == nil || declared.Kind != yaml.MappingNode {
		return inputs
	}
	held := 0
	for i := 0; i+1 < len(declared.Content) && len(inputs) < maxInputs; i += 2 {
		name := text(declared.Content[i])
		if len(name) > maxValue {
			continue
		}
		input := workflowInput(name, resolve(declared.Content[i+1]))
		held += textSize(input)
		if held > maxInputText {
			break
		}
		inputs = append(inputs, input)
	}

	return inputs
}

func textSize(input dashboard.WorkflowInput) int {
	size := len(input.Name) + len(input.Description) + len(input.Default) + len(input.Type)
	for _, option := range input.Options {
		size += len(option)
	}

	return size
}

// dispatchTrigger finds workflow_dispatch in any of the three forms of "on",
// and returns what it is set to, nil when it has no settings.
func dispatchTrigger(on *yaml.Node) (*yaml.Node, bool) {
	const event = "workflow_dispatch"
	if on == nil {
		return nil, false
	}
	switch on.Kind {
	case yaml.ScalarNode:
		return nil, on.Value == event
	case yaml.SequenceNode:
		return nil, slices.ContainsFunc(on.Content, func(n *yaml.Node) bool { return text(n) == event })
	case yaml.MappingNode:
		value := mappingValue(on, event)

		return value, value != nil
	case yaml.DocumentNode, yaml.AliasNode:
	}

	return nil, false
}

// resolve is what node stands for: the anchored node when it is an alias.
func resolve(node *yaml.Node) *yaml.Node {
	if node != nil && node.Kind == yaml.AliasNode {
		return node.Alias
	}

	return node
}

// text is a scalar as written, "" for anything else, null included.
func text(node *yaml.Node) string {
	node = resolve(node)
	if node == nil || node.Kind != yaml.ScalarNode || node.Tag == "!!null" {
		return ""
	}

	return node.Value
}

// cut shortens s to at most limit bytes, without splitting a character. The
// result is a copy, so keeping it doesn't keep the whole of s.
func cut(s string, limit int) string {
	if len(s) > limit {
		s = strings.ToValidUTF8(s[:limit], "")
	}

	return strings.Clone(s)
}

// whole is s, or "" when it is too long: shortened, it would be another value.
func whole(s string) string {
	if len(s) > maxValue {
		return ""
	}

	return strings.Clone(s)
}

func mappingValue(node *yaml.Node, key string) *yaml.Node {
	if node == nil || node.Kind != yaml.MappingNode {
		return nil
	}
	for i := 0; i+1 < len(node.Content); i += 2 {
		if node.Content[i].Value == key {
			return resolve(node.Content[i+1])
		}
	}

	return nil
}

// workflowInput reads one input's settings. A setting of the wrong shape is
// left out; the forge judges the run.
func workflowInput(name string, node *yaml.Node) dashboard.WorkflowInput {
	required, _ := strconv.ParseBool(text(mappingValue(node, "required")))
	input := dashboard.WorkflowInput{
		Name:        name,
		Description: cut(text(mappingValue(node, "description")), maxDescription),
		Required:    required,
		// The text as written, since a default may be a boolean or a number.
		Default: whole(text(mappingValue(node, "default"))),
		Type:    whole(text(mappingValue(node, "type"))),
		Options: options(mappingValue(node, "options")),
	}
	if input.Type == "" {
		input.Type = "string"
	}

	return input
}

func options(declared *yaml.Node) []string {
	if declared == nil || declared.Kind != yaml.SequenceNode {
		return nil
	}
	var out []string
	for _, n := range declared.Content {
		if len(out) == maxOptions {
			break
		}
		if option := whole(text(n)); option != "" {
			out = append(out, option)
		}
	}

	return out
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
	runnable  versions[dashboard.RunnableWorkflow]
	scheduled versions[dashboard.WorkflowSchedule]
}

// Runnable is the workflows among files that can be run by hand, in the order
// given, calling read for each one not seen at this SHA before.
func (c *Cache) Runnable(files []File, read func(file string) ([]byte, error)) ([]dashboard.RunnableWorkflow, error) {
	return c.runnable.of(files, read, Parse)
}

// Scheduled is Runnable for the workflows that run on a schedule.
func (c *Cache) Scheduled(files []File, read func(file string) ([]byte, error)) ([]dashboard.WorkflowSchedule, error) {
	return c.scheduled.of(files, read, ParseSchedule)
}

// versions is what one reading of workflow files found in each version of
// each file, nil for one it has nothing to say about.
type versions[T any] struct {
	mu   sync.Mutex
	seen map[File]*T
}

func (v *versions[T]) of(files []File, read func(string) ([]byte, error), parse func(string, []byte) (T, bool)) ([]T, error) {
	out := []T{}
	fetched := 0
	for _, f := range files {
		if !dashboard.IsWorkflowFile(f.Name) || fetched == maxWorkflowFiles {
			continue
		}
		fetched++
		wf, err := v.load(f, read, parse)
		if err != nil {
			return nil, err
		}
		if wf != nil {
			out = append(out, *wf)
		}
	}

	return out, nil
}

func (v *versions[T]) load(f File, read func(string) ([]byte, error), parse func(string, []byte) (T, bool)) (*T, error) {
	v.mu.Lock()
	wf, ok := v.seen[f]
	v.mu.Unlock()
	if ok {
		return wf, nil
	}

	content, err := read(f.Name)
	if err != nil {
		return nil, err
	}
	if len(content) <= maxWorkflowFileSize {
		if parsed, found := parse(f.Name, content); found {
			wf = &parsed
		}
	}

	v.mu.Lock()
	defer v.mu.Unlock()
	if v.seen == nil || len(v.seen) >= maxCachedWorkflows {
		v.seen = map[File]*T{}
	}
	v.seen[f] = wf

	return wf, nil
}
