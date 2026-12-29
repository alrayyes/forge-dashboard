package settings

import (
	"context"
	"database/sql"
	"fmt"
	"time"
)

// hiddenNeedsYouSchema is the table HideNeedsYou writes (#8462). hidden_until
// is NULL for a hide that lasts until the user restores it, except for an
// access change, which is then access_changes.dismissed and has no row here.
const hiddenNeedsYouSchema = `
	CREATE TABLE IF NOT EXISTS hidden_needs_you (
		kind TEXT NOT NULL,
		forge TEXT NOT NULL,
		repo_full_name TEXT NOT NULL,
		item_id TEXT NOT NULL,
		hidden_until TIMESTAMP,
		PRIMARY KEY (kind, forge, repo_full_name, item_id)
	);
`

// HiddenKind is which Needs you list a hidden item is from.
type HiddenKind string

// The kinds of Needs you item that can be hidden.
const (
	HiddenSecretAlert         HiddenKind = "secretAlert"
	HiddenExpiringToken       HiddenKind = "expiringToken"
	HiddenVulnerabilityReport HiddenKind = "vulnerabilityReport"
	HiddenOfflineRunner       HiddenKind = "offlineRunner"
	HiddenFailedDeployment    HiddenKind = "failedDeployment"
	HiddenAccessChange        HiddenKind = "accessChange"
	HiddenPushMirror          HiddenKind = "pushMirror"
	HiddenScheduledFailure    HiddenKind = "scheduledFailure"
	HiddenNotification        HiddenKind = "notification"
	HiddenApproval            HiddenKind = "approval"
	HiddenMissedSchedule      HiddenKind = "missedSchedule"
	HiddenInactiveSchedule    HiddenKind = "inactiveSchedule"
)

// HiddenItem names one Needs you item. ID is the hideId its list gave it.
type HiddenItem struct {
	Kind     HiddenKind
	Forge    string
	FullName string
	ID       string
}

// HideNeedsYou hides items until the given time, or until restored when until
// is the zero time. Nothing is sent to a forge. A repeat call replaces the
// earlier choice.
func (s *Store) HideNeedsYou(ctx context.Context, items []HiddenItem, until time.Time) error {
	var endsAt sql.NullTime
	if !until.IsZero() {
		endsAt = sql.NullTime{Time: until.UTC(), Valid: true}
	}

	return s.inWriteTx(ctx, "hide needs you items", func(tx *sql.Tx) error {
		for _, item := range items {
			if err := hideOne(ctx, tx, item, endsAt); err != nil {
				return err
			}
		}

		return nil
	})
}

func hideOne(ctx context.Context, tx *sql.Tx, item HiddenItem, endsAt sql.NullTime) error {
	if item.Kind == HiddenAccessChange {
		if err := dismissInTx(ctx, tx, item.ID, !endsAt.Valid); err != nil {
			return err
		}
		if !endsAt.Valid {
			return deleteHide(ctx, tx, item)
		}
	}
	_, err := tx.ExecContext(ctx, `
		INSERT INTO hidden_needs_you (kind, forge, repo_full_name, item_id, hidden_until)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (kind, forge, repo_full_name, item_id) DO UPDATE SET hidden_until = excluded.hidden_until`,
		string(item.Kind), item.Forge, item.FullName, item.ID, endsAt)
	if err != nil {
		return fmt.Errorf("hide item: %w", err)
	}

	return nil
}

func dismissInTx(ctx context.Context, tx *sql.Tx, id string, dismissed bool) error {
	if _, err := tx.ExecContext(ctx, `UPDATE access_changes SET dismissed = ? WHERE id = ?`, dismissed, id); err != nil {
		return fmt.Errorf("dismiss access change: %w", err)
	}

	return nil
}

func deleteHide(ctx context.Context, tx *sql.Tx, item HiddenItem) error {
	_, err := tx.ExecContext(ctx, `
		DELETE FROM hidden_needs_you WHERE kind = ? AND forge = ? AND repo_full_name = ? AND item_id = ?`,
		string(item.Kind), item.Forge, item.FullName, item.ID)
	if err != nil {
		return fmt.Errorf("delete hide: %w", err)
	}

	return nil
}

// UnhideNeedsYou shows items again. Idempotent: one that isn't hidden is a
// no-op, not an error.
func (s *Store) UnhideNeedsYou(ctx context.Context, items []HiddenItem) error {
	return s.inWriteTx(ctx, "unhide needs you items", func(tx *sql.Tx) error {
		for _, item := range items {
			if item.Kind == HiddenAccessChange {
				if err := dismissInTx(ctx, tx, item.ID, false); err != nil {
					return err
				}
			}
			if err := deleteHide(ctx, tx, item); err != nil {
				return err
			}
		}

		return nil
	})
}

// HiddenNeedsYou returns every item still hidden at now with when its hide
// ends, the zero time meaning never. Dismissed access changes are among them.
// A hide whose time has passed is deleted here.
func (s *Store) HiddenNeedsYou(ctx context.Context, now time.Time) (map[HiddenItem]time.Time, error) {
	if _, err := s.db.ExecContext(ctx,
		`DELETE FROM hidden_needs_you WHERE hidden_until IS NOT NULL AND hidden_until <= ?`,
		now.UTC(),
	); err != nil {
		return nil, fmt.Errorf("settings: drop expired hidden items: %w", err)
	}

	rows, err := s.db.QueryContext(ctx, `
		SELECT kind, forge, repo_full_name, item_id, hidden_until FROM hidden_needs_you
		UNION ALL
		SELECT ?, forge, repo_full_name, id, NULL FROM access_changes WHERE dismissed = 1`,
		string(HiddenAccessChange))
	if err != nil {
		return nil, fmt.Errorf("settings: list hidden items: %w", err)
	}
	defer func() { _ = rows.Close() }()

	hidden := make(map[HiddenItem]time.Time)
	for rows.Next() {
		var item HiddenItem
		var kind string
		var until sql.NullTime
		if err := rows.Scan(&kind, &item.Forge, &item.FullName, &item.ID, &until); err != nil {
			return nil, fmt.Errorf("settings: scan hidden item: %w", err)
		}
		item.Kind = HiddenKind(kind)
		hidden[item] = until.Time
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("settings: list hidden items: %w", err)
	}

	return hidden, nil
}

// ForgetHiddenNeedsYou deletes the hides of items that are resolved, so one
// that comes back is shown again.
func (s *Store) ForgetHiddenNeedsYou(ctx context.Context, gone []HiddenItem) error {
	if len(gone) == 0 {
		return nil
	}

	return s.inWriteTx(ctx, "forget resolved hidden items", func(tx *sql.Tx) error {
		for _, item := range gone {
			if err := deleteHide(ctx, tx, item); err != nil {
				return err
			}
		}

		return nil
	})
}
