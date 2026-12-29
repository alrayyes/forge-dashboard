package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestScheduledRerunOf(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 29, 12, 0, 0, 0, time.UTC)
	day := 24 * time.Hour
	ok := dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1}
	down := ok
	down.Reachable = false
	spent := ok
	spent.RateLimitREST = &dashboard.RateLimit{Limit: 5000, ResetsAt: now.Add(time.Hour)}
	noRoute := dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RepoCount: 1, RerunChecksBlocked: "Too old a Forgejo."}

	run := func(forge dashboard.Forge, age time.Duration) dashboard.ScheduledRun {
		return dashboard.ScheduledRun{Forge: forge, Repo: "o/r", Workflow: "a.yml", RunID: 41, Failed: true, FinishedAt: now.Add(-age)}
	}
	undated := run(dashboard.ForgeGitHub, 0)
	undated.FinishedAt = time.Time{}

	for name, tc := range map[string]struct {
		run      dashboard.ScheduledRun
		disabled bool
		forges   []dashboard.ForgeHealth
		code     dashboard.ScheduledRerunCode
	}{
		"a fresh failure":                   {run: run(dashboard.ForgeGitHub, day), forges: []dashboard.ForgeHealth{ok}},
		"no health says nothing against it": {run: run(dashboard.ForgeGitHub, day)},
		"29 days old":                       {run: run(dashboard.ForgeGitHub, 29*day), forges: []dashboard.ForgeHealth{ok}},
		"no finish time":                    {run: undated, forges: []dashboard.ForgeHealth{ok}},
		"an old Forgejo run":                {run: run(dashboard.ForgeForgejo, 90*day)},
		"one of two hosts answers":          {run: run(dashboard.ForgeGitHub, day), forges: []dashboard.ForgeHealth{down, ok}},
		"over 30 days on GitHub":            {run: run(dashboard.ForgeGitHub, 31*day), forges: []dashboard.ForgeHealth{ok}, code: dashboard.ScheduledRerunTooOld},
		"the workflow is turned off":        {run: run(dashboard.ForgeGitHub, day), disabled: true, forges: []dashboard.ForgeHealth{ok}, code: dashboard.ScheduledRerunWorkflowDisabled},
		"the forge can't be asked":          {run: run(dashboard.ForgeGitHub, day), forges: []dashboard.ForgeHealth{down}, code: dashboard.ScheduledRerunForgeUnreachable},
		"the budget is spent":               {run: run(dashboard.ForgeGitHub, day), forges: []dashboard.ForgeHealth{spent}, code: dashboard.ScheduledRerunRateLimited},
		"Forgejo has no rerun route":        {run: run(dashboard.ForgeForgejo, day), forges: []dashboard.ForgeHealth{noRoute}, code: dashboard.ScheduledRerunUnsupported},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got := dashboard.ScheduledRerunOf(tc.run, tc.disabled, tc.forges, now)

			assert.EqualValues(t, 41, got.RunID)
			assert.Equal(t, tc.code, got.Code)
			assert.Equal(t, tc.code == "", got.Available)
			assert.Equal(t, tc.code == "", got.Reason == "")
		})
	}
}
