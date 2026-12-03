package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func failed(forge dashboard.Forge, at time.Time, path dashboard.FetchPath, fault dashboard.Fault) dashboard.ForgeHealth {
	return dashboard.ForgeHealth{
		Forge: forge,
		Failure: &dashboard.ForgeFailure{
			Path: path, At: at, Consecutive: 1, Request: dashboard.FailedRequestRefresh, Fault: fault,
		},
	}
}

func working(forge dashboard.Forge) dashboard.ForgeHealth {
	return dashboard.ForgeHealth{Forge: forge, Reachable: true}
}

// When every forge fails in the same window the fault may be on this server's
// side, and the server says which signals point there (#4977).
func TestSharedFailureOf(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	gh, fj := dashboard.ForgeGitHub, dashboard.ForgeForgejo

	tests := []struct {
		name   string
		forges []dashboard.ForgeHealth
		want   *dashboard.SharedFailure
	}{
		{"no forges", nil, nil},
		{
			"a lone forge failing with a local signal looks local",
			[]dashboard.ForgeHealth{failed(gh, now, dashboard.FetchPathError, dashboard.FaultTimeout)},
			&dashboard.SharedFailure{LooksLocal: true, Signals: []dashboard.LocalSignal{dashboard.SignalTimeout}},
		},
		{
			"one forge still works",
			[]dashboard.ForgeHealth{failed(gh, now, dashboard.FetchPathError, dashboard.FaultTimeout), working(fj)},
			nil,
		},
		{
			"both timed out",
			[]dashboard.ForgeHealth{
				failed(gh, now, dashboard.FetchPathError, dashboard.FaultTimeout),
				failed(fj, now, dashboard.FetchPathError, dashboard.FaultTimeout),
			},
			&dashboard.SharedFailure{LooksLocal: true, Signals: []dashboard.LocalSignal{dashboard.SignalTimeout}},
		},
		{
			"a deadline and a dns failure, in the documented order",
			[]dashboard.ForgeHealth{
				failed(gh, now, dashboard.FetchPathError, dashboard.FaultDNS),
				failed(fj, now, dashboard.FetchPathDeadline, ""),
			},
			&dashboard.SharedFailure{LooksLocal: true, Signals: []dashboard.LocalSignal{dashboard.SignalDeadline, dashboard.SignalDNS}},
		},
		{
			"a skipped pass is a deadline that is still running",
			[]dashboard.ForgeHealth{
				failed(gh, now, dashboard.FetchPathSkipped, ""),
				failed(fj, now, dashboard.FetchPathError, dashboard.FaultResources),
			},
			&dashboard.SharedFailure{LooksLocal: true, Signals: []dashboard.LocalSignal{dashboard.SignalDeadline, dashboard.SignalResources}},
		},
		{
			"one forge has no local signal",
			[]dashboard.ForgeHealth{
				failed(gh, now, dashboard.FetchPathError, dashboard.FaultTimeout),
				failed(fj, now, dashboard.FetchPathError, dashboard.FaultRefused),
			},
			&dashboard.SharedFailure{LooksLocal: false, Signals: []dashboard.LocalSignal{dashboard.SignalTimeout}},
		},
		{
			"neither forge has one",
			[]dashboard.ForgeHealth{
				failed(gh, now, dashboard.FetchPathError, ""),
				failed(fj, now, dashboard.FetchPathError, dashboard.FaultTLS),
			},
			&dashboard.SharedFailure{LooksLocal: false, Signals: []dashboard.LocalSignal{}},
		},
		{
			"failures minutes apart are not the same window",
			[]dashboard.ForgeHealth{
				failed(gh, now, dashboard.FetchPathError, dashboard.FaultTimeout),
				failed(fj, now.Add(-dashboard.SharedFailureWindow-time.Second), dashboard.FetchPathError, dashboard.FaultTimeout),
			},
			nil,
		},
		{
			"the edge of the window still counts",
			[]dashboard.ForgeHealth{
				failed(gh, now, dashboard.FetchPathError, dashboard.FaultTimeout),
				failed(fj, now.Add(-dashboard.SharedFailureWindow), dashboard.FetchPathError, dashboard.FaultTimeout),
			},
			&dashboard.SharedFailure{LooksLocal: true, Signals: []dashboard.LocalSignal{dashboard.SignalTimeout}},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, tc.want, dashboard.SharedFailureOf(tc.forges))
		})
	}
}
