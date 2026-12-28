package push

import (
	"context"
	"net/url"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// AccessChanged says who can reach c's repository has grown. It names the
// repository and what happened, never the key's title or the login. Telling
// once is the caller's job.
func (s *Service) AccessChanged(ctx context.Context, c dashboard.AccessChange) {
	var happened string
	switch c.Kind {
	case dashboard.AccessDeployKey:
		happened = "a deploy key was added"
	case dashboard.AccessCollaborator:
		happened = "a collaborator was added"
	case dashboard.AccessPublic:
		happened = "it was made public"
	default:
		return
	}
	s.notify(ctx, func(p Preferences) bool { return p.AccessChanged }, Payload{
		Title: c.Repo + ": " + happened, Body: openBoard,
		Tag: "access:" + c.ID,
		URL: "/needs-you.html?" + url.Values{"access": {c.ID}}.Encode(),
	})
}
