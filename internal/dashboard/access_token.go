package dashboard

import (
	"cmp"
	"context"
	"fmt"
	"net/url"
	"slices"
	"time"
)

// AccessTokenWindow is how long before an organization's access token expires
// it is shown, and how long after.
const AccessTokenWindow = 7 * 24 * time.Hour

// AccessToken is a fine-grained personal access token an organization has
// approved, as far as its list tells: never the token or any part of it. The
// name is the owner's free text, so it and the owner stay out of logs.
type AccessToken struct {
	Org   string
	ID    int64
	Name  string
	Owner string
	// ExpiresAt is never zero: a token without an expiry isn't kept.
	ExpiresAt time.Time
}

// ExpiringAccessToken is one token that is about to expire, or just has.
type ExpiringAccessToken struct {
	Forge Forge `json:"forge"`
	// Org is the organization's login.
	Org       string    `json:"organization"`
	Name      string    `json:"name"`
	Owner     string    `json:"owner"`
	ExpiresAt time.Time `json:"expiresAt"`
	Expired   bool      `json:"expired"`
	// URL is the organization's token list on the forge.
	URL string `json:"url"`
	Hiding
}

// AccessTokenReader lists the tokens an organization has approved, as one
// installation of the App.
type AccessTokenReader interface {
	ReadAccessTokens(ctx context.Context, appID int64, privateKeyPEM string, installationID int64, org string) ([]AccessToken, error)
}

// RememberAccessTokens is what to remember of one organization after listed was
// read from it in full. GitHub may stop listing an expired token, so one that
// disappears after its expiry is kept for the window. One that disappears
// before it was removed. An expired token is dropped once its owner has a
// same-named one that lasts longer.
func RememberAccessTokens(seen, listed []AccessToken, now time.Time) []AccessToken {
	isListed := make(map[int64]bool, len(listed))
	for _, t := range listed {
		isListed[t.ID] = true
	}
	all := slices.Clone(listed)
	for _, t := range seen {
		if !isListed[t.ID] && !t.ExpiresAt.After(now) {
			all = append(all, t)
		}
	}
	out := []AccessToken{}
	for _, t := range all {
		if t.ExpiresAt.After(now) || (t.ExpiresAt.Add(AccessTokenWindow).After(now) && !renewed(t, listed)) {
			out = append(out, t)
		}
	}

	return out
}

func renewed(t AccessToken, listed []AccessToken) bool {
	return slices.ContainsFunc(listed, func(l AccessToken) bool {
		return l.Owner == t.Owner && l.Name == t.Name && l.ExpiresAt.After(t.ExpiresAt)
	})
}

// ExpiringAccessTokens is the ones of seen within the window either side of
// their expiry, soonest first. The hide ID names the token and its expiry date,
// so a renewed one is shown again.
func ExpiringAccessTokens(seen []AccessToken, now time.Time) []ExpiringAccessToken {
	out := []ExpiringAccessToken{}
	for _, t := range seen {
		if t.ExpiresAt.After(now.Add(AccessTokenWindow)) || !t.ExpiresAt.Add(AccessTokenWindow).After(now) {
			continue
		}
		e := ExpiringAccessToken{
			Forge: ForgeGitHub, Org: t.Org, Name: t.Name, Owner: t.Owner,
			ExpiresAt: t.ExpiresAt.UTC(), Expired: !t.ExpiresAt.After(now),
			URL: "https://github.com/organizations/" + url.PathEscape(t.Org) + "/settings/personal-access-tokens/active",
		}
		e.HideID = fmt.Sprintf("%d:%s", t.ID, e.ExpiresAt.Format(time.DateOnly))
		out = append(out, e)
	}
	slices.SortFunc(out, func(a, b ExpiringAccessToken) int {
		return cmp.Or(a.ExpiresAt.Compare(b.ExpiresAt), cmp.Compare(a.Org, b.Org), cmp.Compare(a.HideID, b.HideID))
	})

	return out
}
