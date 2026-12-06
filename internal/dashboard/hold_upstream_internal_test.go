package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

const holdForge = Forge("holdForgejo")

func upstreamFailure() Result {
	return Result{Health: ForgeHealth{Forge: holdForge, ErrorKind: ForgeErrorUpstream, UpstreamStatus: 504}}
}

func heldFixture() (Snapshot, map[Forge]time.Time) {
	earlier := Snapshot{Forges: []ForgeHealth{{Forge: holdForge, Reachable: true}}}

	return earlier, map[Forge]time.Time{holdForge: time.Unix(1, 0)}
}

func TestHoldUpstreamErrorLeavesTheStreakAloneForAForgeNobodyAsked(t *testing.T) {
	earlier, goodAt := heldFixture()
	streaks := map[Forge]int{}

	for range 5 {
		_, held := holdUpstreamError(upstreamFailure(), false, false, earlier, goodAt, streaks, holdForge)
		assert.False(t, held)
	}

	assert.Zero(t, streaks[holdForge])

	held, ok := holdUpstreamError(upstreamFailure(), true, false, earlier, goodAt, streaks, holdForge)
	assert.True(t, ok, "the first real 504 is held")
	assert.True(t, held.Health.Reachable)
	assert.Equal(t, 1, streaks[holdForge])
}

func TestHoldUpstreamErrorLeavesTheStreakAloneForAReachableUnaskedAnswer(t *testing.T) {
	earlier, goodAt := heldFixture()
	streaks := map[Forge]int{holdForge: 2}

	holdUpstreamError(Result{Health: ForgeHealth{Forge: holdForge, Reachable: true}}, false, false, earlier, goodAt, streaks, holdForge)

	assert.Equal(t, 2, streaks[holdForge])
}

func TestHoldUpstreamErrorShowsTheBannerOnTheThirdRealFailure(t *testing.T) {
	earlier, goodAt := heldFixture()
	streaks := map[Forge]int{}

	for range ForgeFailureThreshold - 1 {
		_, ok := holdUpstreamError(upstreamFailure(), true, false, earlier, goodAt, streaks, holdForge)
		assert.True(t, ok)
	}
	_, ok := holdUpstreamError(upstreamFailure(), true, false, earlier, goodAt, streaks, holdForge)

	assert.False(t, ok)
}

func TestHoldUpstreamErrorResetsOnAnAskedReachableAnswer(t *testing.T) {
	earlier, goodAt := heldFixture()
	streaks := map[Forge]int{holdForge: 2}

	holdUpstreamError(Result{Health: ForgeHealth{Forge: holdForge, Reachable: true}}, true, false, earlier, goodAt, streaks, holdForge)

	assert.Zero(t, streaks[holdForge])
}

func missedPass() Result {
	return Result{Health: markUnreachable(ForgeHealth{Forge: holdForge})}
}

func TestHoldUpstreamErrorCountsAMissedPassEvenWhenNobodyAskedAgain(t *testing.T) {
	earlier, goodAt := heldFixture()
	streaks := map[Forge]int{}

	for range ForgeFailureThreshold - 1 {
		_, ok := holdUpstreamError(missedPass(), false, true, earlier, goodAt, streaks, holdForge)
		assert.True(t, ok)
	}
	_, ok := holdUpstreamError(missedPass(), true, true, earlier, goodAt, streaks, holdForge)

	assert.False(t, ok, "the threshold counts skipped and deadline passes together")
}

func TestHoldUpstreamErrorResetsTheMissCountOnAGoodAnswer(t *testing.T) {
	earlier, goodAt := heldFixture()
	streaks := map[Forge]int{}

	holdUpstreamError(missedPass(), true, true, earlier, goodAt, streaks, holdForge)
	holdUpstreamError(missedPass(), true, true, earlier, goodAt, streaks, holdForge)
	holdUpstreamError(Result{Health: ForgeHealth{Forge: holdForge, Reachable: true}}, true, false, earlier, goodAt, streaks, holdForge)
	_, ok := holdUpstreamError(missedPass(), true, true, earlier, goodAt, streaks, holdForge)

	assert.True(t, ok, "the count started again")
}

func TestHoldUpstreamErrorShowsAMissedPassAtOnceWithNoGoodRead(t *testing.T) {
	earlier, _ := heldFixture()

	_, ok := holdUpstreamError(missedPass(), true, true, earlier, map[Forge]time.Time{}, map[Forge]int{}, holdForge)

	assert.False(t, ok)
}

func TestHoldUpstreamErrorShowsARealFailureAtOnce(t *testing.T) {
	earlier, goodAt := heldFixture()
	refused := Result{Health: ForgeHealth{Forge: holdForge, ErrorKind: ForgeErrorUnreachable}}

	_, ok := holdUpstreamError(refused, true, false, earlier, goodAt, map[Forge]int{}, holdForge)

	assert.False(t, ok)
}

func noResponse(fault Fault) Result {
	return Result{
		Health: ForgeHealth{Forge: holdForge, ErrorKind: ForgeErrorUnreachable},
		Failed: &RequestFailure{Request: FailedRequestQuerying, Fault: fault},
	}
}

func TestHoldUpstreamErrorHoldsOneTransientNoResponseFailure(t *testing.T) {
	for _, fault := range []Fault{FaultTimeout, FaultReset, FaultResources} {
		t.Run(string(fault), func(t *testing.T) {
			earlier, goodAt := heldFixture()

			held, ok := holdUpstreamError(noResponse(fault), true, false, earlier, goodAt, map[Forge]int{}, holdForge)

			assert.True(t, ok)
			assert.True(t, held.Health.Reachable)
		})
	}
}

func TestHoldUpstreamErrorShowsTheThirdNoResponseFailureInARow(t *testing.T) {
	earlier, goodAt := heldFixture()
	streaks := map[Forge]int{}

	for range ForgeFailureThreshold - 1 {
		_, ok := holdUpstreamError(noResponse(FaultTimeout), true, false, earlier, goodAt, streaks, holdForge)
		assert.True(t, ok)
	}
	_, ok := holdUpstreamError(noResponse(FaultTimeout), true, false, earlier, goodAt, streaks, holdForge)

	assert.False(t, ok)
}

func TestHoldUpstreamErrorShowsAFaultThatIsNotTransientAtOnce(t *testing.T) {
	for _, fault := range []Fault{FaultDNS, FaultRefused, FaultTLS, ""} {
		t.Run(string(fault), func(t *testing.T) {
			earlier, goodAt := heldFixture()

			_, ok := holdUpstreamError(noResponse(fault), true, false, earlier, goodAt, map[Forge]int{}, holdForge)

			assert.False(t, ok)
		})
	}
}
