package settings_test

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sync"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// settingsRow is every column of the saved row as stored, by name.
func settingsRow(t *testing.T, db *sql.DB) map[string]string {
	t.Helper()

	rows, err := db.QueryContext(t.Context(), `SELECT * FROM settings`)
	require.NoError(t, err)
	defer func() { _ = rows.Close() }()

	names, err := rows.Columns()
	require.NoError(t, err)
	require.True(t, rows.Next(), "no settings row")

	values := make([]any, len(names))
	into := make([]any, len(names))
	for i := range values {
		into[i] = &values[i]
	}
	require.NoError(t, rows.Scan(into...))
	require.NoError(t, rows.Err())

	row := make(map[string]string, len(names))
	for i, name := range names {
		row[name] = fmt.Sprint(values[i])
	}

	return row
}

func TestStore_ASaveOfOneSettingLeavesEveryOtherColumnAsStored(t *testing.T) {
	t.Parallel()

	saves := map[string]struct {
		owns string
		save func(context.Context, *settings.Store) error
	}{
		"the theme": {"theme", func(ctx context.Context, s *settings.Store) error {
			return s.SetTheme(ctx, "dark")
		}},
		"the timezone": {"timezone", func(ctx context.Context, s *settings.Store) error {
			return s.SetTimezone(ctx, "Europe/Amsterdam")
		}},
		"a Forgejo sign-in on the saved instance": {"forgejo_username", func(ctx context.Context, s *settings.Store) error {
			return s.SaveForgejoLink(ctx, settings.ForgejoLink{
				Instance: "https://git.example.com", Account: "carol", Token: sampleToken(),
			})
		}},
	}
	for name, tc := range saves {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			// Both installation rows are suspended, so a read answers no
			// installation while the saved column still names one.
			store, db := bothForgesSaved(t)
			require.NoError(t, store.SetInstallationSuspended(t.Context(), 1, true))
			before := settingsRow(t, db)

			require.NoError(t, tc.save(t.Context(), store))

			after := settingsRow(t, db)
			assert.NotEqual(t, before[tc.owns], after[tc.owns], "the saved setting")
			for _, column := range []string{tc.owns, "updated_at"} {
				delete(before, column)
				delete(after, column)
			}
			assert.Equal(t, before, after)
		})
	}
}

func TestStore_ASaveOfOneSettingMakesTheRowWhenThereIsNone(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)

	require.NoError(t, store.SetTheme(t.Context(), "dark"))
	require.NoError(t, store.SetTimezone(t.Context(), "Europe/Amsterdam"))

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, "dark", got.Theme)
	assert.Equal(t, "Europe/Amsterdam", got.Timezone)
}

func TestStore_SaveForgejoLink_KeepsAPastedTokenOnlyForItsOwnInstance(t *testing.T) {
	t.Parallel()

	for instance, want := range map[string]string{
		"https://git.example.com":   "fj-pasted",
		"https://git.example.com/":  "fj-pasted",
		"https://other.example.com": "",
	} {
		t.Run(instance, func(t *testing.T) {
			t.Parallel()
			store, _ := bothForgesSaved(t)

			require.NoError(t, store.SaveForgejoLink(t.Context(),
				settings.ForgejoLink{Instance: instance, Account: "alice", Token: sampleToken()}))

			got, err := store.Get(t.Context())
			require.NoError(t, err)
			assert.Equal(t, want, got.ForgejoToken)
		})
	}
}

// Each update adds to what the one before it saved, so a lost write shows. The
// store starts with no row, where the first write matches nothing.
func TestStore_Update_ConcurrentUpdatesLoseNothing(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)

	const updates = 20
	errs := make([]error, updates)
	var wg sync.WaitGroup
	for i := range updates {
		wg.Go(func() {
			_, errs[i] = store.Update(t.Context(), func(saved settings.Credentials, _ bool) (settings.Credentials, settings.InstallationChange, error) {
				saved.RenovateRebaseLabel += "x"

				return saved, settings.InstallationChange{}, nil
			})
		})
	}
	wg.Wait()
	require.NoError(t, errors.Join(errs...))

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Len(t, got.RenovateRebaseLabel, updates)
}

func TestStore_Update_ARefusedChangeSavesNothing(t *testing.T) {
	t.Parallel()
	store, db := bothForgesSaved(t)
	before := settingsRow(t, db)
	refused := errors.New("refused")

	_, err := store.Update(t.Context(), func(saved settings.Credentials, linked bool) (settings.Credentials, settings.InstallationChange, error) {
		assert.True(t, linked)
		saved.GitHubUsername = "someone-else"

		return saved, settings.InstallationChange{}, refused
	})

	require.ErrorIs(t, err, refused)
	assert.Equal(t, before, settingsRow(t, db))
}

// A rollback and upgrade can leave the ID in the old column with no row for it.
// Adding another installation must not lose it.
func TestStore_Update_AddingAnInstallation_KeepsOneSavedOnlyInTheOldColumn(t *testing.T) {
	t.Parallel()
	store, db := newTokenStore(t)
	require.NoError(t, store.Set(t.Context(), settings.Credentials{GitHubAppInstallationID: 9}))
	_, err := db.ExecContext(t.Context(), `DELETE FROM github_app_installations`)
	require.NoError(t, err)

	got, err := store.Update(t.Context(), func(saved settings.Credentials, _ bool) (settings.Credentials, settings.InstallationChange, error) {
		return saved, settings.InstallationChange{Next: 42}, nil
	})

	require.NoError(t, err)
	assert.Equal(t, []int64{42, 9}, got.GitHubAppInstallationIDs)
}
