package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const milestonePage = "3:all:30:"

// milestoneFixture is an aggregator holding one kept read of a milestone's
// issues, of a repository with a working webhook.
func milestoneFixture(t *testing.T) (*dashboard.Aggregator, *time.Time) {
	t.Helper()

	agg, now := vouchingAggregator(t, newVouchingSource())
	agg.KeepMilestoneIssues(dashboard.ForgeGitHub, detailsRepo, milestonePage, agg.StartRead(dashboard.ForgeGitHub, detailsRepo, *now), detailsRead)

	return agg, now
}

func milestoneCurrent(agg *dashboard.Aggregator) bool {
	return agg.MilestoneIssuesCurrent(dashboard.ForgeGitHub, detailsRepo, milestonePage, detailsRead)
}

// Nothing ages a list: with a working webhook, silence means unchanged.
func TestMilestoneIssuesCurrent_HoursLaterWhenNothingWasDelivered(t *testing.T) {
	t.Parallel()

	agg, now := milestoneFixture(t)
	*now = now.Add(5 * time.Hour)

	assert.True(t, milestoneCurrent(agg))
}

func TestMilestoneIssuesCurrent_NotAfterAnIssueOfTheRepoChanged(t *testing.T) {
	t.Parallel()

	for _, kind := range []dashboard.FactKind{
		dashboard.FactIssueChanged, dashboard.FactIssueClosed, dashboard.FactPullRequestMerged,
	} {
		t.Run(string(kind), func(t *testing.T) {
			t.Parallel()

			agg, now := milestoneFixture(t)
			*now = now.Add(time.Second)
			deliver(agg, dashboard.RepoChange{Facts: []dashboard.Fact{{Kind: kind, Forge: dashboard.ForgeGitHub, Repo: detailsRepo, Number: 41}}})
			// Longer than a kept item read's window, after which its marks go.
			*now = now.Add(2 * time.Hour)
			agg.RecordDetailsDoubt(dashboard.ForgeGitHub, "alrayyes/other")

			assert.False(t, milestoneCurrent(agg))
		})
	}
}

func TestMilestoneIssuesCurrent_NotAfterADoubtAboutTheRepo(t *testing.T) {
	t.Parallel()

	agg, _ := milestoneFixture(t)
	agg.RecordDetailsDoubt(dashboard.ForgeGitHub, detailsRepo)

	assert.False(t, milestoneCurrent(agg))
}

func TestMilestoneIssuesCurrent_AfterADeliveryThatChangesNoItem(t *testing.T) {
	t.Parallel()

	agg, now := milestoneFixture(t)
	*now = now.Add(time.Second)
	deliver(agg, dashboard.RepoChange{Facts: []dashboard.Fact{{Kind: dashboard.FactCheck, Forge: dashboard.ForgeGitHub, Repo: detailsRepo}}})
	agg.RecordDetailsDoubt(dashboard.ForgeGitHub, "alrayyes/other")

	assert.True(t, milestoneCurrent(agg))
}

func TestMilestoneIssuesCurrent_NotWithoutAWorkingWebhook(t *testing.T) {
	t.Parallel()

	agg, now := vouchingAggregator(t, &vouchingSource{})
	agg.KeepMilestoneIssues(dashboard.ForgeGitHub, detailsRepo, milestonePage, agg.StartRead(dashboard.ForgeGitHub, detailsRepo, *now), detailsRead)

	assert.False(t, milestoneCurrent(agg))
}

func TestMilestoneIssuesCurrent_NotForAnotherPageOrAReplacedRead(t *testing.T) {
	t.Parallel()

	agg, _ := milestoneFixture(t)

	require.True(t, milestoneCurrent(agg))
	assert.False(t, agg.MilestoneIssuesCurrent(dashboard.ForgeGitHub, detailsRepo, "3:open:30:", detailsRead))
	assert.False(t, agg.MilestoneIssuesCurrent(dashboard.ForgeGitHub, detailsRepo, milestonePage, detailsRead.Add(time.Second)))
}

func TestMilestoneIssuesCurrent_NotOnForgejo(t *testing.T) {
	t.Parallel()

	agg, now := vouchingAggregator(t, newVouchingSource())
	agg.KeepMilestoneIssues(dashboard.ForgeForgejo, detailsRepo, milestonePage, agg.StartRead(dashboard.ForgeForgejo, detailsRepo, *now), detailsRead)

	assert.False(t, agg.MilestoneIssuesCurrent(dashboard.ForgeForgejo, detailsRepo, milestonePage, detailsRead))
}
