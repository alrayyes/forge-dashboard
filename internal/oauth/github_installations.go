package oauth

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// ErrNotConnected means no GitHub account is linked, so there is no user token
// to ask GitHub with.
var ErrNotConnected = errors.New("oauth: no GitHub account is connected")

// maxInstallationPages bounds the walk through GET /user/installations.
const maxInstallationPages = 10

// UserInstallation is one installation of the App that the connected user can
// access, as GitHub lists it.
type UserInstallation struct {
	ID           int64
	AccountLogin string
	// Suspended says its owner has suspended it on GitHub.
	Suspended bool
}

// UserInstallations lists the App's installations the connected user can
// access (GET /user/installations). It is how a redirect to the Setup URL is
// checked: an ID that isn't in this list is not stored (#4575).
func (g *GitHub) UserInstallations(ctx context.Context) ([]UserInstallation, error) {
	bearer, ok := g.Bearer(ctx)
	if !ok {
		return nil, ErrNotConnected
	}

	token, err := bearer()
	if err != nil {
		return nil, signinExpired()
	}

	var out []UserInstallation

	for page := 1; page <= maxInstallationPages; page++ {
		batch, err := g.installationsPage(ctx, token, page)
		if err != nil {
			return nil, err
		}

		out = append(out, batch...)

		if len(batch) < installationsPerPage {
			break
		}
	}

	return out, nil
}

const installationsPerPage = 100

func (g *GitHub) installationsPage(ctx context.Context, token string, page int) ([]UserInstallation, error) {
	ctx, cancel := context.WithTimeout(ctx, accountTimeout)
	defer cancel()

	url := fmt.Sprintf("%s/user/installations?per_page=%d&page=%d", g.urls.API, installationsPerPage, page)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fmt.Errorf("%w: build request", ErrAccount)
	}

	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: request failed", ErrAccount)
	}

	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w: status %d", ErrAccount, resp.StatusCode)
	}

	var body struct {
		Installations []struct {
			ID      int64 `json:"id"`
			Account struct {
				Login string `json:"login"`
			} `json:"account"`
			SuspendedAt *string `json:"suspended_at"`
		} `json:"installations"`
	}
	if err := decode(ctx, dashboard.ForgeGitHub, "/user/installations", resp, maxAccountBody, &body); err != nil {
		return nil, fmt.Errorf("%w: unexpected answer", ErrAccount)
	}

	out := make([]UserInstallation, 0, len(body.Installations))
	for _, in := range body.Installations {
		out = append(out, UserInstallation{ID: in.ID, AccountLogin: in.Account.Login, Suspended: in.SuspendedAt != nil})
	}

	return out, nil
}

// Account is the login of the linked account, asked of GitHub with the user
// token. ErrNotConnected means none is linked.
func (g *GitHub) Account(ctx context.Context) (string, error) {
	bearer, ok := g.Bearer(ctx)
	if !ok {
		return "", ErrNotConnected
	}

	token, err := bearer()
	if err != nil {
		return "", signinExpired()
	}

	who, err := g.readAccount(ctx, token)

	return who.Login, err
}

// loginFailureTTL is how long a failed login lookup is remembered, so saves
// during a GitHub outage don't each repeat a slow failing request.
const loginFailureTTL = 15 * time.Second

// loginFailure is a lookup that failed, for the connection generation it was
// made under: a new link or a disconnect makes it stale.
type loginFailure struct {
	gen int
	at  time.Time
	set bool
}

// loginFlight is the one lookup in flight. Callers that arrive meanwhile wait
// for its answer instead of asking GitHub again. retry is set when it ended
// without an answer that belongs to the current link: its caller gave up, or the
// link changed under it.
type loginFlight struct {
	gen   int
	done  chan struct{}
	login string
	retry bool
}

// errLoginAborted is what a lookup that never returned (a panic) counts as.
var errLoginAborted = errors.New("oauth: the login lookup did not finish")

// Login is the linked account's login, or "" when none is linked or GitHub
// can't be asked. It is asked once and remembered until the account changes,
// so reading Settings doesn't spend the user's rate limit. A failed ask,
// including one that ran out of time, is remembered for loginFailureTTL, and
// callers meeting at the same moment share one ask. A caller whose ask was
// cut short by someone else's cancelled request asks again.
func (g *GitHub) Login(ctx context.Context) string {
	if g == nil {
		return ""
	}

	for {
		known, flight, lead := g.joinLogin()
		if known != "" {
			return known
		}

		if flight == nil {
			return ""
		}

		if !g.finishLogin(ctx, flight, lead) {
			return ""
		}

		if flight.login != "" {
			return flight.login
		}

		if !flight.retry || ctx.Err() != nil {
			return ""
		}
	}
}

// KnownLogin is Login without the wait, for a read that must not depend on
// GitHub answering: the remembered login, or "" while it starts the one lookup
// that fetches it. It is safe on a nil *GitHub.
func (g *GitHub) KnownLogin() string {
	if g == nil {
		return ""
	}

	known, flight, lead := g.joinLogin()
	if lead {
		go g.runLogin(g.ctx, flight)
	}

	return known
}

// finishLogin runs the lookup when lead, else waits for it. It is false when
// the caller's own context ended first.
func (g *GitHub) finishLogin(ctx context.Context, flight *loginFlight, lead bool) bool {
	if lead {
		g.runLogin(ctx, flight)

		return true
	}

	select {
	case <-flight.done:
		return true
	case <-ctx.Done():
		return false
	}
}

// runLogin asks GitHub for flight and ends it, whatever way the ask goes.
func (g *GitHub) runLogin(ctx context.Context, flight *loginFlight) {
	login, err := "", errLoginAborted

	defer func() { g.endLogin(ctx, flight, login, err) }()

	login, err = g.lookupLogin(ctx)
}

func (g *GitHub) lookupLogin(ctx context.Context) (string, error) {
	if g.account != nil {
		return g.account(ctx)
	}

	return g.Account(ctx)
}

// joinLogin answers from memory, or hands back the lookup to wait for, or to
// run when lead is true. All three empty means a lookup failed a moment ago.
func (g *GitHub) joinLogin() (known string, flight *loginFlight, lead bool) {
	g.mu.Lock()
	defer g.mu.Unlock()

	if g.login != "" {
		return g.login, nil, false
	}

	if f := g.loginFailed; f.set && f.gen == g.gen && g.clock().Sub(f.at) < loginFailureTTL {
		return "", nil, false
	}

	if g.loginFlight != nil && g.loginFlight.gen == g.gen {
		return "", g.loginFlight, false
	}

	g.loginFlight = &loginFlight{gen: g.gen, done: make(chan struct{})}

	return "", g.loginFlight, true
}

// endLogin records the lookup's outcome and wakes the callers waiting on it. An
// answer from before the link changed is dropped. A lookup its own caller
// cancelled says nothing about GitHub, so it isn't remembered as a failure; one
// that ran out of time does, since a hanging GitHub is the case to remember.
func (g *GitHub) endLogin(ctx context.Context, flight *loginFlight, login string, err error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	defer close(flight.done)

	if g.loginFlight == flight {
		g.loginFlight = nil
	}

	current := g.gen == flight.gen
	cancelled := errors.Is(ctx.Err(), context.Canceled)
	flight.retry = !current || cancelled

	switch {
	case !current:
	case err == nil:
		g.login, flight.login = login, login
	case !cancelled:
		g.loginFailed = loginFailure{gen: flight.gen, at: g.clock(), set: true}
	}
}

func (g *GitHub) clock() time.Time {
	if g.now != nil {
		return g.now()
	}

	return time.Now()
}
