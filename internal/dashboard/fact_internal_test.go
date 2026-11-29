package dashboard

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	factSHA      = "0123456789abcdef0123456789abcdef01234567"
	factOtherSHA = "fedcba9876543210fedcba9876543210fedcba98"
)

// factBoard holds repo o/a with #1 (feature -> main), #2 stacked on it,
// #3 from a fork's "feature" branch, #4 on release/1.0, issues #7 and #8, a
// main branch at factSHA, and repo o/b with one pull request.
func factBoard() board {
	closes := []IssueRef{{Repo: "o/a", Number: 7}}
	prs := []PullRequest{
		{Forge: ForgeGitHub, Repo: "o/a", Number: 1, BaseBranch: "main", HeadBranch: "feature", HeadSHA: factSHA, ClosesIssues: closes},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 2, BaseBranch: "feature", HeadBranch: "child", HeadSHA: factOtherSHA, RefsIssues: []IssueRef{{Repo: "o/a", Number: 8}}},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 3, BaseBranch: "main", HeadBranch: "feature", CrossRepository: true},
		{Forge: ForgeGitHub, Repo: "o/a", Number: 4, BaseBranch: "release/1.0", HeadBranch: "fix", MentionsIssues: []IssueRef{{Repo: "o/a", Number: 7}}},
		{Forge: ForgeGitHub, Repo: "o/b", Number: 5, BaseBranch: "main", HeadBranch: "feature"},
	}
	AnnotateStacks(prs)

	b := newBoard()
	b.snap.Forges = []ForgeHealth{{Forge: ForgeGitHub, Reachable: true}}
	b.snap.PullRequests = prs
	b.snap.Issues = []Issue{{Forge: ForgeGitHub, Repo: "o/a", Number: 7}, {Forge: ForgeGitHub, Repo: "o/a", Number: 8}}
	b.snap.Repos = []Repo{{Forge: ForgeGitHub, FullName: "o/a"}, {Forge: ForgeGitHub, FullName: "o/b"}}
	b.snap.MainBranches = []MainBranch{{Forge: ForgeGitHub, FullName: "o/a", Branch: "main", Commit: &MainBranchCommit{SHA: ShortSHA(factSHA)}}}

	return b
}

func fact(kind FactKind) Fact { return Fact{Kind: kind, Forge: ForgeGitHub, Repo: "o/a"} }

func pr(number int) Item    { return Item{Kind: ItemPullRequest, Repo: "o/a", Number: number} }
func issue(number int) Item { return Item{Kind: ItemIssueRow, Repo: "o/a", Number: number} }

var (
	mainRow = Item{Kind: ItemMainBranch, Repo: "o/a"}
	repoRow = Item{Kind: ItemRepository, Repo: "o/a"}
)

func TestApply_FactReachesTheRowsItsKeysName(t *testing.T) {
	with := func(f Fact, number int, branch, commit string) Fact {
		f.Number, f.Branch, f.Commit = number, branch, commit

		return f
	}
	for name, tc := range map[string]struct {
		fact Fact
		want []Item
	}{
		"check of a head and the branch tip": {with(fact(FactCheck), 0, "", factSHA), []Item{pr(1), mainRow}},
		"check of a head only":               {with(fact(FactCheck), 0, "", factOtherSHA), []Item{pr(2)}},
		"push to the default branch":         {with(fact(FactPush), 0, "main", ""), []Item{pr(1), pr(3), mainRow}},
		"push to a head branch skips forks":  {with(fact(FactPush), 0, "feature", ""), []Item{pr(1), pr(2)}},
		"pull request changed":               {with(fact(FactPullRequestChanged), 1, "", ""), []Item{pr(1), pr(2), issue(7)}},
		"stacked pull request changed":       {with(fact(FactPullRequestChanged), 2, "", ""), []Item{pr(2), pr(1), issue(8)}},
		"pull request merged":                {with(fact(FactPullRequestMerged), 1, "", ""), []Item{pr(2), issue(7), pr(3), mainRow}},
		"review or thread":                   {with(fact(FactReview), 1, "", ""), []Item{pr(1)}},
		"comment on a pull request":          {with(fact(FactComment), 1, "", ""), []Item{pr(1)}},
		"comment on an issue":                {with(fact(FactComment), 7, "", ""), []Item{issue(7)}},
		"issue changed":                      {with(fact(FactIssueChanged), 7, "", ""), []Item{issue(7), pr(1), pr(4)}},
		"release":                            {fact(FactRelease), []Item{mainRow}},
		"advisory alert":                     {fact(FactAdvisory), []Item{mainRow}},
		"branch rule by pattern":             {with(fact(FactBranchRule), 0, "release/*", ""), []Item{pr(4)}},
		"repository":                         {fact(FactRepository), []Item{pr(1), pr(2), pr(3), pr(4), issue(7), issue(8), mainRow, repoRow}},
		"unknown pull request":               {with(fact(FactReview), 99, "", ""), []Item{pr(99)}},
		"unknown issue":                      {with(fact(FactIssueChanged), 99, "", ""), []Item{issue(99)}},
		"comment on an unknown number":       {with(fact(FactComment), 99, "", ""), []Item{{Kind: ItemUnknown, Repo: "o/a", Number: 99}}},
		"push to a branch nothing is on":     {with(fact(FactPush), 0, "elsewhere", ""), []Item{repoRow}},
		"another forge's repo of this name":  {Fact{Kind: FactRelease, Forge: ForgeForgejo, Repo: "o/a"}, []Item{repoRow}},
	} {
		t.Run(name, func(t *testing.T) {
			before := factBoard()
			got, eff := apply(before, factArrived{fact: tc.fact}, applyNow)

			assert.ElementsMatch(t, tc.want, eff.fetch)
			if tc.fact.Kind != FactPullRequestMerged {
				assert.Equal(t, before.snap, got.snap, "a fact carries no value, so none is set or created")
				assert.False(t, eff.wrote)
			}
		})
	}
}

func TestApply_RemovingFacts(t *testing.T) {
	for _, kind := range []FactKind{FactPullRequestMerged, FactPullRequestClosed} {
		f := fact(kind)
		f.Number = 1
		got, eff := apply(factBoard(), factArrived{fact: f}, applyNow)

		assert.True(t, eff.wrote)
		assert.NotContains(t, numbers(got.snap.PullRequests), 1)
		assert.Contains(t, got.settled, settledKey(ForgeGitHub, "o/a", 1))

		f.Kind = FactPullRequestReopened
		got, eff = apply(got, factArrived{fact: f}, applyNow)

		assert.Empty(t, got.settled)
		assert.Equal(t, []Item{pr(1)}, eff.fetch)
	}
}

func TestFact_SurvivesSerialising(t *testing.T) {
	f := Fact{Kind: FactCheck, Forge: ForgeGitHub, Repo: "o/a", Number: 3, Branch: "main", Commit: factSHA}

	raw, err := json.Marshal(f)
	require.NoError(t, err)
	var back Fact
	require.NoError(t, json.Unmarshal(raw, &back))

	assert.Equal(t, f, back)
	wantBoard, wantEff := apply(factBoard(), factArrived{fact: f}, applyNow)
	gotBoard, gotEff := apply(factBoard(), factArrived{fact: back}, applyNow)
	assert.Equal(t, wantBoard, gotBoard)
	assert.Equal(t, wantEff, gotEff)
}

func heldCheck(repo string) Fact {
	return Fact{Kind: FactCheck, Forge: ForgeGitHub, Repo: repo, Commit: "abcdef0123456789"}
}

// holding is a board that took a check for an unknown commit after read 5 began.
func holding(t *testing.T) board {
	t.Helper()
	b, eff := apply(factBoard(), factArrived{fact: heldCheck("o/a"), seq: 5}, applyNow)
	require.Len(t, b.held, 1)
	require.Empty(t, eff.fetch)

	return b
}

func completeRead(seq uint64, edit func(*Result)) fullRead {
	b := factBoard()
	res := Result{
		Health:       ForgeHealth{Forge: ForgeGitHub, Reachable: true},
		PullRequests: b.snap.PullRequests,
		Repos:        b.snap.Repos,
		MainBranches: b.snap.MainBranches,
	}
	if edit != nil {
		edit(&res)
	}

	return fullRead{seq: seq, forges: []forgeRead{{forge: ForgeGitHub, result: res, asked: true}}}
}

func TestApply_HeldFacts(t *testing.T) {
	for name, tc := range map[string]struct {
		read  change
		after time.Duration
		kept  bool
	}{
		"a later complete read that doesn't name the commit": {read: completeRead(6, nil)},
		"a read that began before it arrived":                {read: completeRead(5, nil), kept: true},
		"a later read that names the commit": {read: completeRead(6, func(r *Result) {
			r.PullRequests = []PullRequest{{Forge: ForgeGitHub, Repo: "o/a", Number: 9, HeadSHA: "abcdef0123456789"}}
		}), kept: true},
		"a read that failed on the repo": {read: completeRead(6, func(r *Result) {
			r.FailedRepos = []FailedRepo{{FullName: "o/a", PullRequests: true}}
		}), kept: true},
		"a read that failed on the main branch": {read: completeRead(6, func(r *Result) {
			r.FailedRepos = []FailedRepo{{FullName: "o/a", MainBranch: true}}
		}), kept: true},
		"a read that skipped the repo":     {read: completeRead(6, func(r *Result) { r.Unchanged = []string{"o/a"} }), kept: true},
		"a failed read":                    {read: completeRead(6, func(r *Result) { r.Health.Reachable = false }), kept: true},
		"a scoped read":                    {read: repoRead{forge: ForgeGitHub, seq: 6, fullName: "o/a", branchOK: true}},
		"a scoped read of another repo":    {read: repoRead{forge: ForgeGitHub, seq: 6, fullName: "o/b", branchOK: true}, kept: true},
		"a scoped read without the branch": {read: repoRead{forge: ForgeGitHub, seq: 6, fullName: "o/a"}, kept: true},
		"a poll":                           {read: pollRead{forge: ForgeGitHub, seq: 6}, kept: true},
		"a day":                            {read: pollRead{forge: ForgeGitHub, seq: 6}, after: 24 * time.Hour},
		"the repo untracked": {read: completeRead(4, func(r *Result) {
			r.Repos = []Repo{{Forge: ForgeGitHub, FullName: "o/b"}}
		})},
		"the forge gone": {read: fullRead{seq: 4}},
	} {
		t.Run(name, func(t *testing.T) {
			got, _ := apply(holding(t), tc.read, applyNow.Add(tc.after))

			assert.Equal(t, tc.kept, len(got.held) == 1)
		})
	}
}

func TestApply_AFactReplayedIsHeldOnce(t *testing.T) {
	got, _ := apply(holding(t), factArrived{fact: heldCheck("o/a"), seq: 8}, applyNow.Add(time.Hour))

	require.Len(t, got.held, 1)
	assert.Equal(t, uint64(8), got.held[0].seq)
}
