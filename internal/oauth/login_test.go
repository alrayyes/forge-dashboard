package oauth_test

import (
	"net/url"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestForgejo_FinishLogin_InstanceNotAnswering_IsUnreachable(t *testing.T) {
	t.Parallel()

	forge := newFakeForgejo(t)
	f := oauth.NewForgejo(t.Context(), "client-id", "client-secret", testRedirect, &memoryTokens{})
	raw, browser, err := f.BeginLogin(t.Context(), forge.server.URL, "198.51.100.1", "")
	require.NoError(t, err)
	u, err := url.Parse(raw)
	require.NoError(t, err)
	forge.server.Close()

	_, err = f.FinishLogin(t.Context(), u.Query().Get("state"), browser, goodCode)

	require.ErrorIs(t, err, oauth.ErrUnreachable)
	require.ErrorIs(t, err, oauth.ErrExchange)
	assert.NotContains(t, err.Error(), "client-secret")
}
