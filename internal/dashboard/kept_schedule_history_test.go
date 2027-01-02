package dashboard_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const historyWorkflow = "nightly.yml"

// historyFixture is an aggregator holding one kept run history of a repository
// whose webhook is what src says.
func historyFixture(t *testing.T, src *vouchingSource) (*dashboard.Aggregator, *time.Time) {
	t.Helper()

	agg, now := vouchingAggregator(t, src)
	keepHistory(agg, *now)

	return agg, now
}

func keepHistory(agg *dashboard.Aggregator, now time.Time) {
	agg.KeepScheduleHistory(dashboard.ForgeGitHub, detailsRepo, historyWorkflow,
		agg.StartRunRead(dashboard.ForgeGitHub, detailsRepo, now), dashboard.ScheduleHistory{URL: "u"})
}

func historyKept(agg *dashboard.Aggregator) bool {
	_, ok := agg.KeptScheduleHistory(dashboard.ForgeGitHub, detailsRepo, historyWorkflow)

	return ok
}

// Nothing ages it: with a working webhook, silence means no run.
func TestKeptScheduleHistory_HoursLaterWhenNoRunWasReported(t *testing.T) {
	t.Parallel()

	agg, now := historyFixture(t, newVouchingSource())
	*now = now.Add(5 * time.Hour)

	got, ok := agg.KeptScheduleHistory(dashboard.ForgeGitHub, detailsRepo, historyWorkflow)

	require.True(t, ok)
	assert.Equal(t, "u", got.URL)
}

func TestKeptScheduleHistory_NotAfterARunOfTheWorkflowWasReported(t *testing.T) {
	t.Parallel()

	for name, workflow := range map[string]string{"this workflow": historyWorkflow, "one the delivery didn't name": ""} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			agg, now := historyFixture(t, newVouchingSource())
			*now = now.Add(time.Second)
			agg.RecordWorkflowRun(dashboard.ForgeGitHub, detailsRepo, workflow)

			assert.False(t, historyKept(agg))
		})
	}
}

func TestKeptScheduleHistory_AfterARunOfAnotherWorkflow(t *testing.T) {
	t.Parallel()

	agg, now := historyFixture(t, newVouchingSource())
	*now = now.Add(time.Second)
	agg.RecordWorkflowRun(dashboard.ForgeGitHub, detailsRepo, "ci.yml")
	agg.RecordWorkflowRun(dashboard.ForgeGitHub, "alrayyes/other", historyWorkflow)

	assert.True(t, historyKept(agg))
}

// A delivery just before a read may be ahead of what the forge answers with.
func TestKeptScheduleHistory_ARunReportedJustBeforeTheReadIsReadAgain(t *testing.T) {
	t.Parallel()

	agg, now := vouchingAggregator(t, newVouchingSource())
	agg.RecordWorkflowRun(dashboard.ForgeGitHub, detailsRepo, historyWorkflow)
	*now = now.Add(time.Second)
	keepHistory(agg, *now)

	assert.False(t, historyKept(agg))
}

func TestKeptScheduleHistory_WithoutAWorkingWebhookForOneMinute(t *testing.T) {
	t.Parallel()

	for name, src := range map[string]*vouchingSource{
		"no webhook":              {},
		"a hook without run news": {hasWebhook: true, events: []string{"push", "issues"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			agg, now := historyFixture(t, src)
			*now = now.Add(time.Minute - time.Second)
			assert.True(t, historyKept(agg))

			*now = now.Add(time.Second)
			assert.False(t, historyKept(agg))
		})
	}
}

// What a broken hook missed stays missed once it is repaired.
func TestKeptScheduleHistory_NotTrustedAfterAGap(t *testing.T) {
	t.Parallel()

	src := newVouchingSource()
	agg, now := historyFixture(t, src)
	*now = now.Add(time.Second)
	src.gap = *now
	*now = now.Add(time.Hour)

	assert.False(t, historyKept(agg))
}

// forgejoHookedSource lists detailsRepo on Forgejo, with a webhook sending every
// event.
type forgejoHookedSource struct{ vouchingSource }

func (*forgejoHookedSource) Forge() dashboard.Forge { return dashboard.ForgeForgejo }

func (f *forgejoHookedSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeForgejo, FullName: detailsRepo, HasWebhook: f.hasWebhook}},
	}
}

// forgejoHistoryFixture is an aggregator holding one kept run history of a
// Forgejo repository with a working webhook.
func forgejoHistoryFixture(t *testing.T) (*dashboard.Aggregator, *time.Time, func() bool) {
	t.Helper()

	now := time.Date(2026, 12, 9, 9, 0, 0, 0, time.UTC)
	agg := dashboard.NewAggregator([]dashboard.Source{&forgejoHookedSource{*newVouchingSource()}},
		dashboard.WithClock(func() time.Time { return now }))
	agg.Refresh(t.Context())
	agg.KeepScheduleHistory(dashboard.ForgeForgejo, detailsRepo, historyWorkflow,
		agg.StartRunRead(dashboard.ForgeForgejo, detailsRepo, now), dashboard.ScheduleHistory{})

	return agg, &now, func() bool {
		_, ok := agg.KeptScheduleHistory(dashboard.ForgeForgejo, detailsRepo, historyWorkflow)

		return ok
	}
}

// Forgejo reports a run only once it ended, so one that started is not heard of.
func TestKeptScheduleHistory_ForgejoForOneMinute(t *testing.T) {
	t.Parallel()

	_, now, kept := forgejoHistoryFixture(t)

	*now = now.Add(time.Minute - time.Second)
	assert.True(t, kept())
	*now = now.Add(time.Second)
	assert.False(t, kept())
}

func TestKeptScheduleHistory_ForgejoNotAfterARunWasReported(t *testing.T) {
	t.Parallel()

	agg, now, kept := forgejoHistoryFixture(t)
	*now = now.Add(time.Second)
	agg.RecordWorkflowRun(dashboard.ForgeForgejo, detailsRepo, historyWorkflow)

	assert.False(t, kept())
}

// GitHub sends no workflow_run when a run starts waiting for approval, so a
// history with a run that isn't over can't wait for one.
func TestKeptScheduleHistory_ARunNotOverForOneMinute(t *testing.T) {
	t.Parallel()

	agg, now := vouchingAggregator(t, newVouchingSource())
	agg.KeepScheduleHistory(dashboard.ForgeGitHub, detailsRepo, historyWorkflow,
		agg.StartRunRead(dashboard.ForgeGitHub, detailsRepo, *now), dashboard.ScheduleHistory{Runs: []dashboard.HistoryRun{
			{ID: 2, Status: dashboard.ScheduleRunRunning},
			{ID: 1, Status: dashboard.ScheduleRunSuccess, FinishedAt: *now},
		}})

	*now = now.Add(time.Minute - time.Second)
	assert.True(t, historyKept(agg))
	*now = now.Add(time.Second)
	assert.False(t, historyKept(agg))
}

func TestKeptScheduleHistory_AnOlderReadDoesNotReplaceANewerOne(t *testing.T) {
	t.Parallel()

	agg, now := vouchingAggregator(t, newVouchingSource())
	older := agg.StartRunRead(dashboard.ForgeGitHub, detailsRepo, *now)
	*now = now.Add(time.Second)
	newer := agg.StartRunRead(dashboard.ForgeGitHub, detailsRepo, *now)
	agg.KeepScheduleHistory(dashboard.ForgeGitHub, detailsRepo, historyWorkflow, newer, dashboard.ScheduleHistory{URL: "newer"})
	agg.KeepScheduleHistory(dashboard.ForgeGitHub, detailsRepo, historyWorkflow, older, dashboard.ScheduleHistory{URL: "older"})

	got, ok := agg.KeptScheduleHistory(dashboard.ForgeGitHub, detailsRepo, historyWorkflow)

	require.True(t, ok)
	assert.Equal(t, "newer", got.URL)
}

func TestKeptScheduleHistory_AtMost64(t *testing.T) {
	t.Parallel()

	agg, now := vouchingAggregator(t, newVouchingSource())
	name := func(i int) string { return fmt.Sprintf("w%d.yml", i) }
	for i := range 65 {
		*now = now.Add(time.Second)
		agg.KeepScheduleHistory(dashboard.ForgeGitHub, detailsRepo, name(i),
			agg.StartRunRead(dashboard.ForgeGitHub, detailsRepo, *now), dashboard.ScheduleHistory{})
	}
	kept := func(i int) bool {
		_, ok := agg.KeptScheduleHistory(dashboard.ForgeGitHub, detailsRepo, name(i))

		return ok
	}

	assert.False(t, kept(0), "the oldest goes")
	assert.True(t, kept(1))
	assert.True(t, kept(64))
}
