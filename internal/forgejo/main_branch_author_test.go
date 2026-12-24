package forgejo_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The commit read already made carries the author's account (#8458). A commit
// that matched no account, or couldn't be read, has nothing to link or show.
func TestReadMainBranch_TheCommitCarriesItsAuthorsAvatarAndProfile(t *testing.T) {
	t.Parallel()

	const avatar = "https://forge.example/avatars/abc"
	with := func(author any) map[string]any {
		commit := goodCommit()
		commit["author"] = author

		return commit
	}
	for name, tc := range map[string]struct {
		commit      map[string]any
		avatar, url string
	}{
		"an account": {
			commit: with(map[string]any{"login": "ryankes", "avatar_url": avatar}),
			avatar: avatar, url: "https://forge.example/ryankes",
		},
		"an account with no picture": {
			commit: with(map[string]any{"login": "ryankes"}),
			url:    "https://forge.example/ryankes",
		},
		"no account matched":               {commit: with(nil)},
		"the run's trigger, commit unread": {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := &mainBranchServer{
				runs:   []map[string]any{actionRun(1, "main", "cafef00dcafef00d", "success", "2026-10-10T09:01:00Z", "2026-10-10T09:02:00Z")},
				commit: tc.commit,
			}
			client := s.start(t)

			row, err := client.ReadMainBranch(t.Context(), repoA)

			require.NoError(t, err)
			require.NotNil(t, row.Commit)
			assert.Equal(t, tc.avatar, row.Commit.AuthorAvatarURL)
			assert.Equal(t, tc.url, row.Commit.AuthorURL)
			assert.Equal(t, []string{
				"/api/v1/repos/alrayyes/a/actions/runs",
				"/api/v1/repos/alrayyes/a/actions/runs/1/jobs",
				"/api/v1/repos/alrayyes/a/git/commits/cafef00dcafef00d",
			}, s.everyRequest(), "no request beyond the ones already made")
		})
	}
}
