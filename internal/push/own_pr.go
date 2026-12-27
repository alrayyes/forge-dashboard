package push

import (
	"context"
	"fmt"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// OwnPullRequestKind is what now waits on the owner on their own pull request.
type OwnPullRequestKind string

// The kinds, as their notification tags name them.
const (
	OwnChangesRequested OwnPullRequestKind = "own-changes"
	OwnChecksFailed     OwnPullRequestKind = "own-checks"
	OwnConflict         OwnPullRequestKind = "own-conflict"
)

// OwnPullRequest says the owner's pull request repo#number waits on them. It
// names the number, never the title. Telling once is the caller's job.
func (s *Service) OwnPullRequest(ctx context.Context, forge dashboard.Forge, repo string, number int, kind OwnPullRequestKind) {
	var what string
	var wanted func(Preferences) bool
	switch kind {
	case OwnChangesRequested:
		what, wanted = "changes were requested on your pull request", func(p Preferences) bool { return p.OwnChangesRequested }
	case OwnChecksFailed:
		what, wanted = "checks failed on your pull request", func(p Preferences) bool { return p.OwnChecksFailed }
	case OwnConflict:
		what, wanted = "your pull request has a merge conflict", func(p Preferences) bool { return p.OwnConflict }
	default:
		return
	}
	s.notify(ctx, wanted, Payload{
		Title: repo + ": " + what,
		Body:  fmt.Sprintf("Pull request #%d", number),
		Tag:   fmt.Sprintf("%s:%s:%s#%d", kind, forge, repo, number),
		URL:   pullRequestURL(forge, repo, number),
	})
}
