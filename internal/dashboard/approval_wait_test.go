package dashboard_test

import (
	"encoding/json"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A pull request built without an answer says "unknown", never "no": a row
// nobody asked about must not read as approved.
func TestApprovalWait_JSON(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		in   dashboard.ApprovalWait
		want string
	}{
		{"waiting", dashboard.ApprovalWaitWaiting, `"waiting"`},
		{"not_waiting", dashboard.ApprovalWaitNotWaiting, `"not_waiting"`},
		{"unknown", dashboard.ApprovalWaitUnknown, `"unknown"`},
		{"no answer given", "", `"unknown"`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			got, err := json.Marshal(tt.in)

			require.NoError(t, err)
			assert.JSONEq(t, tt.want, string(got))
		})
	}
}

func TestPullRequest_SendsRunAwaitingApproval(t *testing.T) {
	t.Parallel()

	got, err := json.Marshal(dashboard.PullRequest{})

	require.NoError(t, err)
	assert.Contains(t, string(got), `"runAwaitingApproval":"unknown"`)
}
