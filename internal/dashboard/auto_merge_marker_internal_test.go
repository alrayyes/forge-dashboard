package dashboard

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
)

// panickingMergeSource merges by panicking. The background pass runs on its own
// goroutine, so the test calls autoMergeNow directly to recover from it.
type panickingMergeSource struct{}

func (panickingMergeSource) Forge() Forge { return ForgeForgejo }

func (panickingMergeSource) Fetch(context.Context) Result { return Result{} }

func (panickingMergeSource) MergePullRequest(context.Context, string, string, int, string) error {
	panic("merge blew up")
}

func TestAutoMergeNow_ReleasesTheMergeMarkerAfterAPanickingMerge(t *testing.T) {
	t.Parallel()
	marks := &MergesInFlight{}
	agg := NewAggregator([]Source{panickingMergeSource{}}, WithMergesInFlight(marks))
	agg.autoMerge = &autoMergeConfig{attempts: map[string]autoMergeAttempt{}}
	pr := PullRequest{Forge: ForgeForgejo, Repo: "o/r", Number: 1}
	func() {
		defer func() { _ = recover() }()
		agg.autoMergeNow(t.Context(), pr)
	}()

	assert.False(t, marks.Active(ForgeForgejo, "o/r", 1))
}
