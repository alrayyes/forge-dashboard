package settings

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/push"
)

// pushSchema is what web push keeps (#8043): the devices that turned
// notifications on, the one set of choices they share, and the key pair the
// server signs with.
const pushSchema = `
	CREATE TABLE IF NOT EXISTS push_subscriptions (
		endpoint TEXT PRIMARY KEY,
		p256dh TEXT NOT NULL,
		auth TEXT NOT NULL,
		created_at TIMESTAMP NOT NULL
	);
	CREATE TABLE IF NOT EXISTS push_preferences (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		choices TEXT NOT NULL
	);
	CREATE TABLE IF NOT EXISTS push_vapid (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		public_key TEXT NOT NULL,
		private_key TEXT NOT NULL
	);
`

// pushVAPIDAAD binds the sealed private key to its purpose.
const pushVAPIDAAD = "push_vapid.private_key"

// PushPreferences is the choices every device shares. It answers false until
// the owner has chosen, so the caller can apply the defaults.
func (s *Store) PushPreferences(ctx context.Context) (push.Preferences, bool, error) {
	var raw string
	err := s.db.QueryRowContext(ctx, `SELECT choices FROM push_preferences WHERE id = 1`).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return push.Preferences{}, false, nil
	}
	if err != nil {
		return push.Preferences{}, false, fmt.Errorf("settings: read push preferences: %w", err)
	}
	// A kind added after the choices were saved keeps its default.
	p := push.DefaultPreferences()
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		return push.Preferences{}, false, fmt.Errorf("settings: decode push preferences: %w", err)
	}

	return p, true, nil
}

// SavePushPreferences replaces the shared choices.
func (s *Store) SavePushPreferences(ctx context.Context, p push.Preferences) error {
	raw, err := json.Marshal(p)
	if err != nil {
		return fmt.Errorf("settings: encode push preferences: %w", err)
	}
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO push_preferences (id, choices) VALUES (1, ?)
		ON CONFLICT (id) DO UPDATE SET choices = excluded.choices`, string(raw)); err != nil {
		return fmt.Errorf("settings: save push preferences: %w", err)
	}

	return nil
}

// PushSubscriptions lists every device that turned notifications on.
func (s *Store) PushSubscriptions(ctx context.Context) ([]push.Subscription, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT endpoint, p256dh, auth FROM push_subscriptions ORDER BY created_at, endpoint`)
	if err != nil {
		return nil, fmt.Errorf("settings: list push subscriptions: %w", err)
	}
	defer func() { _ = rows.Close() }()
	var out []push.Subscription
	for rows.Next() {
		var sub push.Subscription
		if err := rows.Scan(&sub.Endpoint, &sub.P256dh, &sub.Auth); err != nil {
			return nil, fmt.Errorf("settings: read push subscription: %w", err)
		}
		out = append(out, sub)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list push subscriptions: %w", err)
	}

	return out, nil
}

// SavePushSubscription keeps a device, replacing the keys of one with the same
// endpoint.
func (s *Store) SavePushSubscription(ctx context.Context, sub push.Subscription) error {
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
		ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`,
		sub.Endpoint, sub.P256dh, sub.Auth, time.Now().UTC()); err != nil {
		return fmt.Errorf("settings: save push subscription: %w", err)
	}

	return nil
}

// DeletePushSubscription forgets a device. One that isn't kept is not an error.
func (s *Store) DeletePushSubscription(ctx context.Context, endpoint string) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM push_subscriptions WHERE endpoint = ?`, endpoint); err != nil {
		return fmt.Errorf("settings: delete push subscription: %w", err)
	}

	return nil
}

// PushVAPID is the key pair the server signs pushes with, or false before one
// was made.
func (s *Store) PushVAPID(ctx context.Context) (push.VAPID, bool, error) {
	var pub, sealed string
	err := s.db.QueryRowContext(ctx, `SELECT public_key, private_key FROM push_vapid WHERE id = 1`).Scan(&pub, &sealed)
	if errors.Is(err, sql.ErrNoRows) {
		return push.VAPID{}, false, nil
	}
	if err != nil {
		return push.VAPID{}, false, fmt.Errorf("settings: read push keys: %w", err)
	}
	private, err := s.cipher.DecryptBound(sealed, pushVAPIDAAD)
	if err != nil {
		return push.VAPID{}, false, fmt.Errorf("settings: open push key: %w", err)
	}

	return push.VAPID{Public: pub, Private: private}, true, nil
}

// SavePushVAPIDIfAbsent stores k unless a pair is already kept.
func (s *Store) SavePushVAPIDIfAbsent(ctx context.Context, k push.VAPID) error {
	sealed, err := s.cipher.EncryptBound(k.Private, pushVAPIDAAD)
	if err != nil {
		return fmt.Errorf("settings: seal push key: %w", err)
	}
	if _, err := s.db.ExecContext(ctx, `
		INSERT INTO push_vapid (id, public_key, private_key) VALUES (1, ?, ?)
		ON CONFLICT (id) DO NOTHING`, k.Public, sealed); err != nil {
		return fmt.Errorf("settings: save push keys: %w", err)
	}

	return nil
}
