package push

import (
	"context"
	"fmt"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// ScheduledRunFailed sends a notification when a scheduled workflow starts
// failing. It names the repository and what happened, never a title. Telling
// once per streak is the caller's job, since it has to survive a restart.
func (s *Service) ScheduledRunFailed(ctx context.Context, run dashboard.ScheduledRun) {
	s.notify(ctx, func(p Preferences) bool { return p.ScheduledRunFailed }, Payload{
		Title: run.Repo + ": a scheduled run failed", Body: openBoard,
		Tag: fmt.Sprintf("scheduled:%s:%s:%s", run.Forge, run.Repo, run.Workflow),
		URL: branchURL(run.Forge, run.Repo),
	})
}
