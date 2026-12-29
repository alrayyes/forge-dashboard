package workflowfile_test

import (
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/workflowfile"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParseSchedule(t *testing.T) {
	t.Parallel()

	got, ok := workflowfile.ParseSchedule("nightly.yml", []byte(`
name: Nightly
on:
  push:
  workflow_dispatch:
  schedule:
    - cron: "0 3 * * *"
    - cron: '0 4 * * 1'
      timezone: Europe/Amsterdam
`))

	require.True(t, ok)
	assert.Equal(t, dashboard.WorkflowSchedule{
		File: "nightly.yml", Name: "Nightly", Dispatchable: true,
		Schedules: []dashboard.CronLine{{Cron: "0 3 * * *"}, {Cron: "0 4 * * 1", Timezone: "Europe/Amsterdam"}},
	}, got)
}

func TestParseScheduleNamesAnUnnamedWorkflowByItsFile(t *testing.T) {
	t.Parallel()

	got, ok := workflowfile.ParseSchedule("a.yml", []byte("on:\n  schedule:\n    - cron: nonsense\n    - {}\n"))

	require.True(t, ok)
	assert.Equal(t, "a.yml", got.Name)
	assert.False(t, got.Dispatchable)
	// A line that can't be read stays, to be reported as such.
	assert.Equal(t, []dashboard.CronLine{{Cron: "nonsense"}, {}}, got.Schedules)
}

func TestParseScheduleRefusesWorkflowsWithout(t *testing.T) {
	t.Parallel()

	for name, content := range map[string]string{
		"a push":             "on: push\n",
		"a list of events":   "on: [push, workflow_dispatch]\n",
		"an empty schedule":  "on:\n  schedule: []\n",
		"a schedule mapping": "on:\n  schedule:\n    cron: '0 0 * * *'\n",
		"no triggers":        "name: x\n",
		"unreadable":         "on: [\n",
		"an empty file":      "",
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			_, ok := workflowfile.ParseSchedule("a.yml", []byte(content))
			assert.False(t, ok)
		})
	}
}

func TestParseScheduleBoundsWhatOneFilePutsIntoAListing(t *testing.T) {
	t.Parallel()

	got, ok := workflowfile.ParseSchedule("a.yml", []byte("on:\n  schedule:\n"+
		"    - cron: '"+strings.Repeat("0", 5000)+"'\n"+strings.Repeat("    - cron: '0 0 * * *'\n", 500)))

	require.True(t, ok)
	assert.Len(t, got.Schedules, 20)
	assert.Empty(t, got.Schedules[0].Cron)
}

func TestCacheScheduledReadsAFileOnce(t *testing.T) {
	t.Parallel()

	var cache workflowfile.Cache
	reads := 0
	read := func(string) ([]byte, error) {
		reads++

		return []byte("on:\n  schedule:\n    - cron: '0 0 * * *'\n"), nil
	}
	files := []workflowfile.File{{Name: "a.yml", SHA: "1"}, {Name: "notes.md", SHA: "2"}}

	for range 2 {
		got, err := cache.Scheduled(files, read)
		require.NoError(t, err)
		require.Len(t, got, 1)
	}
	assert.Equal(t, 1, reads)
	// The same file is read on its own account for running by hand.
	runnable, err := cache.Runnable(files, read)
	require.NoError(t, err)
	assert.Empty(t, runnable)
	assert.Equal(t, 2, reads)
}
