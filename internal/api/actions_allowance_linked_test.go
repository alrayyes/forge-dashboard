package api_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

func (f *fakeBilling) ReadUserBilling(_ context.Context, bearer func() (string, error), login string, year int, month time.Month) ([]dashboard.BillingItem, error) {
	token, err := bearer()
	if err != nil {
		return nil, err
	}

	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, "own usage "+login+" "+time.Date(year, month, 1, 0, 0, 0, 0, time.UTC).Format("2006-01")+" "+token)

	key := strings.ToLower(login)

	return f.items[key], f.usageErr[key]
}

func (f *fakeBilling) ReadUserPlan(_ context.Context, _ func() (string, error), login string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, "own plan "+login)

	key := strings.ToLower(login)

	return f.plans[key], f.planErr[key]
}

// linkedAllowanceServer is a board whose linked GitHub account is "Me", with
// the App installed on that account and on someone else's.
func linkedAllowanceServer(t *testing.T, billing *fakeBilling, appPermissions ...map[string]string) (func() allowanceReply, *settingspkg.Store) {
	t.Helper()

	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"id":1001,"login":"Me"}`))
	}))
	t.Cleanup(gh.Close)

	grants := map[int64]api.InstallationGrant{1: {AccountType: "User"}, 2: {AccountType: "User"}}
	identity := api.GitHubAppIdentity{}
	if len(appPermissions) > 0 {
		identity.Permissions = appPermissions[0]
	}
	verifier := grantVerifier{fakeAppVerifier: &fakeAppVerifier{identity: identity}, grants: grants}
	var store *settingspkg.Store
	srv, service, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, inUse(verifier), func(d *api.Deps) {
		store = d.SettingsStore
		d.ActionsBilling = billing
		d.ManifestNow = func() time.Time { return time.Date(2026, time.March, 15, 12, 0, 0, 0, time.UTC) }
		d.GitHubOAuth = oauth.NewGitHubAt(t.Context(), "gh-id", "gh-secret", ghConnRedirect, store,
			oauth.GitHubURLs{Web: gh.URL, API: gh.URL})
	})
	service.Ensure(t.Context(), []dashboard.Source{repoListSource{repos: []dashboard.Repo{
		{Forge: dashboard.ForgeGitHub, FullName: "me/open", Visibility: dashboard.VisibilityPublic},
	}}})
	service.WaitFirstRefresh(t.Context(), 10*time.Second)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	saveInstallations(t, store, connected(1, "me"), connected(2, "friend"))
	require.NoError(t, store.SaveOAuthAccount(t.Context(), "github", gh.URL, 1001, "",
		&oauth2.Token{AccessToken: "user-token", RefreshToken: "r", Expiry: time.Now().Add(time.Hour)}))

	return func() allowanceReply {
		resp := doJSON(t, http.MethodGet, srv.URL+allowanceURL, "", cookie)
		defer func() { _ = resp.Body.Close() }()
		require.Equal(t, http.StatusOK, resp.StatusCode)

		return decodeAllowance(t, resp.Body)
	}, store
}

func TestActionsAllowance_ReadsTheLinkedAccountsOwnUse(t *testing.T) {
	t.Parallel()

	billing := &fakeBilling{
		items: map[string][]dashboard.BillingItem{"me": {usage("open", 5), usage("secret", 3)}},
		plans: map[string]string{"me": "pro"},
	}
	read, _ := linkedAllowanceServer(t, billing)

	got := read().Accounts

	assert.Equal(t, []allowanceAccount{
		{Account: "me", Status: "ok", Plan: "pro", IncludedUSD: new(18.0), UsedUSD: new(3.0), RemainingUSD: new(15.0), UsedMinutes: new(300.0)},
		{Account: "friend", Status: "personal_account"},
	}, got)
	read()
	assert.Equal(t, []string{"own usage Me 2026-03 user-token", "own plan Me"}, billing.calls(), "a reading is reused")
}

func TestActionsAllowance_SaysWhyTheLinkedAccountHasNoFigure(t *testing.T) {
	t.Parallel()

	spent := []dashboard.BillingItem{usage("secret", 1)}
	unknown := allowanceAccount{Account: "me", Status: "plan_unknown", PlanReason: "not_allowed", UsedUSD: new(1.0), UsedMinutes: new(100.0)}
	for name, tc := range map[string]struct {
		billing *fakeBilling
		want    allowanceAccount
	}{
		"refused": {
			&fakeBilling{usageErr: map[string]error{"me": dashboard.ErrBillingRefused}},
			allowanceAccount{Account: "me", Status: "not_allowed"},
		},
		"older billing": {
			&fakeBilling{usageErr: map[string]error{"me": dashboard.ErrBillingUnavailable}},
			allowanceAccount{Account: "me", Status: "older_billing"},
		},
		"no plan named": {&fakeBilling{items: map[string][]dashboard.BillingItem{"me": spent}}, unknown},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			read, _ := linkedAllowanceServer(t, tc.billing)

			assert.Equal(t, tc.want, read().Accounts[0])
		})
	}
}

func TestActionsAllowance_AnEndedLinkReadsNothing(t *testing.T) {
	t.Parallel()

	for name, end := range map[string]func(context.Context, *settingspkg.Store) error{
		"needs sign-in": func(ctx context.Context, s *settingspkg.Store) error { return s.MarkOAuthNeedsSignIn(ctx, "github") },
		"unlinked":      func(ctx context.Context, s *settingspkg.Store) error { return s.DeleteOAuthToken(ctx, "github") },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			billing := &fakeBilling{}
			read, store := linkedAllowanceServer(t, billing)
			require.NoError(t, end(t.Context(), store))

			assert.Equal(t, allowanceAccount{Account: "me", Status: "personal_account"}, read().Accounts[0])
			assert.Empty(t, billing.calls())
		})
	}
}

func TestActionsAllowance_ARefusedOwnReadSaysWhetherApprovalIsLeft(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		app  map[string]string
		want bool
	}{
		"the app asks for Plan":        {map[string]string{"plan": "read"}, true},
		"the app doesn't ask for Plan": {map[string]string{"contents": "read"}, false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			read, _ := linkedAllowanceServer(t, &fakeBilling{usageErr: map[string]error{"me": dashboard.ErrBillingRefused}}, tc.app)

			assert.Equal(t, allowanceAccount{Account: "me", Status: "not_allowed", ApprovalNeeded: tc.want}, read().Accounts[0])
		})
	}
}

func TestActionsAllowance_ARefusedOrganizationReadNeedsNoPersonalApproval(t *testing.T) {
	t.Parallel()

	billing := &fakeBilling{usageErr: map[string]error{"org-1": dashboard.ErrBillingRefused}}
	read := allowanceServer(t, billing, map[int64]api.InstallationGrant{1: orgGrant()}, []settingspkg.Installation{connected(1, "org-1")},
		map[string]string{"plan": "read"})

	assert.Equal(t, allowanceAccount{Account: "org-1", Status: "not_allowed"}, read().Accounts[0])
}
