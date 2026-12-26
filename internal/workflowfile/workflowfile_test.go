package workflowfile_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"runtime"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/workflowfile"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParse_ReadsTheInputsInFileOrder(t *testing.T) {
	t.Parallel()

	got, ok := workflowfile.Parse("deploy.yml", []byte(`
name: Deploy
on:
  push:
  workflow_dispatch:
    inputs:
      environment:
        description: Where to deploy
        required: true
        type: choice
        options: [staging, production]
      dry_run:
        type: boolean
        default: false
      tag:
`))

	require.True(t, ok)
	assert.Equal(t, dashboard.RunnableWorkflow{File: "deploy.yml", Name: "Deploy", Inputs: []dashboard.WorkflowInput{
		{Name: "environment", Description: "Where to deploy", Required: true, Type: "choice", Options: []string{"staging", "production"}},
		{Name: "dry_run", Type: "boolean", Default: "false"},
		{Name: "tag", Type: "string"},
	}}, got)
}

func TestParse_TakesEveryFormOfTheTrigger(t *testing.T) {
	t.Parallel()

	for name, content := range map[string]string{
		"one event":        "on: workflow_dispatch",
		"a list":           "on: [push, workflow_dispatch]",
		"a map, no inputs": "on:\n  workflow_dispatch:\n",
		"a quoted key":     "\"on\":\n  workflow_dispatch: {}\n",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got, ok := workflowfile.Parse("ci.yaml", []byte(content))

			require.True(t, ok)
			assert.Equal(t, "ci.yaml", got.Name, "a workflow with no name goes by its file")
			assert.Equal(t, []dashboard.WorkflowInput{}, got.Inputs)
		})
	}
}

func TestParse_LeavesOutWhatCannotBeRunByHand(t *testing.T) {
	t.Parallel()

	for name, content := range map[string]string{
		"another event": "on: push",
		"no trigger":    "name: x",
		"not yaml":      "on: [",
		"empty":         "",
		"a list file":   "- a",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			_, ok := workflowfile.Parse("ci.yaml", []byte(content))

			assert.False(t, ok)
		})
	}
}

// repeated is a workflow that declares a long value once and repeats it, by
// YAML alias, into many inputs and options.
func repeated(inputs int) []byte {
	var b strings.Builder
	b.WriteString("x-long: &long " + strings.Repeat("d", 100_000) + "\n")
	b.WriteString("x-options: &options [" + strings.Repeat("o, ", 5_000) + "o]\n")
	b.WriteString("name: *long\non:\n  workflow_dispatch:\n    inputs:\n")
	for i := range inputs {
		fmt.Fprintf(&b, "      i%d: {description: *long, default: *long, type: *long, options: *options}\n", i)
	}

	return []byte(b.String())
}

func TestParse_BoundsWhatOneWorkflowReturns(t *testing.T) {
	t.Parallel()

	got, ok := workflowfile.Parse("ci.yml", repeated(1_000))

	require.True(t, ok)
	require.NotEmpty(t, got.Inputs)
	assert.LessOrEqual(t, len(got.Inputs), 100)
	assert.LessOrEqual(t, len(got.Name), 255)
	first := got.Inputs[0]
	assert.LessOrEqual(t, len(first.Description), 1024)
	assert.LessOrEqual(t, len(first.Options), 100)
	assert.Empty(t, first.Default, "a cut default would be a different value")
	assert.Equal(t, "string", first.Type)
	encoded, err := json.Marshal(got)
	require.NoError(t, err)
	assert.Less(t, len(encoded), 64<<10)
}

func TestParse_LeavesOutNamesAndOptionsTooLongToSendBack(t *testing.T) {
	t.Parallel()

	long := strings.Repeat("n", 300)

	got, ok := workflowfile.Parse("ci.yml", []byte("on:\n  workflow_dispatch:\n    inputs:\n      "+long+":\n      tag:\n        options: [a, "+long+", b]\n"))

	require.True(t, ok)
	assert.Equal(t, []dashboard.WorkflowInput{{Name: "tag", Type: "string", Options: []string{"a", "b"}}}, got.Inputs)
}

// Forges refuse a repeated key themselves. Checking for one compares every key
// of a mapping with every other, which a big file makes slow.
func TestParse_DoesNotCompareEveryKeyWithEveryOther(t *testing.T) {
	t.Parallel()

	got, ok := workflowfile.Parse("ci.yml", []byte("name: a\nname: b\non:\n  workflow_dispatch:\n    inputs:\n      tag:\n        required: true\n        required: true\n"))

	require.True(t, ok)
	assert.Equal(t, "a", got.Name)
	assert.Equal(t, []dashboard.WorkflowInput{{Name: "tag", Required: true, Type: "string"}}, got.Inputs)
}

func TestParse_FollowsAnAlias(t *testing.T) {
	t.Parallel()

	got, ok := workflowfile.Parse("ci.yml", []byte("x: &e [staging, production]\ny: &r true\non:\n  workflow_dispatch:\n    inputs:\n      env:\n        required: *r\n        options: *e\n"))

	require.True(t, ok)
	assert.Equal(t, []dashboard.WorkflowInput{{Name: "env", Required: true, Type: "string", Options: []string{"staging", "production"}}}, got.Inputs)
}

func TestCache_ReadsAFileOnceForEachVersionOfIt(t *testing.T) {
	t.Parallel()

	var cache workflowfile.Cache
	var read []string
	reader := func(file string) ([]byte, error) {
		read = append(read, file)

		return []byte("on: workflow_dispatch"), nil
	}
	files := []workflowfile.File{{Name: "a.yml", SHA: "1"}, {Name: "README.md", SHA: "2"}}

	first, err := cache.Runnable(files, reader)
	require.NoError(t, err)
	second, err := cache.Runnable(files, reader)
	require.NoError(t, err)
	_, err = cache.Runnable([]workflowfile.File{{Name: "a.yml", SHA: "3"}}, reader)
	require.NoError(t, err)

	assert.Equal(t, first, second)
	require.Len(t, first, 1)
	assert.Equal(t, []string{"a.yml", "a.yml"}, read)
}

func TestCache_PassesOnAReadFailure(t *testing.T) {
	t.Parallel()

	var cache workflowfile.Cache
	boom := errors.New("boom")

	_, err := cache.Runnable([]workflowfile.File{{Name: "a.yml", SHA: "1"}}, func(string) ([]byte, error) { return nil, boom })

	assert.ErrorIs(t, err, boom)
}

// A listing is cached for as long as the server runs, so what it keeps of a
// file must not hold on to the long values it was cut from.
//
//nolint:paralleltest // it measures the heap, which other tests would move
func TestParse_KeepsOnlyWhatItReturns(t *testing.T) {
	const files = 64
	long := strings.Repeat("x", 100<<10)
	content := []byte("name: " + long + "\non:\n  workflow_dispatch:\n    inputs:\n      a:\n        description: " + long + "\n")

	heap := func() int64 {
		runtime.GC()
		var stats runtime.MemStats
		runtime.ReadMemStats(&stats)

		return int64(stats.HeapAlloc) //nolint:gosec // a test's heap fits
	}
	before := heap()
	kept := make([]dashboard.RunnableWorkflow, files)
	for i := range kept {
		wf, ok := workflowfile.Parse("a.yml", content)
		require.True(t, ok)
		kept[i] = wf
	}

	assert.Less(t, heap()-before, int64(1<<20))
	runtime.KeepAlive(kept)
}
