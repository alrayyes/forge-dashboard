package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// ActionsBillingReader reads an organization's billing as one installation of
// the App, and a person's own as the linked account. A refusal is dashboard.ErrBillingRefused, and a usage report GitHub
// doesn't have dashboard.ErrBillingUnavailable.
type ActionsBillingReader interface {
	ReadBilling(ctx context.Context, appID int64, privateKeyPEM string, installationID int64, org string, year int, month time.Month) ([]dashboard.BillingItem, error)
	ReadPlan(ctx context.Context, appID int64, privateKeyPEM string, installationID int64, org string) (string, error)
	ReadUserBilling(ctx context.Context, bearer func() (string, error), login string, year int, month time.Month) ([]dashboard.BillingItem, error)
	ReadUserPlan(ctx context.Context, bearer func() (string, error), login string) (string, error)
}

const (
	// allowanceTTL is how long a reading is reused. GitHub's report lags by
	// longer than this anyway.
	allowanceTTL = 15 * time.Minute
	// allowanceFailureTTL is shorter, so an accepted permission or a passing
	// failure shows soon.
	allowanceFailureTTL = time.Minute
	// allowanceReadTimeout bounds the reads of one installation.
	allowanceReadTimeout = 10 * time.Second
)

// The values of ActionsAllowanceAccount.status and .planReason.
const (
	allowanceOK           = "ok"
	allowancePlanUnknown  = "plan_unknown"
	allowanceNotAllowed   = "not_allowed"
	allowanceOlderBilling = "older_billing"
	allowanceNoAnswer     = "no_answer"
	allowancePersonal     = "personal_account"
	planUnrecognized      = "unrecognized"
)

// actionsAllowance matches components.schemas.ActionsAllowance.
type actionsAllowance struct {
	Month    string                    `json:"month"`
	Accounts []actionsAllowanceAccount `json:"accounts"`
}

// actionsAllowanceAccount matches
// components.schemas.ActionsAllowanceAccount. A figure that isn't known is
// nil, never zero.
type actionsAllowanceAccount struct {
	Account      string   `json:"account"`
	Status       string   `json:"status"`
	PlanReason   string   `json:"planReason,omitempty"`
	Plan         string   `json:"plan,omitempty"`
	IncludedUSD  *float64 `json:"includedUsd,omitempty"`
	UsedUSD      *float64 `json:"usedUsd,omitempty"`
	RemainingUSD *float64 `json:"remainingUsd,omitempty"`
	UsedMinutes  *float64 `json:"usedMinutes,omitempty"`
	// ApprovalNeeded is a refused read of the linked account where the App
	// asks for Plan, so what is left is the person authorizing it.
	ApprovalNeeded bool `json:"approvalNeeded,omitempty"`
}

// allowanceReading is what GitHub said about one installation's month.
type allowanceReading struct {
	status, planReason, plan string
	items                    []dashboard.BillingItem
	approvalNeeded           bool
}

func (r allowanceReading) ttl() time.Duration {
	if r.status == allowanceOK || r.status == allowancePersonal || r.planReason == planUnrecognized {
		return allowanceTTL
	}

	return allowanceFailureTTL
}

// allowanceKey is an installation's month, or with login set the linked
// account's own.
type allowanceKey struct {
	app, installation int64
	login, month      string
}

type allowanceEntry struct {
	mu      sync.Mutex
	until   time.Time
	reading allowanceReading
}

// allowanceReadings keeps each account's reading, so opening the page
// again costs GitHub nothing.
type allowanceReadings struct {
	now     func() time.Time
	mu      sync.Mutex
	entries map[allowanceKey]*allowanceEntry
}

func newAllowanceReadings(now func() time.Time) *allowanceReadings {
	if now == nil {
		now = time.Now
	}

	return &allowanceReadings{now: now, entries: map[allowanceKey]*allowanceEntry{}}
}

// read answers the kept reading for key, or asks for a new one. One reader
// asks while the others for the same key wait.
func (c *allowanceReadings) read(key allowanceKey, ask func() allowanceReading) allowanceReading {
	c.mu.Lock()
	entry, ok := c.entries[key]
	if !ok {
		entry = &allowanceEntry{}
		c.entries[key] = entry
	}
	c.mu.Unlock()

	entry.mu.Lock()
	defer entry.mu.Unlock()

	if c.now().Before(entry.until) {
		return entry.reading
	}

	entry.reading = ask()
	entry.until = c.now().Add(entry.reading.ttl())

	return entry.reading
}

// handleActionsAllowance answers GET /api/v1/actions-allowance.
func handleActionsAllowance(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		body, err := resolveActionsAllowanceFor(r.Context(), deps)
		if err != nil {
			slog.Error("actions allowance", "error", errorChain(err))
			serverError(w, r, err, "could not read your settings")

			return
		}

		writeJSON(w, http.StatusOK, body)
	}
}

// resolveActionsAllowanceFor answers what is left of the month's included
// Actions use. Shared by the HTTP handler and the MCP get_actions_allowance
// tool so the two can't drift.
func resolveActionsAllowanceFor(ctx context.Context, deps Deps) (actionsAllowance, error) {
	return resolveActionsAllowanceExcept(ctx, deps, func(settings.Installation) bool { return false })
}

// resolveActionsAllowanceExcept is resolveActionsAllowanceFor without the
// installations skip picks, which GitHub isn't asked about.
func resolveActionsAllowanceExcept(ctx context.Context, deps Deps, skip func(settings.Installation) bool) (actionsAllowance, error) {
	now := time.Now
	if deps.ManifestNow != nil {
		now = deps.ManifestNow
	}
	month := now().UTC()
	out := actionsAllowance{Month: month.Format("2006-01"), Accounts: []actionsAllowanceAccount{}}

	grants, canRead := deps.GitHubAppVerifier.(InstallationPermissionReader)
	appID, key, inUse := appKeyInUse(ctx, deps)
	if deps.ActionsBilling == nil || !canRead || !inUse {
		return out, nil
	}

	stored, err := deps.SettingsStore.Installations(ctx)
	if err != nil {
		return actionsAllowance{}, fmt.Errorf("list installations: %w", err)
	}

	shown := make([]settings.Installation, 0, len(stored))
	for _, in := range stored {
		if in.Enabled && !in.Hidden && in.Status == settings.InstallationConnected && !skip(in) {
			shown = append(shown, in)
		}
	}
	// No account, no card: say so at once, not after the forge's first read, so
	// a page isn't left holding a place for a card that then goes.
	if len(shown) == 0 {
		return out, nil
	}

	warmUpAggregator(ctx, deps)
	deps.Service.WaitFirstRefresh(ctx, deps.firstLoadWait())
	public := publicGitHubRepos(deps.Service.Get().Repos)

	out.Accounts = make([]actionsAllowanceAccount, len(shown))
	var wg sync.WaitGroup
	for i, in := range shown {
		wg.Go(func() {
			account := allowanceAccountName(in)
			reading := deps.allowanceReadings.read(allowanceKey{app: appID, installation: in.ID, month: out.Month}, func() allowanceReading {
				ctx, cancel := allowanceReadContext(ctx)
				defer cancel()

				return readAllowance(ctx, deps.ActionsBilling, grants, installationBilling{appID, key, in.ID, account, month})
			})
			if reading.status == allowancePersonal {
				reading = ownAllowance(ctx, deps, installationBilling{appID, key, in.ID, account, month})
			}
			out.Accounts[i] = allowanceAccountOf(account, reading, public)
		})
	}
	wg.Wait()

	return out, nil
}

// allowanceReadContext gives a read its own clock: a client that leaves must
// not leave a failure behind for the next reader.
func allowanceReadContext(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(ctx), allowanceReadTimeout)
}

// ownAllowance reads a person's account as that person, which GitHub allows no
// installation to do. Only the linked account can be read, and the link is
// checked each time, so ending it stops the figures at once.
func ownAllowance(ctx context.Context, deps Deps, of installationBilling) allowanceReading {
	account, month := of.account, of.month
	personal := allowanceReading{status: allowancePersonal}
	ctx, cancel := allowanceReadContext(ctx)
	defer cancel()

	bearer, linked := deps.GitHubOAuth.Bearer(ctx)
	if !linked {
		return personal
	}
	stale, err := deps.SettingsStore.OAuthNeedsSignIn(ctx, githubForge)
	switch {
	case err != nil:
		slog.Warn("actions allowance: could not read the linked account", "error", err)

		return allowanceReading{status: allowanceNoAnswer}
	case stale:
		return personal
	}

	switch login := deps.GitHubOAuth.Login(ctx); {
	case login == "":
		return allowanceReading{status: allowanceNoAnswer}
	case !strings.EqualFold(login, account):
		return personal
	default:
		key := allowanceKey{login: strings.ToLower(login), month: month.Format("2006-01")}

		return deps.allowanceReadings.read(key, func() allowanceReading {
			ctx, cancel := allowanceReadContext(ctx)
			defer cancel()

			reading := readUserAllowance(ctx, deps.ActionsBilling, bearer, login, month)
			if reading.status == allowanceNotAllowed {
				reading.approvalNeeded = appAsksForPlan(ctx, deps, of.appID, of.key)
			}

			return reading
		})
	}
}

// appAsksForPlan says whether the App itself has the account permission Plan.
// One that can't be read is taken not to, which leaves the plainer advice.
func appAsksForPlan(ctx context.Context, deps Deps, appID int64, privateKeyPEM string) bool {
	identity, ok := readSavedApp(ctx, deps, appID, privateKeyPEM)

	return ok && permissionRank[identity.Permissions[accountPlanPermission]] >= permissionRank["read"]
}

// readUserAllowance asks GitHub for the linked account's own month. Its token
// carries only what the App and the person both allow.
func readUserAllowance(ctx context.Context, billing ActionsBillingReader, bearer func() (string, error), login string, month time.Time) allowanceReading {
	items, err := billing.ReadUserBilling(ctx, bearer, login, month.Year(), month.Month())
	if err != nil {
		return failedAllowance(0, err)
	}
	plan, err := billing.ReadUserPlan(ctx, bearer, login)

	return plannedAllowance(0, items, plan, err)
}

// allowanceAccountName is the name an installation's figures go by.
func allowanceAccountName(in settings.Installation) string {
	if in.AccountLogin == "" {
		return "Installation " + strconv.FormatInt(in.ID, 10)
	}

	return in.AccountLogin
}

// installationBilling says whose billing to read, and for which month.
type installationBilling struct {
	appID        int64
	key          string
	installation int64
	account      string
	month        time.Time
}

// readAllowance asks GitHub only for what the installation's permissions can
// answer.
func readAllowance(ctx context.Context, billing ActionsBillingReader, grants InstallationPermissionReader, of installationBilling) allowanceReading {
	grant, err := grants.InstallationPermissions(ctx, of.appID, of.key, of.installation)
	switch {
	case err != nil:
		return failedAllowance(of.installation, err)
	case grant.AccountType == accountPerson:
		return allowanceReading{status: allowancePersonal}
	case permissionRank[grant.Permissions["organization_administration"]] < permissionRank["read"]:
		return allowanceReading{status: allowanceNotAllowed}
	}

	items, err := billing.ReadBilling(ctx, of.appID, of.key, of.installation, of.account, of.month.Year(), of.month.Month())
	if err != nil {
		return failedAllowance(of.installation, err)
	}

	if permissionRank[grant.Permissions["organization_plan"]] < permissionRank["read"] {
		return allowanceReading{status: allowancePlanUnknown, planReason: allowanceNotAllowed, items: items}
	}

	plan, err := billing.ReadPlan(ctx, of.appID, of.key, of.installation, of.account)

	return plannedAllowance(of.installation, items, plan, err)
}

// plannedAllowance is what a usage report is worth with what GitHub said about
// the plan. installation is 0 for the linked account.
func plannedAllowance(installation int64, items []dashboard.BillingItem, plan string, err error) allowanceReading {
	unknown := func(reason string) allowanceReading {
		return allowanceReading{status: allowancePlanUnknown, planReason: reason, items: items}
	}
	switch {
	case errors.Is(err, dashboard.ErrBillingRefused), err == nil && plan == "":
		return unknown(allowanceNotAllowed)
	case err != nil:
		slog.Warn("actions allowance: could not read the plan", "installation", installation, "error", err)

		return unknown(allowanceNoAnswer)
	}
	if _, known := dashboard.IncludedActionsUSD(plan); !known {
		return unknown(planUnrecognized)
	}

	return allowanceReading{status: allowanceOK, plan: strings.ToLower(plan), items: items}
}

func failedAllowance(installation int64, err error) allowanceReading {
	switch {
	case errors.Is(err, dashboard.ErrBillingRefused):
		return allowanceReading{status: allowanceNotAllowed}
	case errors.Is(err, dashboard.ErrBillingUnavailable):
		return allowanceReading{status: allowanceOlderBilling}
	}
	slog.Warn("actions allowance: could not read", "installation", installation, "error", err)

	return allowanceReading{status: allowanceNoAnswer}
}

// publicGitHubRepos says whether the board knows a repository to be public, by
// its lower-case "owner/name".
func publicGitHubRepos(repos []dashboard.Repo) func(string) bool {
	public := map[string]bool{}
	for _, repo := range repos {
		if repo.Forge == dashboard.ForgeGitHub && repo.Visibility == dashboard.VisibilityPublic {
			public[strings.ToLower(repo.FullName)] = true
		}
	}

	return func(fullName string) bool { return public[fullName] }
}

// allowanceAccountOf works out the figures a reading supports.
func allowanceAccountOf(account string, reading allowanceReading, public func(string) bool) actionsAllowanceAccount {
	out := actionsAllowanceAccount{Account: account, Status: reading.status, PlanReason: reading.planReason, Plan: reading.plan, ApprovalNeeded: reading.approvalNeeded}
	if reading.status != allowanceOK && reading.status != allowancePlanUnknown {
		return out
	}

	used, minutes := dashboard.UsedActionsAllowance(account, reading.items, public)
	out.UsedUSD, out.UsedMinutes = cents(used), cents(minutes)
	if included, known := dashboard.IncludedActionsUSD(reading.plan); known {
		out.IncludedUSD = cents(included)
		out.RemainingUSD = cents(max(0, included-*out.UsedUSD))
	}

	return out
}

// cents rounds to two decimals.
func cents(v float64) *float64 {
	rounded := math.Round(v*100) / 100

	return &rounded
}
