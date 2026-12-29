package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/oauth"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// userInstallationLister is what the gate on a `created` delivery needs from
// the linked GitHub account: the installations GitHub lists for it, and a way
// to not store one after the account was disconnected.
type userInstallationLister interface {
	UserInstallations(ctx context.Context) ([]oauth.UserInstallation, error)
	Epoch() uint64
	UnlessDisconnected(since uint64, save func() error) error
}

// installationHandler keeps the stored installation list in step with the
// App's installation and installation_repositories webhooks (#4587).
type installationHandler struct {
	store        *settings.Store
	service      *dashboard.Service
	buildSources func(settings.Credentials) []dashboard.Source
	// lister is nil when no GitHub account can be linked on this deployment.
	lister userInstallationLister
	// acceptance is what installations accepted, which a delivery may change.
	acceptance *installationGrants
}

func newInstallationHandler(deps Deps) *installationHandler {
	h := &installationHandler{store: deps.SettingsStore, service: deps.Service, buildSources: deps.BuildSources, acceptance: deps.acceptance}
	if deps.GitHubOAuth != nil {
		h.lister = deps.GitHubOAuth
	}

	return h
}

// wants says whether a delivery is one this handler takes: an installation one.
// A nil handler, as the Forgejo route has, takes nothing.
func (h *installationHandler) wants(d dashboard.Delivery) bool {
	return h != nil && d.Installation != nil
}

// nameable is the repository name d's event may carry: none when d comes from an
// installation the account doesn't have, which a public App lets anyone make, or
// when that can't be told. A repository's own webhook names no installation.
func (h *installationHandler) nameable(ctx context.Context, d dashboard.Delivery) string {
	if d.InstallationID == 0 {
		return d.FullName
	}
	if h == nil {
		return ""
	}
	if known, err := h.knows(ctx, d.InstallationID); err != nil || !known {
		return ""
	}

	return d.FullName
}

// respond applies a verified delivery and writes the answer: 204, or 500 when a
// redelivery could fix the failure. It returns the delivery's code.
func (h *installationHandler) respond(ctx context.Context, w http.ResponseWriter, r *http.Request, forge dashboard.Forge, d dashboard.Delivery) string {
	slog.Info("webhook accepted", "forge", forge, "event", d.Event, "delivery", d.ID)
	if err := h.apply(ctx, *d.Installation); err != nil {
		slog.Warn("installation webhook failed", "event", d.Event, "delivery", d.ID, "error", err)
		noteRequestError(r.Context(), err)
		writeJSON(w, http.StatusInternalServerError, errorBody("could not update the installation list"))

		return deliveryFailed
	}
	w.WriteHeader(http.StatusNoContent)

	return deliveryAccepted
}

// apply acts on a verified delivery. It returns an error only for a failure a
// redelivery could fix (the store or GitHub's list did not answer), so the
// caller answers 500; a malformed body, an installation the dashboard doesn't
// know and an action it doesn't act on are all fine and return nil.
//
//   - created is stored only when GitHub lists the installation for the linked
//     account, the check the Setup URL flow makes. The App's webhook fires for
//     every installation of the App, so without it anyone's install would reach
//     the board. An installation that is not listed, or with no linked account,
//     is ignored, as is one already stored (a replay must not reset it). A
//     replay of created after deleted is ignored too, because GitHub no longer
//     lists the installation.
//   - deleted, suspend and unsuspend change a stored row only.
//   - new_permissions_accepted replaces the sources of a stored installation:
//     their tokens, and what was read with them, predate the permission.
//   - installation_repositories refreshes the board for a stored installation.
func (h *installationHandler) apply(ctx context.Context, ev dashboard.InstallationEvent) error {
	if ev.ID <= 0 {
		return nil
	}
	h.acceptance.forget()

	known, err := h.knows(ctx, ev.ID)
	if err != nil {
		return err
	}

	if ev.Kind == dashboard.InstallationRepositoriesChanged {
		if known {
			go h.service.RefreshNow(ctx)
		}

		return nil
	}

	if ev.Kind == dashboard.InstallationPermissionsAccepted {
		if known {
			return h.rebuild(ctx)
		}

		return nil
	}

	changed, err := h.change(ctx, ev.Kind, ev.ID, known)
	if err != nil || !changed {
		return err
	}

	return h.rebuild(ctx)
}

// change applies what happened to an installation to the store. It reports whether a row
// changed, so a delivery that needs nothing doesn't rebuild the sources.
func (h *installationHandler) change(ctx context.Context, kind dashboard.InstallationKind, id int64, known bool) (bool, error) {
	switch {
	case kind == dashboard.InstallationCreated && !known:
		err := h.storeCreated(ctx, id)
		if errors.Is(err, errNotOurs) {
			return false, nil
		}

		return err == nil, err
	case kind == dashboard.InstallationDeleted && known:
		if err := h.store.RemoveInstallation(ctx, id); err != nil {
			return false, fmt.Errorf("remove installation: %w", err)
		}

		return true, nil
	case (kind == dashboard.InstallationSuspended || kind == dashboard.InstallationUnsuspended) && known:
		if err := h.store.SetInstallationSuspended(ctx, id, kind == dashboard.InstallationSuspended); err != nil {
			return false, fmt.Errorf("set installation suspended: %w", err)
		}

		return true, nil
	default:
		return false, nil
	}
}

func (h *installationHandler) knows(ctx context.Context, id int64) (bool, error) {
	rows, err := h.store.Installations(ctx)
	if err != nil {
		return false, fmt.Errorf("list installations: %w", err)
	}
	for _, in := range rows {
		if in.ID == id {
			return true, nil
		}
	}

	return false, nil
}

// errNotOurs marks a created delivery the dashboard leaves alone.
var errNotOurs = errors.New("installation not listed for the linked account")

// storeCreated adds an installation GitHub lists for the linked account, with
// the account name GitHub gives, not the one in the delivery.
func (h *installationHandler) storeCreated(ctx context.Context, id int64) error {
	if h.lister == nil {
		return errNotOurs
	}
	epoch := h.lister.Epoch()
	listed, err := h.lister.UserInstallations(ctx)
	if errors.Is(err, oauth.ErrNotConnected) {
		return errNotOurs
	}
	if err != nil {
		return fmt.Errorf("list the linked account's installations: %w", err)
	}
	login, found := installationLogin(listed, id)
	if !found {
		return errNotOurs
	}

	err = h.lister.UnlessDisconnected(epoch, func() error {
		return h.store.SaveInstallation(ctx, settings.Installation{ID: id, AccountLogin: login})
	})
	if errors.Is(err, oauth.ErrNotConnected) {
		return errNotOurs
	}
	if err != nil {
		return fmt.Errorf("save installation: %w", err)
	}

	return nil
}

// rebuild replaces the dashboard's sources from the saved settings. A later
// save wins over this one if it lands first. It does so even when no source is
// left, so a removed or suspended last installation stops being read. With no
// dashboard running there is nothing to replace.
func (h *installationHandler) rebuild(ctx context.Context) error {
	if !h.service.Running() {
		return nil
	}

	var loadErr error
	h.service.EnsureFrom(ctx, func() ([]dashboard.Source, bool) {
		creds, err := h.store.Get(ctx)
		if err != nil {
			loadErr = fmt.Errorf("read the saved settings: %w", err)

			return nil, false
		}

		return h.buildSources(creds), true
	})

	return loadErr
}
