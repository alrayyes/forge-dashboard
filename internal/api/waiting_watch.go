package api

import (
	"context"
	"log/slog"
	"maps"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/apistats"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/push"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

const (
	// waitingCheckEvery is how often the runners and push mirrors are read for
	// notifications. Neither has a webhook, and a runner is named only on its
	// second read, so it is told of within half an hour.
	waitingCheckEvery = 15 * time.Minute
	waitingSendLimit  = 30 * time.Second
)

// WaitingWatch notifies of a self-hosted runner that goes offline, of a push
// mirror that starts failing, of a new mention or assignment, of an account
// whose included Actions use runs low and of a new private vulnerability
// report, and of an organization's access token about to expire. It also asks
// for the access read. All are otherwise read only while a page is open. The
// runners and mirrors it has seen are kept in memory, so whatever is already
// open on the first read after a start is never notified. An allowance notice is recorded
// in the settings store instead, so one already low at a start is told unless it
// was this month. It is for one goroutine.
type WaitingWatch struct {
	deps    Deps
	runners seenOpen
	mirrors seenOpen
	// allowanceNext is when the billing may be read again.
	allowanceNext time.Time
}

// NewWaitingWatch builds a watch over what deps reads. Give it the same
// RunnerWatch, MirrorReads and NoticeReads as NewMux, so a page and the watch count the same
// reads.
func NewWaitingWatch(deps Deps) *WaitingWatch {
	if deps.RunnerWatch == nil {
		deps.RunnerWatch = &dashboard.RunnerWatch{}
	}
	if deps.MirrorReads == nil {
		deps.MirrorReads = NewMirrorReads()
	}
	if deps.NoticeReads == nil {
		deps.NoticeReads = NewNoticeReads()
	}

	if deps.ReadAccess == nil && deps.Service != nil {
		deps.ReadAccess = deps.Service.ReadAccess
	}

	if deps.allowanceReadings == nil {
		deps.allowanceReadings = newAllowanceReadings(deps.ManifestNow)
	}

	if deps.TokenReads == nil {
		deps.TokenReads = NewTokenReads()
	}

	return &WaitingWatch{deps: deps, runners: seenOpen{}, mirrors: seenOpen{}}
}

// Run checks now, then every so often and when a delivery asks for it, until
// ctx ends.
func (w *WaitingWatch) Run(ctx context.Context) {
	ticker := time.NewTicker(waitingCheckEvery)
	defer ticker.Stop()
	w.Check(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			w.Check(ctx)
		case <-w.deps.ReportDelivered:
			w.checkDelivered(ctx)
		}
	}
}

// Check reads once and notifies of what is new. A forge is asked only while a
// device is subscribed and the kind is on; otherwise what was seen is dropped,
// so turning it back on starts quiet.
func (w *WaitingWatch) Check(ctx context.Context) {
	prefs, listening, ok := w.listening(ctx)
	if !ok {
		return
	}
	ctx = apistats.WithKind(ctx, apistats.KindAdvisories)
	w.checkRunners(ctx, prefs, listening)
	w.checkMirrors(ctx, prefs, listening)
	w.checkNotices(ctx, prefs, listening)
	w.checkAllowance(ctx, prefs, listening)
	w.checkReports(ctx, prefs, listening)
	w.checkAccess(ctx, prefs, listening)
	w.checkAccessTokens(ctx, prefs, listening)
}

// checkAccess asks for the hourly access read: Forgejo sends no event for a
// deploy key or a collaborator. The read records what is new, and the store's
// observer notifies. While nobody would be told, the baselines are muted
// instead, since a page refresh may not renew them before someone would.
func (w *WaitingWatch) checkAccess(ctx context.Context, prefs push.Preferences, listening bool) {
	if !listening || !prefs.AccessChanged {
		if err := w.deps.SettingsStore.MuteAccessBaselines(ctx); err != nil {
			slog.WarnContext(ctx, "waiting watch: could not mute the access baselines", "error", err)
		}

		return
	}
	if w.deps.ReadAccess != nil {
		w.deps.ReadAccess(ctx)
	}
}

// checkDelivered reads only what a delivery can be about. An extra read of the
// runners would name an offline one sooner than its own pace means to.
func (w *WaitingWatch) checkDelivered(ctx context.Context) {
	if prefs, listening, ok := w.listening(ctx); ok {
		w.checkReports(apistats.WithKind(ctx, apistats.KindAdvisories), prefs, listening)
	}
}

// listening is Listening, with false where the settings could not be read or
// notifications are not available.
func (w *WaitingWatch) listening(ctx context.Context) (prefs push.Preferences, listening, ok bool) {
	if w.deps.Push == nil {
		return prefs, false, false
	}
	prefs, listening, err := w.deps.Push.Listening(ctx)
	if err != nil {
		slog.WarnContext(ctx, "waiting watch: could not read notification settings", "error", err)

		return prefs, false, false
	}

	return prefs, listening, true
}

func (w *WaitingWatch) checkRunners(ctx context.Context, prefs push.Preferences, listening bool) {
	if !listening || !prefs.RunnerOffline {
		clear(w.runners)

		return
	}
	for _, forge := range []dashboard.Forge{dashboard.ForgeGitHub, dashboard.ForgeForgejo} {
		if !w.keepFollowed(ctx, w.runners, forge, followedRepos[dashboard.RunnerReader]) {
			return
		}
	}
	runners, listed, serr := readOfflineRunners(ctx, w.deps)
	if serr != nil {
		return
	}
	confirmed := openItems{}
	for _, r := range runners {
		key := hideRepo{r.Forge, r.Repo}
		confirmed[key] = append(confirmed[key], r.HideID)
	}
	w.tell(ctx, w.runners, settings.HiddenOfflineRunner, listed, confirmed, w.deps.Push.RunnerOffline)
}

func (w *WaitingWatch) checkMirrors(ctx context.Context, prefs push.Preferences, listening bool) {
	if !listening || !prefs.MirrorFailed {
		clear(w.mirrors)

		return
	}
	if !w.keepFollowed(ctx, w.mirrors, dashboard.ForgeForgejo, followedRepos[dashboard.PushMirrorReader]) {
		return
	}
	mirrors, read, serr := readFollowedPushMirrors(ctx, w.deps, w.deps.MirrorReads)
	if serr != nil {
		return
	}
	listed := openItems{}
	listed.listed(dashboard.ForgeForgejo, read)
	for _, m := range mirrors {
		listed.add(m.Forge, m.Repo, m.HideID)
	}
	w.tell(ctx, w.mirrors, settings.HiddenPushMirror, listed, listed, w.deps.Push.MirrorFailed)
}

// followedRepos is the repositories of forge whose R the board would read. A
// forge with no connection has none.
func followedRepos[R any](ctx context.Context, deps Deps, forge dashboard.Forge) ([]string, *statusError) {
	_, repos, _, _, serr := followedForgeReader[R](ctx, deps, forge)

	return repos, serr
}

// keepFollowed drops what was seen of the repositories of forge the board no
// longer follows, a disconnected forge's included, so following one again
// starts quiet. While forge is only partly read a missing repository may still
// be followed, so only an ignored one is dropped. It reports false where that
// could not be told.
func (w *WaitingWatch) keepFollowed(ctx context.Context, seen seenOpen, forge dashboard.Forge,
	followed func(context.Context, Deps, dashboard.Forge) ([]string, *statusError),
) bool {
	// Either read of the board may be the one the followed list came from.
	before, _ := followedSnapshot(ctx, w.deps)
	repos, serr := followed(ctx, w.deps, forge)
	if serr != nil {
		return false
	}
	partly := before.PartlyRead(forge) || w.deps.Service.Get().PartlyRead(forge)
	ignored := loadBoardSettings(ctx, w.deps).ignored
	maps.DeleteFunc(seen, func(key hideRepo, _ map[string]bool) bool {
		return key.forge == forge && !slices.Contains(repos, key.fullName) &&
			(!partly || ignored[settings.WebhookDeliveryKey(string(forge), key.fullName)].PRs)
	})

	return true
}

// tell notifies of the items of ready not seen open before, leaving out the
// hidden ones.
func (w *WaitingWatch) tell(ctx context.Context, seen seenOpen, kind settings.HiddenKind, listed, ready openItems,
	send func(ctx context.Context, forge dashboard.Forge, repo, id string),
) {
	hides, err := loadHides(ctx, w.deps)
	if err != nil {
		slog.WarnContext(ctx, "waiting watch: could not read what is hidden", "kind", kind, "error", err)

		return
	}
	for key, ids := range seen.news(listed, ready) {
		for _, id := range ids {
			item := settings.HiddenItem{Kind: kind, Forge: string(key.forge), FullName: key.fullName, ID: id}
			if _, hidden := hides[item]; hidden {
				continue
			}
			sendCtx, cancel := context.WithTimeout(ctx, waitingSendLimit)
			send(sendCtx, key.forge, key.fullName, id)
			cancel()
		}
	}
}

// seenOpen is what each repository had open when it was last listed.
type seenOpen map[hideRepo]map[string]bool

// news records a read and returns the items of ready not yet seen. listed is
// all each repository that answered has open: its first answer is taken as
// seen, and an item it no longer lists is forgotten, so it is new if it opens
// again.
func (s seenOpen) news(listed, ready openItems) openItems {
	out := openItems{}
	for key, ids := range listed {
		known, ok := s[key]
		if !ok {
			known = map[string]bool{}
			for _, id := range ids {
				known[id] = true
			}
			s[key] = known

			continue
		}
		maps.DeleteFunc(known, func(id string, _ bool) bool { return !slices.Contains(ids, id) })
		for _, id := range ready[key] {
			if !known[id] {
				known[id] = true
				out[key] = append(out[key], id)
			}
		}
	}

	return out
}
