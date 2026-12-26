package forgejo_test

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.WorkflowRunner = (*forgejo.Client)(nil)

// dispatchServer plays a repository whose workflows are in dir. status is what
// the dispatch route answers, 0 for 204.
type dispatchServer struct {
	dir    string
	status int
	mu     sync.Mutex
	gets   []string
	bodies []map[string]any
	url    string
}

func (s *dispatchServer) start(t *testing.T) *forgejo.Client {
	t.Helper()

	const contents = "/api/v1/repos/alrayyes/a/contents/"
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+contents+"{path...}", func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		s.gets = append(s.gets, r.PathValue("path")+"?"+r.URL.RawQuery)
		s.mu.Unlock()
		switch r.PathValue("path") {
		case s.dir:
			writeJSON(t, w, []map[string]any{{"type": "file", "name": "deploy.yml", "sha": "d1"}})
		case s.dir + "/deploy.yml":
			writeJSON(t, w, map[string]any{
				"type": "file", "name": "deploy.yml", "encoding": "base64",
				"content": base64.StdEncoding.EncodeToString([]byte("on: workflow_dispatch\n")),
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	})
	mux.HandleFunc("POST /api/v1/repos/alrayyes/a/actions/workflows/{file}/dispatches", func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&body))
		body["file"] = r.PathValue("file")
		s.mu.Lock()
		s.bodies = append(s.bodies, body)
		s.mu.Unlock()
		if s.status != 0 {
			w.WriteHeader(s.status)
			writeJSON(t, w, map[string]any{"message": "token does not have the required scope"})

			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	s.url = srv.URL

	return forgejo.NewClient(srv.URL, "test-token")
}

func TestListRunnableWorkflows(t *testing.T) {
	t.Parallel()

	for dir, asked := range map[string][]string{
		".forgejo/workflows": {".forgejo/workflows"},
		".gitea/workflows":   {".forgejo/workflows", ".gitea/workflows"},
		".github/workflows":  {".forgejo/workflows", ".gitea/workflows", ".github/workflows"},
	} {
		t.Run("in "+dir, func(t *testing.T) {
			t.Parallel()
			s := &dispatchServer{dir: dir}

			got, err := s.start(t).ListRunnableWorkflows(t.Context(), "alrayyes", "a", "")

			require.NoError(t, err)
			assert.Equal(t, []dashboard.RunnableWorkflow{{File: "deploy.yml", Name: "deploy.yml", URL: s.url + "/alrayyes/a/actions?workflow=deploy.yml", Inputs: []dashboard.WorkflowInput{}}}, got)
			want := []string{}
			for _, d := range asked {
				want = append(want, d+"?")
			}
			assert.Equal(t, append(want, dir+"/deploy.yml?"), s.gets)
		})
	}

	t.Run("a repository without workflows has none", func(t *testing.T) {
		t.Parallel()

		got, err := (&dispatchServer{dir: "elsewhere"}).start(t).ListRunnableWorkflows(t.Context(), "alrayyes", "a", "next")

		require.NoError(t, err)
		assert.Equal(t, []dashboard.RunnableWorkflow{}, got)
	})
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

	t.Run("a refusal keeps Forgejo's own words", func(t *testing.T) {
		t.Parallel()
		s := &dispatchServer{status: http.StatusForbidden}

		err := s.start(t).RunWorkflow(t.Context(), "alrayyes", "a", dashboard.WorkflowDispatch{Workflow: "deploy.yml", Ref: "main"})

		clientErr, ok := errors.AsType[*dashboard.ClientError](err)
		require.True(t, ok, "want a ClientError, got %v", err)
		assert.Equal(t, dashboard.ForgeErrorUnauthorized, clientErr.Kind)
		assert.Contains(t, err.Error(), "required scope")
	})
}
