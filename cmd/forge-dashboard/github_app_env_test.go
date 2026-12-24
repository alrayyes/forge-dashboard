package main

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestWarnIgnoredGitHubAppEnv_NamesWhatIsSetAndNoValue(t *testing.T) {
	logged := captureLog(t)
	env := map[string]string{
		"GITHUB_APP_ID":                 "ID-VALUE",
		"GITHUB_APP_PRIVATE_KEY_BASE64": "KEY-VALUE",
		"GITHUB_APP_CLIENT_SECRET":      "SECRET-VALUE",
		"GITHUB_APP_CLIENT_ID":          "",
	}

	warnIgnoredGitHubAppEnv(func(name string) string { return env[name] })

	for _, name := range []string{"GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY_BASE64", "GITHUB_APP_CLIENT_SECRET", "Settings"} {
		assert.Contains(t, logged.String(), name)
	}
	assert.NotContains(t, logged.String(), "GITHUB_APP_CLIENT_ID", "empty is unset")
	assert.NotContains(t, logged.String(), "GITHUB_APP_SLUG")
	assert.NotContains(t, logged.String(), "VALUE")
}

func TestWarnIgnoredGitHubAppEnv_SaysNothingWhenNoneIsSet(t *testing.T) {
	logged := captureLog(t)

	warnIgnoredGitHubAppEnv(func(string) string { return "" })

	assert.Empty(t, logged.String())
}
