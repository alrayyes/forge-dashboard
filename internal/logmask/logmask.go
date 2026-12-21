// Package logmask takes what can be a credential out of text bound for a log.
// The access log, the panic line and the auth layer's own failure line all log
// error text that a driver or a forge client may have echoed a secret into, and
// each has to mask it the same way (#8174).
package logmask

import "regexp"

var (
	userInfoInURL = regexp.MustCompile(`(://)[^/\s@]+@`)
	queryInText   = regexp.MustCompile(`\?[^\s"'<>):,;]+`)
	bearerInText  = regexp.MustCompile(`(?i)\b(bearer|basic|token)\s+[A-Za-z0-9._~+/=-]{8,}`)
	tokenShape    = regexp.MustCompile(`\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[\w-]{10,}|[0-9a-f]{40})\b`)
	secretPair    = regexp.MustCompile(`(?i)\b(access_token|refresh_token|client_secret|id_token|password|secret|token|code|state|authorization|api_?key|session(?:_?id)?)(["']?\s*[=:]\s*["']?)[^\s"'&,;]+`)
)

// Text takes out of s a query string (an OAuth code travels in one), the user
// and password of a URL, a bearer or basic credential, a known token shape and
// the value of a key that names a secret, a session among them. Over-masking
// costs a word of context, under-masking costs a credential in a log that is
// read in the open.
func Text(s string) string {
	s = userInfoInURL.ReplaceAllString(s, "${1}")
	s = queryInText.ReplaceAllString(s, "?[masked]")
	s = bearerInText.ReplaceAllString(s, "${1} [masked]")
	s = tokenShape.ReplaceAllString(s, "[masked]")

	return secretPair.ReplaceAllString(s, "${1}${2}[masked]")
}
