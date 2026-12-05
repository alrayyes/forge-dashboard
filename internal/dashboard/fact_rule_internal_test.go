package dashboard

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ruled is a protection rule of o/a named name, stating whether it asks for a
// branch up to date with its base, at the given time.
func ruled(name string, state UpToDateRule, at int64) Fact {
	f := fact(FactBranchRule)
	f.Rule, f.UpToDate, f.At = name, state, at

	return f
}

func ruleBoard(t *testing.T, fs ...Fact) board {
	t.Helper()
	b := factBoard()
	for _, f := range fs {
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	return b
}

// readRule is a complete read after which the pull requests of o/a based on
// base say whether their base requires them up to date.
func readRule(seq uint64, base string, required *bool) change {
	return completeRead(seq, func(r *Result) {
		r.PullRequests = append([]PullRequest(nil), r.PullRequests...)
		for i := range r.PullRequests {
			if r.PullRequests[i].Repo == "o/a" && r.PullRequests[i].Forge == ForgeGitHub && r.PullRequests[i].BaseBranch == base {
				r.PullRequests[i].BaseRequiresUpToDate = required
			}
		}
	})
}

func yes() *bool { return new(true) }
func no() *bool  { return new(false) }

func TestApply_AStatedRuleIsRememberedAndShownNowhere(t *testing.T) {
	got, eff := apply(factBoard(), factArrived{fact: ruled("main", UpToDateRequired, thenUnix), seq: 5}, applyNow)

	assert.Equal(t, factBoard().snap, got.snap)
	assert.False(t, eff.wrote)
	require.Len(t, got.pending, 1)
}

func TestApply_ARuleThatStatesNothingToCompareIsNotRemembered(t *testing.T) {
	for name, f := range map[string]Fact{
		"no state":   ruled("main", "", thenUnix),
		"no name":    ruled("", UpToDateRequired, thenUnix),
		"a pattern":  ruled("release/*", UpToDateRequired, thenUnix),
		"a class":    ruled("rel?", UpToDateRequired, thenUnix),
		"a bracket":  ruled("rel[12]", UpToDateRequired, thenUnix),
		"an escaped": ruled(`re\l`, UpToDateRequired, thenUnix),
	} {
		t.Run(name, func(t *testing.T) {
			assert.Empty(t, ruleBoard(t, f).pending)
		})
	}
}

func TestApply_ARuleIsComparedWithALaterCompleteRead(t *testing.T) {
	for name, tc := range map[string]struct {
		stated       UpToDateRule
		read         *bool
		stated2, got string
		differs      bool
		compared     bool
	}{
		"required, read required":         {UpToDateRequired, yes(), "required", "required", false, true},
		"required, read not":              {UpToDateRequired, no(), "required", "notRequired", true, true},
		"not required, read required":     {UpToDateNotRequired, yes(), "notRequired", "required", true, true},
		"not required, read not required": {UpToDateNotRequired, no(), "notRequired", "notRequired", false, true},
		"read unknown":                    {UpToDateRequired, nil, "", "", false, false},
	} {
		t.Run(name, func(t *testing.T) {
			b := ruleBoard(t, ruled("main", tc.stated, thenUnix))

			_, eff := apply(b, readRule(6, "main", tc.read), applyNow)

			if !tc.compared {
				assert.Empty(t, eff.compared)

				return
			}
			require.Len(t, eff.compared, 2, "one per pull request based on it")
			for _, c := range eff.compared {
				assert.Equal(t, ItemPullRequest, c.Row)
				assert.Equal(t, tc.stated2, c.Stated)
				assert.Equal(t, tc.got, c.Read)
				assert.Equal(t, tc.differs, c.Differs)
			}
			assert.ElementsMatch(t, []int{1, 3}, []int{eff.compared[0].Number, eff.compared[1].Number})
		})
	}
}

func TestApply_ARuleIsComparedOnce(t *testing.T) {
	got, _ := apply(ruleBoard(t, ruled("main", UpToDateRequired, thenUnix)), readRule(6, "main", yes()), applyNow)

	assert.Empty(t, got.pending)
}

func TestApply_ARuleIsOnlySetAgainstPullRequestsBasedOnIt(t *testing.T) {
	b := ruleBoard(t, ruled("main", UpToDateRequired, thenUnix))

	_, eff := apply(b, readRule(6, "release/1.0", no()), applyNow)

	assert.Empty(t, eff.compared)
}

func TestApply_EachRuleOfARepositoryIsKeptApart(t *testing.T) {
	b := ruleBoard(t, ruled("main", UpToDateRequired, thenUnix), ruled("release/1.0", UpToDateNotRequired, thenUnix))

	require.Len(t, b.pending, 2)
}

func TestApply_TheNewestStatementOfARuleIsTheOneKept(t *testing.T) {
	on, off := ruled("main", UpToDateRequired, thenUnix), ruled("main", UpToDateNotRequired, thenUnix+60)

	for name, tc := range map[string]struct {
		order []Fact
		want  string
	}{
		"later after earlier": {[]Fact{on, off}, "notRequired"},
		"earlier after later": {[]Fact{off, on}, "notRequired"},
		"a copy":              {[]Fact{on, on}, "required"},
	} {
		t.Run(name, func(t *testing.T) {
			b := ruleBoard(t, tc.order...)
			require.Len(t, b.pending, 1)

			_, eff := apply(b, readRule(6, "main", yes()), applyNow)

			require.NotEmpty(t, eff.compared)
			assert.Equal(t, tc.want, eff.compared[0].Stated)
		})
	}
}

// The same time with another state can't be put in order, so it is not compared.
func TestApply_TwoStatementsOfARuleAtTheSameTimeAreNotCompared(t *testing.T) {
	a, b := ruled("main", UpToDateRequired, thenUnix), ruled("main", UpToDateNotRequired, thenUnix)

	for name, order := range map[string][]Fact{"first then second": {a, b}, "second then first": {b, a}} {
		t.Run(name, func(t *testing.T) {
			board := ruleBoard(t, order...)
			require.Len(t, board.pending, 1)

			got, eff := apply(board, readRule(6, "main", yes()), applyNow)

			assert.Empty(t, eff.compared)
			assert.Empty(t, got.pending)
		})
	}
}

func TestApply_ARuleWaitsForARead_ThatCanAnswerForIt(t *testing.T) {
	for name, read := range map[string]change{
		"a read that began before it arrived": readRule(5, "main", yes()),
		"a read that skipped the repo": completeRead(6, func(r *Result) {
			r.Unchanged = []string{"o/a"}
		}),
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(ruleBoard(t, ruled("main", UpToDateRequired, thenUnix)), read, applyNow)

			assert.Empty(t, eff.compared)
			assert.Len(t, got.pending, 1)
		})
	}
}

func TestApply_ABurstOfRulesKeepsOtherPendingFacts(t *testing.T) {
	b := ruleBoard(t, push("feature", factSHA, ""), released("v1", thenUnix), alerted(7, SeverityHigh, thenUnix))
	for i := range maxPendingFacts + 5 {
		b, _ = apply(b, factArrived{fact: ruled(fmt.Sprintf("b%d", i), UpToDateRequired, thenUnix), seq: 5}, applyNow)
	}

	assert.Equal(t, map[FactKind]int{FactPush: 1, FactRelease: 1, FactAdvisory: 1, FactBranchRule: maxPendingFacts}, pendingByKind(b))
}

func TestApply_ABurstOfOtherFactsKeepsAPendingRule(t *testing.T) {
	b := ruleBoard(t, ruled("main", UpToDateRequired, thenUnix))
	for i := range maxPendingFacts + 5 {
		r := released("v1", thenUnix)
		r.Repo = fmt.Sprintf("o/many%d", i)
		b, _ = apply(b, factArrived{fact: r, seq: 5}, applyNow)
	}

	assert.Equal(t, 1, pendingByKind(b)[FactBranchRule])
}

// comparedRule is a board that compared the rule of main of o/a stated at thenUnix.
func comparedRule(t *testing.T) board {
	t.Helper()
	b, eff := apply(ruleBoard(t, ruled("main", UpToDateRequired, thenUnix)), readRule(6, "main", yes()), applyNow)
	require.NotEmpty(t, eff.compared)

	return b
}

func TestApply_ACopyOfAComparedRuleIsNotComparedAgain(t *testing.T) {
	b, _ := apply(comparedRule(t), factArrived{fact: ruled("main", UpToDateRequired, thenUnix), seq: 7}, applyNow)

	assert.Empty(t, b.pending)
}

func TestApply_AnOlderStatementOfAComparedRuleIsNotComparedAgain(t *testing.T) {
	b, _ := apply(comparedRule(t), factArrived{fact: ruled("main", UpToDateNotRequired, thenUnix-60), seq: 7}, applyNow)

	assert.Empty(t, b.pending)
}

func TestApply_ALaterStatementOfAComparedRuleIsCompared(t *testing.T) {
	other := ruled("main", UpToDateRequired, thenUnix)
	other.Repo = "o/b"
	elsewhere := ruled("main", UpToDateRequired, thenUnix)
	elsewhere.Forge = ForgeForgejo
	for name, f := range map[string]Fact{
		"stated later":       ruled("main", UpToDateRequired, thenUnix+60),
		"same time, other":   ruled("main", UpToDateNotRequired, thenUnix),
		"another rule":       ruled("dev", UpToDateRequired, thenUnix),
		"another repository": other,
		"another forge":      elsewhere,
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := apply(comparedRule(t), factArrived{fact: f, seq: 7}, applyNow)

			assert.Len(t, b.pending, 1)
		})
	}
}

func TestApply_ACopyOfAComparedRuleADayLaterIsComparedAsNew(t *testing.T) {
	b, _ := apply(comparedRule(t), factArrived{fact: ruled("main", UpToDateRequired, thenUnix), seq: 7}, applyNow.Add(pendingLife))
	assert.Len(t, b.pending, 1)

	b, _ = apply(comparedRule(t), factArrived{fact: ruled("main", UpToDateRequired, thenUnix), seq: 7}, applyNow.Add(pendingLife-time.Second))
	assert.Empty(t, b.pending)
}

func TestApply_ComparedRulesAreBoundedPrunedAndApartFromOthers(t *testing.T) {
	b := comparedRule(t)
	for i := range maxComparedFacts + 5 {
		b.rememberComparedRule(pendingFact{fact: ruled(fmt.Sprintf("b%d", i), UpToDateRequired, thenUnix), at: applyNow}, applyNow)
	}
	assert.Len(t, b.comparedRules, maxComparedFacts)
	assert.Empty(t, b.compared)
	assert.Empty(t, b.comparedAdvisories)

	b.rememberComparedRule(pendingFact{fact: ruled("x", UpToDateRequired, thenUnix), at: applyNow.Add(pendingLife)}, applyNow.Add(pendingLife))
	assert.Len(t, b.comparedRules, 1)
}

// A read that has no answer for the rule compares nothing, so nothing is
// remembered and a copy is compared as new. That is the documented limit.
func TestApply_ARuleReadWithNoAnswerIsNotRemembered(t *testing.T) {
	b := ruleBoard(t, ruled("main", UpToDateRequired, thenUnix))
	b, _ = apply(b, readRule(6, "main", nil), applyNow)
	b, _ = apply(b, factArrived{fact: ruled("main", UpToDateRequired, thenUnix), seq: 7}, applyNow)

	assert.Len(t, b.pending, 1)
	assert.Empty(t, b.comparedRules)
}

func TestComparedOnly_BranchRulesAreShownNowhere(t *testing.T) {
	assert.True(t, comparedOnly(FactBranchRule))
}
