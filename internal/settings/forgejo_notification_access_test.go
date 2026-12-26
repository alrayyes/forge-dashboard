package settings_test

import (
	"context"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

const notificationForge = "https://git.example.com"

func notificationLink(granted bool) settings.ForgejoLink {
	return settings.ForgejoLink{
		Instance: notificationForge, Account: "octocat", AccountID: 7, ClientID: "client-id",
		Notifications: granted, Token: &oauth2.Token{AccessToken: "a", RefreshToken: "r"},
	}
}

func access(t *testing.T, s *settings.Store) settings.NotificationAccess {
	t.Helper()
	got, err := s.ForgejoNotificationAccess(context.Background(), notificationForge)
	require.NoError(t, err)

	return got
}

func wants(t *testing.T, s *settings.Store) bool {
	t.Helper()
	got, err := s.ForgejoWantsNotifications(context.Background(), notificationForge+"/")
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
	require.NoError(t, s.SetForgejoNotificationTurnOn(ctx, notificationForge, true))

	assert.False(t, wants(t, s), "a healthy link keeps its scopes")

	require.NoError(t, s.MarkOAuthNeedsSignIn(ctx, "forgejo"))

	assert.True(t, wants(t, s))
}

func TestForgejoNotificationAccess_AGrantEndsTheTurnOn(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t)
	require.NoError(t, s.SetForgejoNotificationTurnOn(ctx, notificationForge, true))
	require.NoError(t, s.SaveForgejoLink(ctx, notificationLink(false)))
	assert.True(t, access(t, s).TurnOn, "a sign-in with the old scopes keeps it")

	require.NoError(t, s.SaveForgejoNotificationGrant(ctx, notificationForge, true))

	assert.Equal(t, settings.NotificationAccess{Granted: true}, access(t, s))
}
