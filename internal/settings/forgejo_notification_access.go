package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// forgejoNotificationSchema remembers, per Forgejo instance and app, whether
// the last sign-in asked for read:notification, and whether the owner has
// started turning it on. Forgejo refuses a sign-in that asks for other scopes
// than the grant it holds, one grant for each account and app, and the grant
// outlives a disconnect, so this row does too. No row is the three scopes every
// earlier link was made with. ask is what the next sign-in asks for after the
// forge refused a set, NULL when nothing was refused since the last sign-in.
const forgejoNotificationSchema = `
	CREATE TABLE IF NOT EXISTS forgejo_notification_access (
		instance TEXT NOT NULL,
		client_id TEXT NOT NULL,
		granted INTEGER NOT NULL DEFAULT 0,
		turn_on INTEGER NOT NULL DEFAULT 0,
		ask INTEGER,
		PRIMARY KEY (instance, client_id)
	);
`

// NotificationAccess is what is remembered about reading one Forgejo
// instance's notifications through one app.
type NotificationAccess struct {
	// Granted is true when the last sign-in asked for the notification scope.
	Granted bool
	// TurnOn is true from the owner starting to turn it on until it is granted.
	TurnOn bool

	ask sql.NullBool
}

// ForgejoNotificationAccess returns what is remembered about clientID on
// instance.
func (s *Store) ForgejoNotificationAccess(ctx context.Context, instance, clientID string) (NotificationAccess, error) {
	var a NotificationAccess

	err := s.db.QueryRowContext(ctx,
		`SELECT granted, turn_on, ask FROM forgejo_notification_access WHERE instance = ? AND client_id = ?`,
		strings.TrimSuffix(instance, "/"), clientID).Scan(&a.Granted, &a.TurnOn, &a.ask)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return NotificationAccess{}, fmt.Errorf("settings: read notification access: %w", err)
	}

	return a, nil
}

// ForgejoWantsNotifications says whether the next sign-in asks for the
// notification scope: the owner started turning it on and the link now needs a
// new sign-in, or else what the forge last took, or did not refuse.
func (s *Store) ForgejoWantsNotifications(ctx context.Context, instance, clientID string) (bool, error) {
	a, err := s.ForgejoNotificationAccess(ctx, instance, clientID)
	if err != nil {
		return false, err
	}

	if a.TurnOn && !a.Granted {
		stale, err := s.OAuthNeedsSignIn(ctx, forgejoForge)
		if err != nil || stale {
			return stale, err
		}
	}

	if a.ask.Valid {
		return a.ask.Bool, nil
	}

	return a.Granted, nil
}

// SetForgejoNotificationTurnOn records that the owner started, or gave up,
// turning notifications on.
func (s *Store) SetForgejoNotificationTurnOn(ctx context.Context, instance, clientID string, on bool) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO forgejo_notification_access (instance, client_id, turn_on) VALUES (?, ?, ?)
		ON CONFLICT (instance, client_id) DO UPDATE SET turn_on = excluded.turn_on, ask = NULL`,
		strings.TrimSuffix(instance, "/"), clientID, on)
	if err != nil {
		return fmt.Errorf("settings: save notification turn-on: %w", err)
	}

	return nil
}

// SaveForgejoNotificationGrant records whether a sign-in asked for the
// notification scope. A grant ends a turn-on.
func (s *Store) SaveForgejoNotificationGrant(ctx context.Context, instance, clientID string, granted bool) error {
	return writeNotificationGrant(ctx, s.db, instance, clientID, granted)
}

// RefuseForgejoScopes records that the forge holds a grant with other scopes
// than a sign-in asked for. When a turn-on is pending and the refused sign-in
// asked for the notification scope, the turn-on is left to run its course on a
// healthy link, whose owner has only not revoked the grant yet, and dropped on a
// rejected one, which would otherwise be refused every time. Otherwise the next
// sign-in asks for the other set.
func (s *Store) RefuseForgejoScopes(ctx context.Context, instance, clientID string, askedNotifications bool) error {
	a, err := s.ForgejoNotificationAccess(ctx, instance, clientID)
	if err != nil {
		return err
	}

	if a.TurnOn && askedNotifications {
		stale, err := s.OAuthNeedsSignIn(ctx, forgejoForge)
		if err != nil || !stale {
			return err
		}

		return s.SetForgejoNotificationTurnOn(ctx, instance, clientID, false)
	}

	_, err = s.db.ExecContext(ctx, `
		INSERT INTO forgejo_notification_access (instance, client_id, ask) VALUES (?, ?, ?)
		ON CONFLICT (instance, client_id) DO UPDATE SET ask = excluded.ask`,
		strings.TrimSuffix(instance, "/"), clientID, !askedNotifications)
	if err != nil {
		return fmt.Errorf("settings: save refused scopes: %w", err)
	}

	return nil
}

func writeNotificationGrant(ctx context.Context, q queryer, instance, clientID string, granted bool) error {
	_, err := q.ExecContext(ctx, `
		INSERT INTO forgejo_notification_access (instance, client_id, granted) VALUES (?, ?, ?)
		ON CONFLICT (instance, client_id) DO UPDATE SET
			granted = excluded.granted,
			turn_on = turn_on AND NOT excluded.granted,
			ask = NULL`,
		strings.TrimSuffix(instance, "/"), clientID, granted)
	if err != nil {
		return fmt.Errorf("settings: save notification grant: %w", err)
	}

	return nil
}
