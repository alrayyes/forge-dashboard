package api

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestSubjectFeed_AnUnreadableMilestonesListIsNoChange(t *testing.T) {
	t.Parallel()
	feed := subjectFeed{primed: true}
	feed.milestonesMoved("a")

	assert.False(t, feed.milestonesMoved(""), "a read that failed")
	assert.False(t, feed.milestonesMoved("a"), "the same list after it")
	assert.True(t, feed.milestonesMoved("b"), "another list")
}
