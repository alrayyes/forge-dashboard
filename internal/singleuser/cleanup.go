// Package singleuser holds what an instance knows about its one user: who the
// owner is, and the marker that the database is settled on one.
package singleuser

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// MarkerTable is the table whose existence says the database has settled on one
// user. Older releases look for it before they delete users.
const MarkerTable = "single_user_cleanup"

type user struct {
	id        string
	username  string
	createdAt time.Time
}

const ownerQuery = `SELECT id, username, created_at FROM users WHERE credentials_json != '[]' ORDER BY created_at, rowid LIMIT 1`

// OwnerUsername is the username of the owner: the oldest user holding a
// passkey. The e2e reset calls it, so it agrees with the server on who the owner
// is. found is false until someone has registered.
func OwnerUsername(ctx context.Context, db *sql.DB) (string, bool, error) {
	u, found, err := oldestRegistered(ctx, db)

	return u.username, found, err
}

// oldestRegistered is the owner's row. A row with no passkey is an abandoned
// registration, not the first user.
func oldestRegistered(ctx context.Context, db *sql.DB) (user, bool, error) {
	var u user
	err := db.QueryRowContext(ctx, ownerQuery).Scan(&u.id, &u.username, &u.createdAt)
	if errors.Is(err, sql.ErrNoRows) {
		return user{}, false, nil
	}
	if err != nil {
		return user{}, false, fmt.Errorf("single user: find the oldest user: %w", err)
	}

	return u, true, nil
}

// WriteMarker records that the database is settled on one user. The first
// passkey registration calls it. Nothing here reads the marker: a release
// rolled back to does, and would otherwise run its cleanup of several users.
func WriteMarker(ctx context.Context, tx *sql.Tx, keptUsername string) error {
	if _, err := tx.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS `+MarkerTable+` (
		ran_at TIMESTAMP NOT NULL,
		kept_username TEXT NOT NULL,
		removed_users INTEGER NOT NULL
	)`); err != nil {
		return fmt.Errorf("single user: create the marker table: %w", err)
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO `+MarkerTable+` (ran_at, kept_username, removed_users) VALUES (?, ?, ?)`,
		time.Now().UTC(), keptUsername, 0,
	); err != nil {
		return fmt.Errorf("single user: write the marker: %w", err)
	}

	return nil
}
