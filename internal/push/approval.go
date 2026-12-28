package push

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// WantsApprovals reports whether "a run waits for approval" is on, so a caller
// can skip the requests that would only feed it.
func (s *Service) WantsApprovals(ctx context.Context) bool {
	prefs, err := s.preferences(ctx)
	if err != nil {
		slog.Warn("push: not sent", "error", err)

		return false
	}

	return prefs.RunHeld
}

// ApprovalNeeded sends a notification for n. It names the repository and the
// pull request's number or the branch, never a title. Telling once per wait is
// the caller's job.
func (s *Service) ApprovalNeeded(ctx context.Context, n dashboard.ApprovalNotice) {
	what, waiting := "a run", "A run on %s is waiting to start"
	if n.Deployment {
		what, waiting = "a deployment", "A deployment on %s is waiting for review"
	}
	p := Payload{
		Title: n.Repo + ": " + what + " needs your approval",
		Tag:   "held:branch:" + string(n.Forge) + ":" + n.Repo,
		URL:   dialogURL(n.Forge, n.Repo, dialogPipeline),
	}
	switch {
	case n.PullRequest != 0:
		p.Body = fmt.Sprintf("Pull request #%d", n.PullRequest)
		p.Tag = fmt.Sprintf("held:%s:%s#%d", n.Forge, n.Repo, n.PullRequest)
		// Its checks dialog, where Approve is (#8762).
		p.URL = pullRequestURL(n.Forge, n.Repo, n.PullRequest) + "&open=" + dialogPipeline
	case n.Branch != "":
		p.Body = fmt.Sprintf(waiting, n.Branch)
	default:
		p.Body = openBoard
	}
	s.notify(ctx, func(p Preferences) bool { return p.RunHeld }, p)
}
