package main

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type checkedSource struct{}

func (checkedSource) Forge() dashboard.Forge  { return dashboard.ForgeGitHub }
func (checkedSource) CredentialLabel() string { return "token:a" }
func (checkedSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/a"}},
		PullRequests: []dashboard.PullRequest{{Forge: dashboard.ForgeGitHub, Repo: "o/a", Number: 1, HeadSHA: "abc1234"}},
	}
}

func TestNewService_FactCountsSurviveARestart(t *testing.T) {
	t.Parallel()
	store := savedSettings(t)
	running := func() *dashboard.Service {
		s := newService(store, time.Hour, time.Hour)
		s.Ensure(t.Context(), []dashboard.Source{checkedSource{}})
		t.Cleanup(s.Stop)

		return s
	}
	before := running()
	require.Eventually(t, func() bool { return len(before.Get().PullRequests) == 1 }, 5*time.Second, 5*time.Millisecond)
	before.RecordCheckFacts([]dashboard.CheckFact{{
		Forge: dashboard.ForgeGitHub, Repo: "o/a", Commit: "abc1234", Source: "workflow",
		Name: "build", RunID: 5, Status: dashboard.CheckStatusInProgress,
	}})
	before.CompareChecks(dashboard.ForgeGitHub, "o/a", 1,
		[]dashboard.Check{{Name: "build", RunID: 5, Status: dashboard.CheckStatusInProgress}}, time.Now().Add(time.Second))
	before.Stop()

	report := running().FactReport()

	require.Len(t, report.Comparisons, 1)
	assert.Equal(t, 1, report.Comparisons[0].Agreed)
}
