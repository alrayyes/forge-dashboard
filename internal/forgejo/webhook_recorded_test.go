package forgejo_test

import (
	"io/fs"
	"net/http"
	"os"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// recorded is a delivery Forgejo sent, with its names and addresses replaced.
// Its file is named for the event.
func recorded(t *testing.T, event string) dashboard.Delivery {
	t.Helper()
	body, err := fs.ReadFile(os.DirFS("testdata/deliveries"), event+".json")
	require.NoError(t, err)
	h := http.Header{}
	h.Set("X-Forgejo-Event", event)

	return forgejo.ReadDelivery(h, body)
}

// One run that failed and was then run again until it passed: the rerun keeps
// the run's id and commit, so its delivery replaces what the first one said
// (#8233).
func TestReadDelivery_RecordedRunThatFailedAndPassedOnItsRerun(t *testing.T) {
	t.Parallel()

	for event, conclusion := range map[string]dashboard.CheckConclusion{
		"action_run_failure": dashboard.CheckConclusionFailure,
		"action_run_success": dashboard.CheckConclusionSuccess,
	} {
		t.Run(event, func(t *testing.T) {
			t.Parallel()

			d := recorded(t, event)

			assert.Equal(t, "octo/demo", d.FullName)
			assert.Equal(t, "https://forge.example", d.Instance)
			assert.Equal(t, dashboard.EventClassOther, d.Class)
			assert.Equal(t, &dashboard.RunFact{
				Forge: dashboard.ForgeForgejo, Repo: "octo/demo",
				Commit: "51c640b3d496200902c729ca63ebe196d6ef4098", RunID: 57638,
				Status: dashboard.CheckStatusCompleted, Conclusion: conclusion,
			}, d.Run)
		})
	}
}
