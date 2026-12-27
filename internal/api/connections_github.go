package api

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/auth"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// githubForge is the key of GitHub's row in the OAuth token store.
const githubForge = "github"

// startGitHubConnectionRequest matches components.schemas.StartGitHubConnectionRequest.
type startGitHubConnectionRequest struct {
	// ReturnTo is the page the sign-in goes back to; see returnTarget.
	ReturnTo *string `json:"returnTo"`
}

// handleGitHubConnectionStart answers POST /api/v1/connections/github.
func handleGitHubConnectionStart(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		if !deps.GitHubOAuth.Configured() {
			writeJSON(w, http.StatusBadRequest, errorBody("this server has no GitHub App OAuth client configured"))

			return
		}

		// The body is optional; an empty one asks for nothing.
		var req startGitHubConnectionRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
			writeJSON(w, http.StatusBadRequest, errorBody("request body must be JSON"))

			return
		}

		to, ok := returnTarget(req.ReturnTo)
		if !ok {
			writeJSON(w, http.StatusBadRequest, fieldErrorBody("returnTo", returnToProblem))

			return
		}

		writeJSON(w, http.StatusOK, connectionAuthorizeResponse{AuthorizeURL: deps.GitHubOAuth.Begin(to)})
	}
}

// handleGitHubConnectionCallback answers GET /api/v1/connections/github/callback.
// Whatever goes wrong, the answer is fixed text: the query and GitHub's own
// error are never echoed, and nothing here logs a code or a token.
func handleGitHubConnectionCallback(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// The query holds a one-time code; no cache keeps it or the answer.
		w.Header().Set("Cache-Control", "no-store")

		if !deps.GitHubOAuth.Configured() {
			writeJSON(w, http.StatusBadRequest, errorBody("this server has no GitHub App OAuth client configured"))

			return
		}

		q := r.URL.Query()
		state, code := q.Get("state"), q.Get("code")

		switch {
		case q.Get("error") != "":
			redirectSignInError(w, r, deps.GitHubOAuth.Abandon(state), githubForge, setupErrAccessDenied)

			return
		case state == "" || code == "":
			redirectSignInError(w, r, deps.GitHubOAuth.Abandon(state), githubForge, setupErrInvalidState)

			return
		}

		// Read before Finish, which uses the attempt up.
		to := deps.GitHubOAuth.ReturnFor(state)
		// Read before asking GitHub for anything: a disconnect from here on wins.
		epoch := deps.GitHubOAuth.Epoch()

		if _, err := deps.GitHubOAuth.Finish(r.Context(), state, code); err != nil {
			redirectSignInError(w, r, to, githubForge, setupErrorFor(githubForge, err))

			return
		}

		err := saveSignInInstallations(r.Context(), deps, epoch)
		// The link is saved and nothing else will rebuild: the browser leaving mustn't stop it.
		_ = rebuildSources(context.WithoutCancel(r.Context()), deps)

		if err != nil {
			redirectSignInError(w, r, to, githubForge, setupErrInstallationsUnavailable)

			return
		}

		redirectSignedIn(w, r, to)
	}
}

// rebuildSources swaps the running sources for ones built after a link, a
// disconnect, a saved installation or saved settings. Which credential reads is
// chosen when the sources are built, so without this the running source keeps the
// old one until another rebuild or a restart. Nothing saved reads as empty
// settings: a linked account can read with no other setting. The webhook token is
// created first when there is none, since each source is built with its path.
//
// The read of what is saved ends after the rebuild limit, or sooner with ctx.
// When it fails the running sources stay, the failure is logged and returned,
// so a caller can tell the person the new connection isn't in effect, and the
// next settings save tries again.
func rebuildSources(ctx context.Context, deps Deps) error {
	ctx, cancel := context.WithTimeout(ctx, cmp.Or(deps.DisconnectTimeout, disconnectTimeout))
	defer cancel()

	var failure error

	deps.Service.EnsureFrom(deps.AppContext, func() ([]dashboard.Source, bool) {
		if _, _, err := deps.SettingsStore.EnsureWebhookCredentials(ctx); err != nil {
			// Reading without a webhook path beats keeping the old connection.
			slog.Warn("building the sources without a webhook path: no token could be created", "err", err)
		}

		creds, err := deps.SettingsStore.Get(ctx)
		if err != nil && !errors.Is(err, settings.ErrNotFound) {
			slog.Error("could not rebuild the sources: the saved settings could not be read", "err", err)
			failure = err

			return nil, false
		}

		return deps.BuildSources(creds), true
	})

	return failure
}

// disconnectTimeout is how long a disconnect's removal, and any rebuild of the
// sources, may each take, once neither ends with its request.
const disconnectTimeout = 30 * time.Second

// endLink ends a forge's sign-in and calls remove to delete what is saved.
type endLink func(ctx context.Context, remove func(context.Context) error) error

// removeOnly is the endLink of a server with no OAuth client for the forge:
// there is no grant to revoke, only what is saved.
func removeOnly(ctx context.Context, remove func(context.Context) error) error {
	return remove(ctx)
}

// disconnect removes what linking forge saved (settings.Store.DisconnectForge)
// and rebuilds the sources. A link that is the only way in stays, and so does
// its grant: the refusal comes before the revocation, and again from the removal
// itself. A client leaving cancels neither: the grant may be revoked already,
// and the running sources still hold what was removed. end has no deadline
// here, since the revocation bounds its own calls. The removal's time starts
// when the revocation is over, so a slow one can't use it up.
func disconnect(ctx context.Context, deps Deps, forge string, end endLink) error {
	forgeSession := auth.OnlyWhileNoPasskey(ctx)
	ctx = context.WithoutCancel(ctx)
	limit := cmp.Or(deps.DisconnectTimeout, disconnectTimeout)

	if err := deps.SettingsStore.CheckDisconnect(ctx, forge, forgeSession); err != nil {
		return fmt.Errorf("disconnect %s: %w", forge, err)
	}

	// The rows go before the sources are replaced, so no pass may run between.
	if forge == forgejoForge {
		defer deps.Service.HoldAccessWatch()()
	}

	remove := deps.SettingsStore.DisconnectForge
	if forgeSession {
		remove = deps.SettingsStore.DisconnectForgeWithoutPasskey
	}

	err := end(ctx, func(ctx context.Context) error {
		ctx, cancel := context.WithTimeout(ctx, limit)
		defer cancel()

		unlink := func() error { return remove(ctx, forge) }

		kept, err := readWithoutAccount(ctx, deps, forge)
		if err != nil {
			return err
		}
		if kept {
			return unlink()
		}

		return deps.Service.RemoveFactCounts(dashboard.Forge(forge), unlink)
	})
	if err == nil || errors.Is(err, oauth.ErrNotRevoked) {
		ctx, cancel := context.WithTimeout(ctx, limit)
		defer cancel()

		_ = rebuildSources(ctx, deps)
	}

	return err
}

// readWithoutAccount reports whether forge is still read once its account is
// unlinked: GitHub, through a saved App installation.
func readWithoutAccount(ctx context.Context, deps Deps, forge string) (bool, error) {
	if forge != githubForge {
		return false, nil
	}
	installations, err := deps.SettingsStore.Installations(ctx)
	if err != nil {
		return false, fmt.Errorf("read installations: %w", err)
	}

	return len(installations) > 0, nil
}

// handleGitHubConnectionDelete answers DELETE /api/v1/connections/github. It
// revokes the grant at GitHub where it can and unlinks the account. The App's
// installations stay.
func handleGitHubConnectionDelete(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		end := endLink(removeOnly)
		if deps.GitHubOAuth != nil {
			end = deps.GitHubOAuth.DisconnectWith
		}

		err := disconnect(r.Context(), deps, githubForge, end)

		// The link is gone either way. When GitHub did not confirm the
		// revocation the owner is told, so they can revoke it by hand.
		if errors.Is(err, oauth.ErrNotRevoked) {
			writeJSON(w, http.StatusOK, map[string]any{
				"revoked": false,
				"message": "Disconnected here, but GitHub did not confirm the revocation. Revoke the app under GitHub's Settings, Applications, Authorized GitHub Apps.",
			})

			return
		}

		if writeWayInRefusal(r.Context(), w, deps, githubForge, err) {
			return
		}

		if err != nil {
			serverError(w, r, err, "could not disconnect")

			return
		}

		w.WriteHeader(http.StatusNoContent)
	}
}

// handleGitHubInstalled answers GET /api/v1/connections/github/installed, the
// App's Setup URL (#4575). GitHub sends the browser here after an install or a
// change of repository access, with installation_id and setup_action. The
// redirect is not trusted: the ID is stored only when it is in the connected
// user's own installations.
func handleGitHubInstalled(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")

		landing := landingAfterInstall(r)

		if !deps.GitHubOAuth.Configured() {
			landing.fail(w, r, setupErrNotConnected)

			return
		}

		// An owner who may not install the App asks the organisation's owners
		// to. GitHub still sends the browser back, with no installation yet.
		if r.URL.Query().Get("installation_id") == "" && r.URL.Query().Get("setup_action") == "request" {
			landing.requested(w, r)

			return
		}

		id, err := strconv.ParseInt(r.URL.Query().Get("installation_id"), 10, 64)
		if err != nil || id <= 0 || id > maxInstallationID {
			landing.fail(w, r, setupErrInstallationUnverified)

			return
		}

		// Read before asking GitHub: a disconnect from here on wins.
		epoch := deps.GitHubOAuth.Epoch()

		listed, err := deps.GitHubOAuth.UserInstallations(r.Context())
		if err != nil {
			redirectGitHubInstalledError(w, r, landing, err)

			return
		}

		login, found := installationLogin(listed, id)
		if !found {
			landing.fail(w, r, setupErrInstallationUnverified)

			return
		}

		saveVerifiedInstallation(w, r, deps, landing, epoch, settings.Installation{ID: id, AccountLogin: login})
	}
}

// saveVerifiedInstallation stores in and sends the browser back,
// unless there has been a disconnect since epoch.
func saveVerifiedInstallation(w http.ResponseWriter, r *http.Request, deps Deps, landing installLanding, epoch uint64, in settings.Installation) {
	err := deps.GitHubOAuth.UnlessDisconnected(epoch, func() error {
		return deps.SettingsStore.SaveInstallation(r.Context(), in)
	})
	if errors.Is(err, oauth.ErrNotConnected) {
		landing.fail(w, r, setupErrNotConnected)

		return
	}
	if err != nil {
		slog.Warn("github app: could not save the installation", "error", errorChain(err))
		landing.fail(w, r, setupErrSaveFailed)

		return
	}

	// The installation is saved and nothing else will rebuild: the browser leaving mustn't stop it.
	_ = rebuildSources(context.WithoutCancel(r.Context()), deps)
	landing.done(w, r)
}

func installationLogin(listed []oauth.UserInstallation, id int64) (string, bool) {
	for _, in := range listed {
		if in.ID == id {
			return in.AccountLogin, true
		}
	}

	return "", false
}

func redirectGitHubInstalledError(w http.ResponseWriter, r *http.Request, landing installLanding, err error) {
	if errors.Is(err, oauth.ErrNotConnected) {
		landing.fail(w, r, setupErrNotConnected)

		return
	}

	slog.Warn("github app: could not list the user's installations", "error", errorChain(err))
	landing.fail(w, r, setupErrInstallationsUnavailable)
}
