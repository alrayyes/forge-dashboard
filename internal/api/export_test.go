package api

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// AppNames is the cache of GitHub App names, with the clock and the lookup
// bound the tests set.
type AppNames = appNames

// NewAppNames builds the cache on the given clock.
func NewAppNames(now func() time.Time) *AppNames { return newAppNames(now) }

// NameOf reads the app's name through the cache.
func (c *appNames) NameOf(ctx context.Context, deps Deps, appID int64, key string) string {
	return c.nameOf(ctx, deps, appID, key)
}

// Timeout is the bound a name lookup runs under.
func (c *appNames) Timeout() time.Duration { return c.timeout }

// SetTimeout shortens the bound so a test needn't wait the real one.
func (c *appNames) SetTimeout(d time.Duration) { c.timeout = d }

// What the external tests (package api_test) may reach of the package's
// unexported parsers, for fuzzing them without widening the real API.
var (
	ValidSignature = validSignature

	NewStaticHandler = newStaticHandler
	RecoverPanics    = recoverPanics

	AccessLogMiddleware = accessLogMiddleware
	RoutePattern        = routePattern
	ServerError         = serverError
	LogRequestFailure   = logRequestFailure
	MaskLogText         = maskLogText

	BotActionNotOffered = botActionNotOffered
	SettleFromDelivery  = settleFromDelivery

	StaticFiles = staticFiles
)

// CheckWatch is the stream's watch of job lists, reachable for tests that
// drive it with a fetch of their own.
type (
	CheckWatch   = checkWatch
	CheckSubject = checkSubject
)

// NewCheckWatch builds a watch whose lists come from fetch and whose rows come
// from snapshot. A fetch error is reported as a 502.
func NewCheckWatch(ctx context.Context, fetch func(CheckSubject) ([]dashboard.Check, error), snapshot func() dashboard.Snapshot) *CheckWatch {
	w := &checkWatch{
		ctx:      ctx,
		out:      make(chan []byte, maxWatchedSubjects*2),
		snapshot: snapshot,
		watched:  map[checkSubject]*watchedSubject{},
	}
	timed := newCheckWatches().fetcher(w, func(_ context.Context, s checkSubject) ([]dashboard.Check, *statusError) {
		checks, err := fetch(s)
		if err != nil {
			return nil, &statusError{status: http.StatusBadGateway, message: err.Error()}
		}

		return checks, nil
	})
	w.fetch = func(ctx context.Context, s checkSubject, _ string, _ bool) ([]dashboard.Check, *statusError) {
		return timed(ctx, s, "", true)
	}

	return w
}

// SetCold gives w the held facts it lists a new subject from before the read.
func (w *checkWatch) SetCold(cold func(CheckSubject) ([]dashboard.Check, bool)) { w.cold = cold }

// Fetcher is the fetch a watch registered with c uses, over read.
func (c *checkWatches) Fetcher(w *CheckWatch, read func(context.Context, CheckSubject) ([]dashboard.Check, error)) func(context.Context, CheckSubject, string, bool) ([]dashboard.Check, error) {
	fetch := c.fetcher(w, func(ctx context.Context, s checkSubject) ([]dashboard.Check, *statusError) {
		checks, err := read(ctx, s)
		if err != nil {
			return nil, &statusError{status: http.StatusBadGateway, message: err.Error()}
		}

		return checks, nil
	})

	return func(ctx context.Context, s CheckSubject, sig string, fresh bool) ([]dashboard.Check, error) {
		checks, serr := fetch(ctx, s, sig, fresh)
		if serr != nil {
			return nil, errors.New(serr.message)
		}

		return checks, nil
	}
}

// TimeListings has the watch record slow listings on rec, reading time from now.
func (w *checkWatch) TimeListings(rec EventRecorder, now func() time.Time) {
	w.events, w.now = rec, now
}

func (w *checkWatch) Set(subjects []checkSubject, refresh bool) { w.set(subjects, refresh) }
func (w *checkWatch) OnSnapshot(snap dashboard.Snapshot)        { w.onSnapshot(snap) }
func (w *checkWatch) Out() <-chan []byte                        { return w.out }
func (w *checkWatch) Watching() int {
	w.mu.Lock()
	defer w.mu.Unlock()

	return len(w.watched)
}

// CheckWatches is the registry of open streams' watches.
type CheckWatches = checkWatches

var NewCheckWatches = newCheckWatches

func (c *checkWatches) Open(ctx context.Context, id string) *CheckWatch {
	return c.open(ctx, Deps{}, id)
}
func (c *checkWatches) Close(id string, w *CheckWatch) { c.close(id, w) }
func (c *checkWatches) Find(id string) *CheckWatch     { return c.find(id) }

// PullRequestRowSignatureForTest is what about a pull request's row in snap
// means its job list may have changed.
func PullRequestRowSignatureForTest(snap dashboard.Snapshot, forge, fullName string, number int) (string, bool) {
	return rowSignature(snap, checkSubject{Kind: subjectPullRequest, Forge: forge, FullName: fullName, Number: number})
}

// ClientErrorStatus is clientErrorStatus, for the external tests.
var ClientErrorStatus = clientErrorStatus
