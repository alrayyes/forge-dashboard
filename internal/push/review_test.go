package push_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func reviewRequest() dashboard.ReviewRequest {
	return dashboard.ReviewRequest{
		At: time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC), Forge: dashboard.ForgeGitHub,
		Repo: "octo-demo/widgets", Number: 7, Reviewer: "octo-owner",
	}
}

func ownerIs(logins map[dashboard.Forge]string) push.OwnLogins {
	return func(_ context.Context, f dashboard.Forge) string { return logins[f] }
}

func reviewService(t *testing.T) (*push.Service, *fakeSender) {
	t.Helper()
	svc, _, sender := newService(t)
	svc.SetOwnLogins(ownerIs(map[dashboard.Forge]string{dashboard.ForgeGitHub: "octo-owner"}))
	require.NoError(t, svc.Subscribe(t.Context(), phone))

	return svc, sender
}

func TestService_AReviewRequestedOfTheOwnerNamesTheRepoAndThePullRequestNumber(t *testing.T) {
	t.Parallel()
	svc, sender := reviewService(t)

	svc.ReviewRequested(t.Context(), reviewRequest())

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "octo-demo/widgets: your review is requested", got.Title)
	assert.Equal(t, "Pull request #7", got.Body)
	assert.Equal(t, "review:github:octo-demo/widgets#7", got.Tag)
	// The address the pull request's dialog opens from.
	assert.Equal(t, "/pull-requests.html?pr=github/octo-demo/widgets/7", got.URL)
}

func TestService_AReviewRequestedOfSomeoneElseSendsNothing(t *testing.T) {
	t.Parallel()
	svc, sender := reviewService(t)
	r := reviewRequest()
	r.Reviewer = "someone-else"

	svc.ReviewRequested(t.Context(), r)

	assert.Zero(t, sender.count())
}

func TestService_TheOwnersLoginMatchesWithoutRegardToCase(t *testing.T) {
	t.Parallel()
	svc, sender := reviewService(t)
	r := reviewRequest()
	r.Reviewer = "Octo-Owner"

	svc.ReviewRequested(t.Context(), r)

	assert.Equal(t, 1, sender.count())
}

func TestService_AReviewRequestOnAForgeWithNoKnownLoginSendsNothing(t *testing.T) {
	t.Parallel()
	svc, sender := reviewService(t)
	r := reviewRequest()
	r.Forge, r.Reviewer = dashboard.ForgeForgejo, ""

	svc.ReviewRequested(t.Context(), r)

	assert.Zero(t, sender.count(), "an empty login must not match an empty reviewer")
}

func TestService_ReviewRequestsAreSilentUntilTheOwnerIsKnown(t *testing.T) {
	t.Parallel()
	svc, _, sender := newService(t)
	require.NoError(t, svc.Subscribe(t.Context(), phone))

	svc.ReviewRequested(t.Context(), reviewRequest())

	assert.Zero(t, sender.count())
}

func TestService_AReviewRequestKindTurnedOffSendsNothing(t *testing.T) {
	t.Parallel()
	svc, sender := reviewService(t)
	prefs := push.DefaultPreferences()
	prefs.ReviewRequested = false
	require.NoError(t, svc.SetPreferences(t.Context(), prefs))

	svc.ReviewRequested(t.Context(), reviewRequest())

	assert.Zero(t, sender.count())
}
