package push

import (
	"context"
	"fmt"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// SecurityAlert sends a notification when a repository has security alerts that
// were not open before. It names the repository, how many and the severity,
// never what an alert is about: anyone can read a lock screen.
func (s *Service) SecurityAlert(ctx context.Context, a dashboard.SecurityAlert) {
	title, body := a.Repo+": a new security alert", openBoard
	tag := "alert:"
	switch a.Kind {
	case dashboard.SecurityAlertSecret:
		// A fixed sentence: nothing of the secret or its type is known here.
		body, tag = "A secret was found", "alert:secret:"
	case dashboard.SecurityAlertCodeScanning:
		tag = "alert:codeScanning:"
	case dashboard.SecurityAlertDependency:
	}
	worst := severityWord(a.Severity)
	if a.New > 1 {
		title = fmt.Sprintf("%s: %d new security alerts", a.Repo, a.New)
	}
	switch {
	case worst == "":
	case a.New > 1:
		body = "The worst is " + string(a.Severity)
	default:
		body = worst + " severity"
	}
	s.notify(ctx, func(p Preferences) bool { return p.SecurityAlert }, Payload{
		Title: title, Body: body,
		// A second alert of one kind on the same repository replaces the first.
		Tag: fmt.Sprintf("%s%s:%s", tag, a.Forge, a.Repo), URL: dialogURL(a.Forge, a.Repo, dialogAlerts),
	})
}

// openBoard is what a notice says when it has nothing more to add.
const openBoard = "Open Forge Board to see it"

// severityWord is the capitalised word for a severity the dashboard knows, and
// "" for anything else, so only a fixed word reaches a lock screen.
func severityWord(s dashboard.AdvisorySeverity) string {
	switch s {
	case dashboard.SeverityLow:
		return "Low"
	case dashboard.SeverityMedium:
		return "Medium"
	case dashboard.SeverityHigh:
		return "High"
	case dashboard.SeverityCritical:
		return "Critical"
	default:
		return ""
	}
}
