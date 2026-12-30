package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type listedInactive struct {
	listedNeedsYou
	Workflow string `json:"workflow"`
	Name     string `json:"name"`
	URL      string `json:"url"`
}

func (s *scheduledServer) inactive() []listedInactive {
	s.t.Helper()
	req, got := record(s.t, http.MethodGet, s.url+"/api/v1/main-branches", s.cookie)
	require.Equal(s.t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(s.t, req, got)
	var body struct {
		Branches []struct {
			InactiveSchedules []listedInactive `json:"inactiveSchedules"`
		} `json:"branches"`
	}
	require.NoError(s.t, json.Unmarshal(got.body, &body))
	require.Len(s.t, body.Branches, 1)

	return body.Branches[0].InactiveSchedules
}

func TestMainBranches_ListAWorkflowTurnedOffForInactivity(t *testing.T) {
	t.Parallel()
	s := newScheduledServer(t)
	s.inactive()
	s.schedule(dashboard.WorkflowDisabledInactivity, true)

	got := s.inactive()
	require.Len(t, got, 1)
	assert.Equal(t, "nightly.yml", got[0].Workflow)
	assert.Equal(t, "Nightly tests", got[0].Name)
	assert.Equal(t, "https://github.com/demo-lab/portal/actions/workflows/nightly.yml", got[0].URL)
	assert.NotEmpty(t, got[0].HideID)
	assert.False(t, got[0].Hidden)
	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: 1, Urgent: 0, Unread: []string{}})
}

func TestMainBranches_ListNoWorkflowTurnedOffByHandOrInAFork(t *testing.T) {
	t.Parallel()
	for _, state := range []dashboard.WorkflowState{
		dashboard.WorkflowActive, dashboard.WorkflowDisabledManually,
		dashboard.WorkflowDisabledFork, dashboard.WorkflowStateUnknown,
	} {
		t.Run(string(state), func(t *testing.T) {
			t.Parallel()
			s := newScheduledServer(t)
			s.inactive()
			s.schedule(state, true)

			assert.Empty(t, s.inactive())
			waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: 0, Urgent: 0, Unread: []string{}})
		})
	}
}

func TestNeedsYouHide_AnInactiveWorkflowStaysHiddenUntilItIsTurnedOn(t *testing.T) {
	t.Parallel()
	s := newScheduledServer(t)
	s.inactive()
	s.schedule(dashboard.WorkflowDisabledInactivity, true)
	id := s.inactive()[0].HideID

	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", demoHide("inactiveSchedule", id)))
	waitForNeedsYou(t, s.url, s.cookie, needsYouCount{Total: 0, Urgent: 0, Unread: []string{}})

	// A later read, a day on and with other cron lines, is still the same one.
	s.keep(dashboard.WorkflowDisabledInactivity, "0 5 * * *", day(25, 0))
	again := s.inactive()
	require.Len(t, again, 1)
	assert.True(t, again[0].Hidden)
	assert.Equal(t, id, again[0].HideID)

	s.keep(dashboard.WorkflowActive, "0 5 * * *", day(26, 0))
	assert.Empty(t, s.inactive(), "it was turned on")

	s.keep(dashboard.WorkflowDisabledInactivity, "0 5 * * *", day(27, 0))
	off := s.inactive()
	require.Len(t, off, 1)
	assert.False(t, off[0].Hidden)
	assert.NotEqual(t, id, off[0].HideID)
}

// A removed workflow, or a reconnected forge, leaves nothing kept, so the one
// read next is new: its hide must not be the old one's.
func TestNeedsYouHide_AnInactiveWorkflowAddedAgainIsNotHidden(t *testing.T) {
	t.Parallel()
	s := newScheduledServer(t)
	s.inactive()
	s.schedule(dashboard.WorkflowDisabledInactivity, true)
	id := s.inactive()[0].HideID
	require.Equal(t, http.StatusNoContent, s.post("/api/v1/needs-you/hide", demoHide("inactiveSchedule", id)))

	require.NoError(t, s.store.SaveWorkflowSchedules(t.Context(), dashboard.ForgeGitHub, "demo-lab/portal", "h", nil, day(25, 0)))
	s.keep(dashboard.WorkflowActive, "0 2 * * *", day(26, 0))
	s.keep(dashboard.WorkflowDisabledInactivity, "0 2 * * *", day(27, 0))

	off := s.inactive()
	require.Len(t, off, 1)
	assert.False(t, off[0].Hidden)
	assert.NotEqual(t, id, off[0].HideID)
}
