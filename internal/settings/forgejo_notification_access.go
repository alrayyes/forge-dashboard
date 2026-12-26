package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// forgejoNotificationSchema remembers, per Forgejo instance, whether the last
// sign-in asked for read:notification, and whether the owner has started turning
// it on. Forgejo refuses a sign-in that asks for other scopes than the grant it
// holds, and the grant outlives a disconnect, so this row does too. No row is
// the three scopes every earlier link was made with.
const forgejoNotificationSchema = `
	CREATE TABLE IF NOT EXISTS forgejo_notification_access (
		instance TEXT PRIMARY KEY,
		granted INTEGER NOT NULL DEFAULT 0,
		turn_on INTEGER NOT NULL DEFAULT 0
	);
`

// NotificationAccess is what is remembered about reading one Forgejo
// instance's notifications.
type NotificationAccess struct {
	// Granted is true when the last sign-in asked for the notification scope.
	Granted bool
	// TurnOn is true from the owner starting to turn it on until it is granted.
	TurnOn bool
}

// ForgejoNotificationAccess returns what is remembered about instance.
func (s *Store) ForgejoNotificationAccess(ctx context.Context, instance string) (NotificationAccess, error) {
	var a NotificationAccess

	err := s.db.QueryRowContext(ctx, `SELECT granted, turn_on FROM forgejo_notification_access WHERE instance = ?`,
		strings.TrimSuffix(instance, "/")).Scan(&a.Granted, &a.TurnOn)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return NotificationAccess{}, fmt.Errorf("settings: read notification access: %w", err)
	}

	return a, nil
}

// ForgejoWantsNotifications says whether the next sign-in on instance asks for
// the notification scope: it was granted before, or the owner started turning
// it on and the link now needs a new sign-in.
func (s *Store) ForgejoWantsNotifications(ctx context.Context, instance string) (bool, error) {
	a, err := s.ForgejoNotificationAccess(ctx, instance)
	if err != nil || a.Granted || !a.TurnOn {
		return a.Granted, err
	}

	return s.OAuthNeedsSignIn(ctx, forgejoForge)
}

// SetForgejoNotificationTurnOn records that the owner started, or gave up,
// turning notifications on for instance.
func (s *Store) SetForgejoNotificationTurnOn(ctx context.Context, instance string, on bool) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO forgejo_notification_access (instance, turn_on) VALUES (?, ?)
		ON CONFLICT (instance) DO UPDATE SET turn_on = excluded.turn_on`,
		strings.TrimSuffix(instance, "/"), on)
	if err != nil {
		return fmt.Errorf("settings: save notification turn-on: %w", err)
	}

	return nil
}

// SaveForgejoNotificationGrant records whether a sign-in on instance asked for
// the notification scope. A grant ends a turn-on.
func (s *Store) SaveForgejoNotificationGrant(ctx context.Context, instance string, granted bool) error {
	return writeNotificationGrant(ctx, s.db, instance, granted)
}

func writeNotificationGrant(ctx context.Context, q queryer, instance string, granted bool) error {
	_, err := q.ExecContext(ctx, `
		INSERT INTO forgejo_notification_access (instance, granted) VALUES (?, ?)
		ON CONFLICT (instance) DO UPDATE SET
			granted = excluded.granted,
			turn_on = turn_on AND NOT excluded.granted`,
		strings.TrimSuffix(instance, "/"), granted)
	if err != nil {
		return fmt.Errorf("settings: save notification grant: %w", err)
	}

	return nil
}
