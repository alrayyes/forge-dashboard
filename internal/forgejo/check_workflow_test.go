package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestListChecks_NamesTheWorkflowFileOfEachJob(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"number": 5, "head": map[string]string{"sha": "cafef00d"}})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/actions/runs", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 2, "workflow_runs": []map[string]any{
			{"id": 42, "workflow_id": "ci.yaml", "title": "feat: a thing", "status": "success"},
			{"id": 43, "title": "no workflow said", "status": "success"},
		}})
	})
	for run, name := range map[string]string{"42": "build", "43": "other"} {
		mux.HandleFunc("/api/v1/repos/alrayyes/a/actions/runs/"+run+"/jobs", func(w http.ResponseWriter, _ *http.Request) {
			writeJSON(t, w, map[string]any{"total_count": 1, "jobs": []map[string]any{{"id": len(name), "name": name, "status": "success"}}})
		})
	}
	mux.HandleFunc("/api/v1/repos/alrayyes/a/commits/cafef00d/status", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"state": "success", "statuses": []map[string]string{
			{"context": "external", "status": "success", "target_url": "https://ci.example/1"},
		}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	checks, err := forgejo.NewClient(srv.URL, "test-token", "").ListChecks(t.Context(), "alrayyes", "a", 5)

	require.NoError(t, err)
	got := map[string]string{}
	for _, c := range checks {
		got[c.Name] = c.Workflow
	}
	require.Len(t, got, 3)
	assert.Equal(t, "ci", got["build"])
	assert.Empty(t, got["other"], "a run's title is not a workflow")
	assert.Empty(t, got["external"])
}

func TestListDefaultBranchChecks_NamesTheWorkflowFile(t *testing.T) {
	t.Parallel()
	for name, jobs := range map[string]map[string][]map[string]any{
		"jobs":                 {"3": {{"name": "test", "status": "running"}}},
		"a run standing alone": {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := &mainBranchServer{
				runs:   []map[string]any{actionRun(3, "main", "cafef00dcafef00d", "running", "2026-10-10T09:01:00Z", "2026-10-10T09:05:00Z")},
				jobs:   jobs,
				commit: goodCommit(),
			}

			checks, err := s.start(t).ListDefaultBranchChecks(t.Context(), "alrayyes", "a")

			require.NoError(t, err)
			require.Len(t, checks, 1)
			assert.Equal(t, "ci", checks[0].Workflow)
		})
	}
}
