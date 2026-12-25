// Package singleuser says who the owner of an instance is: its one user.
package singleuser

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

type user struct {
	id        string
	username  string
	createdAt time.Time
}

const ownerQuery = `SELECT id, username, created_at FROM users WHERE claimed = 1 OR credentials_json != '[]' ORDER BY created_at, rowid LIMIT 1`

// OwnerUsername is the username of the owner: the oldest user who has
// registered, whether or not a passkey is left. The e2e reset calls it, so it agrees with the server on who the owner
// is. found is false until someone has registered.
func OwnerUsername(ctx context.Context, db *sql.DB) (string, bool, error) {
	u, found, err := oldestRegistered(ctx, db)

	return u.username, found, err
}

// oldestRegistered is the owner's row. A row that never held a passkey is an
// abandoned registration, not the first user.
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
