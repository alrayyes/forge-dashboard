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

type codeScanningReader map[string][]dashboard.CodeScanningAlert

func (r codeScanningReader) ReadCodeScanningAlerts(_ context.Context, owner, name string) ([]dashboard.CodeScanningAlert, error) {
	alerts, ok := r[owner+"/"+name]
	if !ok {
		return nil, errors.New("unreadable")
	}

	return alerts, nil
}

func TestReadCodeScanningAlerts_MostSevereThenOldestAcrossRepositories(t *testing.T) {
	t.Parallel()

	at := func(repo string, number int, sev dashboard.AdvisorySeverity, day int) dashboard.CodeScanningAlert {
		return dashboard.CodeScanningAlert{Repo: repo, Number: number, Severity: sev, CreatedAt: time.Date(2026, 12, day, 0, 0, 0, 0, time.UTC)}
	}
	reader := codeScanningReader{
		"o/a": {at("o/a", 1, dashboard.SeverityLow, 1)},
		"o/b": {at("o/b", 1, "", 1), at("o/b", 2, dashboard.SeverityCritical, 5), at("o/b", 3, dashboard.SeverityCritical, 2)},
	}

	got := dashboard.ReadCodeScanningAlerts(t.Context(), reader, []string{"o/a", "o/b", "o/broken", "no-slash"})

	assert.Equal(t, []dashboard.CodeScanningAlert{
		at("o/b", 3, dashboard.SeverityCritical, 2), at("o/b", 2, dashboard.SeverityCritical, 5), at("o/a", 1, dashboard.SeverityLow, 1), at("o/b", 1, "", 1),
	}, got)
}

func TestReadCodeScanningAlerts_NoneIsAnEmptyList(t *testing.T) {
	t.Parallel()

	assert.NotNil(t, dashboard.ReadCodeScanningAlerts(t.Context(), codeScanningReader{}, nil))
}

func TestAggregator_Delivered_ACodeScanningAlertTellsSubscribersAndFetchesNothing(t *testing.T) {
	t.Parallel()

	source := shownRepoSource()
	agg := dashboard.NewAggregator([]dashboard.Source{source})
	agg.Refresh(t.Context())
	ch, unsubscribe := agg.Subscribe()
	defer unsubscribe()
	before := agg.Get().SecretAlertsRevision

	moved := agg.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: "o/r", Facts: []dashboard.Fact{
		{Kind: dashboard.FactCodeScanningAlert, Forge: dashboard.ForgeGitHub, Repo: "o/r"},
	}})

	assert.False(t, moved)
	require.Len(t, source.forgotten, 1)
	select {
	case snap := <-ch:
		assert.Equal(t, before+1, snap.SecretAlertsRevision)
	default:
		t.Fatal("no snapshot sent")
	}
}
