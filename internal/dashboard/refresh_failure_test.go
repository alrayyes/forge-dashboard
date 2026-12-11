package dashboard_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type failureLog struct {
	mu       sync.Mutex
	failures []dashboard.RefreshFailure
}

func (l *failureLog) RecordRefreshFailure(_ context.Context, f dashboard.RefreshFailure) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.failures = append(l.failures, f)
}

func (l *failureLog) all() []dashboard.RefreshFailure {
	l.mu.Lock()
	defer l.mu.Unlock()

	return append([]dashboard.RefreshFailure(nil), l.failures...)
}

func failedRefresh(t *testing.T, health dashboard.ForgeHealth) []dashboard.RefreshFailure {
	t.Helper()
	log := &failureLog{}
	src := &fakeSource{result: dashboard.Result{Health: health}}
	agg := dashboard.NewAggregator([]dashboard.Source{src}, dashboard.WithRefreshFailureRecorder(log))

	agg.Refresh(t.Context())

	return log.all()
}

func TestRefresh_AFailedRefreshIsHandedOverOnce(t *testing.T) {
	t.Parallel()

	failures := failedRefresh(t, dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Error: "boom"})

	assert.Len(t, failures, 1)
}

func TestRefresh_TheFailureNamesTheForgeTheKindAndHowManyInARow(t *testing.T) {
	t.Parallel()

	failures := failedRefresh(t, dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Error: "boom", ErrorKind: dashboard.ForgeErrorUpstream, UpstreamStatus: 502})

	require.Len(t, failures, 1)
	assert.Equal(t, dashboard.RefreshFailure{Forge: dashboard.ForgeGitHub, ErrorKind: dashboard.ForgeErrorUpstream, Error: "boom", UpstreamStatus: 502, Path: dashboard.FetchPathError, Request: dashboard.FailedRequestRefresh, Consecutive: 1}, withoutTime(failures[0]))
}

func withoutTime(f dashboard.RefreshFailure) dashboard.RefreshFailure {
	f.At = time.Time{}

	return f
}

func TestRefresh_TheErrorTextHasNoAddressInIt(t *testing.T) {
	t.Parallel()

	failures := failedRefresh(t, dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Error: `Get "https://git.example.com/api/v1/repos": dial tcp 10.0.0.7:443: lookup git.example.com on 10.0.0.1:53: no such host`})

	require.Len(t, failures, 1)
	assert.NotRegexp(t, `example\.com|10\.0\.0`, failures[0].Error)
}

func TestRefresh_TheErrorTextHasNoTokenInIt(t *testing.T) {
	t.Parallel()

	failures := failedRefresh(t, dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Error: `401 Authorization: Bearer abc123SECRET, token ghp_AbCdEf0123456789xyz, access_token=s3cr3tvalue`})

	require.Len(t, failures, 1)
	assert.NotRegexp(t, `abc123SECRET|ghp_|s3cr3tvalue`, failures[0].Error)
}

func TestRefresh_AFailedAppInstallationGetsItsOwnEvent(t *testing.T) {
	t.Parallel()

	failures := failedRefresh(t, dashboard.ForgeHealth{
		Forge: dashboard.ForgeGitHub, Error: "boom",
		FailedInstallations: []dashboard.FailedInstallation{{InstallationID: 42, Account: "acme", ErrorKind: dashboard.ForgeErrorUpstream}},
	})

	require.Len(t, failures, 2)
	assert.Equal(t, int64(42), failures[1].Installation)
}

func TestRefresh_AReachableForgeRecordsNothing(t *testing.T) {
	t.Parallel()

	failures := failedRefresh(t, dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true})

	assert.Empty(t, failures)
}
