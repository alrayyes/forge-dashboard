package dashboard

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type exitSource struct{ lookups int }

func (s *exitSource) Forge() Forge { return ForgeGitHub }

func (s *exitSource) Fetch(context.Context) Result { return Result{} }

func (s *exitSource) ReadQueueExit(_ context.Context, _, _ string, number int) (QueueExit, bool, error) {
	s.lookups++

	return QueueExit{Number: number, Reason: MergeQueueConflict}, true, nil
}

// After a restart the persisted row is all that says it was queued, and a poll
// of single pull requests is a read like any other.
func TestMergePendingResult_ARestoredQueuedRowIsExplained(t *testing.T) {
	t.Parallel()

	src := &exitSource{}
	a := NewAggregator([]Source{src})
	row := PullRequest{Forge: ForgeGitHub, Repo: "o/r", Number: 1, HeadSHA: "aaa", MergeQueue: true}
	queued := row
	queued.MergeQueuePlace = &MergeQueuePlace{State: MergeQueueQueued, Position: 2}
	a.snap.PullRequests = []PullRequest{queued}

	a.mergePendingResult(t.Context(), ForgeGitHub, a.beginRead(ForgeGitHub), PendingResult{Pulls: []PullRequest{row}})

	assert.Equal(t, 1, src.lookups)
	assert.Equal(t, &MergeQueuePlace{State: MergeQueueDropped, Reason: MergeQueueConflict}, a.Get().PullRequests[0].MergeQueuePlace)
}

func TestQueueRecover_TheServiceHandsItsAggregatorsTheViewersLogin(t *testing.T) {
	t.Parallel()

	service := NewService(time.Hour)
	service.SetOwnLogins(func(context.Context, Forge) string { return "me" })
	service.Ensure(t.Context(), nil)
	t.Cleanup(service.Stop)

	service.mu.Lock()
	defer service.mu.Unlock()
	require.NotNil(t, service.current.agg.ownLogin)
	assert.Equal(t, "me", service.current.agg.ownLogin(t.Context(), ForgeGitHub))
}
