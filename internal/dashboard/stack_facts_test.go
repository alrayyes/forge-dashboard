package dashboard_test

import (
	"encoding/json"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func withCI(ci dashboard.CIStatus, passed int) func(*dashboard.PullRequest) {
	return func(pr *dashboard.PullRequest) {
		pr.CI = ci
		pr.Checks = dashboard.CheckCounts{Passed: passed}
	}
}

func chain() []dashboard.PullRequest {
	return []dashboard.PullRequest{
		stackPR(3, "feat/b", "feat/c", withCI(dashboard.CISuccess, 2)),
		stackPR(1, "main", "feat/a", withCI(dashboard.CISuccess, 3)),
		stackPR(2, "feat/a", "feat/b", withCI(dashboard.CIPending, 1)),
	}
}

func TestStackHistory_Annotate_StackFacts(t *testing.T) {
	t.Parallel()

	t.Run("every member carries the same id, members, state and checks", func(t *testing.T) {
		t.Parallel()
		prs := chain()

		dashboard.StackHistory{}.Annotate(prs)
		got := byNumber(prs)

		for _, n := range []int{2, 3} {
			assert.Equal(t, got[1].Stack.ID, got[n].Stack.ID)
			assert.Equal(t, got[1].Stack.Members, got[n].Stack.Members)
			assert.Equal(t, got[1].Stack.State, got[n].Stack.State)
			assert.Equal(t, got[1].Stack.Checks, got[n].Stack.Checks)
		}
		assert.NotEmpty(t, got[1].Stack.ID)
		assert.Equal(t, []int{1, 2, 3}, got[1].Stack.Members)
	})

	t.Run("the state is the worst of the members", func(t *testing.T) {
		t.Parallel()
		prs := chain()

		dashboard.StackHistory{}.Annotate(prs)

		assert.Equal(t, dashboard.CIPending, byNumber(prs)[1].Stack.State)
	})

	t.Run("a failing member makes the stack failing", func(t *testing.T) {
		t.Parallel()
		prs := chain()
		prs[0].CI = dashboard.CIFailure

		dashboard.StackHistory{}.Annotate(prs)

		assert.Equal(t, dashboard.CIFailure, byNumber(prs)[1].Stack.State)
	})

	t.Run("reliable counts are summed", func(t *testing.T) {
		t.Parallel()
		prs := chain()

		dashboard.StackHistory{}.Annotate(prs)

		require.NotNil(t, byNumber(prs)[2].Stack.Checks)
		assert.Equal(t, 6, byNumber(prs)[2].Stack.Checks.Passed)
	})

	t.Run("one unreliable member leaves the counts out and keeps the state", func(t *testing.T) {
		t.Parallel()
		prs := chain()
		prs[2].ChecksIncomplete = true

		dashboard.StackHistory{}.Annotate(prs)
		got := byNumber(prs)

		assert.Nil(t, got[1].Stack.Checks)
		assert.NotEmpty(t, got[1].Stack.State)
	})

	t.Run("a rechecking member counts as unreliable", func(t *testing.T) {
		t.Parallel()
		prs := chain()
		prs[1].Rechecking = true

		dashboard.StackHistory{}.Annotate(prs)

		assert.Nil(t, byNumber(prs)[1].Stack.Checks)
	})

	t.Run("total and merged are absent when nothing is known to have merged", func(t *testing.T) {
		t.Parallel()
		prs := chain()

		dashboard.StackHistory{}.Annotate(prs)
		raw, err := json.Marshal(byNumber(prs)[1].Stack)

		require.NoError(t, err)
		assert.NotContains(t, string(raw), "total")
		assert.NotContains(t, string(raw), "merged")
	})

	t.Run("a pull request in no stack has no stack fields", func(t *testing.T) {
		t.Parallel()
		prs := []dashboard.PullRequest{stackPR(1, "main", "feat/a")}

		dashboard.StackHistory{}.Annotate(prs)

		assert.Nil(t, prs[0].Stack)
	})
}

func TestStackHistory(t *testing.T) {
	t.Parallel()

	annotated := func() []dashboard.PullRequest {
		prs := chain()
		dashboard.StackHistory{}.Annotate(prs)

		return prs
	}

	t.Run("a merged bottom is counted while a child is open, then the children retarget", func(t *testing.T) {
		t.Parallel()
		prs := annotated()
		bottom := byNumber(prs)[1]
		var history dashboard.StackHistory
		history = history.Remember(bottom)
		open := []dashboard.PullRequest{
			stackPR(2, "main", "feat/b", withCI(dashboard.CIPending, 1)),
			stackPR(3, "feat/b", "feat/c", withCI(dashboard.CISuccess, 2)),
		}

		history.Annotate(open)
		got := byNumber(open)

		assert.Equal(t, 1, got[2].Stack.Merged)
		assert.Equal(t, 3, got[2].Stack.Total)
		assert.Equal(t, got[2].Stack.Total, got[3].Stack.Total)
		assert.Equal(t, got[2].Stack.Merged, got[3].Stack.Merged)
	})

	t.Run("a second merge keeps counting the first", func(t *testing.T) {
		t.Parallel()
		prs := []dashboard.PullRequest{
			stackPR(1, "main", "feat/a"), stackPR(2, "feat/a", "feat/b"),
			stackPR(3, "feat/b", "feat/c"), stackPR(4, "feat/c", "feat/d"),
		}
		dashboard.StackHistory{}.Annotate(prs)
		var history dashboard.StackHistory
		history = history.Remember(prs[0])
		open := []dashboard.PullRequest{
			stackPR(2, "main", "feat/b"), stackPR(3, "feat/b", "feat/c"), stackPR(4, "feat/c", "feat/d"),
		}
		history = history.Annotate(open)
		history = history.Remember(open[0])
		last := []dashboard.PullRequest{stackPR(3, "main", "feat/c"), stackPR(4, "feat/c", "feat/d")}

		history.Annotate(last)

		assert.Equal(t, 2, last[0].Stack.Merged)
		assert.Equal(t, 4, last[0].Stack.Total)
	})

	t.Run("nothing is remembered once no child is open", func(t *testing.T) {
		t.Parallel()
		prs := annotated()
		var history dashboard.StackHistory
		history = history.Remember(byNumber(prs)[1])

		history = history.Annotate([]dashboard.PullRequest{})

		assert.True(t, history.Empty())
	})

	t.Run("a pull request in no stack is not remembered", func(t *testing.T) {
		t.Parallel()
		var history dashboard.StackHistory

		history = history.Remember(stackPR(9, "main", "feat/z"))

		assert.True(t, history.Empty())
	})
}

func TestStackHistory_Annotate_AddsUpQueuedChecks(t *testing.T) {
	t.Parallel()
	queued := func(n int) func(*dashboard.PullRequest) {
		return func(pr *dashboard.PullRequest) { pr.Checks = dashboard.CheckCounts{Waiting: n, Queued: n} }
	}
	prs := []dashboard.PullRequest{stackPR(1, "main", "a", queued(1)), stackPR(2, "a", "b", queued(2))}

	dashboard.StackHistory{}.Annotate(prs)

	assert.Equal(t, 3, prs[0].Stack.Checks.Queued)
}
