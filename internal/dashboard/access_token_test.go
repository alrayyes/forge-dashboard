package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

var tokenNow = time.Date(2026, time.March, 10, 12, 0, 0, 0, time.UTC)

func demoToken(id int64, owner, name string, in time.Duration) dashboard.AccessToken {
	return dashboard.AccessToken{Org: "demo-org", ID: id, Owner: owner, Name: name, ExpiresAt: tokenNow.Add(in)}
}

const day = 24 * time.Hour

func TestExpiringAccessTokens_ShowsAWeekBeforeAndAWeekAfter(t *testing.T) {
	t.Parallel()

	got := dashboard.ExpiringAccessTokens([]dashboard.AccessToken{
		demoToken(1, "demo-user", "later", 7*day+time.Hour),
		demoToken(2, "demo-user", "release-bot", 3*day),
		demoToken(3, "demo-user", "just-expired", -day),
		demoToken(4, "demo-user", "long-gone", -7*day-time.Hour),
		demoToken(5, "demo-user", "edge", 7*day),
	}, tokenNow)

	var names []string
	var expired []bool
	for _, e := range got {
		names = append(names, e.Name)
		expired = append(expired, e.Expired)
	}
	assert.Equal(t, []string{"just-expired", "release-bot", "edge"}, names, "soonest first")
	assert.Equal(t, []bool{true, false, false}, expired)
}

func TestExpiringAccessTokens_KeysTheHideOnTheTokenAndItsExpiryDate(t *testing.T) {
	t.Parallel()

	got := dashboard.ExpiringAccessTokens([]dashboard.AccessToken{demoToken(42, "demo-user", "release-bot", 3*day)}, tokenNow)

	assert.Equal(t, "42:2026-03-13", got[0].HideID)
	assert.Equal(t, dashboard.ForgeGitHub, got[0].Forge)
	assert.Equal(t, "https://github.com/organizations/demo-org/settings/personal-access-tokens/active", got[0].URL)
}

func TestRememberAccessTokens(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		seen, listed, want []dashboard.AccessToken
	}{
		"a listed token replaces what was remembered": {
			seen:   []dashboard.AccessToken{demoToken(1, "demo-user", "bot", day)},
			listed: []dashboard.AccessToken{demoToken(1, "demo-user", "bot", 90*day)},
			want:   []dashboard.AccessToken{demoToken(1, "demo-user", "bot", 90*day)},
		},
		"one that disappears before its expiry was removed": {
			seen: []dashboard.AccessToken{demoToken(1, "demo-user", "bot", day)},
			want: []dashboard.AccessToken{},
		},
		"one that disappears after its expiry is kept": {
			seen: []dashboard.AccessToken{demoToken(1, "demo-user", "bot", -day)},
			want: []dashboard.AccessToken{demoToken(1, "demo-user", "bot", -day)},
		},
		"but not for more than a week": {
			seen: []dashboard.AccessToken{demoToken(1, "demo-user", "bot", -8*day)},
			want: []dashboard.AccessToken{},
		},
		"a same-named token of the same owner with a later date clears an expired one": {
			seen:   []dashboard.AccessToken{demoToken(1, "demo-user", "bot", -day)},
			listed: []dashboard.AccessToken{demoToken(2, "demo-user", "bot", 90*day)},
			want:   []dashboard.AccessToken{demoToken(2, "demo-user", "bot", 90*day)},
		},
		"also while the expired one is still listed": {
			listed: []dashboard.AccessToken{demoToken(1, "demo-user", "bot", -day), demoToken(2, "demo-user", "bot", 90*day)},
			want:   []dashboard.AccessToken{demoToken(2, "demo-user", "bot", 90*day)},
		},
		"another owner's token of that name does not": {
			seen:   []dashboard.AccessToken{demoToken(1, "demo-user", "bot", -day)},
			listed: []dashboard.AccessToken{demoToken(2, "demo-maintainer", "bot", 90*day)},
			want:   []dashboard.AccessToken{demoToken(1, "demo-user", "bot", -day), demoToken(2, "demo-maintainer", "bot", 90*day)},
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			assert.ElementsMatch(t, tc.want, dashboard.RememberAccessTokens(tc.seen, tc.listed, tokenNow))
		})
	}
}
