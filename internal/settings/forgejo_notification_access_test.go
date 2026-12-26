package settings_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

const (
	notificationForge  = "https://git.example.com"
	notificationClient = "client-id"
)

func notificationLink(granted bool) settings.ForgejoLink {
	return settings.ForgejoLink{
		Instance: notificationForge, Account: "octocat", AccountID: 7, ClientID: notificationClient,
		Notifications: granted, Token: &oauth2.Token{AccessToken: "a", RefreshToken: "r"},
	}
}

func access(t *testing.T, s *settings.Store) settings.NotificationAccess {
	t.Helper()
	got, err := s.ForgejoNotificationAccess(context.Background(), notificationForge, notificationClient)
	require.NoError(t, err)

	return got
}

func wants(t *testing.T, s *settings.Store) bool {
	t.Helper()
	got, err := s.ForgejoWantsNotifications(context.Background(), notificationForge+"/", notificationClient)
	require.NoError(t, err)

	return got
}

func TestForgejoNotificationAccess_NoRecordMeansNotGranted(t *testing.T) {
	s := newTestStore(t)

	assert.Equal(t, settings.NotificationAccess{}, access(t, s))
	assert.False(t, wants(t, s))
}

func TestForgejoNotificationAccess_GrantSurvivesDisconnect(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t)
	require.NoError(t, s.SaveForgejoLink(ctx, notificationLink(true)))

	require.NoError(t, s.DeleteOAuthToken(ctx, "forgejo"))

	assert.True(t, access(t, s).Granted)
	assert.True(t, wants(t, s))
}

func TestForgejoNotificationAccess_ASignInWithoutTheScopeRecordsThat(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t)
	require.NoError(t, s.SaveForgejoLink(ctx, notificationLink(true)))

	require.NoError(t, s.SaveForgejoLink(ctx, notificationLink(false)))

	assert.False(t, access(t, s).Granted)
}

func TestForgejoNotificationAccess_ATurnOnAsksOnlyOnceTheLinkNeedsSignIn(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t)
	require.NoError(t, s.SaveForgejoLink(ctx, notificationLink(false)))
	require.NoError(t, s.SetForgejoNotificationTurnOn(ctx, notificationForge, notificationClient, true))

	assert.False(t, wants(t, s), "a healthy link keeps its scopes")

	require.NoError(t, s.MarkOAuthNeedsSignIn(ctx, "forgejo"))

	assert.True(t, wants(t, s))
}

func TestForgejoNotificationAccess_AGrantEndsTheTurnOn(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t)
	require.NoError(t, s.SetForgejoNotificationTurnOn(ctx, notificationForge, notificationClient, true))
	require.NoError(t, s.SaveForgejoLink(ctx, notificationLink(false)))
	assert.True(t, access(t, s).TurnOn, "a sign-in with the old scopes keeps it")

	require.NoError(t, s.SaveForgejoNotificationGrant(ctx, notificationForge, notificationClient, true))

	assert.Equal(t, settings.NotificationAccess{Granted: true}, access(t, s))
}

// Forgejo keeps a grant per account and app, so what one app was granted says
// nothing about another on the same instance.
func TestForgejoNotificationAccess_IsKeptPerApp(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t)
	require.NoError(t, s.SaveForgejoLink(ctx, notificationLink(true)))

	other, err := s.ForgejoWantsNotifications(ctx, notificationForge, "another-client")

	require.NoError(t, err)
	assert.False(t, other)
}

func refuse(t *testing.T, s *settings.Store, askedNotifications bool) {
	t.Helper()
	require.NoError(t, s.RefuseForgejoScopes(context.Background(), notificationForge, notificationClient, askedNotifications))
}

// A refusal means the forge's grant holds the other set.
func TestForgejoNotificationAccess_ARefusalAsksForTheOtherSetNextTime(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t)
	require.NoError(t, s.SaveForgejoLink(ctx, notificationLink(true)))

	refuse(t, s, true)
	assert.False(t, wants(t, s))
	assert.True(t, access(t, s).Granted, "the link in use is unchanged")

	refuse(t, s, false)
	assert.True(t, wants(t, s))

	require.NoError(t, s.SaveForgejoLink(ctx, notificationLink(false)))
	assert.False(t, wants(t, s), "a sign-in settles it")
}

func TestForgejoNotificationAccess_ARefusalWhileTurningOnKeepsAHealthyLinksTurnOn(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t)
	require.NoError(t, s.SaveForgejoLink(ctx, notificationLink(false)))
	require.NoError(t, s.SetForgejoNotificationTurnOn(ctx, notificationForge, notificationClient, true))

	refuse(t, s, true)

	assert.True(t, access(t, s).TurnOn)
	require.NoError(t, s.MarkOAuthNeedsSignIn(ctx, "forgejo"))
	assert.True(t, wants(t, s))

	refuse(t, s, true)

	assert.False(t, access(t, s).TurnOn, "a rejected link drops it")
	assert.False(t, wants(t, s))
}

// The turn-on isn't what was refused, so the next sign-in takes the other set.
func TestForgejoNotificationAccess_ARefusedThreeScopeSignInWithATurnOnPendingMovesOn(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t)
	require.NoError(t, s.SaveForgejoLink(ctx, notificationLink(false)))
	require.NoError(t, s.SetForgejoNotificationTurnOn(ctx, notificationForge, notificationClient, true))

	refuse(t, s, false)

	assert.True(t, wants(t, s))
	assert.True(t, access(t, s).TurnOn)
}
