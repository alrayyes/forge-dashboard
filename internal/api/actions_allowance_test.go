package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const allowanceURL = "/api/v1/actions-allowance"

// fakeBilling answers GitHub's billing reads by organization.
type fakeBilling struct {
	mu       sync.Mutex
	items    map[string][]dashboard.BillingItem
	usageErr map[string]error
	plans    map[string]string
	planErr  map[string]error
	asked    []string
}

func (f *fakeBilling) ReadBilling(_ context.Context, _ int64, _ string, _ int64, org string, year int, month time.Month) ([]dashboard.BillingItem, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, "usage "+org+" "+time.Date(year, month, 1, 0, 0, 0, 0, time.UTC).Format("2006-01"))

	return f.items[org], f.usageErr[org]
}

func (f *fakeBilling) ReadPlan(_ context.Context, _ int64, _ string, _ int64, org string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, "plan "+org)

	return f.plans[org], f.planErr[org]
}

func (f *fakeBilling) calls() []string {
	f.mu.Lock()
	defer f.mu.Unlock()

	return append([]string(nil), f.asked...)
}

func orgGrant(without ...string) api.InstallationGrant {
	permissions := map[string]string{"organization_administration": "read", "organization_plan": "read"}
	for _, name := range without {
		delete(permissions, name)
	}

	return api.InstallationGrant{Permissions: permissions, AccountType: "Organization"}
}

type repoListSource struct{ repos []dashboard.Repo }

func (repoListSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s repoListSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true}, Repos: s.repos}
}

type allowanceAccount struct {
	Account      string   `json:"account"`
	Status       string   `json:"status"`
	PlanReason   string   `json:"planReason"`
	Plan         string   `json:"plan"`
	IncludedUSD  *float64 `json:"includedUsd"`
	UsedUSD      *float64 `json:"usedUsd"`
	RemainingUSD *float64 `json:"remainingUsd"`
	UsedMinutes  *float64 `json:"usedMinutes"`

	ApprovalNeeded bool `json:"approvalNeeded"`
}

type allowanceReply struct {
	Month    string             `json:"month"`
	Accounts []allowanceAccount `json:"accounts"`
}

// allowanceServer is a board with one installation per grant, named
// org-<id>, and returns a signed-in way to read the allowance.
func allowanceServer(t *testing.T, billing *fakeBilling, grants map[int64]api.InstallationGrant, installations []settingspkg.Installation, appPermissions ...map[string]string) func() allowanceReply {
	t.Helper()

	identity := api.GitHubAppIdentity{}
	if len(appPermissions) > 0 {
		identity.Permissions = appPermissions[0]
	}
	verifier := grantVerifier{fakeAppVerifier: &fakeAppVerifier{identity: identity}, grants: grants}
	srv, service, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, inUse(verifier), func(d *api.Deps) {
		d.ActionsBilling = billing
		d.ManifestNow = func() time.Time { return time.Date(2026, time.March, 31, 23, 30, 0, 0, time.FixedZone("x", -3600)) }
	})
	service.Ensure(t.Context(), []dashboard.Source{repoListSource{repos: []dashboard.Repo{
		{Forge: dashboard.ForgeGitHub, FullName: "Org-1/Open", Visibility: dashboard.VisibilityPublic},
		{Forge: dashboard.ForgeGitHub, FullName: "org-1/secret", Visibility: dashboard.VisibilityPrivate},
	}}})
	service.WaitFirstRefresh(t.Context(), 10*time.Second)
	cookie, _, _ := registerViaRealCeremony(t, srv)
	saveInstallations(t, store, installations...)
	for _, in := range installations {
		if in.Hidden {
			_, err := store.SetInstallationHidden(t.Context(), in.ID, true)
			require.NoError(t, err)
		}
	}

	return func() allowanceReply {
		resp := doJSON(t, http.MethodGet, srv.URL+allowanceURL, "", cookie)
		defer func() { _ = resp.Body.Close() }()
		require.Equal(t, http.StatusOK, resp.StatusCode)

		return decodeAllowance(t, resp.Body)
	}
}

func decodeAllowance(t *testing.T, body io.Reader) allowanceReply {
	t.Helper()

	var out allowanceReply
	require.NoError(t, json.NewDecoder(body).Decode(&out))

	return out
}

func connected(id int64, login string) settingspkg.Installation {
	return settingspkg.Installation{ID: id, AccountLogin: login, Enabled: true, Status: settingspkg.InstallationConnected}
}

func usage(repo string, discount float64) dashboard.BillingItem {
	return dashboard.BillingItem{Product: "actions", SKU: "Actions Linux", UnitType: "Minutes", Repository: repo, Quantity: discount * 100, DiscountUSD: discount}
}

func TestActionsAllowance_SaysWhatIsLeftOfTheMonth(t *testing.T) {
	t.Parallel()

	billing := &fakeBilling{
		items: map[string][]dashboard.BillingItem{"org-1": {usage("secret", 2.005), usage("open", 9)}},
		plans: map[string]string{"org-1": "free"},
	}
	read := allowanceServer(t, billing, map[int64]api.InstallationGrant{1: orgGrant()}, []settingspkg.Installation{connected(1, "org-1")})

	got := read()
	read()

	// The clock is an hour behind UTC, where April has begun.
	assert.Equal(t, "2026-04", got.Month)
	assert.Equal(t, []allowanceAccount{{
		Account: "org-1", Status: "ok", Plan: "free",
		IncludedUSD: new(12.0), UsedUSD: new(2.01), RemainingUSD: new(9.99), UsedMinutes: new(200.5),
	}}, got.Accounts)
	assert.Equal(t, []string{"usage org-1 2026-04", "plan org-1"}, billing.calls(), "a second read is kept")
}

func TestActionsAllowance_NeverBelowZero(t *testing.T) {
	t.Parallel()

	billing := &fakeBilling{
		items: map[string][]dashboard.BillingItem{"org-1": {usage("secret", 30)}},
		plans: map[string]string{"org-1": "team"},
	}
	read := allowanceServer(t, billing, map[int64]api.InstallationGrant{1: orgGrant()}, []settingspkg.Installation{connected(1, "org-1")})

	got := read().Accounts

	require.Len(t, got, 1)
	assert.Equal(t, new(0.0), got[0].RemainingUSD)
}

func TestActionsAllowance_SaysWhyAFigureIsMissing(t *testing.T) {
	t.Parallel()

	spent := []dashboard.BillingItem{usage("secret", 1)}
	billing := &fakeBilling{
		items: map[string][]dashboard.BillingItem{"enterprise": spent, "noplan": spent, "planless": spent},
		usageErr: map[string]error{
			"refused": dashboard.ErrBillingRefused,
			"older":   dashboard.ErrBillingUnavailable,
			"down":    errors.New("boom"),
		},
		plans: map[string]string{"enterprise": "enterprise"},
	}
	grants := map[int64]api.InstallationGrant{
		1: orgGrant("organization_administration"),
		2: orgGrant(),
		3: orgGrant(),
		4: orgGrant(),
		5: orgGrant(),
		6: orgGrant("organization_plan"),
		7: orgGrant(),
		8: {AccountType: "User"},
		// 9 has no grant: GitHub could not be asked.
	}
	names := []string{"nopermission", "refused", "older", "down", "enterprise", "noplan", "planless", "person", "unasked"}
	installations := make([]settingspkg.Installation, 0, len(names))
	for i, name := range names {
		installations = append(installations, connected(int64(i+1), name))
	}
	installations = append(installations,
		settingspkg.Installation{ID: 10, AccountLogin: "off", Status: settingspkg.InstallationSuspended},
		settingspkg.Installation{ID: 11, AccountLogin: "hidden", Enabled: true, Hidden: true, Status: settingspkg.InstallationConnected},
	)
	read := allowanceServer(t, billing, grants, installations)

	got := read().Accounts

	without := func(account, status string) allowanceAccount {
		return allowanceAccount{Account: account, Status: status}
	}
	unknownPlan := func(account, reason string) allowanceAccount {
		return allowanceAccount{Account: account, Status: "plan_unknown", PlanReason: reason, UsedUSD: new(1.0), UsedMinutes: new(100.0)}
	}
	assert.Equal(t, []allowanceAccount{
		without("nopermission", "not_allowed"),
		without("refused", "not_allowed"),
		without("older", "older_billing"),
		without("down", "no_answer"),
		unknownPlan("enterprise", "unrecognized"),
		unknownPlan("noplan", "not_allowed"),
		unknownPlan("planless", "not_allowed"),
		without("person", "personal_account"),
		without("unasked", "no_answer"),
	}, got)
	for _, call := range billing.calls() {
		assert.False(t, strings.HasSuffix(call, " person") || strings.Contains(call, "nopermission") || call == "plan noplan", call)
	}
}

// unansweringSource is a forge that never answers its first read.
type unansweringSource struct{}

func (unansweringSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (unansweringSource) Fetch(ctx context.Context) dashboard.Result {
	<-ctx.Done()

	return dashboard.Result{Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub}}
}

// With no installation to show, the empty answer needs nothing from a forge, so
// a page isn't left holding a place for a card that then goes.
func TestActionsAllowance_WithNoInstallationToShowAnswersWithoutTheForge(t *testing.T) {
	t.Parallel()

	verifier := grantVerifier{fakeAppVerifier: &fakeAppVerifier{}}
	srv, service, _, store := newTestServerWithSettingsStore(t, noSources, false, 0, inUse(verifier), func(d *api.Deps) {
		d.ActionsBilling = &fakeBilling{}
		d.FirstLoadWait = time.Minute
	})
	service.Ensure(t.Context(), []dashboard.Source{unansweringSource{}})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	saveInstallations(t, store, connected(1, "org-1"))
	_, err := store.SetInstallationHidden(t.Context(), 1, true)
	require.NoError(t, err)

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+allowanceURL, nil)
	require.NoError(t, err)
	req.AddCookie(cookie)
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	assert.Empty(t, decodeAllowance(t, resp.Body).Accounts)
}

func TestActionsAllowance_WithoutAnAppHasNoAccounts(t *testing.T) {
	t.Parallel()

	srv, _, _, _ := newTestServerWithSettingsStore(t, noSources, false, 0, func(d *api.Deps) { d.ActionsBilling = &fakeBilling{} })
	cookie, _, _ := registerViaRealCeremony(t, srv)

	resp := doJSON(t, http.MethodGet, srv.URL+allowanceURL, "", cookie)
	defer func() { _ = resp.Body.Close() }()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var out map[string]any
	require.NoError(t, json.NewDecoder(resp.Body).Decode(&out))
	assert.Equal(t, []any{}, out["accounts"])
}
