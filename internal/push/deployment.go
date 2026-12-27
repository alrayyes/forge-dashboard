package push

import (
	"context"
	"fmt"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// DeploymentFailed says a deployment of repo to environment failed. It names
// the repository, never a title. Telling once is the caller's job.
func (s *Service) DeploymentFailed(ctx context.Context, forge dashboard.Forge, repo, environment string) {
	s.notify(ctx, func(p Preferences) bool { return p.DeploymentFailed }, Payload{
		Title: repo + ": a deployment failed", Body: openBoard,
		Tag: fmt.Sprintf("deployment:%s:%s:%s", forge, repo, environment),
		URL: lineURL("deployment", forge, repo, environment),
	})
}
