package dashboard

import (
	"slices"
	"strings"
)

// botLogins are the accounts that are bots by name, where the forge's answer
// doesn't say so: the bare slugs GitHub's GraphQL gives its apps, Renovate's
// own account and the user Forgejo's Actions writes as.
var botLogins = []string{"dependabot", "forgejo-actions", "renovate", "renovatebot"}

// IsBotAuthor reports whether login is a bot's: the forge says so, the login
// carries REST's "[bot]" suffix or is a known bot's, or the user named it as a
// Renovate account in Settings. Forge logins aren't case sensitive.
func IsBotAuthor(login string, forgeSaysBot bool, renovateAuthors []string) bool {
	if forgeSaysBot || strings.HasSuffix(login, "[bot]") {
		return true
	}
	same := func(other string) bool { return login != "" && strings.EqualFold(login, other) }

	return slices.ContainsFunc(botLogins, same) || slices.ContainsFunc(renovateAuthors, same)
}
