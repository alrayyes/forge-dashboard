package oauth

import "time"

// SetClock replaces the clock the login lookup's failure memory reads.
func (g *GitHub) SetClock(now func() time.Time) { g.now = now }
