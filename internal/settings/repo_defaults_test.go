package settings_test

import (
	"slices"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The two controls, so every rule is proved for both.
var automationControls = []struct {
	name    string
	which   dashboard.AutomationSetting
	table   string
	enable  func(*testing.T, *settings.Store, string)
	disable func(*testing.T, *settings.Store, string)
	read    func(*testing.T, *settings.Store) dashboard.RepoSetting
}{
	{
		name: "auto-update", which: dashboard.AutomationAutoUpdate, table: "auto_update_branch_repos",
		enable: func(t *testing.T, s *settings.Store, repo string) {
			t.Helper()
			require.NoError(t, s.EnableAutoUpdateBranch(t.Context(), "github", repo))
		},
		disable: func(t *testing.T, s *settings.Store, repo string) {
			t.Helper()
			require.NoError(t, s.DisableAutoUpdateBranch(t.Context(), "github", repo))
		},
		read: func(t *testing.T, s *settings.Store) dashboard.RepoSetting {
			t.Helper()
			got, err := s.AutoUpdateBranchSetting(t.Context())
			require.NoError(t, err)

			return got
		},
	},
	{
		name: "rebase bots", which: dashboard.AutomationRebaseBots, table: "rebase_bots_repos",
		enable: func(t *testing.T, s *settings.Store, repo string) {
			t.Helper()
			require.NoError(t, s.EnableRebaseBots(t.Context(), "github", repo))
		},
		disable: func(t *testing.T, s *settings.Store, repo string) {
			t.Helper()
			require.NoError(t, s.DisableRebaseBots(t.Context(), "github", repo))
		},
		read: func(t *testing.T, s *settings.Store) dashboard.RepoSetting {
			t.Helper()
			got, err := s.RebaseBotsSetting(t.Context())
			require.NoError(t, err)

			return got
		},
	},
}

func TestStore_RepoDefaults_OwnChoices(t *testing.T) {
	t.Parallel()

	const key, repo = "github/o/r", "o/r"

	for _, c := range automationControls {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			store := newTestStore(t)
			setDefault := func(on bool) { require.NoError(t, store.SetRepoDefault(t.Context(), c.which, on)) }

			assert.False(t, c.read(t, store).Default, "a fresh install starts off")

			// A follower follows.
			setDefault(true)
			assert.True(t, c.read(t, store).Enabled(key))

			// A value that differs is the repo's own, and a later default that
			// happens to match does not take it away.
			c.disable(t, store, repo)
			assert.True(t, c.read(t, store).HasOwn(key))
			setDefault(false)
			setDefault(true)
			assert.False(t, c.read(t, store).Enabled(key))

			// A value that matches clears it: "use the default".
			c.enable(t, store, repo)
			assert.False(t, c.read(t, store).HasOwn(key))
			setDefault(false)
			assert.False(t, c.read(t, store).Enabled(key))

			c.enable(t, store, repo)
			setDefault(true)
			setDefault(false)
			assert.True(t, c.read(t, store).Enabled(key))
		})
	}
}

func TestStore_RepoDefaults_IgnoredAndLockedRepos(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.SetRepoDefault(t.Context(), dashboard.AutomationRebaseBots, true))
	require.NoError(t, store.IgnoreRepo(t.Context(), "github", "o/ignored", true, false))
	require.NoError(t, store.IgnoreRepo(t.Context(), "github", "o/issues-only", false, true))

	read := func() dashboard.RepoSetting {
		got, err := store.RebaseBotsSetting(t.Context())
		require.NoError(t, err)

		return got
	}

	assert.False(t, read().Enabled("github/o/ignored"), "the default never turns an ignored repo on")
	assert.True(t, read().Enabled("github/o/issues-only"))

	// An explicit choice on an ignored or a locked repo is kept, though it
	// matches the default.
	require.NoError(t, store.EnableRebaseBots(t.Context(), "github", "o/ignored"))
	require.NoError(t, store.EnableLockedRebaseBots(t.Context(), "github", "o/locked"))
	assert.True(t, read().Enabled("github/o/ignored"))
	assert.True(t, read().HasOwn("github/o/locked"))
}

func TestStore_RepoDefaults_MovedInstanceForgetsChoicesAndKeepsDefaults(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.Set(t.Context(), settings.Credentials{ForgejoURL: "https://one.example"}))
	require.NoError(t, store.SetRepoDefault(t.Context(), dashboard.AutomationAutoUpdate, true))
	require.NoError(t, store.DisableAutoUpdateBranch(t.Context(), "forgejo", "o/r"))

	_, stored, err := store.ForgejoChoices(t.Context())
	require.NoError(t, err)
	assert.True(t, stored, "an own choice of off is a choice the move deletes")

	require.NoError(t, store.Set(t.Context(), settings.Credentials{ForgejoURL: "https://two.example"}))

	got, err := store.AutoUpdateBranchSetting(t.Context())
	require.NoError(t, err)
	assert.True(t, got.Default)
	assert.False(t, got.HasOwn("forgejo/o/r"))
}

// upgradedStore is a store on a database written by the release before the
// defaults: the two tables of repos that are on, holding rows.
func upgradedStore(t *testing.T, table string, on ...string) *settings.Store {
	t.Helper()

	db := openMigratedDB(t)
	// Back to the previous release's schema.
	for _, name := range []string{"automation_defaults", "auto_update_branch_off_repos", "rebase_bots_off_repos"} {
		_, err := db.ExecContext(t.Context(), "DROP TABLE "+name)
		require.NoError(t, err)
	}
	for _, repo := range on {
		_, err := db.ExecContext(t.Context(), "INSERT INTO "+table+" VALUES ('github', ?)", repo) //nolint:gosec // G202: a table name the test passes
		require.NoError(t, err)
	}
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))
	require.NoError(t, store.Init(t.Context()), "a restart before the defaults are settled")

	return store
}

func readOf(keys ...string) dashboard.SettledRead {
	return dashboard.SettledRead{Tracked: keys, Forges: []dashboard.Forge{dashboard.ForgeGitHub}}
}

func TestStore_SettleRepoDefaults_NoTrackedRepoChanges(t *testing.T) {
	t.Parallel()

	tracked := []string{"github/o/a", "github/o/b", "github/o/c"}
	tests := []struct {
		name    string
		on      []string
		want    bool
		wantOwn []string
	}{
		{"most are on", []string{"o/a", "o/b"}, true, []string{"github/o/c"}},
		{"most are off", []string{"o/a"}, false, []string{"github/o/a"}},
		{"all are on", []string{"o/a", "o/b", "o/c"}, true, nil},
	}
	for _, c := range automationControls {
		for _, tt := range tests {
			t.Run(c.name+", "+tt.name, func(t *testing.T) {
				t.Parallel()
				store := upgradedStore(t, c.table, tt.on...)
				before := c.read(t, store)
				assert.False(t, before.Default)

				require.NoError(t, store.SettleRepoDefaults(t.Context(), readOf(tracked...)))

				after := c.read(t, store)
				assert.Equal(t, tt.want, after.Default)
				for _, key := range tracked {
					assert.Equal(t, before.Enabled(key), after.Enabled(key), key)
					assert.Equal(t, slices.Contains(tt.wantOwn, key), after.HasOwn(key), key)
				}
			})
		}
	}
}

func TestStore_SettleRepoDefaults_ATieIsOff(t *testing.T) {
	t.Parallel()
	store := upgradedStore(t, "rebase_bots_repos", "o/a")

	require.NoError(t, store.SettleRepoDefaults(t.Context(), readOf("github/o/a", "github/o/b")))

	got, err := store.RebaseBotsSetting(t.Context())
	require.NoError(t, err)
	assert.False(t, got.Default)
	assert.True(t, got.Enabled("github/o/a"))
}

func TestStore_SettleRepoDefaults_HappensOnce(t *testing.T) {
	t.Parallel()
	store := upgradedStore(t, "rebase_bots_repos", "o/a")
	require.NoError(t, store.SettleRepoDefaults(t.Context(), readOf("github/o/a")))
	require.NoError(t, store.SettleRepoDefaults(t.Context(), readOf("github/o/b", "github/o/c")))

	got, err := store.RebaseBotsSetting(t.Context())
	require.NoError(t, err)
	assert.True(t, got.Default)
}

func TestStore_SettleRepoDefaults_WaitsForTheSavedForgejo(t *testing.T) {
	t.Parallel()
	store := upgradedStore(t, "rebase_bots_repos", "o/a")
	require.NoError(t, store.Set(t.Context(), settings.Credentials{ForgejoURL: "https://forge.example"}))

	require.NoError(t, store.SettleRepoDefaults(t.Context(), readOf("github/o/a")))

	got, err := store.RebaseBotsSetting(t.Context())
	require.NoError(t, err)
	assert.False(t, got.Default, "Forgejo's repos have not been read")
}

func TestStore_SettleRepoDefaults_LeavesADefaultTheUserSet(t *testing.T) {
	t.Parallel()
	store := upgradedStore(t, "rebase_bots_repos", "o/a")
	require.NoError(t, store.SetRepoDefault(t.Context(), dashboard.AutomationRebaseBots, false))

	require.NoError(t, store.SettleRepoDefaults(t.Context(), readOf("github/o/a")))

	got, err := store.RebaseBotsSetting(t.Context())
	require.NoError(t, err)
	assert.False(t, got.Default)
	assert.True(t, got.Enabled("github/o/a"))
}

// A repo on a forge where Rebase bots is locked keeps what it had, so lifting
// the lock changes nothing.
func TestStore_SettleRepoDefaults_LockedForge(t *testing.T) {
	t.Parallel()
	store := upgradedStore(t, "rebase_bots_repos", "o/a", "o/b")
	read := readOf("github/o/a", "github/o/b", "github/o/c")
	read.Locked = map[dashboard.Forge]bool{dashboard.ForgeGitHub: true}

	require.NoError(t, store.SettleRepoDefaults(t.Context(), read))

	got, err := store.RebaseBotsSetting(t.Context())
	require.NoError(t, err)
	assert.True(t, got.Default)
	assert.True(t, got.HasOwn("github/o/a"))
	assert.True(t, got.HasOwn("github/o/c"))
	assert.False(t, got.Enabled("github/o/c"), "it stays off once the lock lifts")
}

// An ignored repo that was off stays off when it is un-ignored.
func TestStore_SettleRepoDefaults_UnignoredRepoStaysOff(t *testing.T) {
	t.Parallel()

	for _, c := range automationControls {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			store := upgradedStore(t, c.table, "o/a", "o/b")
			require.NoError(t, store.IgnoreRepo(t.Context(), "github", "o/c", true, false))

			require.NoError(t, store.SettleRepoDefaults(t.Context(), readOf("github/o/a", "github/o/b", "github/o/c")))
			require.NoError(t, store.UnignoreRepo(t.Context(), "github", "o/c"))

			got := c.read(t, store)
			assert.True(t, got.Default)
			assert.False(t, got.Enabled("github/o/c"))
		})
	}
}
