package main

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// GitHub redelivers, and a repository hook and an app can both deliver one
// alert: it is one notice (#8595).
func TestSecurityAlertNotify_ADeliveredAlertIsToldOnce(t *testing.T) {
	t.Parallel()
	spy := alertSpy{got: make(chan dashboard.SecurityAlert, 10), err: make(chan error, 10)}
	n := newSecurityAlertNotify(spy)
	secret := dashboard.SecurityAlert{Forge: dashboard.ForgeGitHub, Repo: "o/r", New: 1, Kind: dashboard.SecurityAlertSecret, Number: 4}
	code := secret
	code.Kind = dashboard.SecurityAlertCodeScanning
	next := secret
	next.Number = 5

	for _, a := range []dashboard.SecurityAlert{secret, secret, code, next, code} {
		a.At = time.Now()
		n.RecordSecurityAlert(t.Context(), a)
	}

	require.Eventually(t, func() bool { return len(spy.got) == 3 }, 5*time.Second, 10*time.Millisecond)
	time.Sleep(100 * time.Millisecond)
	assert.Len(t, spy.got, 3)
}

// Dependency alerts carry no number: each rise the board finds is news.
func TestSecurityAlertNotify_AnAlertWithoutANumberIsNeverARepeat(t *testing.T) {
	t.Parallel()
	spy := alertSpy{got: make(chan dashboard.SecurityAlert, 10), err: make(chan error, 10)}
	n := newSecurityAlertNotify(spy)
	a := dashboard.SecurityAlert{Forge: dashboard.ForgeGitHub, Repo: "o/r", New: 1}

	n.RecordSecurityAlert(t.Context(), a)
	n.RecordSecurityAlert(t.Context(), a)

	require.Eventually(t, func() bool { return len(spy.got) == 2 }, 5*time.Second, 10*time.Millisecond)
}
