package dashboard

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func removed(tag string, at int64) Fact {
	f := fact(FactReleaseRemoved)
	f.Tag, f.At = tag, at

	return f
}

// The board holds no row for a deleted release, so it reaches the main branch
// like any release and sets nothing.
func TestApply_ARemovedReleaseIsRememberedAndShownNowhere(t *testing.T) {
	got, eff := apply(factBoard(), factArrived{fact: removed("v2", thenUnix), seq: 5}, applyNow)

	assert.Equal(t, factBoard().snap, got.snap)
	assert.False(t, eff.wrote)
	assert.Equal(t, []Item{mainRow}, eff.fetch)
	require.Len(t, got.pending, 1)
	assert.Equal(t, FactReleaseRemoved, got.pending[0].fact.Kind)
}

func TestApply_ARemovedReleaseIsComparedWithALaterCompleteRead(t *testing.T) {
	for name, tc := range map[string]struct {
		read *MainBranchRelease
		want []Comparison
	}{
		"read with another latest": {
			&MainBranchRelease{Tag: "v1"},
			[]Comparison{{Fact: removed("v2", thenUnix), Row: ItemMainBranch, Stated: "v2", Read: "v1"}},
		},
		"read still with it as the latest": {
			&MainBranchRelease{Tag: "v2"},
			[]Comparison{{Fact: removed("v2", thenUnix), Row: ItemMainBranch, Stated: "v2", Read: "v2", Differs: true}},
		},
		// A read may make no request for the latest release, so none says nothing.
		"read with none": {nil, nil},
	} {
		t.Run(name, func(t *testing.T) {
			b := releasedBoard(t, removed("v2", thenUnix))
			require.Len(t, b.pending, 1)

			got, eff := apply(b, readLatest(6, tc.read), applyNow)

			assert.Equal(t, tc.want, eff.compared)
			assert.Empty(t, got.pending, "a fact is compared once")
		})
	}
}

// A removal with no tag or no time can't be set against anything or put in
// order against a publish of the same tag.
func TestApply_ARemovedReleaseThatStatesNoTagOrTimeIsNotRemembered(t *testing.T) {
	assert.Empty(t, releasedBoard(t, removed("", thenUnix)).pending)
	assert.Empty(t, releasedBoard(t, removed("v2", 0)).pending)
}

// A removal of v1 and a publish of v2 don't contradict, so both are compared
// by one read, and neither makes a count for the other's kind.
func TestApply_ARemovalAndAPublishOfAnotherTagAreBothCompared(t *testing.T) {
	for name, order := range map[string][]Fact{
		"removal first": {removed("v1", thenUnix), released("v2", thenUnix+60)},
		"publish first": {released("v2", thenUnix+60), removed("v1", thenUnix)},
	} {
		t.Run(name, func(t *testing.T) {
			b := releasedBoard(t, order...)
			require.Len(t, b.pending, 2)

			_, eff := apply(b, readLatest(6, &MainBranchRelease{Tag: "v2"}), applyNow)

			require.Len(t, eff.compared, 2)
			for _, c := range eff.compared {
				assert.False(t, c.Differs, c.Fact.Kind)
			}
			assert.ElementsMatch(t, []FactKind{FactRelease, FactReleaseRemoved}, []FactKind{eff.compared[0].Fact.Kind, eff.compared[1].Fact.Kind})
		})
	}
}

// One removal per tag is remembered, and a delivery twice is one statement.
func TestApply_RemovalsAreRememberedPerTagForgeAndRepository(t *testing.T) {
	other := removed("v1", thenUnix)
	other.Repo = "o/b"
	elsewhere := removed("v1", thenUnix)
	elsewhere.Forge = ForgeForgejo

	assert.Len(t, releasedBoard(t, removed("v1", thenUnix), removed("v2", thenUnix)).pending, 2)
	assert.Len(t, releasedBoard(t, removed("v1", thenUnix), other).pending, 2)
	assert.Len(t, releasedBoard(t, removed("v1", thenUnix), elsewhere).pending, 2)
	assert.Len(t, releasedBoard(t, removed("v1", thenUnix), removed("v1", thenUnix)).pending, 1)
}

func TestApply_ANewerRemovalOfATagReplacesAnOlderOne(t *testing.T) {
	for name, order := range map[string][]Fact{
		"in order": {removed("v1", thenUnix), removed("v1", thenUnix+60)},
		"reversed": {removed("v1", thenUnix+60), removed("v1", thenUnix)},
	} {
		t.Run(name, func(t *testing.T) {
			b := releasedBoard(t, order...)

			require.Len(t, b.pending, 1)
			assert.Equal(t, thenUnix+60, b.pending[0].fact.At)
		})
	}
}

// A publish and a removal of one tag can be told apart only by the release's
// time. The publish after the removal's release is the newer, so the removal is
// of an older release and says nothing about it. At the same time, or older,
// the order is unknown, so neither is compared.
func TestApply_ARemovalAndAPublishOfTheSameTagAreOrderedByTime(t *testing.T) {
	for name, tc := range map[string]struct {
		facts     []Fact
		published bool
		removal   bool
	}{
		"publish newer, removal first": {[]Fact{removed("v2", thenUnix), released("v2", thenUnix+60)}, true, false},
		"publish newer, publish first": {[]Fact{released("v2", thenUnix+60), removed("v2", thenUnix)}, true, false},
	} {
		t.Run(name, func(t *testing.T) {
			b := releasedBoard(t, tc.facts...)
			require.Len(t, b.pending, 1)
			assert.Equal(t, FactRelease, b.pending[0].fact.Kind)
			assert.False(t, b.pending[0].ambiguous)
		})
	}
	for name, order := range map[string][]Fact{
		"same time, removal first": {removed("v2", thenUnix), released("v2", thenUnix)},
		"same time, publish first": {released("v2", thenUnix), removed("v2", thenUnix)},
		"removal newer":            {released("v2", thenUnix), removed("v2", thenUnix+60)},
		"removal newer, reversed":  {removed("v2", thenUnix+60), released("v2", thenUnix)},
		"publish with no time":     {removed("v2", thenUnix), released("v2", 0)},
	} {
		for _, tag := range []string{"v1", "v2"} {
			t.Run(name+" read "+tag, func(t *testing.T) {
				b := releasedBoard(t, order...)
				require.Len(t, b.pending, 2)
				for _, p := range b.pending {
					assert.True(t, p.ambiguous, p.fact.Kind)
				}

				got, eff := apply(b, readLatest(6, &MainBranchRelease{Tag: tag}), applyNow)

				assert.Empty(t, eff.compared)
				assert.Empty(t, got.pending)
			})
		}
	}
}

// An ambiguous pair ends when a publish of that tag newer than the removal
// arrives: the removal is of an older release.
func TestApply_ALaterPublishEndsAnAmbiguousRemoval(t *testing.T) {
	b := releasedBoard(t, removed("v2", thenUnix), released("v2", thenUnix), released("v2", thenUnix+60))

	require.Len(t, b.pending, 1)
	assert.Equal(t, FactRelease, b.pending[0].fact.Kind)
	assert.False(t, b.pending[0].ambiguous)
}

// A removal and a publish of one tag in another repository or forge don't meet.
func TestApply_ARemovalOfOneRepositoryDoesNotAmbiguateAPublishOfAnother(t *testing.T) {
	other := released("v2", thenUnix)
	other.Repo = "o/b"
	elsewhere := released("v2", thenUnix)
	elsewhere.Forge = ForgeForgejo

	for name, f := range map[string]Fact{"another repo": other, "another forge": elsewhere} {
		t.Run(name, func(t *testing.T) {
			b := releasedBoard(t, removed("v2", thenUnix), f)

			require.Len(t, b.pending, 2)
			for _, p := range b.pending {
				assert.False(t, p.ambiguous)
			}
		})
	}
}

func TestApply_ARemovedReleaseWaitsForARead_ThatCanAnswerForIt(t *testing.T) {
	for name, read := range map[string]change{
		"a read that began before it arrived": readLatest(5, &MainBranchRelease{Tag: "v1"}),
		"a read that skipped the repo": completeRead(6, func(r *Result) {
			r.Unchanged = []string{"o/a"}
			r.MainBranches[0].LatestRelease = &MainBranchRelease{Tag: "v1"}
		}),
		"a read that failed on the main branch": completeRead(6, func(r *Result) {
			r.FailedRepos = []FailedRepo{{FullName: "o/a", MainBranch: true}}
			r.MainBranches[0].LatestRelease = &MainBranchRelease{Tag: "v1"}
		}),
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(releasedBoard(t, removed("v2", thenUnix)), read, applyNow)

			assert.Empty(t, eff.compared)
			assert.Len(t, got.pending, 1)
		})
	}
}

// A removal that no read answers is forgotten after a day.
func TestApply_AnUnansweredRemovalExpires(t *testing.T) {
	b := releasedBoard(t, removed("v2", thenUnix))

	got, eff := apply(b, readLatest(5, &MainBranchRelease{Tag: "v1"}), applyNow.Add(pendingLife))

	assert.Empty(t, eff.compared)
	assert.Empty(t, got.pending)
}

// Removals, publishes and pushes each have their own room, so a burst of one
// never evicts what another waits to compare.
func TestApply_ABurstOfRemovalsKeepsOtherPendingFacts(t *testing.T) {
	b := releasedBoard(t, released("v2", thenUnix))
	b, _ = apply(b, factArrived{fact: push("feature", factSHA, ""), seq: 5}, applyNow)
	for i := range maxPendingFacts + 5 {
		f := removed("v1", thenUnix)
		f.Repo = fmt.Sprintf("o/many%d", i)
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	assert.Equal(t, map[FactKind]int{FactPush: 1, FactRelease: 1, FactReleaseRemoved: maxPendingFacts}, pendingByKind(b))
}

func TestApply_ABurstOfPublishesKeepsAPendingRemoval(t *testing.T) {
	b := releasedBoard(t, removed("v2", thenUnix))
	for i := range maxPendingFacts + 5 {
		f := released("v1", thenUnix)
		f.Repo = fmt.Sprintf("o/many%d", i)
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	assert.Equal(t, 1, pendingByKind(b)[FactReleaseRemoved])
	assert.Equal(t, maxPendingFacts, pendingByKind(b)[FactRelease])
}

// removedOnce is a board that compared the removal of v2 from o/a, stated at
// thenUnix.
func removedOnce(t *testing.T) board {
	t.Helper()
	b := releasedBoard(t, removed("v2", thenUnix))
	b, eff := apply(b, readLatest(6, &MainBranchRelease{Tag: "v1"}), applyNow)
	require.Len(t, eff.compared, 1)

	return b
}

// A manual redelivery after the read is not counted a second time.
func TestApply_ACopyOfAComparedRemovalIsNotComparedAgain(t *testing.T) {
	b := removedOnce(t)

	b, _ = apply(b, factArrived{fact: removed("v2", thenUnix), seq: 7}, applyNow)
	_, eff := apply(b, readLatest(8, &MainBranchRelease{Tag: "v1"}), applyNow)

	assert.Empty(t, eff.compared)
	assert.Empty(t, b.pending)
}

func TestApply_ARemovalOfAnOlderReleaseAfterAComparedOneIsNotCompared(t *testing.T) {
	b := releasedBoard(t, removed("v2", thenUnix+60))
	b, _ = apply(b, readLatest(6, &MainBranchRelease{Tag: "v1"}), applyNow)

	b, _ = apply(b, factArrived{fact: removed("v2", thenUnix), seq: 7}, applyNow)

	assert.Empty(t, b.pending)
}

func TestApply_ACopyOfAComparedRemovalADayLaterIsComparedAsNew(t *testing.T) {
	b, _ := apply(removedOnce(t), factArrived{fact: removed("v2", thenUnix), seq: 7}, applyNow.Add(pendingLife))
	assert.Len(t, b.pending, 1)

	b, _ = apply(removedOnce(t), factArrived{fact: removed("v2", thenUnix), seq: 7}, applyNow.Add(pendingLife-time.Second))
	assert.Empty(t, b.pending)
}

func TestApply_ARemovalOfAnotherTagRepoOrForgeAfterAComparedOneIsNotDropped(t *testing.T) {
	tag := removed("v3", thenUnix)
	repo := removed("v2", thenUnix)
	repo.Repo = "o/b"
	forge := removed("v2", thenUnix)
	forge.Forge = ForgeForgejo

	for name, f := range map[string]Fact{"another tag": tag, "another repo": repo, "another forge": forge} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(removedOnce(t), factArrived{fact: f, seq: 7}, applyNow)

			assert.Len(t, b.pending, 1)
		})
	}
}

// A publish of the removed release itself arriving late, after the removal was
// compared, would be set against a read that no longer has it. One of a later
// release is a new statement.
func TestApply_APublishAfterAComparedRemovalOfTheSameTagIsOrderedByTime(t *testing.T) {
	for name, tc := range map[string]struct {
		f    Fact
		kept bool
	}{
		"the removed release itself":          {released("v2", thenUnix), false},
		"an older release":                    {released("v2", thenUnix-60), false},
		"a release with no time":              {released("v2", 0), false},
		"a later release":                     {released("v2", thenUnix+60), true},
		"another tag, at the same time":       {released("v3", thenUnix), true},
		"another tag, with no time":           {released("v3", 0), true},
		"the removed release as another repo": {func() Fact { f := released("v2", thenUnix); f.Repo = "o/b"; return f }(), true}, //nolint:nlreturn // one-line builder
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(removedOnce(t), factArrived{fact: tc.f, seq: 7}, applyNow)

			assert.Equal(t, tc.kept, len(b.pending) == 1)
		})
	}
}

// The other way round: a removal arriving after a publish was compared is of
// that release or of a later one, never of an older one.
func TestApply_ARemovalAfterAComparedPublishOfTheSameTagIsOrderedByTime(t *testing.T) {
	for name, tc := range map[string]struct {
		f    Fact
		kept bool
	}{
		"the published release itself": {removed("v2", thenUnix), true},
		"a later release":              {removed("v2", thenUnix+60), true},
		"an older release":             {removed("v2", thenUnix-60), false},
		"another tag, older":           {removed("v3", thenUnix-60), true},
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(comparedOnce(t), factArrived{fact: tc.f, seq: 7}, applyNow)

			assert.Equal(t, tc.kept, len(b.pending) == 1)
		})
	}
}

func TestApply_ComparedRemovalsAreBoundedAndApartFromReleases(t *testing.T) {
	b := factBoard()
	for i := range maxComparedFacts + 5 {
		b.rememberComparedRemoval(pendingFact{fact: Fact{Kind: FactReleaseRemoved, Forge: ForgeGitHub, Repo: fmt.Sprintf("o/many%d", i), Tag: "v1", At: thenUnix}, at: applyNow}, applyNow)
	}

	assert.Len(t, b.comparedRemovals, maxComparedFacts)
	assert.Empty(t, b.comparedReleases, "publishes have a room of their own")
}

func TestApply_AnExpiredComparedRemovalIsPruned(t *testing.T) {
	b := removedOnce(t)
	other := pendingFact{fact: Fact{Kind: FactReleaseRemoved, Forge: ForgeGitHub, Repo: "o/b", Tag: "v1", At: thenUnix}, at: applyNow.Add(pendingLife)}

	b.rememberComparedRemoval(other, applyNow.Add(pendingLife))

	require.Len(t, b.comparedRemovals, 1)
	assert.Equal(t, "o/b", b.comparedRemovals[0].fact.Repo)
}

// A read with no latest release compares nothing, so nothing is remembered.
func TestApply_ARemovalReadWithNoLatestReleaseIsNotRemembered(t *testing.T) {
	b := releasedBoard(t, removed("v2", thenUnix))

	b, eff := apply(b, readLatest(6, nil), applyNow)

	assert.Empty(t, eff.compared)
	assert.Empty(t, b.comparedRemovals)
}

// The count of a removal's comparisons is its own: it neither adds to nor draws
// on what publishes proved.
func TestComparisonKeys_ARemovalCountsOnlyUnderItsOwnKind(t *testing.T) {
	c := Comparison{Fact: removed("v2", thenUnix), Row: ItemMainBranch}

	assert.Equal(t, []comparisonKey{{ForgeGitHub, FactReleaseRemoved}}, comparisonKeys(c))
}
