package dashboard

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// seen is a statement that o/a is visible as v, made at the given time.
func seen(v Visibility, at int64) Fact {
	f := fact(FactVisibility)
	f.Visibility, f.At = v, at

	return f
}

func visibilityBoard(t *testing.T, fs ...Fact) board {
	t.Helper()
	b := factBoard()
	for _, f := range fs {
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	return b
}

// readVisibility is a complete read of the forge in which o/a has visibility v.
func readVisibility(seq uint64, v Visibility) fullRead {
	return completeRead(seq, func(r *Result) {
		r.Repos = []Repo{{Forge: ForgeGitHub, FullName: "o/a", Visibility: v}, {Forge: ForgeGitHub, FullName: "o/b", Visibility: VisibilityPublic}}
	})
}

// visibilityOf is what the board's row of o/a says.
func visibilityOf(b board) Visibility {
	for _, r := range b.snap.Repos {
		if r.Forge == ForgeGitHub && r.FullName == "o/a" {
			return r.Visibility
		}
	}

	return ""
}

// shownBoard is factBoard with o/a listed as v, after the statements fs of a
// kind the record proves reliable.
func shownBoard(v Visibility, fs ...Fact) board {
	b := factBoard()
	b.snap.Repos = []Repo{{Forge: ForgeGitHub, FullName: "o/a", Visibility: v}}
	for _, f := range fs {
		b, _ = apply(b, factArrived{fact: f, seq: 5, trusted: true}, applyNow)
	}

	return b
}

func TestApply_AProvenPrivatizationChangesTheRepositoryRowInPlace(t *testing.T) {
	before := shownBoard(VisibilityPublic)

	got, eff := apply(before, factArrived{fact: seen(VisibilityPrivate, thenUnix), seq: 8, trusted: true}, applyNow)

	assert.True(t, eff.wrote)
	assert.Equal(t, VisibilityPrivate, visibilityOf(got))
	assert.Equal(t, VisibilityPublic, visibilityOf(before), "the board it came from is left as it was")
	assert.Empty(t, before.statedVisibility, "and so is what it holds against reads")
	require.Len(t, got.pending, 1, "it is still compared with the next read")
}

func TestApply_AnUnprovenVisibilityIsShownNowhere(t *testing.T) {
	got, eff := apply(shownBoard(VisibilityPublic), factArrived{fact: seen(VisibilityPrivate, thenUnix), seq: 8}, applyNow)

	assert.False(t, eff.wrote)
	assert.Equal(t, VisibilityPublic, visibilityOf(got))
	assert.Empty(t, got.statedVisibility)
}

// A delivery can be old or redelivered, so it never opens a repository up: only
// a read says one is public.
func TestApply_ADeliveryNeverTurnsARepositoryPublic(t *testing.T) {
	for name, fs := range map[string][]Fact{
		"on its own":                    {seen(VisibilityPublic, thenUnix)},
		"older than a privatization":    {seen(VisibilityPrivate, thenUnix+60), seen(VisibilityPublic, thenUnix)},
		"newer than a privatization":    {seen(VisibilityPrivate, thenUnix), seen(VisibilityPublic, thenUnix+60)},
		"at a privatization's time":     {seen(VisibilityPrivate, thenUnix), seen(VisibilityPublic, thenUnix)},
		"with no time that can be read": {seen(VisibilityPublic, 0)},
	} {
		t.Run(name, func(t *testing.T) {
			assert.NotEqual(t, VisibilityPublic, visibilityOf(shownBoard(VisibilityPrivate, fs...)))
		})
	}
}

func TestApply_AnUnorderablePairLeavesARepositoryNotPublic(t *testing.T) {
	private, public := seen(VisibilityPrivate, thenUnix), seen(VisibilityPublic, thenUnix)

	for name, order := range map[string][]Fact{"private first": {private, public}, "public first": {public, private}} {
		t.Run(name, func(t *testing.T) {
			b := shownBoard(VisibilityPublic, order...)
			assert.Equal(t, VisibilityPrivate, visibilityOf(b))

			got, _ := apply(b, readVisibility(5, VisibilityPublic), applyNow)
			assert.Equal(t, VisibilityPrivate, visibilityOf(got), "against a read begun before it too")
		})
	}
}

// The other half of a pair can arrive after a read has compared the first.
func TestApply_ThePrivateHalfOfAPairIsShownAfterThePublicHalfWasCompared(t *testing.T) {
	b, eff := apply(shownBoard(VisibilityPublic, seen(VisibilityPublic, thenUnix)), readVisibility(6, VisibilityPublic), applyNow)
	require.NotEmpty(t, eff.compared)

	got, eff := apply(b, factArrived{fact: seen(VisibilityPrivate, thenUnix), seq: 7, trusted: true}, applyNow)

	assert.True(t, eff.wrote)
	assert.Equal(t, VisibilityPrivate, visibilityOf(got))
	assert.Empty(t, got.pending, "it can't be put in order, so it isn't compared")
}

func TestApply_AShownVisibilityThatMovesNoRowWritesNothing(t *testing.T) {
	elsewhere := seen(VisibilityPrivate, thenUnix)
	elsewhere.Repo = "o/unknown"

	for name, tc := range map[string]struct {
		board board
		fact  Fact
	}{
		"a repository not listed": {shownBoard(VisibilityPublic), elsewhere},
		// A privatization that says no more states private.
		"private over internal": {shownBoard(VisibilityInternal), seen(VisibilityPrivate, thenUnix)},
		"nothing stated":        {shownBoard(VisibilityPublic), seen("", thenUnix)},
		// Internal is the wider audience, which no comparison proves.
		"internal over private": {shownBoard(VisibilityPrivate), seen(VisibilityInternal, thenUnix)},
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(tc.board, factArrived{fact: tc.fact, seq: 8, trusted: true}, applyNow)

			assert.False(t, eff.wrote)
			assert.Equal(t, tc.board.snap.Repos, got.snap.Repos)
		})
	}
}

func TestApply_AReadBegunBeforeAShownPrivatizationDoesNotUndoIt(t *testing.T) {
	older := readVisibility(5, VisibilityPublic)

	for name, read := range map[string]change{
		"full": older,
		"late": lateRead{seq: 5, read: older.forges[0]},
	} {
		t.Run(name, func(t *testing.T) {
			got, _ := apply(shownBoard(VisibilityPublic, seen(VisibilityPrivate, thenUnix)), read, applyNow)

			assert.Equal(t, VisibilityPrivate, visibilityOf(got))
		})
	}
}

func TestApply_AReadBegunAfterAPrivatizationIsBelieved(t *testing.T) {
	b, _ := apply(shownBoard(VisibilityPublic, seen(VisibilityPrivate, thenUnix)), readVisibility(6, VisibilityPublic), applyNow)

	assert.Equal(t, VisibilityPublic, visibilityOf(b))
	assert.Empty(t, b.statedVisibility)
}

// A later publicization ends the hold, so the next read says what stands.
func TestApply_ALaterPublicizationIsNotHeldPrivate(t *testing.T) {
	b := shownBoard(VisibilityPublic, seen(VisibilityPrivate, thenUnix), seen(VisibilityPublic, thenUnix+60))

	got, _ := apply(b, readVisibility(5, VisibilityPublic), applyNow)

	assert.Equal(t, VisibilityPublic, visibilityOf(got))
}

func TestApply_APrivatizationOlderThanAPublicizationChangesNothing(t *testing.T) {
	publicized := shownBoard(VisibilityPublic, seen(VisibilityPublic, thenUnix+60))
	compared, eff := apply(publicized, readVisibility(6, VisibilityPublic), applyNow)
	require.NotEmpty(t, eff.compared)

	for name, b := range map[string]board{"still waiting for a read": publicized, "compared with a read": compared} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(b, factArrived{fact: seen(VisibilityPrivate, thenUnix), seq: 8, trusted: true}, applyNow)

			assert.False(t, eff.wrote)
			assert.Equal(t, VisibilityPublic, visibilityOf(got))
			assert.Empty(t, got.statedVisibility)
		})
	}
}

// A read that could not reach the forge answers nothing, so the statement still
// stands against an older read that arrives afterwards.
func TestApply_AFailedForgeReadKeepsTheStatement(t *testing.T) {
	failed := completeRead(6, func(r *Result) { r.Health.Reachable = false })

	b, _ := apply(shownBoard(VisibilityPublic, seen(VisibilityPrivate, thenUnix)), failed, applyNow)

	assert.NotEmpty(t, b.statedVisibility)
}

func TestAggregator_AVisibilityIsShownOnlyOnceProven(t *testing.T) {
	for name, tc := range map[string]struct {
		count FactComparisonCount
		want  Visibility
	}{
		"too few agreements": {FactComparisonCount{Agreed: trustedAgreements - 1}, VisibilityPublic},
		"a difference":       {FactComparisonCount{Agreed: trustedAgreements, Differed: 1}, VisibilityPublic},
		"proven":             {FactComparisonCount{Agreed: trustedAgreements}, VisibilityPrivate},
	} {
		t.Run(name, func(t *testing.T) {
			agg := NewAggregator([]Source{})
			agg.board = shownBoard(VisibilityPublic)
			agg.comparisons.counts = map[comparisonKey]FactComparisonCount{{ForgeGitHub, FactVisibility}: tc.count}

			agg.Delivered(RepoChange{Forge: ForgeGitHub, Repo: "o/a", Facts: []Fact{seen(VisibilityPrivate, thenUnix)}})

			assert.Equal(t, tc.want, visibilityOf(agg.board))
		})
	}
}

func TestApply_AVisibilityThatStatesNothingIsNotRemembered(t *testing.T) {
	assert.Empty(t, visibilityBoard(t, seen("", thenUnix)).pending)
}

func TestApply_AVisibilityIsComparedWithALaterCompleteRead(t *testing.T) {
	for name, tc := range map[string]struct {
		stated, read Visibility
		compared     bool
		differs      bool
	}{
		"private, read private": {VisibilityPrivate, VisibilityPrivate, true, false},
		"private, read public":  {VisibilityPrivate, VisibilityPublic, true, true},
		"public, read internal": {VisibilityPublic, VisibilityInternal, true, true},
		"public, read public":   {VisibilityPublic, VisibilityPublic, true, false},
		"read unknown":          {VisibilityPublic, "", false, false},
	} {
		t.Run(name, func(t *testing.T) {
			_, eff := apply(visibilityBoard(t, seen(tc.stated, thenUnix)), readVisibility(6, tc.read), applyNow)

			if !tc.compared {
				assert.Empty(t, eff.compared)

				return
			}
			require.Len(t, eff.compared, 1)
			c := eff.compared[0]
			assert.Equal(t, ItemRepository, c.Row)
			assert.Equal(t, string(tc.stated), c.Stated)
			assert.Equal(t, string(tc.read), c.Read)
			assert.Equal(t, tc.differs, c.Differs)
		})
	}
}

func TestApply_AVisibilityIsComparedOnce(t *testing.T) {
	got, _ := apply(visibilityBoard(t, seen(VisibilityPrivate, thenUnix)), readVisibility(6, VisibilityPrivate), applyNow)

	assert.Empty(t, got.pending)
}

// A statement of another repository is set against that repository's row only.
func TestApply_AVisibilityIsSetOnlyAgainstItsOwnRepository(t *testing.T) {
	f := seen(VisibilityPrivate, thenUnix)
	f.Repo = "o/b"

	_, eff := apply(visibilityBoard(t, f), readVisibility(6, VisibilityPrivate), applyNow)

	require.Len(t, eff.compared, 1)
	assert.Equal(t, "o/b", eff.compared[0].Fact.Repo)
	assert.Equal(t, "public", eff.compared[0].Read)
}

// Each forge's statements are set against its own listing: a repository of the
// same name on the other forge neither answers for it nor makes it differ.
func TestVisibility_ARowOfAnotherForgeAnswersForNothing(t *testing.T) {
	p := pendingFact{fact: seen(VisibilityPrivate, thenUnix)}
	rows := []Repo{{Forge: ForgeForgejo, FullName: "o/a", Visibility: VisibilityPublic}}

	assert.Empty(t, p.compareVisibility(rows))

	rows = append(rows, Repo{Forge: ForgeGitHub, FullName: "o/a", Visibility: VisibilityPrivate})
	got := p.compareVisibility(rows)
	require.Len(t, got, 1)
	assert.False(t, got[0].Differs)
}

func TestApply_AForgejoVisibilityIsNotComparedWithAGitHubRead(t *testing.T) {
	f := seen(VisibilityPrivate, thenUnix)
	f.Forge = ForgeForgejo

	got, eff := apply(visibilityBoard(t, f), readVisibility(6, VisibilityPublic), applyNow)

	assert.Empty(t, eff.compared)
	assert.Len(t, got.pending, 1)
}

func TestApply_AVisibilityWaitsForARead_ThatCanAnswerForIt(t *testing.T) {
	for name, read := range map[string]change{
		"a read that began before it arrived": readVisibility(5, VisibilityPublic),
		"a read that skipped the repo": completeRead(6, func(r *Result) {
			r.Unchanged = []string{"o/a"}
		}),
		"a scoped read of the repo": repoRead{forge: ForgeGitHub, seq: 6, fullName: "o/a", pullRequests: factBoard().snap.PullRequests, branchOK: true},
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(visibilityBoard(t, seen(VisibilityPrivate, thenUnix)), read, applyNow)

			assert.Empty(t, eff.compared)
			assert.Len(t, got.pending, 1)
		})
	}
}

func TestApply_TheNewestStatementOfAVisibilityIsTheOneKept(t *testing.T) {
	priv, pub := seen(VisibilityPrivate, thenUnix), seen(VisibilityPublic, thenUnix+60)

	for name, tc := range map[string]struct {
		order []Fact
		want  string
	}{
		"later after earlier": {[]Fact{priv, pub}, "public"},
		"earlier after later": {[]Fact{pub, priv}, "public"},
		"a copy":              {[]Fact{priv, priv}, "private"},
	} {
		t.Run(name, func(t *testing.T) {
			b := visibilityBoard(t, tc.order...)
			require.Len(t, b.pending, 1)

			_, eff := apply(b, readVisibility(6, VisibilityPublic), applyNow)

			require.Len(t, eff.compared, 1)
			assert.Equal(t, tc.want, eff.compared[0].Stated)
		})
	}
}

// The same time with another state can't be put in order, so it is not compared.
func TestApply_TwoStatementsOfAVisibilityAtTheSameTimeAreNotCompared(t *testing.T) {
	a, b := seen(VisibilityPrivate, thenUnix), seen(VisibilityPublic, thenUnix)

	for name, order := range map[string][]Fact{"first then second": {a, b}, "second then first": {b, a}} {
		t.Run(name, func(t *testing.T) {
			board := visibilityBoard(t, order...)
			require.Len(t, board.pending, 1)

			got, eff := apply(board, readVisibility(6, VisibilityPublic), applyNow)

			assert.Empty(t, eff.compared)
			assert.Empty(t, got.pending)
		})
	}
}

func TestApply_ABurstOfVisibilitiesKeepsOtherPendingFacts(t *testing.T) {
	b := visibilityBoard(t, push("feature", factSHA, ""), ruled("main", UpToDateRequired, thenUnix))
	for i := range maxPendingFacts + 5 {
		f := seen(VisibilityPrivate, thenUnix)
		f.Repo = fmt.Sprintf("o/many%d", i)
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	assert.Equal(t, map[FactKind]int{FactPush: 1, FactBranchRule: 1, FactVisibility: maxPendingFacts}, pendingByKind(b))
}

func TestApply_ABurstOfOtherFactsKeepsAPendingVisibility(t *testing.T) {
	b := visibilityBoard(t, seen(VisibilityPrivate, thenUnix))
	for i := range maxPendingFacts + 5 {
		r := released("v1", thenUnix)
		r.Repo = fmt.Sprintf("o/many%d", i)
		b, _ = apply(b, factArrived{fact: r, seq: 5}, applyNow)
	}

	assert.Equal(t, 1, pendingByKind(b)[FactVisibility])
}

// comparedVisibility is a board that compared o/a stated private at thenUnix.
func comparedVisibility(t *testing.T) board {
	t.Helper()
	b, eff := apply(visibilityBoard(t, seen(VisibilityPrivate, thenUnix)), readVisibility(6, VisibilityPrivate), applyNow)
	require.NotEmpty(t, eff.compared)

	return b
}

func TestApply_ACopyOfAComparedVisibilityIsNotComparedAgain(t *testing.T) {
	b, _ := apply(comparedVisibility(t), factArrived{fact: seen(VisibilityPrivate, thenUnix), seq: 7}, applyNow)

	assert.Empty(t, b.pending)
}

func TestApply_AnOlderStatementOfAComparedVisibilityIsNotComparedAgain(t *testing.T) {
	b, _ := apply(comparedVisibility(t), factArrived{fact: seen(VisibilityPublic, thenUnix-60), seq: 7}, applyNow)

	assert.Empty(t, b.pending)
}

func TestApply_ALaterStatementOfAComparedVisibilityIsCompared(t *testing.T) {
	other := seen(VisibilityPrivate, thenUnix)
	other.Repo = "o/b"
	elsewhere := seen(VisibilityPrivate, thenUnix)
	elsewhere.Forge = ForgeForgejo
	for name, f := range map[string]Fact{
		"stated later":       seen(VisibilityPrivate, thenUnix+60),
		"another repository": other,
		"another forge":      elsewhere,
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(comparedVisibility(t), factArrived{fact: f, seq: 7}, applyNow)

			assert.Len(t, b.pending, 1)
		})
	}
}

// A statement at the time of the one compared, with another answer, can't be put
// in order with it, so it is not compared against a later read either.
func TestApply_AnotherStatementAtTheTimeOfAComparedVisibilityIsNotComparedAgain(t *testing.T) {
	b, _ := apply(comparedVisibility(t), factArrived{fact: seen(VisibilityPublic, thenUnix), seq: 7}, applyNow)

	assert.Empty(t, b.pending)
}

// Two statements at one time are forgotten unseen once a read has passed them,
// and a redelivery of either must not then be compared as if it stood alone.
func TestApply_ARedeliveryOfAnUnorderablePairIsNotComparedAfterwards(t *testing.T) {
	a, c := seen(VisibilityPrivate, thenUnix), seen(VisibilityPublic, thenUnix)

	for name, again := range map[string]Fact{"first side": a, "second side": c} {
		t.Run(name, func(t *testing.T) {
			b := visibilityBoard(t, a, c)
			b, eff := apply(b, readVisibility(6, VisibilityPublic), applyNow)
			require.Empty(t, eff.compared)

			b, _ = apply(b, factArrived{fact: again, seq: 7}, applyNow)

			assert.Empty(t, b.pending)
		})
	}
}

func TestApply_ARedeliveryOfAnUnorderablePairADayLaterIsComparedAsNew(t *testing.T) {
	b := visibilityBoard(t, seen(VisibilityPrivate, thenUnix), seen(VisibilityPublic, thenUnix))
	b, _ = apply(b, readVisibility(6, VisibilityPublic), applyNow)

	b, _ = apply(b, factArrived{fact: seen(VisibilityPrivate, thenUnix), seq: 7}, applyNow.Add(pendingLife))

	assert.Len(t, b.pending, 1)
}

// A pair is answered only by a read that began after both of its statements, whichever order they were noted in.
func TestApply_AnUnorderablePairIsNotAnsweredByAReadThatBeganBetweenThem(t *testing.T) {
	b := factBoard()
	b, _ = apply(b, factArrived{fact: seen(VisibilityPrivate, thenUnix), seq: 8}, applyNow)
	b, _ = apply(b, factArrived{fact: seen(VisibilityPublic, thenUnix), seq: 5}, applyNow)

	b, eff := apply(b, readVisibility(6, VisibilityPublic), applyNow)
	assert.Empty(t, eff.compared)
	require.Len(t, b.pending, 1, "the read began before one of the statements, so it leaves the pair waiting")

	b, _ = apply(b, readVisibility(9, VisibilityPublic), applyNow)
	assert.Empty(t, b.pending)
}

// A repository is matched by the name the forge gives it, so a name in another
// case is another repository. GitHub names a repository the same way in a
// delivery and in its listing.
func TestApply_AVisibilityIsNotSetAgainstARepositoryNamedInAnotherCase(t *testing.T) {
	_, eff := apply(visibilityBoard(t, seen(VisibilityPrivate, thenUnix)), completeRead(6, func(r *Result) {
		r.Repos = []Repo{{Forge: ForgeGitHub, FullName: "O/A", Visibility: VisibilityPublic}}
	}), applyNow)

	assert.Empty(t, eff.compared)
}

// A privatization that says nothing more states private, and the listing may say
// internal for the same repository.
func TestApply_PrivateAndInternalAreOneClassOfVisibility(t *testing.T) {
	for name, tc := range map[string]struct {
		stated, read Visibility
		differs      bool
	}{
		"private, read internal": {VisibilityPrivate, VisibilityInternal, false},
		"internal, read private": {VisibilityInternal, VisibilityPrivate, false},
		"internal, read public":  {VisibilityInternal, VisibilityPublic, true},
		"public, read internal":  {VisibilityPublic, VisibilityInternal, true},
	} {
		t.Run(name, func(t *testing.T) {
			_, eff := apply(visibilityBoard(t, seen(tc.stated, thenUnix)), readVisibility(6, tc.read), applyNow)

			require.Len(t, eff.compared, 1)
			assert.Equal(t, tc.differs, eff.compared[0].Differs)
		})
	}
}

func TestApply_ACopyOfAComparedVisibilityADayLaterIsComparedAsNew(t *testing.T) {
	b, _ := apply(comparedVisibility(t), factArrived{fact: seen(VisibilityPrivate, thenUnix), seq: 7}, applyNow.Add(pendingLife))
	assert.Len(t, b.pending, 1)

	b, _ = apply(comparedVisibility(t), factArrived{fact: seen(VisibilityPrivate, thenUnix), seq: 7}, applyNow.Add(pendingLife-time.Second))
	assert.Empty(t, b.pending)
}

func TestApply_ComparedVisibilitiesAreBoundedPrunedAndApartFromOthers(t *testing.T) {
	b := comparedVisibility(t)
	for i := range maxComparedFacts + 5 {
		f := seen(VisibilityPrivate, thenUnix)
		f.Repo = fmt.Sprintf("o/many%d", i)
		b.rememberComparedVisibility(pendingFact{fact: f, at: applyNow}, applyNow)
	}
	assert.Len(t, b.comparedVisibilities, maxComparedFacts)
	assert.Empty(t, b.compared)
	assert.Empty(t, b.comparedRules)

	b.rememberComparedVisibility(pendingFact{fact: seen(VisibilityPublic, thenUnix), at: applyNow.Add(pendingLife)}, applyNow.Add(pendingLife))
	assert.Len(t, b.comparedVisibilities, 1)
}

// A read that has no answer is not remembered, so a copy is compared as new.
// That is the documented limit.
func TestApply_AVisibilityReadWithNoAnswerIsNotRemembered(t *testing.T) {
	b := visibilityBoard(t, seen(VisibilityPrivate, thenUnix))
	b, _ = apply(b, readVisibility(6, ""), applyNow)
	b, _ = apply(b, factArrived{fact: seen(VisibilityPrivate, thenUnix), seq: 7}, applyNow)

	assert.Len(t, b.pending, 1)
	assert.Empty(t, b.comparedVisibilities)
}

// Visibility comparisons count under their own kind, per forge, and add to no
// other kind's count, so a run of them can't make a push or a review trusted.
func TestRecordComparisons_AVisibilityCountsOnlyUnderItself(t *testing.T) {
	a := NewAggregator(nil)
	f := seen(VisibilityPrivate, thenUnix)
	a.recordComparisons([]Comparison{
		{Fact: f, Row: ItemRepository, Stated: "private", Read: "private"},
		{Fact: f, Row: ItemRepository, Stated: "private", Read: "public", Differs: true},
	})

	assert.Equal(t, FactComparisonCount{Agreed: 1, Differed: 1}, a.FactComparisons(ForgeGitHub, FactVisibility))
	assert.Equal(t, FactComparisonCount{}, a.FactComparisons(ForgeForgejo, FactVisibility))
	for _, kind := range []FactKind{FactPush, factPushHead, FactReview, factReviewVerdict, FactBranchRule, FactComment} {
		assert.Equal(t, FactComparisonCount{}, a.FactComparisons(ForgeGitHub, kind))
	}
}
