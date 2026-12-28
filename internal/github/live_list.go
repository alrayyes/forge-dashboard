package github

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/advisorycache"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// liveEntry is one repo's last answer to a read that never touches the ETag
// cache. generation moves when a delivery says the answer changed, so a read
// begun before that is not kept as fresh.
type liveEntry[T any] struct {
	items []T
	// err is why items aren't this read's answer, so a cached hit says so too.
	err        error
	generation uint64
}

// readLive answers from cache while it is fresh, else asks with read, which
// returns the HTTP status of the reply that failed, or 0 when none came. GitHub
// answers 401, 403 or 404 where the permission isn't granted or the feature is
// off or unavailable; that repo then has nothing and dashboard.ErrReadRefused,
// so a caller doesn't take the empty list for a read one. Any other failure answers
// with the last read and notRead, which says nothing of the reply, and is
// retried sooner. A caller that gave up remembers nothing.
func readLive[T any](
	ctx context.Context, cache *advisorycache.Cache[liveEntry[T]], key, repo string, notRead error, what string,
	read func(context.Context) ([]T, int, error),
) ([]T, error) {
	last, fresh, _ := cache.Get(key)
	// A retry asks again where the cached answer is a failure.
	if fresh && (!errors.Is(last.err, notRead) || !dashboard.FreshAdvisories(ctx)) {
		return slices.Clone(last.items), last.err
	}

	items, status, err := read(ctx)
	if err != nil && ctx.Err() != nil {
		return slices.Clone(last.items), fmt.Errorf("%w of %s: %w", notRead, repo, ctx.Err())
	}
	ttl := advisorycache.TTL
	switch {
	case err == nil:
	case status == http.StatusUnauthorized, status == http.StatusForbidden && !throttled(err), status == http.StatusNotFound:
		items, err = []T{}, fmt.Errorf("%w of %s", dashboard.ErrReadRefused, repo)
	default:
		slog.WarnContext(ctx, what+" not read", slog.String("repo", repo), slog.Int("status", status))
		items, ttl = last.items, advisorycache.Retry
		err = fmt.Errorf("%w of %s", notRead, repo)
	}

	cache.Update(key, func(now liveEntry[T], _ bool) (liveEntry[T], time.Duration) {
		if now.generation != last.generation {
			return now, 0
		}

		return liveEntry[T]{items: items, err: err, generation: last.generation}, ttl
	})

	return slices.Clone(items), err
}

// forgetLive makes the next read of key ask again, and stops a read already
// running from passing for the newer answer.
func forgetLive[T any](cache *advisorycache.Cache[liveEntry[T]], key string) {
	cache.Update(key, func(e liveEntry[T], _ bool) (liveEntry[T], time.Duration) {
		e.generation++

		return e, 0
	})
}
