package main

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestBuildSources_SavedForgejoRowsComeBackOnlyForTheInstanceAndAccountTheyWereReadFrom(t *testing.T) {
	t.Parallel()

	const instance = "https://a.example.com"
	source := func(url, user string) dashboard.Source {
		build := buildSources(newTestAuthStore(t), nil, 0, nil, nil, signedInForgejo(t, url), nil)
		sources := build(settings.Credentials{ForgejoURL: url, ForgejoAccount: user})
		require.Len(t, sources, 1)

		return sources[0]
	}

	store := savedSettings(t)
	payload, err := json.Marshal(map[string]any{"repo": dashboard.Repo{Forge: dashboard.ForgeForgejo, FullName: "alice/widgets"}})
	require.NoError(t, err)
	labeler, _ := source(instance, "alice").(dashboard.CredentialLabeler)
	label := ""
	if labeler != nil {
		label = labeler.CredentialLabel()
	}
	require.NoError(t, store.SaveSnapshotChanges(t.Context(), dashboard.ForgeForgejo, label,
		[]dashboard.CachedRepo{{Repo: "alice/widgets", FetchedAt: time.Now(), Payload: payload}}, nil, time.Now()))

	restored := func(url, user string) int {
		agg := dashboard.NewAggregator([]dashboard.Source{source(url, user)}, dashboard.WithSnapshotCache(store))

		return len(agg.Get().Repos)
	}

	assert.Equal(t, 1, restored(instance, "alice"), "the same instance and account")
	assert.Equal(t, 1, restored(instance+"/", "alice"), "a trailing slash is the same instance")
	assert.Zero(t, restored("https://b.example.com", "alice"), "another instance, same account name")
	assert.Zero(t, restored(instance, "bob"), "another account")
}
