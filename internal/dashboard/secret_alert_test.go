package dashboard_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type secretReader map[string][]dashboard.SecretAlert

func (r secretReader) ReadSecretAlerts(_ context.Context, owner, name string) ([]dashboard.SecretAlert, error) {
	alerts, ok := r[owner+"/"+name]
	if !ok {
		return nil, errors.New("unreadable")
	}

	return alerts, nil
}

func TestReadSecretAlerts_NewestFirstAcrossRepositories(t *testing.T) {
	t.Parallel()

	at := func(repo string, hour int) dashboard.SecretAlert {
		return dashboard.SecretAlert{Repo: repo, CreatedAt: time.Date(2026, 12, 20, hour, 0, 0, 0, time.UTC)}
	}
	reader := secretReader{"o/a": {at("o/a", 1)}, "o/b": {at("o/b", 3), at("o/b", 2)}}

	got, read, failed := dashboard.ReadSecretAlerts(t.Context(), reader, []string{"o/a", "o/b", "o/broken", "no-slash"})
	assert.True(t, failed, "one repository's read failed")

	want := []dashboard.SecretAlert{at("o/b", 3), at("o/b", 2), at("o/a", 1)}
	for i := range want {
		want[i].HideID = "0"
	}
	assert.Equal(t, want, got)
	assert.ElementsMatch(t, []string{"o/a", "o/b"}, read)
}

func TestReadSecretAlerts_NoneIsAnEmptyList(t *testing.T) {
	t.Parallel()

	got, _, _ := dashboard.ReadSecretAlerts(t.Context(), secretReader{}, nil)

	assert.NotNil(t, got)
}

func TestAggregator_Delivered_ASecretAlertTellsSubscribersAndFetchesNothing(t *testing.T) {
	t.Parallel()

	source := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{source})
	agg.Refresh(t.Context())
	ch, unsubscribe := agg.Subscribe()
	defer unsubscribe()
	before := agg.Get().SecretAlertsRevision
	change := func(repo string) dashboard.RepoChange {
		return dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: repo, Facts: []dashboard.Fact{
			{Kind: dashboard.FactSecretAlert, Forge: dashboard.ForgeGitHub, Repo: repo, Number: 1},
		}}
	}

	assert.False(t, agg.Delivered(change("o/r")))
	assert.False(t, agg.Delivered(change("o/unseen")))

	require.Len(t, source.forgotten, 2)
	select {
	case snap := <-ch:
		assert.Equal(t, before+2, snap.SecretAlertsRevision)
	default:
		t.Fatal("no snapshot sent")
	}
}
