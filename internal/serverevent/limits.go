package serverevent

import (
	"errors"
	"fmt"
	"time"
)

// The defaults, and the ceilings a setting can't go past.
const (
	DefaultRetention = 7 * 24 * time.Hour
	DefaultMaxRows   = 100_000
	DefaultMaxRead   = 500

	MaxRetention   = 30 * 24 * time.Hour
	MaxRowsCeiling = 1_000_000
	MaxReadCeiling = 5_000
)

// ErrLimit is what Validate wraps when a limit is out of range.
var ErrLimit = errors.New("serverevent: limit out of range")

// Limits bound the store and every read from it.
type Limits struct {
	// Retention is how long an event is kept.
	Retention time.Duration
	// MaxRows is how many events are kept, newest first.
	MaxRows int
	// MaxRead is the most events one read returns.
	MaxRead int
}

// DefaultLimits are the limits a server starts with when nothing sets them.
func DefaultLimits() Limits {
	return Limits{Retention: DefaultRetention, MaxRows: DefaultMaxRows, MaxRead: DefaultMaxRead}
}

// Validate refuses a limit that is not positive or is over its ceiling, so a
// bad setting fails at startup instead of growing the store without bound.
func (l Limits) Validate() error {
	switch {
	case l.Retention <= 0 || l.Retention > MaxRetention:
		return fmt.Errorf("%w: retention must be over 0 and at most %s", ErrLimit, MaxRetention)
	case l.MaxRows <= 0 || l.MaxRows > MaxRowsCeiling:
		return fmt.Errorf("%w: row limit must be over 0 and at most %d", ErrLimit, MaxRowsCeiling)
	case l.MaxRead <= 0 || l.MaxRead > MaxReadCeiling:
		return fmt.Errorf("%w: read limit must be over 0 and at most %d", ErrLimit, MaxReadCeiling)
	}

	return nil
}
