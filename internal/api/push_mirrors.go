package api

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// PushMirrors matches components.schemas.PushMirrors.
type PushMirrors struct {
	Mirrors []dashboard.PushMirror `json:"mirrors"`
}

// PushMirrorSync matches components.schemas.PushMirrorSync: how a requested
// sync came out.
type PushMirrorSync struct {
	// Result is worksAgain, stillFailing, pending (the forge hadn't reported
	// back in time) or notAllowed (the token may not sync).
	Result string `json:"result"`
	// Error is the cleaned text of the failure, set when Result is stillFailing.
	Error string `json:"error,omitempty"`
}

const (
	syncWorksAgain   = "worksAgain"
	syncStillFailing = "stillFailing"
	syncPending      = "pending"
	syncNotAllowed   = "notAllowed"

	defaultMirrorSyncWait = 10 * time.Second
	mirrorReadParallel    = 4
)

// handlePushMirrors serves the push mirrors that are failing. It is for a
// signed-in session only: the address and the error of a mirror can name what
// it signs in with, so MCP, API tokens, the snapshot and the logs never
// carry them.
func handlePushMirrors(deps Deps, reads *MirrorReads) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		mirrors, read, serr := readFollowedPushMirrors(r.Context(), deps, reads)
		if serr == nil {
			if err := markListed(r.Context(), deps, settings.HiddenPushMirror, dashboard.ForgeForgejo, read, mirrors,
				func(m *dashboard.PushMirror) (string, *dashboard.Hiding) { return m.Repo, &m.Hiding }); err != nil {
				serverError(w, r, err, "could not read what is hidden")

				return
			}
		}
		serveSessionList(w, r, serr, PushMirrors{Mirrors: mirrors})
	}
}

// readFollowedPushMirrors reads the push mirrors of every Forgejo repository
// the board follows and answers the failing ones. A repository the forge won't
// list for this account draws nothing, and so does one whose read failed. read
// is the repositories that answered.
func readFollowedPushMirrors(ctx context.Context, deps Deps, reads *MirrorReads) (mirrors []dashboard.PushMirror, read []string, serr *statusError) {
	reader, repos, _, ok, serr := followedForgeReader[dashboard.PushMirrorReader](ctx, deps, dashboard.ForgeForgejo)
	if !ok {
		noteNeeds(ctx, deps, listPushMirrors, nil, serr != nil)

		return []dashboard.PushMirror{}, nil, serr
	}

	var (
		mu     sync.Mutex
		wg     sync.WaitGroup
		out    = []dashboard.PushMirror{}
		sem    = make(chan struct{}, mirrorReadParallel)
		failed bool
	)
	for _, full := range repos {
		wg.Go(func() {
			sem <- struct{}{}
			defer func() { <-sem }()
			found, answered, broke := readRepoPushMirrors(ctx, deps, reads, reader, full)
			mu.Lock()
			failed = failed || broke
			if answered {
				read = append(read, full)
			}
			out = append(out, found...)
			mu.Unlock()
		})
	}
	wg.Wait()
	slices.SortFunc(out, func(a, b dashboard.PushMirror) int {
		return cmp.Or(a.FailingSince.Compare(b.FailingSince), cmp.Compare(a.Repo, b.Repo), cmp.Compare(a.Host, b.Host))
	})

	items := hiddenItems(settings.HiddenPushMirror, out, func(m dashboard.PushMirror) (dashboard.Forge, string, string) {
		return m.Forge, m.Repo, m.HideID
	})
	noteNeeds(ctx, deps, listPushMirrors, unlessUnread(items, read, failed), failed)

	return out, read, nil
}

// readRepoPushMirrors is one repository's failing mirrors. answered says the
// forge listed them now. broke says the read failed, when the mirrors of the
// last one that worked are given.
func readRepoPushMirrors(ctx context.Context, deps Deps, reads *MirrorReads, reader dashboard.PushMirrorReader, full string) (failing []dashboard.PushMirror, answered, broke bool) {
	owner, name, ok := splitFullName(full)
	if !ok {
		return nil, false, false
	}
	states, err := reads.read(ctx, reader, full, owner, name, dashboard.FreshAdvisories(ctx))
	switch {
	case errors.Is(err, dashboard.ErrMirrorsUnavailable):
		// A refusal says nothing of the mirrors, so the ledger keeps what it
		// holds.
		return nil, false, false
	case err != nil:
		slog.WarnContext(ctx, "push mirrors read failed", "repo", full, "error", err)
		states, broke = reads.last(full), true
		if states == nil {
			return nil, false, true
		}
	}
	failing, err = failingMirrors(ctx, deps, full, states)
	if err != nil {
		slog.Warn("push mirror ledger failed", "repo", full, "error", err)

		return nil, false, true
	}

	return failing, !broke, broke
}

// failingMirrors turns the states of one repository's mirrors into the failing
// ones, dated from the first time the ledger saw each fail, and forgets the
// ones that recovered.
func failingMirrors(ctx context.Context, deps Deps, full string, states []dashboard.PushMirrorState) ([]dashboard.PushMirror, error) {
	var names []string
	for _, s := range states {
		if s.Failing() {
			names = append(names, s.Name)
		}
	}
	since, err := deps.SettingsStore.ReconcilePushMirrors(ctx, string(dashboard.ForgeForgejo), full, names, time.Now())
	if err != nil {
		return nil, fmt.Errorf("reconcile push mirrors: %w", err)
	}

	var out []dashboard.PushMirror
	for _, s := range states {
		if !s.Failing() {
			continue
		}
		out = append(out, dashboard.PushMirror{
			Forge: dashboard.ForgeForgejo, Repo: full, Host: s.Host, Error: s.Error,
			FailingSince: since[s.Name], Mirrors: len(states),
			// The name and when it started failing: one failure of one mirror.
			HideID: s.Name + "@" + since[s.Name].UTC().Format(time.RFC3339Nano),
		})
	}

	return out, nil
}

// syncPushMirrorsRequest names the repository whose push mirrors to sync.
type syncPushMirrorsRequest struct {
	Forge    string `json:"forge"`
	FullName string `json:"fullName"`
}

// handleSyncPushMirrors asks the forge to sync every push mirror of a followed
// repository, then waits a few seconds for the forge to report how it went.
// Forgejo syncs in the background and says nothing when it is done, so the
// answer is read from the mirrors' own last-update times.
func handleSyncPushMirrors(deps Deps, reads *MirrorReads) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		target, ok := resolveMirrorSync(w, r, deps)
		if !ok {
			return
		}
		t, req := target.t, target.req

		// Without a read from before, nothing says when a mirror has tried
		// again, so the answer can only be pending.
		before, beforeErr := reads.read(r.Context(), target.reader, req.FullName, t.owner, t.name, true)
		err := target.syncer.SyncPushMirrors(r.Context(), t.owner, t.name)
		recordForgeWrite(r.Context(), deps, forgeWrite{operation: "sync_push_mirrors", forge: req.Forge, repo: req.FullName, err: err})
		if answerSyncRefusal(w, req, err) {
			return
		}
		if beforeErr != nil {
			writeJSON(w, http.StatusOK, PushMirrorSync{Result: syncPending})

			return
		}
		writeJSON(w, http.StatusOK, awaitMirrorSync(r.Context(), deps, reads, target.reader, t, before))
	}
}

// mirrorSyncTarget is a sync request that passed every check.
type mirrorSyncTarget struct {
	req    syncPushMirrorsRequest
	t      actionTarget
	reader dashboard.PushMirrorReader
	syncer dashboard.PushMirrorSyncer
}

// resolveMirrorSync checks a sync request and answers the ones it refuses:
// only Forgejo has push mirrors, the forge must be able to read and sync them,
// and the board must follow the repository.
func resolveMirrorSync(w http.ResponseWriter, r *http.Request, deps Deps) (mirrorSyncTarget, bool) {
	var req syncPushMirrorsRequest
	if !decodeActionBody(w, r, &req) {
		return mirrorSyncTarget{}, false
	}
	t, ok := validateActionTarget(w, pullRequestActionRequest{Forge: req.Forge, FullName: req.FullName})
	if !ok {
		return mirrorSyncTarget{}, false
	}
	if req.Forge != string(dashboard.ForgeForgejo) {
		writeJSON(w, http.StatusBadRequest, errorBody("only Forgejo has push mirrors"))

		return mirrorSyncTarget{}, false
	}
	src, _, ok := forgeSource(w, r, deps, req.Forge)
	if !ok {
		return mirrorSyncTarget{}, false
	}
	syncer, ok := capabilityOf[dashboard.PushMirrorSyncer](w, src, req.Forge, "doesn't support syncing push mirrors")
	if !ok {
		return mirrorSyncTarget{}, false
	}
	reader, ok := capabilityOf[dashboard.PushMirrorReader](w, src, req.Forge, "doesn't support reading push mirrors")
	if !ok {
		return mirrorSyncTarget{}, false
	}
	if !trackedRepository(r.Context(), deps, req.Forge, req.FullName) {
		const msg = "That repository isn't tracked by the dashboard."
		writeJSON(w, http.StatusNotFound, actionErrorBody{Error: "that repository isn't tracked", Code: string(dashboard.ActionUnknown), Message: msg})

		return mirrorSyncTarget{}, false
	}

	return mirrorSyncTarget{req: req, t: t, reader: reader, syncer: syncer}, true
}

// answerSyncRefusal answers a refused sync and reports whether it did: a token
// that may not sync is an answer, anything else a failure.
func answerSyncRefusal(w http.ResponseWriter, req syncPushMirrorsRequest, err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, dashboard.ErrMirrorSyncNotAllowed) {
		writeJSON(w, http.StatusOK, PushMirrorSync{Result: syncNotAllowed})

		return true
	}
	slog.Warn("push mirror sync failed", "forge", req.Forge, "repo", req.FullName, "error", err)
	writeJSON(w, clientErrorStatus(err), errorBody("the forge refused to sync the push mirrors"))

	return true
}

// awaitMirrorSync polls the repository's mirrors until each has been tried
// again since before, or the wait is over.
func awaitMirrorSync(ctx context.Context, deps Deps, reads *MirrorReads, reader dashboard.PushMirrorReader, t actionTarget, before []dashboard.PushMirrorState) PushMirrorSync {
	wait := cmp.Or(deps.MirrorSyncWait, defaultMirrorSyncWait)
	deadline := time.Now().Add(wait)
	interval := max(wait/8, 5*time.Millisecond)
	last := latestUpdate(before)
	for {
		states, err := reads.read(ctx, reader, t.owner+"/"+t.name, t.owner, t.name, true)
		if err == nil && triedSince(states, last) {
			return mirrorSyncResult(ctx, deps, t, states)
		}
		if time.Now().Add(interval).After(deadline) || ctx.Err() != nil {
			return PushMirrorSync{Result: syncPending}
		}
		select {
		case <-ctx.Done():
			return PushMirrorSync{Result: syncPending}
		case <-time.After(interval):
		}
	}
}

func latestUpdate(states []dashboard.PushMirrorState) time.Time {
	var latest time.Time
	for _, s := range states {
		if s.LastUpdate.After(latest) {
			latest = s.LastUpdate
		}
	}

	return latest
}

// triedSince reports whether every mirror was tried after at.
func triedSince(states []dashboard.PushMirrorState, at time.Time) bool {
	return len(states) > 0 && !slices.ContainsFunc(states, func(s dashboard.PushMirrorState) bool { return !s.LastUpdate.After(at) })
}

// mirrorSyncResult says how the mirrors came out and keeps the ledger true.
func mirrorSyncResult(ctx context.Context, deps Deps, t actionTarget, states []dashboard.PushMirrorState) PushMirrorSync {
	failing, err := failingMirrors(ctx, deps, t.owner+"/"+t.name, states)
	if err != nil {
		slog.Warn("push mirror ledger failed", "repo", t.owner+"/"+t.name, "error", err)

		return PushMirrorSync{Result: syncPending}
	}
	if len(failing) == 0 {
		return PushMirrorSync{Result: syncWorksAgain}
	}

	return PushMirrorSync{Result: syncStillFailing, Error: failing[0].Error}
}
