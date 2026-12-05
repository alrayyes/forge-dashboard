package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// An alert that was just opened states which alert it is, how serious, and
// when, in no forge's words. One that was closed states only which alert it is,
// so a later read is not set against an alert that is gone.
func TestReadDelivery_AnAlertStatesItsNumberSeverityAndWhen(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"default_branch":"main"}`
	alert := func(severity string) string {
		return `"alert":{"number":7,"updated_at":"` + when + `","security_advisory":{"severity":"` + severity + `"}}`
	}
	for name, tc := range map[string]struct {
		action, alert string
		severity      dashboard.AdvisorySeverity
		at            int64
	}{
		"created":              {"created", alert("high"), dashboard.SeverityHigh, whenUnix},
		"reopened":             {"reopened", alert("critical"), dashboard.SeverityCritical, whenUnix},
		"auto reopened":        {"auto_reopened", alert("low"), dashboard.SeverityLow, whenUnix},
		"reintroduced":         {"reintroduced", alert("moderate"), dashboard.SeverityMedium, whenUnix},
		"severity not known":   {"created", alert("odd"), "", whenUnix},
		"fixed":                {"fixed", alert("high"), "", whenUnix},
		"dismissed":            {"dismissed", alert("high"), "", whenUnix},
		"auto dismissed":       {"auto_dismissed", alert("high"), "", whenUnix},
		"withdrawn":            {"withdrawn", alert("high"), "", whenUnix},
		"time that can't read": {"created", `"alert":{"number":7,"updated_at":"soon","security_advisory":{"severity":"high"}}`, dashboard.SeverityHigh, 0},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := delivery("dependabot_alert", `{"action":"`+tc.action+`",`+tc.alert+`,`+repo+`}`)

			require.NotNil(t, d.Change)
			require.Len(t, d.Change.Facts, 1)
			f := d.Change.Facts[0]
			assert.Equal(t, dashboard.FactAdvisory, f.Kind)
			assert.Equal(t, 7, f.Number)
			assert.Equal(t, tc.severity, f.Severity)
			assert.Equal(t, tc.at, f.At)
		})
	}
}
