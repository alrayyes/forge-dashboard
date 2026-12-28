package push

import (
	"context"
	"fmt"
	"net/url"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// NoticePayload is what a mention or an assignment is told as: the repository
// and what happened, never the title. A tap opens its line under Needs you.
func NoticePayload(n dashboard.ForgeNotice) Payload {
	what := "mentioned"
	if n.Kind == dashboard.NoticeAssigned {
		what = "assigned"
	}
	item := "Issue"
	if n.IsPullRequest {
		item = "Pull request"
	}
	ref := fmt.Sprintf("%s:%s#%d", n.Forge, n.Repo, n.Number)

	return Payload{
		Title: n.Repo + ": you were " + what,
		Body:  fmt.Sprintf("%s #%d", item, n.Number),
		Tag:   "notice:" + ref,
		URL:   "/needs-you.html?" + url.Values{"notice": {ref}}.Encode(),
	}
}

// Noticed sends the notification for a mention or an assignment. Telling once
// is the caller's job.
func (s *Service) Noticed(ctx context.Context, n dashboard.ForgeNotice) {
	s.notify(ctx, func(p Preferences) bool { return p.MentionedOrAssigned }, NoticePayload(n))
}
