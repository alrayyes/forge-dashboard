package dashboard_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// hiddenSet is the pull requests the user hid.
type hiddenSet struct {
	mu   sync.Mutex
	keys []dashboard.PullRequestKey
}

func (h *hiddenSet) set(keys ...dashboard.PullRequestKey) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.keys = keys
}

func (h *hiddenSet) HiddenPullRequestKeys(context.Context, time.Time) ([]dashboard.PullRequestKey, error) {
	h.mu.Lock()
	defer h.mu.Unlock()

	return h.keys, nil
}

// readingClient reads a pull request's checks the way a forge source does: a
// held one keeps the row the snapshot had, any other is read and says what the
// forge says now.
type readingClient struct {
	*flakyForgeClient
	ci dashboard.CIStatus
}

func (c *readingClient) ListOpenPullRequests(ctx context.Context, owner, name, repo string) ([]dashboard.PullRequest, error) {
	prs, err := c.flakyForgeClient.ListOpenPullRequests(ctx, owner, name, repo)
	for i := range prs {
		prev, held := dashboard.HeldPullRequest(ctx, prs[i].Forge, prs[i].Repo, prs[i].Number)
		switch {
		case held && prev != nil:
			prs[i].CI = prev.CI
		case held:
			prs[i].CI = dashboard.CINone
		default:
			prs[i].CI = c.ci
		}
	}

	return prs, err
}

var hideA1 = dashboard.PullRequestKey{Forge: dashboard.ForgeForgejo, Repo: "o/a", Number: 1}

func hiddenFixture() (*readingClient, *hiddenSet, *dashboard.Aggregator) {
	client := &readingClient{flakyForgeClient: twoRepoClient(), ci: dashboard.CISuccess}
	hidden := &hiddenSet{}
	agg := dashboard.NewAggregator(
		[]dashboard.Source{dashboard.NewGenericSource(dashboard.ForgeForgejo, client, 2)},
		dashboard.WithHiddenPullRequests(hidden),
	)

	return client, hidden, agg
}

func ciOf(agg *dashboard.Aggregator, repo string) dashboard.CIStatus {
	for _, pr := range agg.Get().PullRequests {
		if pr.Repo == repo {
			return pr.CI
		}
	}

	return "missing"
}

func TestAggregator_Refresh_HiddenPullRequest_KeepsTheRowItHad(t *testing.T) {
	t.Parallel()
	client, hidden, agg := hiddenFixture()
	agg.Refresh(t.Context())
	hidden.set(hideA1)
	client.ci = dashboard.CIFailure

	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.CISuccess, ciOf(agg, "o/a"))
	assert.Equal(t, dashboard.CIFailure, ciOf(agg, "o/b"), "a pull request nobody hid is read as always")
}

func TestAggregator_Refresh_RestoredPullRequest_IsReadInFull(t *testing.T) {
	t.Parallel()
	client, hidden, agg := hiddenFixture()
	agg.Refresh(t.Context())
	hidden.set(hideA1)
	client.ci = dashboard.CIFailure
	agg.Refresh(t.Context())

	hidden.set()
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.CIFailure, ciOf(agg, "o/a"))
}

func TestAggregator_Refresh_HiddenPullRequestThatClosed_LeavesTheList(t *testing.T) {
	t.Parallel()
	client, hidden, agg := hiddenFixture()
	agg.Refresh(t.Context())
	hidden.set(hideA1)

	client.prsByRepo["o/a"] = nil
	agg.Refresh(t.Context())

	assert.Equal(t, dashboard.CIStatus("missing"), ciOf(agg, "o/a"))
	require.Len(t, agg.Get().PullRequests, 1)
}
