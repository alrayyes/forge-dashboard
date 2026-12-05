package dashboard

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// alerted is an alert of o/a just opened at the given time.
func alerted(number int, severity AdvisorySeverity, at int64) Fact {
	f := fact(FactAdvisory)
	f.Number, f.Severity, f.At = number, severity, at

	return f
}

// alertClosed is an alert of o/a that was closed at the given time.
func alertClosed(number int, at int64) Fact { return alerted(number, "", at) }

func alertBoard(t *testing.T, fs ...Fact) board {
	t.Helper()
	b := factBoard()
	for _, f := range fs {
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	return b
}

func readAdvisories(seq uint64, a *Advisories) change {
	return completeRead(seq, func(r *Result) {
		for i := range r.MainBranches {
			if r.MainBranches[i].FullName == "o/a" {
				r.MainBranches[i].Advisories = a
			}
		}
	})
}

func known(count int, highest AdvisorySeverity) *Advisories {
	return &Advisories{State: AdvisoriesKnown, Count: count, Highest: highest}
}

func elsewhereAlert(mutate func(*Fact)) Fact {
	f := alerted(7, SeverityHigh, thenUnix)
	mutate(&f)

	return f
}

func TestApply_AnOpenedAlertIsRememberedAndShownNowhere(t *testing.T) {
	got, eff := apply(factBoard(), factArrived{fact: alerted(7, SeverityHigh, thenUnix), seq: 5}, applyNow)

	assert.Equal(t, factBoard().snap, got.snap)
	assert.False(t, eff.wrote)
	assert.Equal(t, []Item{mainRow}, eff.fetch)
	require.Len(t, got.pending, 1)
}

func TestApply_AnAlertThatNamesNoAlertIsNotRemembered(t *testing.T) {
	assert.Empty(t, alertBoard(t, alerted(0, SeverityHigh, thenUnix)).pending)
}

func TestApply_AClosedAlertIsForgottenAtTheReadWithoutBeingCompared(t *testing.T) {
	b := alertBoard(t, alertClosed(7, thenUnix))
	require.Len(t, b.pending, 1)

	got, eff := apply(b, readAdvisories(6, known(0, "")), applyNow)

	assert.Empty(t, eff.compared)
	assert.Empty(t, got.pending)
}

func TestApply_AnAlertIsComparedWithALaterCompleteRead(t *testing.T) {
	stated := alerted(7, SeverityHigh, thenUnix)
	for name, tc := range map[string]struct {
		read *Advisories
		want []Comparison
	}{
		"as bad":        {known(2, SeverityHigh), []Comparison{{Fact: stated, Row: ItemMainBranch, Stated: "high", Read: "high"}}},
		"worse":         {known(1, SeverityCritical), []Comparison{{Fact: stated, Row: ItemMainBranch, Stated: "high", Read: "critical"}}},
		"less bad":      {known(1, SeverityLow), []Comparison{{Fact: stated, Row: ItemMainBranch, Stated: "high", Read: "low", Differs: true}}},
		"none":          {known(0, ""), []Comparison{{Fact: stated, Row: ItemMainBranch, Stated: "high", Differs: true}}},
		"unknown":       {UnknownAdvisories(), nil},
		"not asked for": {nil, nil},
		// A floor can't tell that none are open.
		"partial none": {&Advisories{State: AdvisoriesKnown, Partial: true}, nil},
	} {
		t.Run(name, func(t *testing.T) {
			b := alertBoard(t, stated)

			got, eff := apply(b, readAdvisories(6, tc.read), applyNow)

			assert.Equal(t, tc.want, eff.compared)
			assert.Empty(t, got.pending, "a fact is compared once")
		})
	}
}

func TestApply_EachAlertOfARepositoryIsKeptApart(t *testing.T) {
	b := alertBoard(t, alerted(1, SeverityLow, thenUnix), alerted(2, SeverityHigh, thenUnix))

	require.Len(t, b.pending, 2)
	_, eff := apply(b, readAdvisories(6, known(2, SeverityHigh)), applyNow)
	assert.Len(t, eff.compared, 2)
}

func TestApply_TheNewestStatementOfAnAlertIsTheOneKept(t *testing.T) {
	opened, closed, reopened := alerted(7, SeverityHigh, thenUnix), alertClosed(7, thenUnix+60), alerted(7, SeverityLow, thenUnix+120)

	for name, tc := range map[string]struct {
		order    []Fact
		compared int
	}{
		"closed after opened":           {[]Fact{opened, closed}, 0},
		"opened arriving after closed":  {[]Fact{closed, opened}, 0},
		"opened again after closing":    {[]Fact{opened, closed, reopened}, 1},
		"reopened arriving first":       {[]Fact{reopened, closed, opened}, 1},
		"a copy":                        {[]Fact{opened, opened}, 1},
		"older copy after newer opened": {[]Fact{reopened, opened}, 1},
	} {
		t.Run(name, func(t *testing.T) {
			b := alertBoard(t, tc.order...)
			require.Len(t, b.pending, 1)

			_, eff := apply(b, readAdvisories(6, known(1, SeverityCritical)), applyNow)

			assert.Len(t, eff.compared, tc.compared)
		})
	}
}

func TestApply_AReopenedAlertReplacesTheOlderStatement(t *testing.T) {
	b := alertBoard(t, alerted(7, SeverityHigh, thenUnix), alerted(7, SeverityLow, thenUnix+60))
	require.Len(t, b.pending, 1)

	_, eff := apply(b, readAdvisories(6, known(1, SeverityLow)), applyNow)

	require.Len(t, eff.compared, 1)
	assert.Equal(t, "low", eff.compared[0].Stated)
}

// The same time with another severity can't be put in order, so it is not compared.
func TestApply_TwoStatementsAtTheSameTimeAreNotCompared(t *testing.T) {
	a, b := alerted(7, SeverityHigh, thenUnix), alerted(7, SeverityLow, thenUnix)

	for name, order := range map[string][]Fact{"first then second": {a, b}, "second then first": {b, a}} {
		t.Run(name, func(t *testing.T) {
			board := alertBoard(t, order...)
			require.Len(t, board.pending, 1)

			got, eff := apply(board, readAdvisories(6, known(1, SeverityHigh)), applyNow)

			assert.Empty(t, eff.compared)
			assert.Empty(t, got.pending)
		})
	}
}

func TestApply_AnAlertWaitsForARead_ThatCanAnswerForIt(t *testing.T) {
	for name, read := range map[string]change{
		"a read that began before it arrived": readAdvisories(5, known(1, SeverityHigh)),
		"a read that skipped the repo": completeRead(6, func(r *Result) {
			r.Unchanged = []string{"o/a"}
			r.MainBranches[0].Advisories = known(1, SeverityHigh)
		}),
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(alertBoard(t, alerted(7, SeverityHigh, thenUnix)), read, applyNow)

			assert.Empty(t, eff.compared)
			assert.Len(t, got.pending, 1)
		})
	}
}

func TestApply_ABurstOfAlertsKeepsOtherPendingFacts(t *testing.T) {
	b := alertBoard(t, push("feature", factSHA, ""), released("v1", thenUnix), commented(FactComment, thenUnix))
	for i := range maxPendingFacts + 5 {
		b, _ = apply(b, factArrived{fact: alerted(i+1, SeverityLow, thenUnix), seq: 5}, applyNow)
	}

	assert.Equal(t, map[FactKind]int{FactPush: 1, FactRelease: 1, FactComment: 1, FactAdvisory: maxPendingFacts}, pendingByKind(b))
}

func TestApply_ABurstOfOtherFactsKeepsAPendingAlert(t *testing.T) {
	b := alertBoard(t, alerted(7, SeverityHigh, thenUnix))
	for i := range maxPendingFacts + 5 {
		r := released("v1", thenUnix)
		r.Repo = fmt.Sprintf("o/many%d", i)
		b, _ = apply(b, factArrived{fact: r, seq: 5}, applyNow)
	}

	assert.Equal(t, 1, pendingByKind(b)[FactAdvisory])
}

// comparedAlert is a board that compared alert 7 of o/a, opened at thenUnix.
func comparedAlert(t *testing.T) board {
	t.Helper()
	b := alertBoard(t, alerted(7, SeverityHigh, thenUnix))
	b, eff := apply(b, readAdvisories(6, known(1, SeverityHigh)), applyNow)
	require.Len(t, eff.compared, 1)

	return b
}

func TestApply_ACopyOfAComparedAlertIsNotComparedAgain(t *testing.T) {
	b, _ := apply(comparedAlert(t), factArrived{fact: alerted(7, SeverityHigh, thenUnix), seq: 7}, applyNow)

	assert.Empty(t, b.pending)
}

func TestApply_AnOlderStatementOfAComparedAlertIsNotComparedAgain(t *testing.T) {
	b, _ := apply(comparedAlert(t), factArrived{fact: alerted(7, SeverityLow, thenUnix-60), seq: 7}, applyNow)

	assert.Empty(t, b.pending)
}

func TestApply_ALaterStatementOfAComparedAlertIsCompared(t *testing.T) {
	for name, f := range map[string]Fact{
		"reopened later":     alerted(7, SeverityHigh, thenUnix+60),
		"same time, other":   alerted(7, SeverityLow, thenUnix),
		"another alert":      alerted(8, SeverityHigh, thenUnix),
		"another repository": elsewhereAlert(func(f *Fact) { f.Repo = "o/b" }),
		"another forge":      elsewhereAlert(func(f *Fact) { f.Forge = ForgeForgejo }),
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(comparedAlert(t), factArrived{fact: f, seq: 7}, applyNow)

			assert.Len(t, b.pending, 1)
		})
	}
}

func TestApply_ACopyOfAComparedAlertADayLaterIsComparedAsNew(t *testing.T) {
	b, _ := apply(comparedAlert(t), factArrived{fact: alerted(7, SeverityHigh, thenUnix), seq: 7}, applyNow.Add(pendingLife))
	assert.Len(t, b.pending, 1)

	b, _ = apply(comparedAlert(t), factArrived{fact: alerted(7, SeverityHigh, thenUnix), seq: 7}, applyNow.Add(pendingLife-time.Second))
	assert.Empty(t, b.pending)
}

func TestApply_ComparedAlertsAreBoundedPrunedAndApartFromOthers(t *testing.T) {
	b := comparedAlert(t)
	for i := range maxComparedFacts + 5 {
		b.rememberComparedAlert(pendingFact{fact: alerted(i+100, SeverityLow, thenUnix), at: applyNow}, applyNow)
	}
	assert.Len(t, b.comparedAdvisories, maxComparedFacts)
	assert.Empty(t, b.compared)
	assert.Empty(t, b.comparedReleases)

	b.rememberComparedAlert(pendingFact{fact: alerted(1, SeverityLow, thenUnix), at: applyNow.Add(pendingLife)}, applyNow.Add(pendingLife))
	assert.Len(t, b.comparedAdvisories, 1)
}

// A read that says nothing of advisories compares nothing, so nothing is
// remembered and a copy is compared as new. That is the documented limit.
func TestApply_AnAlertReadWithNoAdvisoriesIsNotRemembered(t *testing.T) {
	b := alertBoard(t, alerted(7, SeverityHigh, thenUnix))
	b, _ = apply(b, readAdvisories(6, nil), applyNow)
	b, _ = apply(b, factArrived{fact: alerted(7, SeverityHigh, thenUnix), seq: 7}, applyNow)

	assert.Len(t, b.pending, 1)
	assert.Empty(t, b.comparedAdvisories)
}

func TestComparedOnly_AdvisoriesAreShownNowhere(t *testing.T) {
	assert.True(t, comparedOnly(FactAdvisory))
}

func TestCompareAdvisory_OnlyTheMainBranchOfTheAlertsRepositoryIsCompared(t *testing.T) {
	p := pendingFact{fact: alerted(7, SeverityHigh, thenUnix)}
	main := func(forge Forge, repo string) MainBranch {
		return MainBranch{Forge: forge, FullName: repo, Advisories: known(0, "")}
	}
	otherForge := ForgeForgejo
	if p.fact.Forge == otherForge {
		otherForge = ForgeGitHub
	}

	assert.Empty(t, p.compareAdvisory([]MainBranch{main(otherForge, p.fact.Repo), main(p.fact.Forge, "o/elsewhere")}))
	assert.Len(t, p.compareAdvisory([]MainBranch{main(otherForge, p.fact.Repo), main(p.fact.Forge, p.fact.Repo)}), 1)
}
