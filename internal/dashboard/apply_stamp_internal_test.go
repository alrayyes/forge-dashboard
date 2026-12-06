package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// A stream drops a snapshot dated before the newest it has sent, so no change
// may date its snapshot before the one it was applied to. A writer takes its
// time before it takes the lock, and another can stamp a later one in between;
// a clock that steps back does the same.
func TestApply_AWriterGivenAnEarlierTimeKeepsThePreviousGeneratedAt(t *testing.T) {
	t.Parallel()
	changes := map[string]change{
		"full read":       fullRead{seq: 5, forges: []forgeRead{readOfAll()}},
		"late read":       lateRead{seq: 5, read: readOfAll()},
		"repository read": repoRead{forge: ForgeGitHub, seq: 5, fullName: "o/a", branchOK: true},
		"poll":            pollOf(5, []PullRequest{pull("o/a", 1, "polled")}),
		"branch read":     branchRead{forge: ForgeGitHub, seq: 5, fullName: "o/a", branch: MainBranch{Forge: ForgeGitHub, FullName: "o/a", Branch: "main"}},
	}
	for name, c := range changes {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			b := applyBoard()
			newest := applyNow.Add(time.Hour)
			b.snap.GeneratedAt = newest

			after, _ := apply(b, c, applyNow)

			assert.Equal(t, newest, after.snap.GeneratedAt)
		})
	}
}

func TestApply_AChangeAtTheSameTimeKeepsThatTime(t *testing.T) {
	t.Parallel()
	b := applyBoard()
	b.snap.GeneratedAt = applyNow

	after, _ := apply(b, fullRead{seq: 5, forges: []forgeRead{readOfAll()}}, applyNow)

	assert.Equal(t, applyNow, after.snap.GeneratedAt)
}

func TestApply_AChangeLaterThanTheSnapshotDatesItsOwn(t *testing.T) {
	t.Parallel()

	after, _ := apply(applyBoard(), fullRead{seq: 5, forges: []forgeRead{readOfAll()}}, applyNow)

	assert.Equal(t, applyNow, after.snap.GeneratedAt)
}

// After a forward jump of the clock, every later change carries the pinned time
// until the clock passes it. Nothing is dropped; the stamp just holds.
func TestApply_TheStampHoldsAfterAClockJumpUntilTheClockCatchesUp(t *testing.T) {
	t.Parallel()
	jumped := applyNow.Add(time.Hour)
	b := applyBoard()
	b.snap.GeneratedAt = jumped
	read := fullRead{seq: 5, forges: []forgeRead{readOfAll()}}

	held, _ := apply(b, read, applyNow.Add(time.Minute))
	caughtUp, _ := apply(held, read, jumped.Add(time.Second))

	assert.Equal(t, []time.Time{jumped, jumped.Add(time.Second)}, []time.Time{held.snap.GeneratedAt, caughtUp.snap.GeneratedAt})
}
