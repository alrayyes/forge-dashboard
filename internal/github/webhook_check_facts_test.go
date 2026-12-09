package github_test

import (
	"encoding/json"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const factSHA = "AAAAAAA000000000000000000000000000000000"

func checkRunBody(t *testing.T, run map[string]any) string {
	t.Helper()

	base := map[string]any{
		"id": 77, "name": "test", "status": "completed", "conclusion": "failure", "head_sha": factSHA,
		"html_url": "https://github.com/o/r/actions/runs/900/job/77",
		"app":      map[string]any{"id": 15368, "slug": "github-actions"},
	}
	for k, v := range run {
		if v == nil {
			delete(base, k)

			continue
		}
		base[k] = v
	}
	b, err := json.Marshal(map[string]any{
		"action": "completed", "check_run": base,
		"repository": map[string]any{"name": "r", "full_name": "o/r", "owner": map[string]any{"login": "o"}},
	})
	require.NoError(t, err)

	return string(b)
}

func TestReadDelivery_CheckRunBecomesAForgeNeutralCheckFact(t *testing.T) {
	t.Parallel()

	t.Run("a workflow job", func(t *testing.T) {
		t.Parallel()
		got := delivery("check_run", checkRunBody(t, nil))

		assert.Equal(t, []dashboard.CheckFact{{
			Forge: dashboard.ForgeGitHub, Repo: "o/r", Commit: "aaaaaaa000000000000000000000000000000000",
			Source: "workflow", Name: "test", RunID: 900,
			URL: "https://github.com/o/r/actions/runs/900/job/77", JobID: 77,
			Status: dashboard.CheckStatusCompleted, Conclusion: "failure",
		}}, got.CheckFacts)
	})

	t.Run("a run's attempt in the page address", func(t *testing.T) {
		t.Parallel()
		got := delivery("check_run", checkRunBody(t, map[string]any{
			"html_url": "https://github.com/o/r/actions/runs/900/attempts/3/job/77",
		}))

		require.Len(t, got.CheckFacts, 1)
		assert.EqualValues(t, 3, got.CheckFacts[0].Attempt)
		assert.Zero(t, got.CheckFacts[0].CheckID, "a run's attempts replace each other, so the id is not part of it")
	})

	t.Run("another app's check has no run", func(t *testing.T) {
		t.Parallel()
		got := delivery("check_run", checkRunBody(t, map[string]any{
			"app": map[string]any{"slug": "codecov"}, "html_url": "https://codecov.io/x", "status": "in_progress", "conclusion": nil,
		}))

		require.Len(t, got.CheckFacts, 1)
		f := got.CheckFacts[0]
		assert.Equal(t, "app:codecov", f.Source)
		assert.Zero(t, f.RunID)
		assert.EqualValues(t, 77, f.CheckID, "a check with no run is told apart by its own id")
		assert.Equal(t, dashboard.CheckStatusInProgress, f.Status)
		assert.Empty(t, f.Conclusion)
	})

	t.Run("a requested run is queued", func(t *testing.T) {
		t.Parallel()
		got := delivery("check_run", checkRunBody(t, map[string]any{"status": "queued", "conclusion": nil}))

		require.Len(t, got.CheckFacts, 1)
		assert.Equal(t, dashboard.CheckStatusQueued, got.CheckFacts[0].Status)
	})

	t.Run("the body decides, not the header", func(t *testing.T) {
		t.Parallel()
		got := delivery("issues", checkRunBody(t, nil))

		assert.Len(t, got.CheckFacts, 1)
	})
}

func TestReadDelivery_NoCheckFactWhenTheBodyCannotCarryOne(t *testing.T) {
	t.Parallel()

	for name, run := range map[string]map[string]any{
		"no name":             {"name": nil},
		"no commit":           {"head_sha": nil},
		"not a commit":        {"head_sha": "nope"},
		"a status not known":  {"status": "sideways"},
		"no status":           {"status": nil},
		"app with no name":    {"app": nil, "html_url": "https://x.test/y"},
		"completed no result": {"conclusion": nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			assert.Empty(t, delivery("check_run", checkRunBody(t, run)).CheckFacts)
		})
	}
	assert.Empty(t, delivery("check_run", `{"action":"created"}`).CheckFacts)
	assert.Empty(t, delivery("check_run", `not json`).CheckFacts)
}

func TestReadDelivery_CheckFactsKeepNoPayloadShape(t *testing.T) {
	t.Parallel()

	b, err := json.Marshal(delivery("check_run", checkRunBody(t, nil)).CheckFacts)
	require.NoError(t, err)

	assert.NotContains(t, string(b), "check_run")
	assert.NotContains(t, string(b), "html_url")
	assert.NotContains(t, string(b), "head_sha")
}

func statusBody(t *testing.T, with map[string]any) string {
	t.Helper()

	body := map[string]any{
		"id": 501, "context": "codecov/patch", "state": "success", "sha": factSHA,
		"target_url": "https://app.codecov.io/x",
		"repository": map[string]any{"name": "r", "full_name": "o/r", "owner": map[string]any{"login": "o"}},
	}
	for k, v := range with {
		if v == nil {
			delete(body, k)

			continue
		}
		body[k] = v
	}
	b, err := json.Marshal(body)
	require.NoError(t, err)

	return string(b)
}

func TestReadDelivery_CommitStatusBecomesACheckFact(t *testing.T) {
	t.Parallel()

	for state, want := range map[string]struct {
		status     dashboard.CheckStatus
		conclusion dashboard.CheckConclusion
	}{
		"pending": {dashboard.CheckStatusInProgress, ""},
		"success": {dashboard.CheckStatusCompleted, "success"},
		"failure": {dashboard.CheckStatusCompleted, "failure"},
		"error":   {dashboard.CheckStatusCompleted, "failure"},
	} {
		t.Run(state, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, []dashboard.CheckFact{{
				Forge: dashboard.ForgeGitHub, Repo: "o/r", Commit: "aaaaaaa000000000000000000000000000000000",
				Source: dashboard.CheckSourceStatus, Name: "codecov/patch", CheckID: 501,
				Status: want.status, Conclusion: want.conclusion,
			}}, delivery("status", statusBody(t, map[string]any{"state": state})).CheckFacts)
		})
	}
}

func TestReadDelivery_NoCheckFactFromAThinStatus(t *testing.T) {
	t.Parallel()

	for name, with := range map[string]map[string]any{
		"no id":             {"id": nil},
		"no context":        {"context": nil},
		"no state":          {"state": nil},
		"a state not known": {"state": "sideways"},
		"no commit":         {"sha": nil},
		"not a commit":      {"sha": "nope"},
		"no repository":     {"repository": nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			assert.Empty(t, delivery("status", statusBody(t, with)).CheckFacts)
		})
	}
}
