package push_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestService_AnExpiringAccessTokenNoticeNamesOnlyTheOrganizationAndOpensTheBoard(t *testing.T) {
	t.Parallel()
	svc, sender := alertService(t)

	svc.AccessTokenExpiring(t.Context(), "demo-org", "11:2026-03-13")

	require.Equal(t, 1, sender.count())
	got := sender.sent[0].payload
	assert.Equal(t, "demo-org: an access token is about to expire", got.Title)
	assert.Equal(t, "/needs-you.html", got.URL)
}
