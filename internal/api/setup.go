package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// SetupResponse matches components.schemas.SetupResponse. It states facts and
// leaves the steps, and which one is current, to the page.
type SetupResponse struct {
	GitHub    SetupGitHub  `json:"github"`
	Forgejo   SetupForgejo `json:"forgejo"`
	Refreshed bool         `json:"refreshed"`
	// Holding is true for a board with no owner, seen by the browser that
	// holds its setup.
	Holding bool `json:"holding,omitempty"`
}

// SetupGitHub matches components.schemas.SetupGitHub.
type SetupGitHub struct {
	Configured               bool                `json:"configured"`
	InstallURL               string              `json:"installUrl"`
	Authorized               bool                `json:"authorized"`
	Account                  string              `json:"account"`
	Installations            []SetupInstallation `json:"installations"`
	InstallationsUnavailable bool                `json:"installationsUnavailable"`
	RepositoryCount          int                 `json:"repositoryCount"`
}

// SetupInstallation matches components.schemas.SetupInstallation.
type SetupInstallation struct {
	ID           int64  `json:"id"`
	AccountLogin string `json:"accountLogin"`
	Saved        bool   `json:"saved"`
	Suspended    bool   `json:"suspended"`
	// ShowOnBoard is set only for a saved installation: whether reads use it.
	ShowOnBoard *bool `json:"showOnBoard,omitempty"`
}

// SetupForgejo matches components.schemas.SetupForgejo.
type SetupForgejo struct {
	RedirectURI     string   `json:"redirectUri"`
	Scopes          []string `json:"scopes"`
	InstanceURL     string   `json:"instanceUrl"`
	ClientID        string   `json:"clientId"`
	Linked          bool     `json:"linked"`
	Account         string   `json:"account"`
	RepositoryCount int      `json:"repositoryCount"`
	Reachable       bool     `json:"reachable"`
	// Registered is true for the holder of a reset board's setup whose OAuth
	// app is already saved.
	Registered bool `json:"registered,omitempty"`
	// Choices is null when no per-repository choices are stored.
	Choices *SetupForgejoChoices `json:"choices"`
}

// SetupForgejoChoices matches components.schemas.SetupForgejoChoices.
type SetupForgejoChoices struct {
	InstanceURL string `json:"instanceUrl"`
}

// handleSetupGet answers GET /api/v1/setup, what the first-login page needs to
// show where each forge stands.
func handleSetupGet(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		resp, err := buildSetup(r.Context(), deps)
		if err != nil {
			slog.Warn("setup: could not read the link state", "error", errorChain(err))
			serverError(w, r, err, "could not read the setup state")

			return
		}

		writeJSON(w, http.StatusOK, resp)
	}
}

// verifyForgejoInstanceRequest matches components.schemas.VerifyForgejoInstanceRequest.
type verifyForgejoInstanceRequest struct {
	InstanceURL string `json:"instanceUrl"`
}

// ForgejoInstanceCheck matches components.schemas.ForgejoInstanceCheck.
type ForgejoInstanceCheck struct {
	InstanceURL string `json:"instanceUrl"`
}

// handleSetupVerifyInstance answers POST /api/v1/setup/forgejo-instance. The
// page calls it before it shows the owner what to register, so a mistyped
// address is caught while they can still fix it.
func handleSetupVerifyInstance() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		var req verifyForgejoInstanceRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, errorBody("request body must be JSON with an instanceUrl"))

			return
		}

		raw := strings.TrimSpace(req.InstanceURL)
		if raw == "" || len(raw) > maxInstanceURLLen {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("instanceUrl", "instanceUrl must be the address of your Forgejo"))

			return
		}

		if msg := forgejoURLProblem("instanceUrl", raw); msg != "" {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("instanceUrl", msg))

			return
		}

		instance, err := oauth.CheckForgejoInstance(r.Context(), raw)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("instanceUrl", "nothing at that address answered like a Forgejo"))

			return
		}

		writeJSON(w, http.StatusOK, ForgejoInstanceCheck{InstanceURL: instance})
	}
}

func buildSetup(ctx context.Context, deps Deps) (SetupResponse, error) {
	creds, err := deps.SettingsStore.Get(ctx)
	if err != nil && !errors.Is(err, settings.ErrNotFound) {
		return SetupResponse{}, fmt.Errorf("read settings: %w", err)
	}

	forgejoLinked, err := deps.SettingsStore.HasOAuthToken(ctx, forgejoForge)
	if err != nil {
		return SetupResponse{}, fmt.Errorf("read forgejo link: %w", err)
	}

	snap := dashboard.Snapshot{}
	refreshed := false

	if deps.Service != nil {
		snap, refreshed = deps.Service.Get(), deps.Service.FirstRefreshDone()
		// A forge still on its first read has no counts to give yet.
		refreshed = refreshed && !slices.ContainsFunc(snap.Forges, dashboard.ForgeHealth.NeverRead)
	}

	gh, err := setupGitHub(ctx, deps, snap)
	if err != nil {
		return SetupResponse{}, err
	}

	// The address and client id are given whether or not an account is linked:
	// they outlive a disconnect, to fill in the sign-in form again.
	clientID, err := deps.SettingsStore.OAuthClientID(ctx, forgejoForge)
	if err != nil {
		return SetupResponse{}, fmt.Errorf("read forgejo client id: %w", err)
	}

	fj := SetupForgejo{
		RedirectURI: deps.PublicOrigin + "/api/v1/connections/forgejo/callback",
		InstanceURL: publicForgejoURL(creds.ForgejoURL),
		ClientID:    clientID,
		Reachable:   true,
	}
	if forgejoLinked {
		fj.Linked, fj.Account = true, creds.ForgejoAccount
	}

	if fj.Scopes, err = deps.ForgejoOAuth.ScopesFor(ctx, creds.ForgejoURL, clientID); err != nil {
		return SetupResponse{}, fmt.Errorf("read forgejo scopes: %w", err)
	}

	if fj.Choices, err = setupForgejoChoices(ctx, deps.SettingsStore); err != nil {
		return SetupResponse{}, err
	}

	if h, ok := healthOf(snap, dashboard.ForgeForgejo); ok {
		fj.RepositoryCount, fj.Reachable = h.RepoCount, h.Reachable
	}

	return SetupResponse{GitHub: gh, Forgejo: fj, Refreshed: refreshed}, nil
}

func setupForgejoChoices(ctx context.Context, store *settings.Store) (*SetupForgejoChoices, error) {
	instance, stored, err := store.ForgejoChoices(ctx)
	if err != nil {
		return nil, fmt.Errorf("read forgejo choices: %w", err)
	}
	if !stored {
		return nil, nil //nolint:nilnil // null is the answer, not a failure
	}

	return &SetupForgejoChoices{InstanceURL: instance}, nil
}

func setupGitHub(ctx context.Context, deps Deps, snap dashboard.Snapshot) (SetupGitHub, error) {
	gh := SetupGitHub{
		Configured:    deps.GitHubOAuth.Configured(),
		Installations: []SetupInstallation{},
	}

	if slug := deps.githubAppInUse().Slug; slug != "" {
		gh.InstallURL = (&url.URL{Scheme: "https", Host: "github.com", Path: "/apps/" + slug + "/installations/new"}).String()
	}

	if h, ok := healthOf(snap, dashboard.ForgeGitHub); ok {
		gh.RepositoryCount = h.RepoCount
	}

	authorized, err := deps.SettingsStore.HasOAuthToken(ctx, githubForge)
	if err != nil {
		return gh, fmt.Errorf("read github link: %w", err)
	}

	// The installations are a connection of their own, listed with no account
	// linked too.
	if !authorized || !gh.Configured {
		stored, err := deps.SettingsStore.Installations(ctx)
		if err != nil {
			return gh, fmt.Errorf("read installations: %w", err)
		}
		gh.Installations = savedSetupInstallations(stored)

		return gh, nil
	}

	gh.Authorized = true
	// Read before asking GitHub: a disconnect from here on wins.
	epoch := deps.GitHubOAuth.Epoch()

	if account, err := deps.GitHubOAuth.Account(ctx); err == nil {
		gh.Account = account
	}

	listed, listErr := deps.GitHubOAuth.UserInstallations(ctx)
	if listErr != nil {
		gh.InstallationsUnavailable = true
	} else {
		saveListedOnRead(ctx, deps, epoch, listed)
		refreshSavedSuspensions(ctx, deps, epoch, listed)
	}

	stored, err := deps.SettingsStore.Installations(ctx)
	if err != nil {
		return gh, fmt.Errorf("read installations: %w", err)
	}

	if gh.InstallationsUnavailable {
		// With none saved the Connections page says the App is not installed,
		// so the reason GitHub's list failed is the only lead.
		slog.Warn("setup: could not list the user's installations", "error", listErr, "saved", len(stored))
		recordAuthFailure(ctx, deps, stepInstallations, githubForge, authListFailed)

		gh.Installations = savedSetupInstallations(stored)
	} else {
		gh.Installations = listedSetupInstallations(listed, stored)
	}

	return gh, nil
}

// listedSetupInstallations is what GitHub listed, each marked when it is stored
// here too.
func listedSetupInstallations(listed []oauth.UserInstallation, stored []settings.Installation) []SetupInstallation {
	saved := map[int64]settings.Installation{}
	for _, in := range stored {
		saved[in.ID] = in
	}

	out := make([]SetupInstallation, 0, len(listed))
	for _, in := range listed {
		row, isSaved := saved[in.ID]
		out = append(out, SetupInstallation{
			ID: in.ID, AccountLogin: in.AccountLogin, Saved: isSaved, Suspended: in.Suspended,
			ShowOnBoard: showOnBoard(row, isSaved),
		})
	}

	return out
}

// savedSetupInstallations is what is stored, for when GitHub can't be asked.
func savedSetupInstallations(stored []settings.Installation) []SetupInstallation {
	out := make([]SetupInstallation, 0, len(stored))
	for _, in := range stored {
		out = append(out, SetupInstallation{
			ID: in.ID, AccountLogin: in.AccountLogin, Saved: true,
			Suspended:   in.Status == settings.InstallationSuspended,
			ShowOnBoard: showOnBoard(in, true),
		})
	}

	return out
}

// showOnBoard is nil for an installation this server hasn't saved.
func showOnBoard(in settings.Installation, saved bool) *bool {
	if !saved {
		return nil
	}

	shown := !in.Hidden

	return &shown
}

func healthOf(snap dashboard.Snapshot, forge dashboard.Forge) (dashboard.ForgeHealth, bool) {
	for _, h := range snap.Forges {
		if h.Forge == forge {
			return h, true
		}
	}

	return dashboard.ForgeHealth{}, false
}
