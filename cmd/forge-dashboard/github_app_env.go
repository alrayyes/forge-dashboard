package main

// ignoredGitHubAppEnv are the variables that configured a GitHub App before
// #8438. Only an App saved in the board does now.
var ignoredGitHubAppEnv = []string{
	"GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY_BASE64", "GITHUB_APP_SLUG",
	"GITHUB_APP_CLIENT_ID", "GITHUB_APP_CLIENT_SECRET",
}

// warnIgnoredGitHubAppEnv says once at start which of them are still set.
func warnIgnoredGitHubAppEnv(getenv func(string) string) {
	warnIgnoredEnv(getenv, ignoredGitHubAppEnv,
		"GitHub App variables are no longer read; enter the App under Settings and remove them")
}
