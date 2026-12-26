package workflowfile_test

import (
	"errors"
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
