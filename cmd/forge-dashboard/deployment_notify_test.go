package main

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type deploymentSpy struct{ got []string }

func (s *deploymentSpy) DeploymentFailed(_ context.Context, _ dashboard.Forge, repo, environment string) {
	s.got = append(s.got, repo+" "+environment)
}

func (s *deploymentSpy) take() []string {
	got := s.got
	s.got = nil

	return got
}

var (
	deployedAt = time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	// The server started after the deployments in these tests, or before them.
	startedLater   = deployedAt.Add(time.Hour)
	startedEarlier = deployedAt.Add(-time.Hour)
)

func deployment(environment string, state dashboard.DeploymentState) dashboard.MainBranchDeployment {
	return dashboard.MainBranchDeployment{Environment: environment, State: state, At: &deployedAt}
}

var (
	broke  = deployment("production", dashboard.DeploymentFailed)
	worked = deployment("production", dashboard.DeploymentSucceeded)
)

// deploys is a board whose one repository had its deployments read.
func deploys(ds ...dashboard.MainBranchDeployment) dashboard.Snapshot {
	snap := board()
	snap.MainBranches = []dashboard.MainBranch{{
		Forge: dashboard.ForgeGitHub, FullName: "demo-lab/portal", DeploymentsRead: true, Deployments: ds,
	}}

	return snap
}

// unreadDeploys is the same board when the deployments couldn't be read.
func unreadDeploys() dashboard.Snapshot {
	snap := deploys()
	snap.MainBranches[0].DeploymentsRead = false

	return snap
}

func deploymentWatch(t *testing.T) (*settings.Store, *deploymentSpy, *deploymentNotify) {
	t.Helper()
	store := newScheduledStore(t)
	spy := &deploymentSpy{}
	watch := newDeploymentNotify(store, spy, startedLater)
	watch.handle(t.Context(), deploys(worked))
	require.Empty(t, spy.take())

	return store, spy, watch
}

func TestDeploymentNotify_TellsAFailureOnceUntilItSucceeds(t *testing.T) {
	t.Parallel()
	_, spy, watch := deploymentWatch(t)

	watch.handle(t.Context(), deploys(broke))
	watch.handle(t.Context(), deploys(broke))
	// A row that says nothing about an environment is not a recovery.
	watch.handle(t.Context(), deploys())
	watch.handle(t.Context(), unreadDeploys())
	watch.handle(t.Context(), deploys(broke))

	assert.Equal(t, []string{"demo-lab/portal production"}, spy.take())

	watch.handle(t.Context(), deploys(worked))
	watch.handle(t.Context(), deploys(broke))

	assert.Equal(t, []string{"demo-lab/portal production"}, spy.take())
}

func TestDeploymentNotify_AlreadyFailedAtTheFirstReadIsSilent(t *testing.T) {
	t.Parallel()
	spy := &deploymentSpy{}
	watch := newDeploymentNotify(newScheduledStore(t), spy, startedLater)
	stale := deploys()
	stale.MainBranches[0].StaleSince = &deployedAt

	// Neither a failed read nor a saved row counts as the first one.
	watch.handle(t.Context(), unreadDeploys())
	watch.handle(t.Context(), stale)
	watch.handle(t.Context(), deploys(broke))

	assert.Empty(t, spy.take())
}

func TestDeploymentNotify_ARestartDoesNotRepeatIt(t *testing.T) {
	t.Parallel()
	store, spy, watch := deploymentWatch(t)
	watch.handle(t.Context(), deploys(broke))
	spy.take()

	again := newDeploymentNotify(store, spy, startedLater)
	again.handle(t.Context(), deploys(worked))
	again.handle(t.Context(), deploys(broke))

	assert.Equal(t, []string{"demo-lab/portal production"}, spy.take(), "it succeeded in between")

	third := newDeploymentNotify(store, spy, startedLater)
	third.handle(t.Context(), deploys(broke))
	third.handle(t.Context(), deploys(broke))

	assert.Empty(t, spy.take())
}

func TestDeploymentNotify_HiddenAndIgnoredStaySilent(t *testing.T) {
	t.Parallel()
	for name, quiet := range map[string]func(*testing.T, *settings.Store){
		"hidden under Needs you": func(t *testing.T, store *settings.Store) {
			t.Helper()
			require.NoError(t, store.HideNeedsYou(t.Context(), []settings.HiddenItem{{
				Kind: settings.HiddenFailedDeployment, Forge: "github",
				FullName: "demo-lab/portal", ID: broke.FailureID(),
			}}, time.Time{}))
		},
		"ignored for pull requests": func(t *testing.T, store *settings.Store) {
			t.Helper()
			require.NoError(t, store.IgnoreRepo(t.Context(), "github", "demo-lab/portal", true, false))
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			store, spy, watch := deploymentWatch(t)
			quiet(t, store)

			watch.handle(t.Context(), deploys(broke))

			assert.Empty(t, spy.take())
		})
	}
}

func TestDeploymentNotify_AForgeStartingOverIsQuietAgain(t *testing.T) {
	t.Parallel()
	_, spy, watch := deploymentWatch(t)
	starting := board()
	starting.Forges[0] = dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Starting: true}

	watch.handle(t.Context(), starting)
	watch.handle(t.Context(), deploys(broke))

	assert.Empty(t, spy.take())
}

// A failed installation can leave its repositories off the board while the
// forge still answers. They aren't read for the first time again.
func TestDeploymentNotify_AFailedInstallationIsNotStartingOver(t *testing.T) {
	t.Parallel()
	_, spy, watch := deploymentWatch(t)
	gap := board()
	gap.Repos = nil
	gap.Forges[0].FailedInstallations = []dashboard.FailedInstallation{{InstallationID: 1}}

	watch.handle(t.Context(), gap)
	watch.handle(t.Context(), deploys(broke))

	assert.Equal(t, []string{"demo-lab/portal production"}, spy.take())
}

func TestDeploymentNotify_AFailureSinceTheStartIsToldAtTheFirstRead(t *testing.T) {
	t.Parallel()
	undated := broke
	undated.At = nil
	for name, tc := range map[string]struct {
		started time.Time
		failure dashboard.MainBranchDeployment
		want    []string
	}{
		"after the start":  {startedEarlier, broke, []string{"demo-lab/portal production"}},
		"before the start": {startedLater, broke, nil},
		"undated":          {startedEarlier, undated, nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			spy := &deploymentSpy{}
			watch := newDeploymentNotify(newScheduledStore(t), spy, tc.started)
			watch.connectedAtStart(dashboard.ForgeGitHub)

			watch.handle(t.Context(), deploys(tc.failure))
			watch.handle(t.Context(), deploys(tc.failure))

			assert.Equal(t, tc.want, spy.take())
		})
	}
}

// Starting over is quiet whenever the failure happened: it may be one that
// happened while the forge was disconnected.
func TestDeploymentNotify_AFailureSinceTheStartIsQuietForAForgeStartingOver(t *testing.T) {
	t.Parallel()
	spy := &deploymentSpy{}
	watch := newDeploymentNotify(newScheduledStore(t), spy, startedEarlier)
	watch.connectedAtStart(dashboard.ForgeGitHub)
	starting := board()
	starting.Forges[0] = dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Starting: true}

	// The boards of a server still starting say nothing about any repository.
	watch.handle(t.Context(), starting)
	watch.handle(t.Context(), deploys(worked))
	watch.handle(t.Context(), starting)
	watch.handle(t.Context(), deploys(broke))

	assert.Empty(t, spy.take())
}

func TestDeploymentNotify_AForgeConnectedAfterTheStartIsSilentAtTheFirstRead(t *testing.T) {
	t.Parallel()
	spy := &deploymentSpy{}
	watch := newDeploymentNotify(newScheduledStore(t), spy, startedEarlier)

	watch.handle(t.Context(), deploys(broke))

	assert.Empty(t, spy.take())
}

// followed is a board that lists the repository, whose deployments weren't read
// yet.
func followed() dashboard.Snapshot {
	snap := unreadDeploys()
	snap.Repos = []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "demo-lab/portal"}}

	return snap
}

func TestDeploymentNotify_OnlyARepositoryFollowedAtTheStartTellsAtItsFirstRead(t *testing.T) {
	t.Parallel()
	unlisted := board()
	unlisted.Repos = nil
	partly := board()
	partly.Repos = nil
	partly.Forges[0].FailedInstallations = []dashboard.FailedInstallation{{InstallationID: 1}}
	for name, tc := range map[string]struct {
		before []dashboard.Snapshot
		want   []string
	}{
		"listed at the first answer, read later": {
			[]dashboard.Snapshot{followed()}, []string{"demo-lab/portal production"},
		},
		"its installation failed at first": {
			[]dashboard.Snapshot{partly}, []string{"demo-lab/portal production"},
		},
		"first listed after the first answer": {[]dashboard.Snapshot{unlisted}, nil},
		"unfollowed and followed again":       {[]dashboard.Snapshot{followed(), unlisted}, nil},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			spy := &deploymentSpy{}
			watch := newDeploymentNotify(newScheduledStore(t), spy, startedEarlier)
			watch.connectedAtStart(dashboard.ForgeGitHub)

			for _, snap := range tc.before {
				watch.handle(t.Context(), snap)
			}
			watch.handle(t.Context(), deploys(broke))

			assert.Equal(t, tc.want, spy.take())
		})
	}
}
