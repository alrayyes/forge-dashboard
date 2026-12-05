package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func released(tag string, at int64) Fact {
	f := fact(FactRelease)
	f.Tag, f.At = tag, at

	return f
}

func releasedBoard(t *testing.T, fs ...Fact) board {
	t.Helper()
	b := factBoard()
	for _, f := range fs {
		b, _ = apply(b, factArrived{fact: f, seq: 5}, applyNow)
	}

	return b
}

func readLatest(release *MainBranchRelease) change {
	return completeRead(6, func(r *Result) {
		for i := range r.MainBranches {
			if r.MainBranches[i].FullName == "o/a" {
				r.MainBranches[i].LatestRelease = release
			}
		}
	})
}

func TestApply_AReleaseIsNeverShown(t *testing.T) {
	got, eff := apply(factBoard(), factArrived{fact: released("v2", thenUnix), seq: 5}, applyNow)

	assert.Equal(t, factBoard().snap, got.snap)
	assert.False(t, eff.wrote)
	assert.Equal(t, []Item{mainRow}, eff.fetch)
}

func TestApply_AReleaseIsComparedWithALaterCompleteRead(t *testing.T) {
	for name, tc := range map[string]struct {
		read *MainBranchRelease
		want []Comparison
	}{
		"read as the latest": {
			&MainBranchRelease{Tag: "v2"},
			[]Comparison{{Fact: released("v2", thenUnix), Row: ItemMainBranch, Stated: "v2", Read: "v2"}},
		},
		"read as another": {
			&MainBranchRelease{Tag: "v1"},
			[]Comparison{{Fact: released("v2", thenUnix), Row: ItemMainBranch, Stated: "v2", Read: "v1", Differs: true}},
		},
		"read with none, which may be a read that makes no request for it": {nil, nil},
	} {
		t.Run(name, func(t *testing.T) {
			got, eff := apply(releasedBoard(t, released("v2", thenUnix)), readLatest(tc.read), applyNow)

			assert.Equal(t, tc.want, eff.compared)
			assert.Empty(t, got.pending, "a fact is compared once")
		})
	}
}

func TestApply_AReleaseThatStatesNoTagIsNotRemembered(t *testing.T) {
	assert.Empty(t, releasedBoard(t, released("", 0)).pending)
}

func TestApply_TheNewestReleaseIsTheOneCompared(t *testing.T) {
	older, newer := released("v1", thenUnix), released("v2", thenUnix+60)

	for name, order := range map[string][]Fact{"in order": {older, newer}, "reversed": {newer, older}, "repeated": {newer, older, newer}} {
		t.Run(name, func(t *testing.T) {
			_, eff := apply(releasedBoard(t, order...), readLatest(&MainBranchRelease{Tag: "v2"}), applyNow)

			require.Len(t, eff.compared, 1)
			assert.False(t, eff.compared[0].Differs)
		})
	}
}
