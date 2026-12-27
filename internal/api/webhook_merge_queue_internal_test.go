package api

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestQuietOwnQueueExit(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, login, by string
		reason          dashboard.MergeQueueReason
		quiet           bool
	}{
		{"removed by the viewer", "Octo-Owner", "octo-owner", dashboard.MergeQueueRemoved, true},
		{"removed by someone else", "octo-owner", "hubot", dashboard.MergeQueueRemoved, false},
		{"dropped by the queue on the viewer's push", "octo-owner", "octo-owner", dashboard.MergeQueueChecksFailed, false},
		{"the viewer's login isn't known", "", "", dashboard.MergeQueueRemoved, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			change := &dashboard.RepoChange{QueueExit: &dashboard.QueueExit{Number: 1, Reason: tc.reason, By: tc.by}}

			quietOwnQueueExit(change, tc.login)

			assert.Equal(t, tc.quiet, change.QueueExit.Quiet)
		})
	}
}
