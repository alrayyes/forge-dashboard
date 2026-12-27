package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func queueRow(place *MergeQueuePlace) []PullRequest {
	return []PullRequest{{Forge: ForgeGitHub, Repo: "o/r", Number: 1, HeadSHA: "aaa", MergeQueuePlace: place}}
}

func TestKeepQueuePlaces_AReadBegunBeforeTheExitDoesNotQueueItAgain(t *testing.T) {
	t.Parallel()

	b := newBoard()
	b.snap.PullRequests = queueRow(&MergeQueuePlace{State: MergeQueueQueued, Position: 1})
	b.leaveQueue(ForgeGitHub, "o/r", QueueExit{Number: 1, Head: "aaa", Reason: MergeQueueConflict}, 5, time.Now())

	prs := queueRow(&MergeQueuePlace{State: MergeQueueQueued, Position: 1})
	b.keepQueuePlaces(prs, 5, time.Now())

	assert.Equal(t, &MergeQueuePlace{State: MergeQueueDropped, Reason: MergeQueueConflict}, prs[0].MergeQueuePlace)
}

// After a start only the restored rows say what was dropped.
func TestKeepQueuePlaces_ARestoredRowStaysDropped(t *testing.T) {
	t.Parallel()

	dropped := &MergeQueuePlace{State: MergeQueueDropped, Reason: MergeQueueTimedOut}
	b := newBoard()
	b.snap.PullRequests = queueRow(dropped)

	prs := queueRow(nil)
	b.keepQueuePlaces(prs, 1, time.Now())

	assert.Equal(t, dropped, prs[0].MergeQueuePlace)
}
