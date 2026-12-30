package api

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
)

// tallyReadAt is a tally that has read every list at *now, at revision 4 of
// one repository, on a clock the test moves by hand.
func tallyReadAt(now *time.Time) *needsTally {
	n := &needsTally{now: func() time.Time { return *now }}
	for _, list := range readNeedsLists {
		n.record(list, nil, false)
	}
	n.revision, n.repos, n.readAt = 4, 1, *now

	return n
}

func TestNeedsTally_Stale(t *testing.T) {
	t.Parallel()
	start := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)

	t.Run("a moved revision starts a read", func(t *testing.T) {
		t.Parallel()
		now := start

		assert.True(t, tallyReadAt(&now).stale(5, 1))
	})
	t.Run("a new followed repository starts a read", func(t *testing.T) {
		t.Parallel()
		now := start

		assert.True(t, tallyReadAt(&now).stale(4, 2))
	})
	t.Run("an unchanged board waits out one read", func(t *testing.T) {
		t.Parallel()
		now := start
		n := tallyReadAt(&now)
		before := n.stale(4, 1)
		now = now.Add(needsReadEvery)

		assert.Equal(t, []bool{false, true}, []bool{before, n.stale(4, 1)})
	})
	t.Run("a failed list is retried sooner", func(t *testing.T) {
		t.Parallel()
		now := start
		n := tallyReadAt(&now)
		n.record(listReports, nil, true)
		now = now.Add(needsRetryAfter)

		assert.True(t, n.stale(4, 1))
	})
}

func TestNeedsTally_Count(t *testing.T) {
	t.Parallel()
	count := func(t *testing.T, n *needsTally, in needsInputs) *needsYouCount {
		t.Helper()

		return n.count(in)
	}
	now := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)

	t.Run("says nothing until every list has been read", func(t *testing.T) {
		t.Parallel()
		n := &needsTally{}
		n.record(listLeakedSecrets, nil, false)

		assert.Nil(t, count(t, n, needsInputs{}))
	})
	t.Run("counts a forge notification, not as urgent", func(t *testing.T) {
		t.Parallel()
		at := now
		n := tallyReadAt(&at)
		n.record(listNotifications, []settings.HiddenItem{{Kind: settings.HiddenNotification, Forge: "forgejo", FullName: "o/a", ID: "1"}}, false)

		got := count(t, n, needsInputs{})

		assert.Equal(t, []int{1, 0}, []int{got.Total, got.Urgent})
	})
	t.Run("counts failed deployments and scheduled runs that aren't hidden", func(t *testing.T) {
		t.Parallel()
		at := now
		rows := []dashboard.MainBranch{{
			Deployments: []dashboard.MainBranchDeployment{
				{State: dashboard.DeploymentFailed},
				{State: dashboard.DeploymentFailed, Hidden: true},
			},
			ScheduledFailures: []dashboard.ScheduledFailure{{}},
		}}

		got := count(t, tallyReadAt(&at), needsInputs{branches: rows})

		assert.Equal(t, []int{2, 2}, []int{got.Total, got.Urgent})
	})
	t.Run("counts missed runs, inactive schedules and approvals, not as urgent", func(t *testing.T) {
		t.Parallel()
		at := now
		rows := []dashboard.MainBranch{{
			MissedSchedules:     []dashboard.MissedScheduledRun{{}},
			InactiveSchedules:   []dashboard.InactiveSchedule{{}},
			Approval:            &dashboard.Approval{},
			DeploymentApprovals: []dashboard.Approval{{}},
		}}

		got := count(t, tallyReadAt(&at), needsInputs{branches: rows})

		assert.Equal(t, []int{4, 0}, []int{got.Total, got.Urgent})
	})
	t.Run("a hidden failure leaves only warnings", func(t *testing.T) {
		t.Parallel()
		at := now
		rows := []dashboard.MainBranch{{
			Deployments:     []dashboard.MainBranchDeployment{{State: dashboard.DeploymentFailed, Hidden: true}},
			MissedSchedules: []dashboard.MissedScheduledRun{{}},
		}}

		got := count(t, tallyReadAt(&at), needsInputs{branches: rows})

		assert.Equal(t, []int{1, 0}, []int{got.Total, got.Urgent})
	})
	t.Run("names the lists of a forge that was only partly read", func(t *testing.T) {
		t.Parallel()
		at := now
		snap := dashboard.Snapshot{Forges: []dashboard.ForgeHealth{{Forge: dashboard.ForgeForgejo}}}

		got := count(t, tallyReadAt(&at), needsInputs{snap: snap})

		assert.Equal(t, []needsList{listOfflineRunners, listPushMirrors, listNotifications, listMainBranches}, got.Unread)
	})
}

func TestNeedsTally_Record(t *testing.T) {
	t.Parallel()
	alert := func(id string) []settings.HiddenItem {
		return []settings.HiddenItem{{Kind: settings.HiddenSecretAlert, Forge: "github", FullName: "o/a", ID: id}}
	}

	t.Run("says only when something changed", func(t *testing.T) {
		t.Parallel()
		n := &needsTally{}

		got := []bool{
			n.record(listLeakedSecrets, alert("1"), false),
			n.record(listLeakedSecrets, alert("1"), false),
			n.record(listLeakedSecrets, alert("2"), false),
		}

		assert.Equal(t, []bool{true, false, true}, got)
	})
	t.Run("a read that answered some repositories replaces the lines", func(t *testing.T) {
		t.Parallel()
		n := &needsTally{}
		n.record(listLeakedSecrets, alert("1"), false)
		n.record(listLeakedSecrets, []settings.HiddenItem{}, true)

		assert.Zero(t, n.leakedSecrets())
	})
	t.Run("a read that failed with nothing keeps the lines", func(t *testing.T) {
		t.Parallel()
		n := &needsTally{}
		n.record(listLeakedSecrets, alert("1"), false)
		n.record(listLeakedSecrets, nil, true)

		assert.Equal(t, 1, n.leakedSecrets())
	})
}
