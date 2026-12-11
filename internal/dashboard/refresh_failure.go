package dashboard

import (
	"context"
	"regexp"
	"strings"
	"time"
)

// RefreshFailure is the facts of one failed full refresh, for whoever keeps a
// record of them. Error is scrubbed of every address, host name, e-mail address
// and token-shaped string the dashboard knows to look for.
type RefreshFailure struct {
	At             time.Time
	Forge          Forge
	ErrorKind      ForgeErrorKind
	Error          string
	UpstreamStatus int
	// Path, Request and Fault are those of the forge's ForgeFailure.
	Path    FetchPath
	Request FailedRequest
	Fault   Fault
	// Consecutive is how many refreshes in a row have failed or missed.
	Consecutive int
	LastReadAt  *time.Time
	// Installation is the GitHub App installation this is about, zero for the
	// forge as a whole.
	Installation int64
}

// RefreshFailureRecorder is where the aggregator hands each failed full
// refresh. It must not block: the aggregator calls it while a refresh is being
// applied.
type RefreshFailureRecorder interface {
	RecordRefreshFailure(ctx context.Context, f RefreshFailure)
}

// WithRefreshFailureRecorder makes the aggregator hand r every full refresh
// that asked a forge and got no answer (#6741). Without it, nothing is
// recorded.
func WithRefreshFailureRecorder(r RefreshFailureRecorder) AggregatorOption {
	return func(a *Aggregator) { a.failures = r }
}

// recordFailedRefresh hands the recorder the failed refresh of forge as the
// snapshot snap now shows it: one failure for the forge, and one for each App
// installation that failed inside it. It records what logFailedRefresh logs,
// with the facts the settled health adds (how many in a row, when the forge was
// last read).
func (a *Aggregator) recordFailedRefresh(ctx context.Context, sr sourceResult, forge Forge, snap Snapshot) {
	if a.failures == nil || !failedRefresh(sr) {
		return
	}
	var health ForgeHealth
	for _, h := range snap.Forges {
		if h.Forge == forge {
			health = h
		}
	}
	f := RefreshFailure{
		At: time.Now(), Forge: forge, ErrorKind: health.ErrorKind,
		Error: scrubAddresses(health.Error), UpstreamStatus: health.UpstreamStatus,
	}
	if h := health.Failure; h != nil {
		f.Path, f.Request, f.Fault, f.Consecutive, f.LastReadAt = h.Path, h.Request, h.Fault, h.Consecutive, h.LastReadAt
	}
	a.failures.RecordRefreshFailure(ctx, f)
	for _, inst := range health.FailedInstallations {
		a.failures.RecordRefreshFailure(ctx, RefreshFailure{At: f.At, Forge: forge, ErrorKind: inst.ErrorKind, Installation: inst.InstallationID})
	}
}

// failedRefresh is whether sr is a refresh that asked a forge and got no
// answer, a forge still starting not counting yet.
func failedRefresh(sr sourceResult) bool {
	return sr.asked && !sr.Health.Reachable && !sr.Health.Starting
}

// addressPatterns are what an error text names that says where a forge is, in
// the order they are replaced: a longer form goes before the part inside it.
// The web's loadFailureText takes out the same.
var addressPatterns = []*regexp.Regexp{
	regexp.MustCompile(`(?i)\b(?:bearer|basic|token)\s+[A-Za-z0-9._~+/=-]{6,}`),
	regexp.MustCompile(`\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{6,}`),
	regexp.MustCompile(`(?i)\b(?:access_token|refresh_token|client_secret|password|secret|token)=[^\s&"']+`),
	regexp.MustCompile(`\b[A-Za-z0-9+/_-]{32,}={0,2}`),
	regexp.MustCompile(`(?i)https?://[^\s"'<>)\]]+`),
	regexp.MustCompile(`(?i)[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}`),
	regexp.MustCompile(`(?i)\[[0-9a-f:.]+\](?::\d+)?`),
	regexp.MustCompile(`(?i)\b(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}\b`),
	regexp.MustCompile(`(?i)(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?::(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?`),
	regexp.MustCompile(`\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b`),
	regexp.MustCompile(`(?i)\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?\b`),
	regexp.MustCompile(`(?i)\b[a-z][a-z0-9-]*:\d{2,5}\b`),
}

var lookupPattern = regexp.MustCompile(`(?i)\b(lookup )\S+`)

// scrubAddresses is text with every address, host name and e-mail address
// replaced by "[address]". Token-shaped strings go the same way.
func scrubAddresses(text string) string {
	for _, re := range addressPatterns {
		text = re.ReplaceAllString(text, "[address]")
	}

	return strings.TrimSpace(lookupPattern.ReplaceAllString(text, "${1}[address]"))
}
