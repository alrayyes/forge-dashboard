package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// shippedSource is a Forgejo with one issue and one pull request, and a
// release whose notes name both.
type shippedSource struct{ forgejoRowSource }

func (s *shippedSource) Fetch(ctx context.Context) dashboard.Result {
	now := time.Now().UTC()
	res := s.forgejoRowSource.Fetch(ctx)
	res.Issues = []dashboard.Issue{
		{Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: 12, Title: "shipped", Labels: []dashboard.Label{}, CreatedAt: now, UpdatedAt: now},
		{Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: 13, Title: "waiting", Labels: []dashboard.Label{}, CreatedAt: now, UpdatedAt: now},
	}
	res.PullRequests = []dashboard.PullRequest{{
		Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: 14, Title: "pr", CI: dashboard.CISuccess,
		MergeStatus: dashboard.MergeMergeable, Labels: []dashboard.Label{}, RequestedReviewerLogins: []string{},
		CreatedAt: now, UpdatedAt: now,
	}}

	return res
}

func (s *shippedSource) ListReleases(context.Context, string, string) ([]dashboard.PublishedRelease, error) {
	s.reads.Add(1)

	return []dashboard.PublishedRelease{{
		Forge: dashboard.ForgeForgejo, Repo: "o/r", ID: 1, Tag: "v1.0.0", Name: "First", URL: "https://git.example.com/o/r/releases/tag/v1.0.0",
		PublishedAt: time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC),
		Refs:        []dashboard.IssueRef{{Repo: "o/r", Number: 12}, {Repo: "o/r", Number: 14}},
	}}, nil
}

func shippedTags(t *testing.T, body map[string]any, list string, number float64) ([]any, bool) {
	t.Helper()

	items, _ := body[list].([]any)
	for _, raw := range items {
		item, _ := raw.(map[string]any)
		if item["number"] == number {
			shipped, ok := item["shippedIn"].([]any)
			require.True(t, ok, "%s %v has no shippedIn array", list, number)

			return shipped, true
		}
	}

	return nil, false
}

func TestDashboard_AnIssueAndAPullRequestSayWhichReleaseShippedThem(t *testing.T) {
	t.Parallel()
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, &shippedSource{}, func(d *api.Deps) {
		d.Service.SetReleases(d.SettingsStore, time.Hour)
	})
	var body map[string]any
	require.Eventually(t, func() bool {
		body = fetchDashboardWith(t, srvURL, cookie, "")
		shipped, ok := shippedTags(t, body, "issues", 12)

		return ok && len(shipped) == 1
	}, 10*time.Second, 10*time.Millisecond)

	issue, _ := shippedTags(t, body, "issues", 12)
	pr, _ := shippedTags(t, body, "pullRequests", 14)
	unreleased, found := shippedTags(t, body, "issues", 13)

	assert.Equal(t, "v1.0.0", issue[0].(map[string]any)["tag"])
	assert.Equal(t, "https://git.example.com/o/r/releases/tag/v1.0.0", issue[0].(map[string]any)["url"])
	assert.Equal(t, "v1.0.0", pr[0].(map[string]any)["tag"])
	assert.True(t, found)
	assert.Empty(t, unreleased)
}

// detailedShippedSource also reads issue details, which the dialog opens.
type detailedShippedSource struct{ shippedSource }

func (s *detailedShippedSource) GetIssueDetails(context.Context, string, string, int) (dashboard.IssueDetails, error) {
	return sampleIssueDetails(), nil
}

func TestIssueDetails_SaysWhichReleaseShippedTheIssue(t *testing.T) {
	t.Parallel()
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, &detailedShippedSource{}, func(d *api.Deps) {
		d.Service.SetReleases(d.SettingsStore, time.Hour)
	})
	var shipped []any
	require.Eventually(t, func() bool {
		resp := getIssueDetails(t, srvURL, cookie, "forgejo", "o/r", 12)
		var body map[string]any
		decoded := json.NewDecoder(resp.Body).Decode(&body)
		require.NoError(t, resp.Body.Close())
		if resp.StatusCode != http.StatusOK || decoded != nil {
			return false
		}
		shipped, _ = body["shippedIn"].([]any)

		return len(shipped) == 1
	}, 10*time.Second, 10*time.Millisecond)

	assert.Equal(t, "v1.0.0", shipped[0].(map[string]any)["tag"])
}
