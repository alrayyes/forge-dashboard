package push

import (
	"context"
	"fmt"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// OwnLogins answers who the owner is on a forge, or "" when that isn't known
// yet. A request for anyone else is not the owner's to hear about.
type OwnLogins func(ctx context.Context, forge dashboard.Forge) string

// SetOwnLogins says how to tell a review request for the owner from one for
// someone else. Without it, no review request is announced. Call it before
// the first request arrives.
func (s *Service) SetOwnLogins(own OwnLogins) {
	s.own = own
}

// pullRequestURL opens the pull request's details, in the ?pr= form the
// dashboard's own links use.
func pullRequestURL(forge dashboard.Forge, repo string, number int) string {
	return fmt.Sprintf("/pull-requests.html?pr=%s/%s/%d", forge, repo, number)
}

// ReviewRequested sends a notification when r asks the owner for a review.
func (s *Service) ReviewRequested(ctx context.Context, r dashboard.ReviewRequest) {
	if s.own == nil {
		return
	}
	me := s.own(ctx, r.Forge)
	if me == "" || !strings.EqualFold(me, r.Reviewer) {
		return
	}
	s.notify(ctx, func(p Preferences) bool { return p.ReviewRequested }, Payload{
		Title: r.Repo + ": your review is requested",
		Body:  fmt.Sprintf("Pull request #%d", r.Number),
		// A second request for the same pull request replaces the first.
		Tag: fmt.Sprintf("review:%s:%s#%d", r.Forge, r.Repo, r.Number), URL: pullRequestURL(r.Forge, r.Repo, r.Number),
	})
}
