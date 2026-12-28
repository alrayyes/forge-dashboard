package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"

	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// Replacing the saved GitHub App: the owner deletes it on GitHub, which has no
// API for that, the board checks it is gone, and a new one is created through
// the manifest flow. How far that got is kept with the saved App.

// GitHubAppReplacement matches components.schemas.GitHubAppReplacement.
type GitHubAppReplacement struct {
	OldAppGone bool `json:"oldAppGone"`
	// OldAppMissing is true while GitHub rejects the key or doesn't know the
	// App, and the board has not checked and switched off it yet.
	OldAppMissing bool   `json:"oldAppMissing"`
	Owner         string `json:"owner"`
	// OwnerType is GitHub's "User" or "Organization".
	OwnerType string `json:"ownerType"`
	// DeleteURL is the old App's Advanced page; empty when its slug is unknown.
	DeleteURL string `json:"deleteUrl"`
	// AppsURL is the owner's list of GitHub Apps.
	AppsURL string `json:"appsUrl"`
}

const (
	codeOldAppExists      = "old_app_exists"
	codeGitHubUnreachable = "github_unreachable"

	messageNoSavedApp   = "no GitHub App is saved here to replace"
	messageNotReplacing = "no replacement is under way"
	messageOldAppGone   = "the old app is already gone from GitHub: finish replacing it, or remove the saved app"
	messageOldAppExists = "GitHub still has the old app"
	messageNotChecked   = "GitHub couldn't be asked, so nothing was changed"
)

func githubAppReplacement(saved settings.GitHubApp) *GitHubAppReplacement {
	if saved.Replacing == settings.ReplacingNothing {
		return nil
	}

	ownerType := saved.OwnerType
	if ownerType == "" {
		ownerType = ownerUser
	}

	apps := githubOwnSettings(ownerType, saved.Owner)
	out := &GitHubAppReplacement{
		OldAppGone: saved.Replacing == settings.ReplacingOldAppGone,
		Owner:      saved.Owner, OwnerType: ownerType, AppsURL: apps,
	}
	if saved.Slug != "" {
		out.DeleteURL = apps + "/" + url.PathEscape(saved.Slug) + "/advanced"
	}

	return out
}

// saysGone says whether GitHub's answer means it no longer has the App.
func saysGone(err error) bool {
	return errors.Is(err, ErrGitHubAppKeyRejected) || errors.Is(err, ErrGitHubAppUnknown)
}

// keepOwnerType records who GitHub says owns the saved App, so it is still
// known once GitHub can't say, and answers what is now on record.
func keepOwnerType(ctx context.Context, deps Deps, saved settings.GitHubApp, identity GitHubAppIdentity) string {
	if identity.OwnerType == "" || identity.OwnerType == saved.OwnerType {
		return saved.OwnerType
	}
	if err := deps.SettingsStore.SetGitHubAppOwnerType(ctx, saved.ID, identity.OwnerType); err != nil {
		slog.Warn("github app: could not record the owner's type", "error", errorChain(err))
	}

	return identity.OwnerType
}

// savedForReplacement is the saved App a replacement request is about. It
// answers the request itself, and returns false, when there is none to use.
func savedForReplacement(w http.ResponseWriter, r *http.Request, deps Deps) (settings.GitHubApp, bool) {
	w.Header().Set("Cache-Control", "no-store")

	saved, found, err := deps.SettingsStore.GitHubApp(r.Context())

	switch {
	case errors.Is(err, settings.ErrGitHubAppUnreadable), err == nil && !found:
		writeJSON(w, http.StatusConflict, errorBody(messageNoSavedApp))
	case err != nil:
		slog.Error("github app: could not read the saved app", "error", errorChain(err))
		serverError(w, r, err, "could not read the saved GitHub App")
	default:
		return saved, true
	}

	return settings.GitHubApp{}, false
}

func writeReplacementStatus(w http.ResponseWriter, r *http.Request, deps Deps) {
	status, err := githubAppStatus(r, deps)
	if err != nil {
		slog.Error("github app: could not read the saved app", "error", errorChain(err))
		serverError(w, r, err, "could not read the saved GitHub App")

		return
	}

	writeJSON(w, http.StatusOK, status)
}

// ownerTypeForStart finds the kind of owner the new App goes to, from the App
// itself, or from GitHub's public account page once the App is gone. Empty when
// neither can say.
func ownerTypeForStart(ctx context.Context, deps Deps, saved settings.GitHubApp) string {
	identity, err := askSavedApp(ctx, deps, saved.ID, saved.PrivateKeyPEM)
	if err == nil {
		saved.OwnerType = keepOwnerType(ctx, deps, saved, identity)
	}
	if saved.OwnerType != "" || !saysGone(err) {
		return saved.OwnerType
	}
	// With no owner on record there is no one to look up, or to carry over.
	if saved.Owner == "" {
		return ownerUser
	}
	reader, ok := deps.GitHubAppVerifier.(AccountTypeReader)
	if !ok {
		return ""
	}

	ctx, cancel := context.WithTimeout(ctx, permissionCheckBound(deps.PermissionCheckTimeout))
	defer cancel()

	ownerType, err := reader.AccountType(ctx, saved.Owner)
	if err != nil {
		slog.Warn("github app: could not read the owner's type", "error", errorChain(err))

		return ""
	}

	return keepOwnerType(ctx, deps, saved, GitHubAppIdentity{OwnerType: ownerType})
}

func setReplacing(w http.ResponseWriter, r *http.Request, deps Deps, appID int64, state settings.Replacing) bool {
	if err := deps.SettingsStore.SetGitHubAppReplacing(r.Context(), appID, state); err != nil {
		slog.Error("github app: could not record the replacement", "error", errorChain(err))
		serverError(w, r, err, "could not save how far the replacement got")

		return false
	}

	return true
}

// mayReplace says whether a replacement can begin, and answers the request
// itself when it can't.
func mayReplace(w http.ResponseWriter, r *http.Request, deps Deps) bool {
	if !deps.SettingsStore.CanSealSecrets() {
		writeJSON(w, http.StatusConflict, errorBody(settings.ErrEncryptionKeyMissing.Error()))

		return false
	}
	// The new App ends the sign-in, so say no before anything is deleted.
	err := checkAppChange(r.Context(), deps, 0)
	if writeWayInRefusal(r.Context(), w, deps, githubForge, err) {
		return false
	}
	if err != nil {
		serverError(w, r, err, "could not check the ways to sign in")

		return false
	}

	return true
}

// handleGitHubAppReplacementStart answers POST .../github/app/replacement.
func handleGitHubAppReplacementStart(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		saved, ok := savedForReplacement(w, r, deps)
		if !ok {
			return
		}
		if saved.Replacing == settings.ReplacingOldAppGone {
			writeReplacementStatus(w, r, deps)

			return
		}
		if !mayReplace(w, r, deps) {
			return
		}

		// The new App goes to the same owner, so their kind has to be known.
		if ownerTypeForStart(r.Context(), deps, saved) == "" {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": messageNotChecked, "code": codeGitHubUnreachable})

			return
		}

		if setReplacing(w, r, deps, saved.ID, settings.ReplacingStarted) {
			writeReplacementStatus(w, r, deps)
		}
	}
}

// handleGitHubAppReplacementCancel answers DELETE .../github/app/replacement.
func handleGitHubAppReplacementCancel(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		saved, ok := savedForReplacement(w, r, deps)
		if !ok {
			return
		}
		if saved.Replacing == settings.ReplacingOldAppGone {
			writeJSON(w, http.StatusConflict, errorBody(messageOldAppGone))

			return
		}
		if setReplacing(w, r, deps, saved.ID, settings.ReplacingNothing) {
			writeReplacementStatus(w, r, deps)
		}
	}
}

// appGone asks GitHub, with the saved key, whether it still has the App. Only a
// refused key or an unknown App say it is gone.
func appGone(ctx context.Context, deps Deps, saved settings.GitHubApp) (bool, error) {
	if deps.GitHubAppVerifier == nil {
		return false, ErrGitHubAppUnreachable
	}

	ctx, cancel := context.WithTimeout(ctx, permissionCheckBound(deps.PermissionCheckTimeout))
	defer cancel()

	_, err := deps.GitHubAppVerifier.Verify(ctx, saved.ID, saved.PrivateKeyPEM)

	switch {
	case err == nil:
		return false, nil
	case saysGone(err):
		return true, nil
	default:
		return false, fmt.Errorf("ask GitHub about the old app: %w", err)
	}
}

// dropGoneApp records that the old App is gone and switches the board to none,
// which ends the sign-in and installations it granted. When the switch does not
// happen, the replacement is left where it was.
func dropGoneApp(ctx context.Context, deps Deps, appID int64) (GitHubAppApplied, error) {
	if err := deps.SettingsStore.SetGitHubAppReplacing(ctx, appID, settings.ReplacingOldAppGone); err != nil {
		return GitHubAppApplied{}, fmt.Errorf("record that the old app is gone: %w", err)
	}

	applied, err := ApplyGitHubApp(ctx, deps)
	if err == nil {
		return applied, nil
	}
	// Still in use means the runtime did not switch.
	if deps.githubAppInUse().Configured {
		if back := deps.SettingsStore.SetGitHubAppReplacing(ctx, appID, settings.ReplacingStarted); back != nil {
			return GitHubAppApplied{}, errors.Join(err, back)
		}
	}

	return GitHubAppApplied{}, err
}

// leaveOldApp checks that GitHub no longer has the App and switches the board
// off it. It answers the request itself, and returns false, when it did not.
func leaveOldApp(w http.ResponseWriter, r *http.Request, deps Deps, saved settings.GitHubApp) (GitHubAppApplied, bool) {
	gone, err := appGone(r.Context(), deps, saved)
	if err != nil {
		slog.Warn("github app: could not check the old app is gone", "error", errorChain(err))
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": messageNotChecked, "code": codeGitHubUnreachable})

		return GitHubAppApplied{}, false
	}
	if !gone {
		writeJSON(w, http.StatusConflict, map[string]string{"error": messageOldAppExists, "code": codeOldAppExists})

		return GitHubAppApplied{}, false
	}

	// A key refused because it was deleted leaves the App, and its sign-in,
	// working: don't end the only way in on that.
	var applied GitHubAppApplied

	err = checkAppChange(r.Context(), deps, 0)
	if err == nil {
		applied, err = dropGoneApp(context.WithoutCancel(r.Context()), deps, saved.ID)
	}
	if writeWayInRefusal(r.Context(), w, deps, githubForge, err) {
		return GitHubAppApplied{}, false
	}
	if err != nil {
		slog.Error("github app: could not drop the old app", "error", errorChain(err))
		serverError(w, r, err, "could not switch off the old GitHub App; try again")

		return GitHubAppApplied{}, false
	}

	return applied, true
}

// handleGitHubAppReplacementCheck answers POST .../github/app/replacement/check.
func handleGitHubAppReplacementCheck(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		saved, ok := savedForReplacement(w, r, deps)
		if !ok {
			return
		}
		if saved.Replacing == settings.ReplacingNothing {
			writeJSON(w, http.StatusConflict, errorBody(messageNotReplacing))

			return
		}

		var applied GitHubAppApplied

		if saved.Replacing == settings.ReplacingStarted {
			if applied, ok = leaveOldApp(w, r, deps, saved); !ok {
				return
			}
		}

		status, err := githubAppStatus(r, deps)
		if err != nil {
			slog.Error("github app: could not read the saved app", "error", errorChain(err))
			serverError(w, r, err, "could not read the saved GitHub App")

			return
		}

		writeJSON(w, http.StatusOK, GitHubAppChange{Status: status, SignInRemoved: applied.SignInRemoved, Revoked: applied.Revoked})
	}
}
