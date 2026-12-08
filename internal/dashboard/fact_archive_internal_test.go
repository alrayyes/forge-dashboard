package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// notedArchive is factBoard after the facts fs arrived.
func notedArchive(fs ...Fact) board {
	b := factBoard()
	for _, f := range fs {
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	return b
}

// withoutA is a read in which the forge no longer lists o/a.
func withoutA(seq uint64) fullRead {
	return completeRead(seq, func(r *Result) {
		r.Repos = []Repo{{Forge: ForgeGitHub, FullName: "o/b"}}
		r.PullRequests, r.MainBranches = nil, nil
	})
}

func TestApply_AnArchiveIsComparedWithWhetherALaterReadListsTheRepository(t *testing.T) {
	for name, tc := range map[string]struct {
		read    fullRead
		listed  string
		differs bool
	}{
		"gone":                            {withoutA(6), "unlisted", false},
		"still listed":                    {completeRead(6, nil), "listed", true},
		"listed but skipped as unchanged": {completeRead(6, func(r *Result) { r.Unchanged = []string{"o/a"} }), "listed", true},
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(notedArchive(fact(FactArchived)), tc.read, applyNow)

			assert.Equal(t, []Comparison{{Fact: fact(FactArchived), Row: ItemRepository, Stated: "unlisted", Read: tc.listed, Differs: tc.differs}}, eff.compared)
			assert.Empty(t, got.pending)
		})
	}
}

func TestApply_AnArchiveChangesNoRow(t *testing.T) {
	got, eff := apply(factBoard(), factArrived{fact: fact(FactArchived), seq: 5, trusted: true}, applyNow)

	assert.False(t, eff.wrote)
	assert.Equal(t, factBoard().snap.Repos, got.snap.Repos)
}

// Any read would agree that a repository the board never listed is gone, which
// proves nothing, and covers a redelivery after the repository left.
func TestApply_AnArchiveOfARepositoryNotListedIsNotRemembered(t *testing.T) {
	f := fact(FactArchived)
	f.Repo = "o/unknown"

	assert.Empty(t, notedArchive(f).pending)
}

func TestApply_AnUnarchiveForgetsTheArchive(t *testing.T) {
	assert.Empty(t, notedArchive(fact(FactArchived), fact(FactUnarchived)).pending)
}

func TestApply_AnArchiveWaitsForAReadThatCanAnswer(t *testing.T) {
	partial := withoutA(6)
	partial.forges[0].result.Health.FailedInstallations = []FailedInstallation{{}}

	for name, c := range map[string]change{
		"begun before it":                withoutA(5),
		"scoped":                         repoRead{forge: ForgeGitHub, seq: 6, fullName: "o/a", branchOK: true},
		"an installation did not answer": partial,
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(notedArchive(fact(FactArchived)), c, applyNow)

			assert.Empty(t, eff.compared)
			require.Len(t, got.pending, 1)
		})
	}
}

func TestComparedOnly_ArchivesAreReportedForComparison(t *testing.T) {
	assert.True(t, comparedOnly(FactArchived))
	assert.True(t, comparedOnly(FactUnarchived))
}
