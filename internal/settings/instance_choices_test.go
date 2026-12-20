package settings_test

import (
	"context"
	"database/sql"
	"fmt"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	instanceA = "https://a.example.com"
	instanceB = "https://b.example.com"
	choiceRep = "alice/widgets"
)

// choicesHeld counts what is stored about forge's repositories, one entry per
// kind of choice, so a failure says which kind survived or was lost.
func choicesHeld(t *testing.T, store *settings.Store, forge string) map[string]int {
	t.Helper()
	ctx := t.Context()
	repo := settings.WebhookDeliveryKey(forge, choiceRep)
	pr := settings.AutoMergeKey(forge, choiceRep, 7)
	held := map[string]int{}
	count := func(kind string, found bool) {
		held[kind] = 0
		if found {
			held[kind] = 1
		}
	}

	armed, err := store.AutoMergeIntents(ctx)
	require.NoError(t, err)
	_, found := armed[pr]
	count("armed auto-merge", found)

	queued, err := store.QueuedActions(ctx)
	require.NoError(t, err)
	found = false
	for _, q := range queued {
		found = found || string(q.Forge) == forge
	}
	count("queued action", found)

	ignored, err := store.IgnoredRepos(ctx)
	require.NoError(t, err)
	_, found = ignored[repo]
	count("ignored repository", found)

	updated, err := store.AutoUpdateBranchRepos(ctx)
	require.NoError(t, err)
	_, found = updated[repo]
	count("auto-update", found)

	rebased, err := store.RebaseBotsRepos(ctx)
	require.NoError(t, err)
	_, found = rebased[repo]
	count("rebase bots", found)

	perPR, err := store.PullRequestAutoUpdates(ctx)
	require.NoError(t, err)
	_, found = perPR[pr]
	count("pull request auto-update", found)

	hidden, err := store.HiddenPullRequests(ctx, time.Now())
	require.NoError(t, err)
	_, found = hidden[pr]
	count("hidden pull request", found)

	delivered, err := store.WebhookDeliveries(ctx)
	require.NoError(t, err)
	_, found = delivered[repo]
	count("webhook delivery", found)

	return held
}

func allChoices(n int) map[string]int {
	return map[string]int{
		"armed auto-merge": n, "queued action": n, "ignored repository": n, "auto-update": n,
		"rebase bots": n, "pull request auto-update": n, "hidden pull request": n, "webhook delivery": n,
	}
}

// oneChoiceEach stores one kind of per-repository choice, by the same names
// choicesHeld counts them under.
func oneChoiceEach() map[string]func(context.Context, *settings.Store, string) error {
	return map[string]func(context.Context, *settings.Store, string) error{
		"armed auto-merge": func(ctx context.Context, s *settings.Store, forge string) error {
			return s.ArmAutoMerge(ctx, forge, choiceRep, 7)
		},
		"queued action": func(ctx context.Context, s *settings.Store, forge string) error {
			if _, _, err := s.EnqueueQueuedAction(ctx, dashboard.QueuedAction{
				Action: dashboard.ActionUpdateBranch, Forge: dashboard.Forge(forge), Repo: choiceRep, Number: 7,
				RunAt: time.Now().Add(time.Hour), CreatedAt: time.Now(),
			}); err != nil {
				return fmt.Errorf("queue an action: %w", err)
			}

			return nil
		},
		"ignored repository": func(ctx context.Context, s *settings.Store, forge string) error {
			return s.IgnoreRepo(ctx, forge, choiceRep, true, true)
		},
		"auto-update": func(ctx context.Context, s *settings.Store, forge string) error {
			return s.EnableAutoUpdateBranch(ctx, forge, choiceRep)
		},
		"rebase bots": func(ctx context.Context, s *settings.Store, forge string) error {
			return s.EnableRebaseBots(ctx, forge, choiceRep)
		},
		"pull request auto-update": func(ctx context.Context, s *settings.Store, forge string) error {
			return s.SetPullRequestAutoUpdate(ctx, forge, choiceRep, 7, true)
		},
		"hidden pull request": func(ctx context.Context, s *settings.Store, forge string) error {
			return s.HidePullRequest(ctx, forge, choiceRep, 7, time.Time{})
		},
		"webhook delivery": func(ctx context.Context, s *settings.Store, forge string) error {
			return s.RecordWebhookDelivery(ctx, forge, choiceRep)
		},
	}
}

func makeChoices(t *testing.T, store *settings.Store, forge string) {
	t.Helper()

	for _, choose := range oneChoiceEach() {
		require.NoError(t, choose(t.Context(), store, forge))
	}
}

func forgejoAt(instance string) settings.Credentials {
	return settings.Credentials{ForgejoURL: instance, ForgejoAccount: "alice"}
}

func signIn(t *testing.T, store *settings.Store, instance string) {
	t.Helper()

	require.NoError(t, store.SaveForgejoLink(t.Context(),
		settings.ForgejoLink{Instance: instance, Account: "alice", Token: sampleToken()}))
}

// linkedWithChoices is a store linked to instance A with every kind of choice
// made for both forges.
func linkedWithChoices(t *testing.T) (*settings.Store, *sql.DB) {
	t.Helper()
	store, db := newTokenStore(t)
	signIn(t, store, instanceA)
	makeChoices(t, store, "forgejo")
	makeChoices(t, store, "github")

	return store, db
}

func TestStore_ForgejoMovedToAnotherInstance_ForgetsItsPerRepositoryChoices(t *testing.T) {
	t.Parallel()

	moves := map[string]func(*testing.T, *settings.Store){
		"a saved address": func(t *testing.T, s *settings.Store) {
			t.Helper()
			require.NoError(t, s.Set(t.Context(), forgejoAt(instanceB)))
		},
		"a sign-in": func(t *testing.T, s *settings.Store) {
			t.Helper()
			signIn(t, s, instanceB)
		},
		"a disconnect, then a sign-in": func(t *testing.T, s *settings.Store) {
			t.Helper()
			require.NoError(t, s.DisconnectForge(t.Context(), "forgejo"))
			signIn(t, s, instanceB)
		},
		"a cleared address, then a new one": func(t *testing.T, s *settings.Store) {
			t.Helper()
			require.NoError(t, s.Set(t.Context(), settings.Credentials{}))
			require.NoError(t, s.Set(t.Context(), forgejoAt(instanceB)))
		},
		"another path on the same host": func(t *testing.T, s *settings.Store) {
			t.Helper()
			require.NoError(t, s.Set(t.Context(), forgejoAt(instanceA+"/forge")))
		},
	}
	for name, move := range moves {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			store, _ := linkedWithChoices(t)

			move(t, store)

			assert.Equal(t, allChoices(0), choicesHeld(t, store, "forgejo"))
			assert.Equal(t, allChoices(1), choicesHeld(t, store, "github"), "GitHub has not moved")
		})
	}
}

func TestStore_ForgejoSameInstanceAgain_KeepsItsPerRepositoryChoices(t *testing.T) {
	t.Parallel()

	saves := map[string]func(*testing.T, *settings.Store){
		"a sign-in": func(t *testing.T, s *settings.Store) {
			t.Helper()
			signIn(t, s, instanceA)
		},
		"a disconnect, then a sign-in": func(t *testing.T, s *settings.Store) {
			t.Helper()
			require.NoError(t, s.DisconnectForge(t.Context(), "forgejo"))
			signIn(t, s, instanceA)
		},
		"a trailing slash, capitals and the default port": func(t *testing.T, s *settings.Store) {
			t.Helper()
			require.NoError(t, s.Set(t.Context(), forgejoAt("HTTPS://A.Example.com:443/")))
		},
		"another account": func(t *testing.T, s *settings.Store) {
			t.Helper()
			require.NoError(t, s.Set(t.Context(), settings.Credentials{ForgejoURL: instanceA, ForgejoAccount: "bob"}))
		},
	}
	for name, save := range saves {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			store, _ := linkedWithChoices(t)

			save(t, store)

			assert.Equal(t, allChoices(1), choicesHeld(t, store, "forgejo"))
		})
	}
}

// The API contract states these rules (components.schemas.SetupForgejoChoices),
// since a client applies them to a typed address.
func TestInstanceIdentity_FollowsTheRulesTheContractStates(t *testing.T) {
	t.Parallel()

	for address, want := range map[string]string{
		"HTTPS://Git.Example.COM/Forge":            "https://git.example.com/Forge",
		"https://git.example.com:443":              "https://git.example.com",
		"http://git.example.com:80/":               "http://git.example.com",
		"http://git.example.com:443":               "http://git.example.com:443",
		"https://[2001:DB8::1]:443/":               "https://[2001:db8::1]",
		"https://git.example.com/forge///":         "https://git.example.com/forge",
		"https://alice:x@git.example.com/?a=1#top": "https://git.example.com",
		"https://git.example.com/a/../b/%7Euser":   "https://git.example.com/a/../b/%7Euser",
		"https://git.example.com/caf\u00e9 bar":    "https://git.example.com/caf%C3%A9%20bar",
		"https://B\u00fccher.example":              "https://b\u00fccher.example",
		"https://git.example.com.:8443":            "https://git.example.com.:8443",
		"https://git.example.com:":                 "https://git.example.com:",
		// A path holding a character it can't is decoded and encoded afresh.
		"https://h.example/%7Euser/caf\u00e9": "https://h.example/~user/caf%C3%A9",
		"https://h.example/a%2Fb c":           "https://h.example/a/b%20c",
		"https://h.example/a(1)/\u00e9":       "https://h.example/a%281%29/%C3%A9",
		"https://h.example/!'*[]|":            "https://h.example/%21%27%2A%5B%5D%7C",
		"https://h.example/\u00e9%2F":         "https://h.example/%C3%A9",
		"https://h.example/a%2fb(1)!":         "https://h.example/a%2fb(1)!",
		// Percent-encodings in the host are always decoded.
		"https://b%C3%BCcher.example":   "https://b\u00fccher.example",
		"https://[fe80::1%25ETH0]:443/": "https://[fe80::1%eth0]",
	} {
		assert.Equal(t, want, settings.InstanceIdentity(address), address)
	}
}

// What is reported as stored has to be what a save of another instance
// deletes, so any one kind of choice is enough.
func TestStore_ForgejoChoices_AnyOneKindCounts(t *testing.T) {
	t.Parallel()

	for kind, choose := range oneChoiceEach() {
		t.Run(kind, func(t *testing.T) {
			t.Parallel()
			store, _ := newTokenStore(t)
			signIn(t, store, instanceA)
			require.NoError(t, choose(t.Context(), store, "forgejo"))

			instance, stored, err := store.ForgejoChoices(t.Context())
			require.NoError(t, err)
			assert.True(t, stored)
			assert.Equal(t, instanceA, instance)

			signIn(t, store, instanceB)

			_, stored, err = store.ForgejoChoices(t.Context())
			require.NoError(t, err)
			assert.False(t, stored)
		})
	}
}

func TestStore_ForgejoChoices_OnlyAnotherForges_AreNone(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)
	signIn(t, store, instanceA)
	makeChoices(t, store, "github")

	instance, stored, err := store.ForgejoChoices(t.Context())

	require.NoError(t, err)
	assert.False(t, stored)
	assert.Empty(t, instance, "there is nothing for an instance to own")
}

// An address an earlier release saved without a host can hold anything, and no
// address that can be saved now matches it.
func TestStore_ForgejoChoices_OfAnAddressWithNoHost_HaveNoKnownOwner(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)
	require.NoError(t, store.Set(t.Context(), forgejoAt("alice:secret@git.example.com")))
	makeChoices(t, store, "forgejo")

	instance, stored, err := store.ForgejoChoices(t.Context())

	require.NoError(t, err)
	assert.True(t, stored)
	assert.Empty(t, instance)
}

// An earlier release saved the address and nothing about whose the choices are.
func TestStore_Init_TakesTheSavedAddressAsTheInstanceOfExistingChoices(t *testing.T) {
	t.Parallel()
	store, db := linkedWithChoices(t)
	_, err := db.ExecContext(t.Context(), `DROP TABLE choice_instances`)
	require.NoError(t, err)

	require.NoError(t, store.Init(t.Context()))
	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))
	signIn(t, store, instanceA)

	assert.Equal(t, allChoices(1), choicesHeld(t, store, "forgejo"))
}

// A release rolled back, the Forgejo link moved, then upgraded again: the
// remembered instance still names the old one.
func TestStore_Init_ForgetsChoicesWhenTheRememberedInstanceIsNotTheSavedOne(t *testing.T) {
	t.Parallel()
	store, db := linkedWithChoices(t)
	_, err := db.ExecContext(t.Context(),
		`UPDATE choice_instances SET instance = ? WHERE forge = 'forgejo'`, instanceB)
	require.NoError(t, err)

	require.NoError(t, store.Init(t.Context()))

	assert.Equal(t, allChoices(0), choicesHeld(t, store, "forgejo"))
	assert.Equal(t, allChoices(1), choicesHeld(t, store, "github"))
	var remembered string
	require.NoError(t, db.QueryRowContext(t.Context(),
		`SELECT instance FROM choice_instances WHERE forge = 'forgejo'`).Scan(&remembered))
	assert.Equal(t, instanceA, remembered)
}

func TestStore_Init_KeepsChoicesWhenTheRememberedInstanceIsTheSavedOne(t *testing.T) {
	t.Parallel()
	store, _ := linkedWithChoices(t)

	require.NoError(t, store.Init(t.Context()))

	assert.Equal(t, allChoices(1), choicesHeld(t, store, "forgejo"))
}

// Disconnected before the upgrade, when that cleared the address too: nothing
// says which instance the choices were made on, so none of them may act on the
// next one.
func TestStore_ChoicesWithNoKnownInstance_AreForgottenOnTheNextConnection(t *testing.T) {
	t.Parallel()
	store, db := linkedWithChoices(t)
	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))
	_, err := db.ExecContext(t.Context(), `UPDATE settings SET forgejo_url = ''`)
	require.NoError(t, err)
	_, err = db.ExecContext(t.Context(), `DROP TABLE choice_instances`)
	require.NoError(t, err)
	require.NoError(t, store.Init(t.Context()))

	signIn(t, store, instanceA)

	assert.Equal(t, allChoices(0), choicesHeld(t, store, "forgejo"))
	assert.Equal(t, allChoices(1), choicesHeld(t, store, "github"))
}

func TestStore_AFailedSignInElsewhere_KeepsTheChoices(t *testing.T) {
	t.Parallel()
	store, db := linkedWithChoices(t)
	_, err := db.ExecContext(t.Context(),
		`CREATE TRIGGER refuse_settings BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT, 'refused'); END`)
	require.NoError(t, err)

	require.Error(t, store.SaveForgejoLink(t.Context(),
		settings.ForgejoLink{Instance: instanceB, Account: "alice", Token: sampleToken()}))

	assert.Equal(t, allChoices(1), choicesHeld(t, store, "forgejo"))
}

// The trigger sits on the last table the delete reaches, so every table before
// it has already been emptied inside the transaction when the save fails. A
// trigger on the settings row would fire before any delete runs, and the test
// would pass with the delete gone.
func TestStore_AFailedSaveOfAnotherInstance_RollsBackTheDeletesAndTheAddress(t *testing.T) {
	t.Parallel()
	store, db := linkedWithChoices(t)
	_, err := db.ExecContext(t.Context(),
		`CREATE TRIGGER refuse_last_delete BEFORE DELETE ON webhook_deliveries BEGIN SELECT RAISE(ABORT, 'refused'); END`)
	require.NoError(t, err)

	require.Error(t, store.Set(t.Context(), forgejoAt(instanceB)))

	assert.Equal(t, allChoices(1), choicesHeld(t, store, "forgejo"))
	assert.Equal(t, allChoices(1), choicesHeld(t, store, "github"))
	saved, err := store.SavedForgejoInstance(t.Context())
	require.NoError(t, err)
	assert.Equal(t, instanceA, saved)
	owner, stored, err := store.ForgejoChoices(t.Context())
	require.NoError(t, err)
	assert.True(t, stored)
	assert.Equal(t, instanceA, owner)
}

// A refresh rewrites the token pair and nothing else, so the choices and the
// instance they are keyed to stay as they were.
func TestStore_AnOAuthTokenRefresh_KeepsTheChoicesAndTheirInstance(t *testing.T) {
	t.Parallel()
	store, _ := linkedWithChoices(t)
	refreshed := sampleToken()
	refreshed.AccessToken, refreshed.RefreshToken = "access-secret-2", "refresh-secret-2"

	require.NoError(t, store.SaveOAuthToken(t.Context(), "forgejo", instanceA, refreshed))

	assert.Equal(t, allChoices(1), choicesHeld(t, store, "forgejo"))
	assert.Equal(t, allChoices(1), choicesHeld(t, store, "github"))
	owner, stored, err := store.ForgejoChoices(t.Context())
	require.NoError(t, err)
	assert.True(t, stored)
	assert.Equal(t, instanceA, owner)
	_, got, err := store.OAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.Equal(t, "refresh-secret-2", got.RefreshToken)
}
