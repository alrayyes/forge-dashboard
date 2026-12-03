package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

// Rules of apply that keep a read from writing, or answering for, what it
// should not.

func TestApply_ALateReadOlderThanAFullReadChangesNothing(t *testing.T) {
	t.Parallel()
	full := applyAll(applyBoard(), fullReadOf(5, pull("o/a", 1, "full")))

	after, eff := apply(full, lateRead{seq: 4, read: readOfAll(pull("o/a", 1, "older"), pull("o/a", 6, "older"))}, applyNow)

	assert.False(t, eff.wrote)
	assert.False(t, eff.covers(ForgeGitHub, "o/a"))
	assert.Equal(t, full.snap, after.snap)
}

// A scoped refresh since the read ended may have set a later time than the one
// the read is applied at (#4108).
func TestApply_AFullOrLateReadKeepsALaterTimeOfTheLastGoodRead(t *testing.T) {
	t.Parallel()
	later := applyNow.Add(time.Minute)
	b := applyBoard()
	b.lastGood[ForgeGitHub] = later

	for kind, read := range map[string]change{
		"full": fullReadOf(5),
		"late": lateRead{seq: 5, read: readOfAll()},
	} {
		after, _ := apply(b, read, applyNow)

		assert.Equal(t, later, after.lastGood[ForgeGitHub], kind)
	}
}

// What a read covers is what the requests made through the app are moved along
// by, so a forge that answered nothing must not count.
func TestApply_ALateReadThatCouldNotReachTheForgeCoversNothing(t *testing.T) {
	t.Parallel()
	down := forgeRead{forge: ForgeGitHub, asked: true, result: Result{Health: ForgeHealth{Forge: ForgeGitHub, ErrorKind: ForgeErrorUnreachable}}}

	_, eff := apply(applyBoard(), lateRead{seq: 5, read: down}, applyNow)

	assert.True(t, eff.wrote)
	assert.False(t, eff.covers(ForgeGitHub, "o/a"))
}

// A forge whose read is still running keeps its rows and stays reachable, but
// this read answered nothing for it.
func TestApply_AFullReadCoversNoForgeItIsStillWaitingFor(t *testing.T) {
	t.Parallel()

	after, eff := apply(applyBoard(), fullRead{
		seq:    5,
		forges: []forgeRead{{forge: ForgeGitHub, waiting: true}},
		behind: map[Forge]uint64{ForgeGitHub: 4},
	}, applyNow)

	assert.True(t, after.snap.Forges[0].Reachable)
	assert.False(t, eff.covers(ForgeGitHub, "o/a"))
}
