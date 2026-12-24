package oauth

import (
	"context"
	"time"
)

// SetClock replaces the clock the login lookup's failure memory reads.
func (g *GitHub) SetClock(now func() time.Time) { g.now = now }

// SetClock replaces the clock FillAccount reads.
func (f *Forgejo) SetClock(now func() time.Time) { f.now = now }

// SetAccount replaces the login lookup's request to GitHub.
func (g *GitHub) SetAccount(f func(context.Context) (string, error)) { g.account = f }

// OnSignInWait calls f when a refused renewal starts to wait for a sign-in.
func (f *Forgejo) OnSignInWait(wait func()) { f.onSignInWait = wait }
