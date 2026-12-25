package main

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestWarnIgnoredForgejoOAuthEnv_NamesWhatIsSetAndNoValue(t *testing.T) {
	logged := captureLog(t)
	env := map[string]string{
		"FORGEJO_OAUTH_CLIENT_ID":     "ID-VALUE",
		"FORGEJO_OAUTH_CLIENT_SECRET": "SECRET-VALUE",
	}

	warnIgnoredForgejoOAuthEnv(func(name string) string { return env[name] })

	for _, name := range []string{"FORGEJO_OAUTH_CLIENT_ID", "FORGEJO_OAUTH_CLIENT_SECRET", "Settings"} {
		assert.Contains(t, logged.String(), name)
	}
	assert.NotContains(t, logged.String(), "VALUE")
}

func TestWarnIgnoredForgejoOAuthEnv_SaysNothingWhenNoneIsSet(t *testing.T) {
	logged := captureLog(t)

	warnIgnoredForgejoOAuthEnv(func(string) string { return "" })

	assert.Empty(t, logged.String())
}

type clientlessLinkDropper struct {
	dropped bool
	err     error
}

func (d clientlessLinkDropper) DropForgejoLinkWithoutClient(context.Context) (bool, error) {
	return d.dropped, d.err
}

func TestDropServerClientForgejoLink_SaysToLinkAgain(t *testing.T) {
	logged := captureLog(t)

	require.NoError(t, dropServerClientForgejoLink(t.Context(), clientlessLinkDropper{dropped: true}))

	assert.Contains(t, logged.String(), "Settings")
}

func TestDropServerClientForgejoLink_SaysNothingWithNoSuchLink(t *testing.T) {
	logged := captureLog(t)

	require.NoError(t, dropServerClientForgejoLink(t.Context(), clientlessLinkDropper{}))

	assert.Empty(t, logged.String())
}

func TestDropServerClientForgejoLink_StopsTheStartWhenTheStoreCannotAnswer(t *testing.T) {
	cause := errors.New("locked")

	require.ErrorIs(t, dropServerClientForgejoLink(t.Context(), clientlessLinkDropper{err: cause}), cause)
}
