package dashboard

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

// An older read of the forge still to answer may list the repository from when
// it was there, so a newer one past the settle window doesn't end the hold.
func TestApply_ADeletedRepositoryStaysHeldWhileAnOlderReadIsOpen(t *testing.T) {
	t.Parallel()

	held, _ := apply(newBoard(), repoDeleted{key: repoKey{ForgeGitHub, "demo-lab/portal"}, seq: 5}, applyNow)
	read := repoRead{
		forge:        ForgeGitHub,
		seq:          6,
		fullName:     "demo-lab/portal",
		pullRequests: []PullRequest{{Forge: ForgeGitHub, Repo: "demo-lab/portal", Number: 1}},
		branchOK:     true,
	}
	past := applyNow.Add(held.settleWindow + 1)

	for name, tc := range map[string]struct {
		open map[Forge]uint64
		rows int
	}{
		"begun before the deletion": {open: map[Forge]uint64{ForgeGitHub: 3}, rows: 0},
		"none left":                 {rows: 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			after, _ := apply(held, read.whileOpen(tc.open), past)

			assert.Len(t, after.snap.PullRequests, tc.rows)
		})
	}
}
