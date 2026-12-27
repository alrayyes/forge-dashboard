package push

import (
	"context"
	"fmt"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// VulnerabilityReported says a vulnerability was privately reported to repo. id
// keeps one report's notification from replacing another's, and is never shown.
// A tap opens the repository's security alerts, which list the reports.
func (s *Service) VulnerabilityReported(ctx context.Context, forge dashboard.Forge, repo, id string) {
	s.notify(ctx, func(p Preferences) bool { return p.VulnerabilityReported }, Payload{
		Title: repo + ": a vulnerability was reported privately", Body: openBoard,
		Tag: fmt.Sprintf("report:%s:%s:%s", forge, repo, id),
		URL: dialogURL(forge, repo, dialogAlerts),
	})
}
