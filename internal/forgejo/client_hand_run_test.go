package forgejo_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The run list holds every kind of run, so a run by hand is picked out of it,
// and one older than asked about ends the search.
func TestLastHandRun(t *testing.T) {
	t.Parallel()

	made := time.Date(2026, 12, 1, 2, 59, 0, 0, time.UTC)
	for name, tt := range map[string]struct {
		since time.Time
		pages [][]map[string]any
		want  int64
	}{
		"newest by hand":    {made, [][]map[string]any{{scheduleRunJSON(9, "schedule", "success"), scheduleRunJSON(8, "workflow_dispatch", "success")}}, 8},
		"on a later page":   {made, [][]map[string]any{{scheduleRunJSON(9, "push", "success")}, {scheduleRunJSON(8, "workflow_dispatch", "success")}}, 8},
		"none":              {made, [][]map[string]any{{scheduleRunJSON(9, "push", "success")}}, 0},
		"only from before":  {made.Add(time.Hour), [][]map[string]any{{scheduleRunJSON(9, "workflow_dispatch", "success")}}, 0},
		"on another branch": {made, [][]map[string]any{{branchHandRunJSON(9, "topic"), branchHandRunJSON(8, "main")}}, 8},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			client, _ := scheduleServer(t, len(tt.pages), tt.pages...)

			got, err := client.LastHandRun(t.Context(), "alrayyes", "a", "nightly.yml", "main", tt.since)

			require.NoError(t, err)
			if tt.want == 0 {
				assert.Nil(t, got)

				return
			}
			require.NotNil(t, got)
			assert.Equal(t, tt.want, got.ID)
			assert.Equal(t, "main", got.Branch)
		})
	}
}

func branchHandRunJSON(id int, branch string) map[string]any {
	run := scheduleRunJSON(id, "workflow_dispatch", "success")
	run["prettyref"] = branch

	return run
}
