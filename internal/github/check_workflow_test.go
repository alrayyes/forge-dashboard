package github_test

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// workflowServer plays GitHub for pull request 5. A workflow with a
// "run-name:" has that title as its run's name and display title, so only the
// workflow itself says what it is called.
type workflowServer struct {
	workflowStatus int
	workflowReads  atomic.Int32
}

func (s *workflowServer) start(t *testing.T) *github.Client {
	t.Helper()

	job := func(id, run int, name string) map[string]any {
		url := "https://github.com/alrayyes/a/actions/runs/" + strconv.Itoa(run) + "/job/" + strconv.Itoa(id)

		return map[string]any{"id": id, "name": name, "status": "completed", "conclusion": "success", "html_url": url}
	}
	run := func(id, workflow int, name, title string) map[string]any {
		return map[string]any{"id": id, "workflow_id": workflow, "name": name, "display_title": title, "status": "completed", "conclusion": "success"}
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{
			job(1, 800, "plain"), job(2, 801, "titled"), job(3, 802, "titled-again"),
			{"id": 4, "name": "external", "status": "completed", "conclusion": "success", "html_url": "https://ci.example/4"},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		held := run(803, 30, "Deploy by @x", "Deploy by @x")
		held["conclusion"] = "action_required"
		broken := run(804, 40, "Broken", "fix: a thing")
		broken["conclusion"] = "startup_failure"
		writeJSON(t, w, map[string]any{"workflow_runs": []map[string]any{
			run(800, 10, "CI", "feat: a thing"),
			run(801, 20, "Release by @x", "Release by @x"),
			run(802, 20, "Release by @y", "Release by @y"),
			held, broken,
		}})
	})
	for id, name := range map[string]string{"20": "Release", "30": "Deploy"} {
		mux.HandleFunc("/repos/alrayyes/a/actions/workflows/"+id, func(w http.ResponseWriter, _ *http.Request) {
			s.workflowReads.Add(1)
			if s.workflowStatus != 0 {
				w.WriteHeader(s.workflowStatus)

				return
			}
			writeJSON(t, w, map[string]any{"name": name})
		})
	}
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", "", srv.URL)
}

func workflowsByName(checks []dashboard.Check) map[string]string {
	out := map[string]string{}
	for _, c := range checks {
		out[c.Name] = c.Workflow
	}

	return out
}

func TestListChecks_NamesTheWorkflowOfEachActionsCheck(t *testing.T) {
	t.Parallel()
	s := &workflowServer{}
	client := s.start(t)

	checks, err := client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	got := workflowsByName(checks)
	assert.Equal(t, "CI", got["plain"])
	assert.Equal(t, "Release", got["titled"], "not the run's title")
	assert.Equal(t, "Release", got["titled-again"])
	assert.Equal(t, "Deploy", got["Deploy by @x"], "a held workflow")
	assert.Equal(t, "Broken", got["Broken"], "a workflow that failed to start")
	assert.Empty(t, got["external"])
	assert.Equal(t, int32(2), s.workflowReads.Load(), "one read for each titled workflow")

	_, err = client.ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, int32(2), s.workflowReads.Load(), "a name once read is kept")
}

func TestListChecks_AWorkflowThatCannotBeReadIsNotNamed(t *testing.T) {
	t.Parallel()
	s := &workflowServer{workflowStatus: http.StatusForbidden}

	checks, err := s.start(t).ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	got := workflowsByName(checks)
	assert.Empty(t, got["titled"])
	assert.Equal(t, "CI", got["plain"])
}

func TestListChecks_AWorkflowThatCannotBeReadIsAskedOnceForAList(t *testing.T) {
	t.Parallel()
	s := &workflowServer{workflowStatus: http.StatusForbidden}

	_, err := s.start(t).ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	assert.Equal(t, int32(2), s.workflowReads.Load(), "two titled workflows, one of them with two checks")
}

func TestListDefaultBranchChecks_NamesATitledWorkflow(t *testing.T) {
	t.Parallel()
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/commits", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, []map[string]any{{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"check_runs": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"statuses": []map[string]any{}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"workflow_runs": []map[string]any{
			{"id": 1, "workflow_id": 7, "name": "Deploy by @x", "display_title": "Deploy by @x", "conclusion": "action_required"},
		}})
	})
	mux.HandleFunc("/repos/alrayyes/a/actions/workflows/7", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"name": "Deploy"})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	checks, err := github.NewClient("test-token", "", srv.URL).ListDefaultBranchChecks(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	require.Len(t, checks, 1)
	assert.Equal(t, "Deploy", checks[0].Workflow)
}
