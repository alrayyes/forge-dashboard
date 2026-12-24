package settings_test

import (
	"context"
	"database/sql"
	"errors"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	gh  = "github"
	fj  = "forgejo"
	ghI = "https://github.example"
	fjI = "https://git.example"
)

func withPasskey(store *settings.Store, registered bool, err error) {
	store.SetPasskeys(func(context.Context, *sql.Tx) (bool, error) { return registered, err })
}

// onlyGitHub is a board whose one way in is the GitHub account.
func onlyGitHub(t *testing.T) (*settings.Store, *sql.DB) {
	t.Helper()
	store, db := newTokenStore(t)
	withPasskey(store, false, nil)
	require.NoError(t, store.SaveOAuthAccount(t.Context(), gh, ghI, 4242, "", sampleToken()))
	require.NoError(t, store.SetSignIn(t.Context(), gh, true))

	return store, db
}

func addForgejo(t *testing.T, store *settings.Store) {
	t.Helper()
	require.NoError(t, store.SaveOAuthAccount(t.Context(), fj, fjI, 7, "", sampleToken()))
	require.NoError(t, store.SetSignIn(t.Context(), fj, true))
}

func allowed(t *testing.T, store *settings.Store, forge string) bool {
	t.Helper()
	on, err := store.SignInEnabled(t.Context(), forge)
	require.NoError(t, err)

	return on
}

// waysOut are the changes to the settings that end the GitHub sign-in.
var waysOut = map[string]func(context.Context, *settings.Store) error{
	"turn sign-in off": func(ctx context.Context, s *settings.Store) error { return s.SetSignIn(ctx, gh, false) },
	"disconnect":       func(ctx context.Context, s *settings.Store) error { return s.DisconnectForge(ctx, gh) },
	"disconnect from a forge session": func(ctx context.Context, s *settings.Store) error {
		return s.DisconnectForgeWithoutPasskey(ctx, gh)
	},
	"link another account": func(ctx context.Context, s *settings.Store) error {
		return s.SaveOAuthAccount(ctx, gh, ghI, 1, "", sampleToken())
	},
	"replace the app": func(ctx context.Context, s *settings.Store) error { return s.ForgetGitHubAppGrants(ctx, 2) },
	"remove the app":  func(ctx context.Context, s *settings.Store) error { return s.DeleteGitHubAppAndGrants(ctx, 0) },
}

func TestStore_EndingTheOnlyWayIn_IsRefusedAndChangesNothing(t *testing.T) {
	t.Parallel()

	for name, change := range waysOut {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			store, _ := onlyGitHub(t)

			require.ErrorIs(t, change(t.Context(), store), settings.ErrLastWayIn)

			assert.True(t, allowed(t, store, gh))
			_, id, err := store.LinkedAccount(t.Context(), gh)
			require.NoError(t, err)
			assert.Equal(t, int64(4242), id)
		})
	}
}

func TestStore_EndingAForgeSignIn_WithAnotherForgeAllowed_Succeeds(t *testing.T) {
	t.Parallel()

	for name, change := range waysOut {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			store, _ := onlyGitHub(t)
			addForgejo(t, store)

			require.NoError(t, change(t.Context(), store))

			assert.False(t, allowed(t, store, gh))
		})
	}
}

func TestStore_EndingAForgeSignIn_WithAPasskey(t *testing.T) {
	t.Parallel()

	for name, change := range waysOut {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			store, _ := onlyGitHub(t)
			withPasskey(store, true, nil)

			err := change(t.Context(), store)

			if name == "disconnect from a forge session" {
				require.ErrorIs(t, err, settings.ErrPasskeyRequired)
				assert.True(t, allowed(t, store, gh))

				return
			}
			require.NoError(t, err)
			assert.False(t, allowed(t, store, gh))
		})
	}
}

func TestStore_EndingAForgeSignIn_WhenTheWaysAreUnreadable_IsRefused(t *testing.T) {
	t.Parallel()

	unreadable := map[string]func(*testing.T, *settings.Store, *sql.DB){
		"passkeys": func(_ *testing.T, s *settings.Store, _ *sql.DB) { withPasskey(s, false, errors.New("boom")) },
		"the other forge": func(t *testing.T, s *settings.Store, db *sql.DB) {
			t.Helper()
			addForgejo(t, s)
			_, err := db.ExecContext(t.Context(), `UPDATE oauth_tokens SET token = 'garbage' WHERE forge = 'forgejo'`)
			require.NoError(t, err)
		},
	}
	for what, corrupt := range unreadable {
		for name, change := range waysOut {
			t.Run(what+"/"+name, func(t *testing.T) {
				t.Parallel()
				store, db := onlyGitHub(t)
				corrupt(t, store, db)

				require.ErrorIs(t, change(t.Context(), store), settings.ErrWaysUnreadable)

				assert.True(t, allowed(t, store, gh))
			})
		}
	}
}

func TestStore_LinkAgain_SameAccount_KeepsTheSignIn(t *testing.T) {
	t.Parallel()
	store, _ := onlyGitHub(t)

	require.NoError(t, store.SaveOAuthAccount(t.Context(), gh, ghI+"/", 4242, "", sampleToken()))

	assert.True(t, allowed(t, store, gh))
}

func TestStore_LinkForgejoAgain(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		instance string
		account  int64
		want     error
	}{
		"same account and instance": {instance: fjI, account: 7},
		"another account":           {instance: fjI, account: 8, want: settings.ErrLastWayIn},
		"another instance":          {instance: "https://other.example", account: 7, want: settings.ErrLastWayIn},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			store, _ := newTokenStore(t)
			withPasskey(store, false, nil)
			addForgejo(t, store)

			err := store.SaveForgejoLink(t.Context(), settings.ForgejoLink{Instance: tc.instance, Account: "x", AccountID: tc.account, Token: sampleToken()})

			require.ErrorIs(t, err, tc.want)
			assert.True(t, allowed(t, store, fj))
			instance, id, err := store.LinkedAccount(t.Context(), fj)
			require.NoError(t, err)
			assert.Equal(t, fjI, instance)
			assert.Equal(t, int64(7), id)
		})
	}
}

func TestStore_LinkAnotherAccount_WithAPasskey_StartsOff(t *testing.T) {
	t.Parallel()
	store, _ := onlyGitHub(t)
	withPasskey(store, true, nil)

	require.NoError(t, store.SaveOAuthAccount(t.Context(), gh, ghI, 1, "", sampleToken()))

	assert.False(t, allowed(t, store, gh))
}

func TestStore_LinkOverAnUnopenableRow_Succeeds(t *testing.T) {
	t.Parallel()
	store, db := onlyGitHub(t)
	_, err := db.ExecContext(t.Context(), `UPDATE oauth_tokens SET token = 'garbage'`)
	require.NoError(t, err)

	require.NoError(t, store.SaveOAuthAccount(t.Context(), gh, ghI, 4242, "", sampleToken()))

	assert.False(t, allowed(t, store, gh))
}

func TestStore_TwoWaysRemovedAtOnce_OnlyOneSucceeds(t *testing.T) {
	t.Parallel()

	for range 20 {
		store, _ := onlyGitHub(t)
		addForgejo(t, store)

		results := make(chan error, 2)
		for _, forge := range []string{gh, fj} {
			go func() { results <- store.DisconnectForge(t.Context(), forge) }()
		}

		first, second := <-results, <-results
		require.NotEqual(t, first == nil, second == nil, "exactly one succeeds: %v, %v", first, second)
	}
}
