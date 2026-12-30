package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// maxWebhookBodyBytes caps a webhook delivery's body well above any real
// GitHub/Forgejo payload — just enough to stop a misbehaving or malicious
// sender from streaming an unbounded body at an endpoint no session
// guards.
const maxWebhookBodyBytes = 5 << 20 // 5 MiB

// handleGitHubWebhook verifies a GitHub repository webhook delivery
// against its signature header and triggers an immediate refresh when
// webhookToken matches. The headers are read by the github adapter.
func handleGitHubWebhook(appCtx context.Context, store *settings.Store, service *dashboard.Service, warmUp func(context.Context), installations *installationHandler, events EventRecorder, closedPulls *dashboard.ClosedPullRequests, closedIssues *dashboard.ClosedIssues, scheduled dashboard.ScheduledRunRecorder, approvals dashboard.ApprovalRecorder, reported chan<- struct{}, ownLogin func(context.Context) string) http.HandlerFunc {
	// Who the viewer is, is only known here, past what the adapter reads.
	read := func(h http.Header, body []byte) dashboard.Delivery {
		d := github.ReadDelivery(h, body)
		if d.Change != nil && d.Change.QueueExit != nil {
			quietOwnQueueExit(d.Change, ownLogin(appCtx))
		}

		return d
	}

	return handleWebhook(appCtx, store, service, warmUp, dashboard.ForgeGitHub,
		github.WebhookSignature, github.WebhookDelivery, read, installations, events, closedPulls, scheduled, approvals, reported,
		func(d dashboard.Delivery) { closedIssues.ApplyDelivery(d.Change) })
}

// quietOwnQueueExit marks a removal from the merge queue the viewer made
// themselves, which the board says nothing about.
func quietOwnQueueExit(c *dashboard.RepoChange, login string) {
	e := c.QueueExit
	e.Quiet = e.RemovedBy(login)
}

// handleForgejoWebhook verifies a Forgejo repository webhook delivery and
// triggers an immediate refresh when webhookToken matches. The headers,
// including the legacy Gitea-named ones, are read by the forgejo adapter.
func handleForgejoWebhook(appCtx context.Context, store *settings.Store, service *dashboard.Service, warmUp func(context.Context), events EventRecorder, closedPulls *dashboard.ClosedPullRequests, scheduled dashboard.ScheduledRunRecorder, approvals dashboard.ApprovalRecorder, settled func(dashboard.Delivery)) http.HandlerFunc {
	return handleWebhook(appCtx, store, service, warmUp, dashboard.ForgeForgejo,
		forgejo.WebhookSignature, forgejo.WebhookDelivery, forgejo.ReadDelivery, nil, events, closedPulls, scheduled, approvals, nil, settled)
}

// deliveryReader is a forge adapter's account of a verified delivery. The
// payload and the event names are read there, never here.
type deliveryReader func(h http.Header, body []byte) dashboard.Delivery

// noteRepoDelivery records that the repository's webhook arrives.
func noteRepoDelivery(ctx context.Context, store *settings.Store, forge dashboard.Forge, fullName string) {
	if fullName == "" {
		return
	}
	if err := store.RecordWebhookDelivery(ctx, string(forge), fullName); err != nil {
		slog.Warn("recording webhook delivery failed", "forge", forge, "repo", fullName, "error", err)
	}
}

// deliveryHook does what else a delivery asks for, once the board has it. Nil
// does nothing.
type deliveryHook func(dashboard.Delivery)

func (h deliveryHook) apply(d dashboard.Delivery) {
	if h != nil {
		h(d)
	}
}

// recordDelivery notes a verified delivery with the dashboard. A check delivery
// that names its commit marks the commit too, and so does a workflow run's.
func recordDelivery(service *dashboard.Service, forge dashboard.Forge, d dashboard.Delivery) {
	if d.RunCommit != "" {
		var run int64
		if d.RunStart != nil {
			run = d.RunStart.RunID
		}
		service.RecordRunDelivery(forge, d.FullName, d.RunCommit, run)
	}
	if d.CheckCommit != "" {
		service.RecordCheckDelivery(forge, d.FullName, d.CheckCommit)

		return
	}
	service.RecordDelivery(forge, d.FullName, d.Class)
}

// settleFromDelivery applies what a signed delivery says about the state of a
// pull request or an issue before any fetch can: closed (a pull request merged
// or not, an issue closed, deleted or moved) takes it off the board and holds it
// off, reopened lets the next fetch bring it back. The fetch that follows is not
// trusted to agree yet. A forge's list can go on showing a pull request as open
// for a while after it merged, and a failed fetch shows nothing at all, either
// of which kept a merged pull request's Merge button on the board (#966).
// Dropped by the aggregator once a fetch stops listing it.
func settleFromDelivery(service *dashboard.Service, d dashboard.Delivery) {
	if d.FullName == "" || d.Change == nil {
		return
	}
	for _, f := range d.Change.Facts {
		switch f.Kind {
		case dashboard.FactPullRequestMerged, dashboard.FactPullRequestClosed, dashboard.FactPullRequestReopened,
			dashboard.FactIssueClosed, dashboard.FactIssueReopened:
			service.Report(f)
		}
	}
}

// handleWebhook is what handleGitHubWebhook and handleForgejoWebhook
// share: look up the user by the path token, verify the body against
// their webhook secret using whatever signatureOf extracts from the
// request's headers, have the forge's adapter read it, and refresh on success.
//
// Every delivery is logged, verified or not — the only way to answer "did
// my webhook even arrive" from the process's own logs instead of
// reasoning about the code from the outside, the same motivation
// LOG_LEVEL's own request logging exists for. deliveryOf's id and event
// aren't trusted for anything security- or behavior-relevant, purely
// diagnostic — a delivery with neither still gets handled exactly the
// same way, just logged with them blank.
//
// The refresh runs in the background against appCtx (the process's own
// long-lived context), not r.Context() — confirmed live: an account with
// enough tracked repos can take longer to refresh than the sender is
// willing to wait, and a sender that gives up closes the connection,
// which cancels r.Context() and would have aborted every still-in-flight
// forge fetch along with it. The delivery is acknowledged as soon as it's
// verified; the refresh it triggers survives the delivery ending either
// way.
func handleWebhook(appCtx context.Context, store *settings.Store, service *dashboard.Service, warmUp func(context.Context), forge dashboard.Forge, signatureOf func(http.Header) string, deliveryOf func(http.Header) (id, event string), read deliveryReader, installations *installationHandler, events EventRecorder, closedPulls *dashboard.ClosedPullRequests, scheduled dashboard.ScheduledRunRecorder, approvals dashboard.ApprovalRecorder, reported chan<- struct{}, settled deliveryHook) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token := r.PathValue("webhookToken")
		delivery, event := deliveryOf(r.Header)

		w, record := recordedDelivery(w, r, events, forge, delivery, event)

		secret, refused := webhookSecret(w, r, store, forge, token, event, delivery)
		if refused != "" {
			record(refused, "", 0)

			return
		}

		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxWebhookBodyBytes))
		if err != nil {
			slog.Warn("webhook body unreadable", "forge", forge, "event", event, "delivery", delivery, "error", err)
			writeJSON(w, http.StatusBadRequest, errorBody("could not read request body"))
			record(deliveryUnreadable, "", 0)

			return
		}

		if !validSignature(body, secret, signatureOf(r.Header)) {
			slog.Warn("webhook signature invalid", "forge", forge, "event", event, "delivery", delivery)
			writeJSON(w, http.StatusUnauthorized, errorBody("invalid webhook signature"))
			record(deliveryRefusedSignature, "", 0)

			return
		}

		d := read(r.Header, body)
		service.CountUnknownEvent(forge, d.Unknown)
		if installations.wants(d) {
			record(installations.respond(appCtx, w, r, forge, d), "", 0)

			return
		}
		if ignoreOtherInstance(r.Context(), w, store, service, forge, d) {
			record(deliveryOtherInstance, "", 0)

			return
		}

		noteRepoDelivery(r.Context(), store, forge, d.FullName)

		applyReleaseDelivery(r.Context(), store, service, d.Change)
		applyMilestoneDelivery(r.Context(), store, service, d.Change)
		applyAccessDelivery(r.Context(), store, d.Change)
		applyPackageDelivery(r.Context(), store, d.Change)
		applyScheduledDelivery(r.Context(), scheduled, service, d.Scheduled)
		applyApprovalDelivery(r.Context(), approvals, d.Approval)
		closedPulls.ApplyDelivery(d.Change)
		code := acknowledgeDelivery(appCtx, w, service, warmUp, forge, d)
		settled.apply(d)
		// After the delivery dropped what was cached, so the watch reads afresh.
		nudgeReports(reported, d.Change)
		record(code, installations.nameable(r.Context(), d), d.PullRequest)
	}
}

// webhookSecret looks up the secret of the path token. When there is none to
// use it answers the request itself and returns the delivery's code for why.
func webhookSecret(w http.ResponseWriter, r *http.Request, store *settings.Store, forge dashboard.Forge, token, event, delivery string) (secret, refused string) {
	secret, err := store.WebhookSecretFor(r.Context(), token)
	if errors.Is(err, settings.ErrNotFound) {
		slog.Warn("webhook token unknown", "forge", forge, "event", event, "delivery", delivery)
		writeJSON(w, http.StatusNotFound, errorBody("unknown webhook token"))

		return "", deliveryUnknownToken
	}
	if err != nil {
		slog.Warn("webhook token lookup failed", "forge", forge, "event", event, "delivery", delivery, "error", err)
		serverError(w, r, err, "could not look up webhook token")

		return "", deliveryLookupFailed
	}

	return secret, ""
}

// ignoreOtherInstance answers a delivery from another instance than the saved
// one, so its sender doesn't retry, and keeps nothing of it. It reports whether
// it did.
func ignoreOtherInstance(ctx context.Context, w http.ResponseWriter, store *settings.Store, service *dashboard.Service, forge dashboard.Forge, d dashboard.Delivery) bool {
	if !fromAnotherInstance(ctx, store, service, forge, d) {
		return false
	}
	slog.Warn("webhook from another instance ignored", "forge", forge, "event", d.Event, "delivery", d.ID)
	w.WriteHeader(http.StatusNoContent)

	return true
}

// fromAnotherInstance reports whether d provably names another self-hosted
// instance than the one in use. The token and secret survive a move to another
// instance, so a hook still set up on the old one passes the signature check,
// and a same-named repository there must not count as the new one's.
//
// A delivery writes repository addresses from the instance's own root URL,
// which needn't be the address the dashboard dials (a container name, plain
// http behind a proxy). So the delivery's address is compared with both the
// saved one and the page address the instance itself gave that repository on
// the board, and it is another instance's only when it matches neither. With no
// address in the delivery, no such repository on the board yet, or a failed
// lookup, nothing proves it came from elsewhere and it is let through.
func fromAnotherInstance(ctx context.Context, store *settings.Store, service *dashboard.Service, forge dashboard.Forge, d dashboard.Delivery) bool {
	if forge != dashboard.ForgeForgejo || d.Instance == "" {
		return false
	}
	from := settings.InstanceIdentity(d.Instance)
	saved, err := store.SavedForgejoInstance(ctx)
	if err != nil || saved == "" || from == saved {
		return false
	}
	page, listed := service.RepoPage(forge, d.FullName)
	if !listed {
		return false
	}
	own, found := strings.CutSuffix(strings.TrimRight(page, "/"), "/"+d.FullName)

	return found && settings.InstanceIdentity(own) != from
}

// acknowledgeDelivery answers a verified delivery and starts the refresh it
// asks for on the dashboard. With no dashboard running (a delivery landing
// after a restart, before any page load or login), it first builds one from the
// saved settings, as a page load does, because the forge won't redeliver a 204.
// With no settings saved nothing starts and the delivery is still acknowledged.
// It returns the delivery's code.
func acknowledgeDelivery(appCtx context.Context, w http.ResponseWriter, service *dashboard.Service, warmUp func(context.Context), forge dashboard.Forge, d dashboard.Delivery) string {
	slog.Info("webhook accepted", "forge", forge, "event", d.Event, "delivery", d.ID)
	warmUp(appCtx)
	if !service.Running() {
		slog.Warn("webhook delivery acknowledged but ignored: no dashboard could be started", "forge", forge, "delivery", d.ID)
		w.WriteHeader(http.StatusNoContent)

		return deliveryNoDashboard
	}
	if d.FullName != "" {
		recordDelivery(service, forge, d)
		if d.Unknown != nil || d.UnnamedItems {
			// An event nothing declares, or one that names no item, may have
			// changed any pull request or issue of the repository, so no kept
			// read of one is current.
			service.RecordDetailsDoubt(forge, d.FullName)
		}
	}
	settleFromDelivery(service, d)
	service.RecordCheckFacts(d.CheckFacts)
	service.RecordRunStart(d.RunStart)
	service.RecordRun(d.Run)
	w.WriteHeader(http.StatusNoContent)
	if change := d.Change; change != nil {
		// A relisting's facts go on record before the read that answers them.
		if change.Relisted {
			service.Delivered(*change)
		}
		if change.Relisted && service.RefreshDebounced(appCtx) {
			slog.Info("webhook refresh dispatched", "forge", forge, "delivery", d.ID, "repo", change.Repo, "scoped", false)

			return deliveryAccepted
		}
		if !change.Relisted && !service.Delivered(*change) {
			slog.Info("webhook moves nothing shown, no refresh", "forge", forge, "delivery", d.ID, "repo", change.Repo)

			return deliveryAccepted
		}
	}
	go triggerRefresh(appCtx, service, forge, d)

	return deliveryAccepted
}

// triggerRefresh scopes a webhook-triggered refresh to just the repo the
// payload names, when it can — a webhook for one repo used to refresh a
// user's entire tracked-repo set across both forges, real incident:
// exhausting the account's shared GitHub rate-limit budget on an account
// with many webhooked repos and real activity across them. Falls back to
// a full RefreshNow whenever it can't: an unparseable or repository-less
// payload (a "ping" delivery, most likely), or a forge whose Source
// doesn't support a scoped fetch yet (Aggregator.RefreshRepo's own
// RepoRefresher check) — a repo should never go unrefreshed just because
// the scoped path couldn't be taken.
//
// A scoped refresh is held back briefly and merged with the repo's other
// deliveries (Aggregator.RefreshRepoDebounced), because one push sends several
// deliveries in a burst. The fallback to a full refresh is not held back.
func triggerRefresh(ctx context.Context, service *dashboard.Service, forge dashboard.Forge, d dashboard.Delivery) {
	if d.FullName != "" {
		// A failed fetch says which delivery and pull request it was for (#966).
		attrs := []any{"delivery", d.ID}
		if d.PullRequest != 0 {
			attrs = append(attrs, "pull_request", d.PullRequest)
		}
		if d.Change != nil && service.RefreshTargetedDebounced(ctx, *d.Change, d.Owner, d.Name, attrs...) {
			slog.Info("webhook refresh dispatched", "forge", forge, "delivery", d.ID, "repo", d.FullName, "scoped", true, "targeted", true)

			return
		}
		if service.RefreshRepoDebounced(ctx, forge, d.Owner, d.Name, d.FullName, attrs...) {
			slog.Info("webhook refresh dispatched", "forge", forge, "delivery", d.ID, "repo", d.FullName, "scoped", true)

			return
		}
		slog.Info("webhook scoped refresh unavailable, falling back to a full refresh", "forge", forge, "delivery", d.ID, "repo", d.FullName)
	}
	ok := service.RefreshNow(ctx)
	slog.Info("webhook refresh dispatched", "forge", forge, "delivery", d.ID, "scoped", false, "ok", ok)
}

func validSignature(body []byte, secret, signatureHex string) bool {
	if signatureHex == "" {
		return false
	}
	sig, err := hex.DecodeString(signatureHex)
	if err != nil {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)

	return hmac.Equal(sig, mac.Sum(nil))
}
