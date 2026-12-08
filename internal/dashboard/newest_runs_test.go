package dashboard_test

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fixtureCheck is one check of a case in testdata/newest_runs.json. The page's
// tests read the same file (web/src/lib/check-fold-newest.test.ts), so the two
// sides of the rule cannot drift apart.
type fixtureCheck struct {
	Name          string `json:"name"`
	RunName       string `json:"runName"`
	Workflow      string `json:"workflow"`
	RunNumber     int64  `json:"runNumber"`
	RunAttempt    int64  `json:"runAttempt"`
	JobAttempt    int64  `json:"jobAttempt"`
	RunID         int64  `json:"runId"`
	RunConclusion string `json:"runConclusion"`
}

type fixtureCase struct {
	Name   string         `json:"name"`
	Checks []fixtureCheck `json:"checks"`
	Keep   []string       `json:"keep"`
}

func (f fixtureCheck) check() dashboard.Check {
	c := dashboard.Check{Name: f.Name, RunID: f.RunID, RunName: f.RunName, Workflow: f.Workflow, RunNumber: f.RunNumber, RunAttempt: f.RunAttempt, JobAttempt: f.JobAttempt}
	if f.RunConclusion != "" {
		c.Run = &dashboard.RunFacts{
			Status:     dashboard.CheckStatusCompleted,
			Conclusion: dashboard.CheckConclusion(f.RunConclusion),
		}
	}

	return c
}

func labels(checks []dashboard.Check) []string {
	out := []string{}
	for _, c := range checks {
		out = append(out, fmt.Sprintf("%s@%s#%d.%d", c.Name, c.RunName, c.RunNumber, c.RunAttempt))
	}

	return out
}

func TestNewestRuns_KeepsWhatTheSharedFixtureSays(t *testing.T) {
	t.Parallel()

	raw, err := os.ReadFile("testdata/newest_runs.json")
	require.NoError(t, err)
	var cases []fixtureCase
	require.NoError(t, json.Unmarshal(raw, &cases))
	require.NotEmpty(t, cases)

	for _, tc := range cases {
		t.Run(tc.Name, func(t *testing.T) {
			t.Parallel()

			checks := make([]dashboard.Check, 0, len(tc.Checks))
			for _, f := range tc.Checks {
				checks = append(checks, f.check())
			}

			assert.Equal(t, tc.Keep, labels(dashboard.NewestRuns(checks)))
		})
	}
}

func TestNewestRuns_ChecksWithoutAWorkflowAreNeverSuperseded(t *testing.T) {
	t.Parallel()

	checks := []dashboard.Check{{Name: "codecov"}, {Name: "codecov"}, {Name: "x", RunID: 5}}

	assert.Equal(t, []bool{false, false, false}, dashboard.SupersededRuns(checks))
}

// A "run-name:" workflow's run is named for its title, so the title says nothing
// about which workflow ran. The workflow's id does, or failing that its name.
func TestSupersededRuns_GroupsByWorkflowNotByRunTitle(t *testing.T) {
	t.Parallel()

	run := func(title, workflow string, id, number int64) dashboard.Check {
		return dashboard.Check{Name: "test", RunName: title, Workflow: workflow, WorkflowID: id, RunNumber: number}
	}
	for name, tc := range map[string]struct {
		older, newer dashboard.Check
		superseded   bool
	}{
		"two workflows sharing a title, by id":   {run("Release 1.2", "", 1, 5), run("Release 1.2", "", 2, 6), false},
		"two workflows sharing a title, by name": {run("Release 1.2", "build", 0, 5), run("Release 1.2", "publish", 0, 6), false},
		"two workflows sharing a name":           {run("ci", "ci", 1, 5), run("ci", "ci", 2, 6), false},
		"one workflow, two titles, by id":        {run("Deploy a", "", 1, 5), run("Deploy b", "", 1, 6), true},
		"one workflow, two titles, by name":      {run("Deploy a", "deploy", 0, 5), run("Deploy b", "deploy", 0, 6), true},
		"one id, name read for one run only":     {run("Deploy a", "", 1, 5), run("Deploy b", "deploy", 1, 6), true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got := dashboard.SupersededRuns([]dashboard.Check{tc.older, tc.newer})

			assert.Equal(t, []bool{tc.superseded, false}, got)
		})
	}
}

// A run number alone does not say which workflow ran, so two such checks are not
// two runs of one.
func TestSupersededRuns_ARunNumberWithoutAWorkflowSupersedesNothing(t *testing.T) {
	t.Parallel()

	checks := []dashboard.Check{{Name: "test", RunNumber: 5}, {Name: "test", RunNumber: 6}}

	assert.Equal(t, []bool{false, false}, dashboard.SupersededRuns(checks))
}
