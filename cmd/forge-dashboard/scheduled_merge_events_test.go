package main

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestScheduledMergeEvents(t *testing.T) {
	t.Parallel()
	for outcome, severity := range map[dashboard.ScheduledMergeOutcome]serverevent.Severity{
		dashboard.ScheduledMergeSeen:      serverevent.SeverityInfo,
		dashboard.ScheduledMergeNotMerged: serverevent.SeverityWarn,
	} {
		t.Run(string(outcome), func(t *testing.T) {
			t.Parallel()
			c := &captured{}

			scheduledMergeEvents{c}.RecordScheduledMerge(t.Context(), dashboard.ScheduledMergeEvent{
				Outcome: outcome, Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: 3,
				HeadSHA: "abc", MergeStatus: dashboard.MergeMergeable, CI: dashboard.CISuccess,
			})

			require.Len(t, c.events, 1)
			e := c.events[0]
			assert.Equal(t, serverevent.TypeScheduledMerge, e.Type)
			assert.Equal(t, string(outcome), e.Code)
			assert.Equal(t, severity, e.Severity)
			assert.Equal(t, map[string]string{
				"forge": "forgejo", "repo": "o/r", "number": "3",
				"head": "abc", "mergeStatus": "mergeable", "ci": "success",
			}, e.Attrs)
		})
	}
}
