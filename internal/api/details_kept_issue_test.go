package api_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestIssueDetails_CachedAfterALiveReadIsCurrent(t *testing.T) {
	t.Parallel()
	source := &fakeIssueDetailerSource{forge: dashboard.ForgeGitHub, details: sampleIssueDetails()}
	f := &keptDetailsFixture{t: t, issues: source}
	f.url, f.cookie, f.svc = newTestServerWithService(t, source, func(_ time.Duration, fn func()) func() bool {
		return time.AfterFunc(time.Millisecond, fn).Stop
	})
	require.Eventually(t, f.svc.Running, 2*time.Second, 5*time.Millisecond)
	f.get("/api/v1/issues/details", false)

	_, body := f.get("/api/v1/issues/details", true)

	assert.Equal(t, true, body["current"])
}

func TestIssueDetails_CachedAfterALabelDeliveryIsNotCurrent(t *testing.T) {
	t.Parallel()
	source := &fakeIssueDetailerSource{forge: dashboard.ForgeGitHub, details: sampleIssueDetails()}
	f := &keptDetailsFixture{t: t, issues: source}
	f.url, f.cookie, f.svc = newTestServerWithService(t, source, func(_ time.Duration, fn func()) func() bool {
		return time.AfterFunc(time.Millisecond, fn).Stop
	})
	require.Eventually(t, f.svc.Running, 2*time.Second, 5*time.Millisecond)
	f.get("/api/v1/issues/details", false)
	f.svc.Delivered(dashboard.RepoChange{Forge: dashboard.ForgeGitHub, Repo: keptDetailsRepo, Facts: []dashboard.Fact{
		{Kind: dashboard.FactIssueLabels, Forge: dashboard.ForgeGitHub, Repo: keptDetailsRepo, Number: 7},
	}})

	_, body := f.get("/api/v1/issues/details", true)

	assert.NotContains(t, body, "current")
}
