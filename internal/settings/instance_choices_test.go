package settings_test

import (
	"database/sql"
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

func makeChoices(t *testing.T, store *settings.Store, forge string) {
	t.Helper()
	ctx := t.Context()

	require.NoError(t, store.ArmAutoMerge(ctx, forge, choiceRep, 7))
	_, _, err := store.EnqueueQueuedAction(ctx, dashboard.QueuedAction{
		Action: dashboard.ActionUpdateBranch, Forge: dashboard.Forge(forge), Repo: choiceRep, Number: 7,
		RunAt: time.Now().Add(time.Hour), CreatedAt: time.Now(),
	})
	require.NoError(t, err)
	require.NoError(t, store.IgnoreRepo(ctx, forge, choiceRep, true, true))
	require.NoError(t, store.EnableAutoUpdateBranch(ctx, forge, choiceRep))
	require.NoError(t, store.EnableRebaseBots(ctx, forge, choiceRep))
	require.NoError(t, store.SetPullRequestAutoUpdate(ctx, forge, choiceRep, 7, true))
	require.NoError(t, store.HidePullRequest(ctx, forge, choiceRep, 7, time.Time{}))
	require.NoError(t, store.RecordWebhookDelivery(ctx, forge, choiceRep))
}

func forgejoAt(instance string) settings.Credentials {
	return settings.Credentials{ForgejoURL: instance, ForgejoUsername: "alice"}
}

func signIn(t *testing.T, store *settings.Store, instance string) {
	t.Helper()

	require.NoError(t, store.SaveOAuthLink(t.Context(),
		settings.OAuthLink{Forge: "forgejo", Instance: instance, Token: sampleToken()}, forgejoAt(instance)))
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
			require.NoError(t, s.Set(t.Context(), settings.Credentials{ForgejoURL: instanceA, ForgejoUsername: "bob"}))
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

// Disconnected before the upgrade: nothing says which instance the choices were
// made on, so none of them may act on the next one.
func TestStore_ChoicesWithNoKnownInstance_AreForgottenOnTheNextConnection(t *testing.T) {
	t.Parallel()
	store, db := linkedWithChoices(t)
	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))
	_, err := db.ExecContext(t.Context(), `DROP TABLE choice_instances`)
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

	require.Error(t, store.SaveOAuthLink(t.Context(),
		settings.OAuthLink{Forge: "forgejo", Instance: instanceB, Token: sampleToken()}, forgejoAt(instanceB)))

	assert.Equal(t, allChoices(1), choicesHeld(t, store, "forgejo"))
}
