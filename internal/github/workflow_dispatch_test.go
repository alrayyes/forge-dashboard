package github_test

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.WorkflowRunner = (*github.Client)(nil)

// dispatchServer plays a repository with one workflow that runs by hand and one
// that doesn't. status is what the dispatch route answers, 0 for 204.
type dispatchServer struct {
	status int
	mu     sync.Mutex
	gets   []string
	bodies []map[string]any
}

func (s *dispatchServer) start(t *testing.T) *github.Client {
	t.Helper()

	files := map[string]string{
		"deploy.yml": "name: Deploy\non:\n  workflow_dispatch:\n    inputs:\n      tag:\n        required: true\n",
		"ci.yml":     "on: push\n",
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /repos/alrayyes/a/contents/.github/workflows", func(w http.ResponseWriter, r *http.Request) {
		s.record(r)
		writeJSON(t, w, []map[string]any{
			{"type": "file", "name": "ci.yml", "sha": "c1"},
			{"type": "file", "name": "deploy.yml", "sha": "d1"},
			{"type": "dir", "name": "nested.yml", "sha": "n1"},
		})
	})
	mux.HandleFunc("GET /repos/alrayyes/a/contents/.github/workflows/{file}", func(w http.ResponseWriter, r *http.Request) {
		s.record(r)
		writeJSON(t, w, map[string]any{
			"type": "file", "name": r.PathValue("file"), "encoding": "base64",
			"content": base64.StdEncoding.EncodeToString([]byte(files[r.PathValue("file")])),
		})
	})
	mux.HandleFunc("POST /repos/alrayyes/a/actions/workflows/{file}/dispatches", func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&body))
		body["file"] = r.PathValue("file")
		s.mu.Lock()
		s.bodies = append(s.bodies, body)
		s.mu.Unlock()
		if s.status != 0 {
			w.WriteHeader(s.status)
			writeJSON(t, w, map[string]any{"message": "Required input 'tag' not provided"})

			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", srv.URL)
}

func (s *dispatchServer) record(r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.gets = append(s.gets, r.URL.RequestURI())
}

func TestListRunnableWorkflows(t *testing.T) {
	t.Parallel()

	s := &dispatchServer{}
	client := s.start(t)

	got, err := client.ListRunnableWorkflows(t.Context(), "alrayyes", "a", "next")
	require.NoError(t, err)
	_, err = client.ListRunnableWorkflows(t.Context(), "alrayyes", "a", "next")
	require.NoError(t, err)

	assert.Equal(t, []dashboard.RunnableWorkflow{{File: "deploy.yml", Name: "Deploy", URL: "https://github.com/alrayyes/a/actions/workflows/deploy.yml", Inputs: []dashboard.WorkflowInput{{Name: "tag", Required: true, Type: "string"}}}}, got)
	dir := "/repos/alrayyes/a/contents/.github/workflows"
	assert.Equal(t, []string{dir + "?ref=next", dir + "/ci.yml?ref=next", dir + "/deploy.yml?ref=next", dir + "?ref=next"}, s.gets,
		"an unchanged file is read once")
}

func TestListRunnableWorkflows_ARepositoryWithoutWorkflowsHasNone(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(srv.Close)

	got, err := github.NewClient("test-token", srv.URL).ListRunnableWorkflows(t.Context(), "alrayyes", "a", "")

	require.NoError(t, err)
	assert.Equal(t, []dashboard.RunnableWorkflow{}, got)
}

// GitHub sends no content for a file over 1 MB.
func TestListRunnableWorkflows_LeavesOutAFileTooBigToBeSent(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("GET /repos/alrayyes/a/contents/.github/workflows", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{
			{"type": "file", "name": "big.yml", "sha": "b1"},
			{"type": "file", "name": "deploy.yml", "sha": "d1"},
		})
	})
	mux.HandleFunc("GET /repos/alrayyes/a/contents/.github/workflows/big.yml", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"type": "file", "name": "big.yml", "encoding": "none", "content": ""})
	})
	mux.HandleFunc("GET /repos/alrayyes/a/contents/.github/workflows/deploy.yml", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{
			"type": "file", "name": "deploy.yml", "encoding": "base64",
			"content": base64.StdEncoding.EncodeToString([]byte("on: workflow_dispatch")),
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	got, err := github.NewClient("test-token", srv.URL).ListRunnableWorkflows(t.Context(), "alrayyes", "a", "")

	require.NoError(t, err)
	assert.Equal(t, []dashboard.RunnableWorkflow{{File: "deploy.yml", Name: "deploy.yml", URL: "https://github.com/alrayyes/a/actions/workflows/deploy.yml", Inputs: []dashboard.WorkflowInput{}}}, got)
}

func TestRunWorkflow(t *testing.T) {
	t.Parallel()

	t.Run("sends the ref and the inputs", func(t *testing.T) {
		t.Parallel()
		s := &dispatchServer{}

		err := s.start(t).RunWorkflow(t.Context(), "alrayyes", "a", dashboard.WorkflowDispatch{Workflow: "deploy.yml", Ref: "main", Inputs: map[string]string{"tag": "v1"}})

		require.NoError(t, err)
		assert.Equal(t, []map[string]any{{"file": "deploy.yml", "ref": "main", "inputs": map[string]any{"tag": "v1"}}}, s.bodies)
	})

	t.Run("a refusal keeps GitHub's own words", func(t *testing.T) {
		t.Parallel()
		s := &dispatchServer{status: http.StatusUnprocessableEntity}

		err := s.start(t).RunWorkflow(t.Context(), "alrayyes", "a", dashboard.WorkflowDispatch{Workflow: "deploy.yml", Ref: "main"})

		require.Error(t, err)
		assert.Contains(t, err.Error(), "Required input 'tag' not provided")
	})

	t.Run("a token that can't write to Actions is unauthorized", func(t *testing.T) {
		t.Parallel()
		s := &dispatchServer{status: http.StatusForbidden}

		err := s.start(t).RunWorkflow(t.Context(), "alrayyes", "a", dashboard.WorkflowDispatch{Workflow: "deploy.yml", Ref: "main"})

		clientErr, ok := errors.AsType[*dashboard.ClientError](err)
		require.True(t, ok, "want a ClientError, got %v", err)
		assert.Equal(t, dashboard.ForgeErrorUnauthorized, clientErr.Kind)
	})
}
