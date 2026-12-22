package dashboard

import (
	"context"
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const releaseURL = "https://example.test/o/a/releases/tag/v2"

// publishedAs is a release fact that also says where the release is.
func publishedAs(tag string, at int64) Fact {
	f := released(tag, at)
	f.URL = "https://example.test/o/a/releases/tag/" + tag

	return f
}

// shownBoard is factBoard with a latest release v1 on o/a's row and three
// commits the release lacks.
func releasedRowBoard() board {
	b := factBoard()
	b.snap.MainBranches = []MainBranch{{
		Forge: ForgeGitHub, FullName: "o/a", Branch: "main", Commit: &MainBranchCommit{SHA: ShortSHA(factSHA)},
		LatestRelease: &MainBranchRelease{Tag: "v1", URL: "https://example.test/o/a/releases/tag/v1"},
		Unreleased:    &MainBranchUnreleased{Commits: 3},
	}}

	return b
}

func trustedRelease(b board, f Fact) (board, effects) {
	return apply(b, factArrived{fact: f, seq: 8, trusted: true}, applyNow)
}

func tagShown(b board) *MainBranchRelease { return b.snap.MainBranches[0].LatestRelease }

func TestApply_AProvenReleaseIsShownOnItsRow(t *testing.T) {
	before := releasedRowBoard()

	b, eff := trustedRelease(before, publishedAs("v2", thenUnix))

	assert.True(t, eff.wrote)
	assert.Equal(t, &MainBranchRelease{Tag: "v2", URL: releaseURL}, tagShown(b))
	assert.Empty(t, eff.fetch, "nothing is read for it")
	assert.Empty(t, b.rechecking, "the row is not doubtful")
	assert.Equal(t, "v1", tagShown(before).Tag, "the board it was applied to is left as it was")
	assert.Equal(t, &MainBranchUnreleased{Unknown: true}, b.snap.MainBranches[0].Unreleased,
		"a release says nothing of the commits after it")
	assert.Len(t, b.pending, 1, "it is still compared with the next complete read")
}

func TestApply_AReleaseWithNothingUnreleasedLeavesThatAnswerAlone(t *testing.T) {
	before := releasedRowBoard()
	before.snap.MainBranches[0].Unreleased = nil

	b, _ := trustedRelease(before, publishedAs("v2", thenUnix))

	assert.Nil(t, b.snap.MainBranches[0].Unreleased)
}

func TestApply_AReleaseTheRecordHasNotProvenKeepsTheRefreshPath(t *testing.T) {
	b, eff := apply(releasedRowBoard(), factArrived{fact: publishedAs("v2", thenUnix), seq: 8}, applyNow)

	assert.False(t, eff.wrote)
	assert.Equal(t, "v1", tagShown(b).Tag)
	assert.Equal(t, []Item{mainRow}, eff.fetch)
}

func TestApply_AReleaseIsNotShownWhenItMayBeWrong(t *testing.T) {
	noURL := publishedAs("v2", thenUnix)
	noURL.URL = ""
	otherForge := publishedAs("v2", thenUnix)
	otherForge.Forge = ForgeForgejo
	unlisted := publishedAs("v2", thenUnix)
	unlisted.Repo = "o/c"

	for name, f := range map[string]Fact{
		"no tag (a draft or a pre-release)": publishedAs("", thenUnix),
		"no time":                           publishedAs("v2", 0),
		"no address":                        noURL,
		"another forge":                     otherForge,
		"a repository with no row":          unlisted,
	} {
		t.Run(name, func(t *testing.T) {
			b, eff := trustedRelease(releasedRowBoard(), f)

			assert.Equal(t, "v1", tagShown(b).Tag)
			assert.Empty(t, b.shownReleases)
			assert.False(t, eff.wrote && tagShown(b).Tag != "v1")
		})
	}
}

func TestApply_AnOlderReleaseDeliveredLateDoesNotReplaceTheNewer(t *testing.T) {
	b, _ := trustedRelease(releasedRowBoard(), publishedAs("v3", thenUnix+60))

	b, eff := trustedRelease(b, publishedAs("v2", thenUnix))

	assert.Equal(t, "v3", tagShown(b).Tag)
	assert.Equal(t, []Item{mainRow}, eff.fetch, "what it says can't be told, so a read decides")
}

func TestApply_TwoReleasesAtOneTimeAreNotShown(t *testing.T) {
	b, _ := trustedRelease(releasedRowBoard(), publishedAs("v2", thenUnix))

	b, eff := trustedRelease(b, publishedAs("v3", thenUnix))

	assert.Empty(t, b.shownReleases, "neither can be put first, so neither is held against a read")
	assert.Equal(t, []Item{mainRow}, eff.fetch)
}

func TestApply_ARedeliveredShownReleaseFetchesNothing(t *testing.T) {
	b, _ := trustedRelease(releasedRowBoard(), publishedAs("v2", thenUnix))

	b, eff := trustedRelease(b, publishedAs("v2", thenUnix))

	assert.False(t, eff.wrote)
	assert.Empty(t, eff.fetch)
	assert.Equal(t, "v2", tagShown(b).Tag)
}

func TestApply_AReleaseDeletedAfterItWasPublishedIsNotShown(t *testing.T) {
	before := releasedRowBoard()
	before.snap.MainBranches[0].LatestRelease = &MainBranchRelease{Tag: "v2"}
	removed := released("v2", thenUnix)
	removed.Kind = FactReleaseRemoved
	b, _ := apply(before, factArrived{fact: removed, seq: 8, trusted: true}, applyNow)
	require.Len(t, b.pending, 1, "the removal waits for a read")

	b, eff := trustedRelease(b, publishedAs("v2", thenUnix))

	assert.Empty(t, b.shownReleases)
	assert.Equal(t, []Item{mainRow}, eff.fetch)
}

func TestApply_AReadBegunBeforeAShownReleaseDoesNotTakeItBack(t *testing.T) {
	older := readLatest(8, &MainBranchRelease{Tag: "v1"})
	for name, c := range map[string]change{
		"full": older,
		"late": lateRead{seq: 8, read: older.(fullRead).forges[0]},
		"scoped": repoRead{
			forge: ForgeGitHub, seq: 8, fullName: "o/a", branchOK: true,
			branch: &MainBranch{Forge: ForgeGitHub, FullName: "o/a", Branch: "main", LatestRelease: &MainBranchRelease{Tag: "v1"}},
		},
		"branch": branchRead{
			forge: ForgeGitHub, seq: 8, fullName: "o/a",
			branch: MainBranch{Forge: ForgeGitHub, FullName: "o/a", Branch: "main", LatestRelease: &MainBranchRelease{Tag: "v1"}},
		},
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := trustedRelease(releasedRowBoard(), publishedAs("v2", thenUnix))

			b, _ = apply(b, c, applyNow)

			assert.Equal(t, "v2", tagShown(b).Tag)
		})
	}
}

func TestApply_AReadBegunAfterAShownReleaseDecides(t *testing.T) {
	for name, c := range map[string]change{
		"full": readLatest(9, &MainBranchRelease{Tag: "v1"}),
		"branch": branchRead{
			forge: ForgeGitHub, seq: 9, fullName: "o/a",
			branch: MainBranch{Forge: ForgeGitHub, FullName: "o/a", Branch: "main", LatestRelease: &MainBranchRelease{Tag: "v1"}},
		},
	} {
		t.Run(name, func(t *testing.T) {
			b, _ := trustedRelease(releasedRowBoard(), publishedAs("v2", thenUnix))

			b, _ = apply(b, c, applyNow)

			assert.Equal(t, "v1", tagShown(b).Tag)
			assert.Empty(t, b.shownReleases, "it no longer holds anything back")
		})
	}
}

func TestApply_AShownReleaseIsHeldNoLongerThanAFactIs(t *testing.T) {
	b, _ := trustedRelease(releasedRowBoard(), publishedAs("v2", thenUnix))

	b, _ = apply(b, readLatest(8, &MainBranchRelease{Tag: "v1"}), applyNow.Add(pendingLife))

	assert.Equal(t, "v1", tagShown(b).Tag)
	assert.Empty(t, b.shownReleases)
}

// The record of 2026-12-22: GitHub's pushes differed from reads, and no
// advisory, rule or repository delivery had been compared. None is applied from
// its delivery, so each keeps the path that reads the forge.
func TestApply_KindsTheRecordHasNotProvenKeepTheRefreshPath(t *testing.T) {
	sev := fact(FactAdvisory)
	sev.Number, sev.Severity, sev.At = 3, SeverityHigh, thenUnix
	rule := fact(FactBranchRule)
	rule.Branch, rule.Rule, rule.UpToDate, rule.At = "main", "main", UpToDateRequired, thenUnix
	push := PushFact(ForgeGitHub, "o/a", "feature", "", "abc1234def")
	repo := fact(FactRepository)

	for name, f := range map[string]Fact{
		"a push whose tip a read disagreed with": push,
		"an advisory":                            sev,
		"a branch rule":                          rule,
		"a repository change":                    repo,
	} {
		t.Run(name, func(t *testing.T) {
			before := releasedRowBoard()

			b, eff := apply(before, factArrived{fact: f, seq: 8}, applyNow)

			assert.Equal(t, before.snap, b.snap, "no row is set from it")
			assert.NotEmpty(t, eff.fetch, "the forge is read instead")
		})
	}
}

func TestApply_AProvenPushSetsNoRowEither(t *testing.T) {
	before := releasedRowBoard()
	push := PushFact(ForgeGitHub, "o/a", "feature", "", "abc1234def")

	b, eff := apply(before, factArrived{fact: push, seq: 8, trusted: true, baseTrusted: true}, applyNow)

	assert.Equal(t, before.snap.PullRequests[0].HeadSHA, b.snap.PullRequests[0].HeadSHA)
	assert.NotEmpty(t, b.rechecking, "its rows are doubtful until a read")
	assert.NotEmpty(t, eff.fetch)
}

func TestProven_OnlyAKindThatNeverDifferedIsTrusted(t *testing.T) {
	for name, tc := range map[string]struct {
		forge            Forge
		kind             FactKind
		agreed, differed int
		want             bool
	}{
		"releases that always agreed":   {ForgeGitHub, FactRelease, 189, 0, true},
		"pushes that sometimes differ":  {ForgeGitHub, factPushHead, 2512, 47, false},
		"too few releases":              {ForgeGitHub, FactRelease, 19, 0, false},
		"advisories never compared":     {ForgeGitHub, FactAdvisory, 0, 0, false},
		"rules never compared":          {ForgeGitHub, FactBranchRule, 0, 0, false},
		"another forge's releases":      {ForgeForgejo, FactRelease, 0, 0, false},
		"a release that differed once":  {ForgeGitHub, FactRelease, 500, 1, false},
		"visibility never compared yet": {ForgeGitHub, FactVisibility, 0, 0, false},
	} {
		t.Run(name, func(t *testing.T) {
			l := newComparisonLog(t0, nil)
			l.use(context.Background(), map[Forge]string{ForgeGitHub: "c", ForgeForgejo: "c"})
			for range tc.agreed {
				l.add("c", comparisonKey{tc.forge, tc.kind}, "", false)
			}
			for range tc.differed {
				l.add("c", comparisonKey{tc.forge, tc.kind}, "commit", true)
			}

			require.Equal(t, tc.want, l.proven(tc.forge, tc.kind))
		})
	}
}

// A release the row shows needs no read of the repository, and one it doesn't
// show does.
func TestBoard_ShownReleaseNeedsNoFetch(t *testing.T) {
	f := publishedAs("v2", thenUnix)
	shown, _ := trustedRelease(releasedRowBoard(), f)
	unproven, _ := apply(releasedRowBoard(), factArrived{fact: f, seq: 8}, applyNow)
	change := RepoChange{Forge: ForgeGitHub, Repo: "o/a", DefaultBranch: "main"}

	assert.False(t, shown.moves(f, change), "the row has it")
	assert.True(t, unproven.moves(f, change), "the record has not proven it")
	assert.True(t, shown.moves(publishedAs("v3", thenUnix+60), change), "another release is not the one shown")
}

func TestApply_ShownReleasesAreBounded(t *testing.T) {
	b := releasedRowBoard()
	for i := range maxPendingFacts {
		b.shownReleases[repoKey{ForgeGitHub, fmt.Sprintf("x/%d", i)}] = pendingFact{at: applyNow}
	}

	b, eff := trustedRelease(b, publishedAs("v2", thenUnix))

	assert.Len(t, b.shownReleases, maxPendingFacts, "no entry is added past the bound")
	assert.Equal(t, "v1", tagShown(b).Tag)
	assert.Equal(t, []Item{mainRow}, eff.fetch)
}

func TestApply_AShownReleaseIsSweptEvenIfItsRepoIsNeverReadAgain(t *testing.T) {
	b, _ := trustedRelease(releasedRowBoard(), publishedAs("v2", thenUnix))
	require.Len(t, b.shownReleases, 1)

	// A fact for another repository is no read of this one.
	other := fact(FactPush)
	other.Repo = "o/b"
	b, _ = apply(b, factArrived{fact: other, seq: 9}, applyNow.Add(pendingLife))

	assert.Empty(t, b.shownReleases)
}
