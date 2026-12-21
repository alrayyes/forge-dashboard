package github

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/advisorycache"
)

// liveEntry is one repo's last answer to a read that never touches the ETag
// cache. generation moves when a delivery says the answer changed, so a read
// begun before that is not kept as fresh.
type liveEntry[T any] struct {
	items      []T
	generation uint64
}

// readLive answers from cache while it is fresh, else asks with read, which
// returns the HTTP status of the reply that failed, or 0 when none came. GitHub
// answers 401, 403 or 404 where the permission isn't granted or the feature is
// off or unavailable; that repo then has nothing. Any other failure answers
// with the last read and notRead, which says nothing of the reply, and is
// retried sooner. A caller that gave up remembers nothing.
func readLive[T any](
	ctx context.Context, cache *advisorycache.Cache[liveEntry[T]], key, repo string, notRead error, what string,
	read func(context.Context) ([]T, int, error),
) ([]T, error) {
	last, fresh, _ := cache.Get(key)
	if fresh {
		return slices.Clone(last.items), nil
	}

	items, status, err := read(ctx)
	if err != nil && ctx.Err() != nil {
		return slices.Clone(last.items), fmt.Errorf("%w of %s: %w", notRead, repo, ctx.Err())
	}
	ttl := advisorycache.TTL
	switch {
	case err == nil:
	case status == http.StatusUnauthorized, status == http.StatusForbidden && !throttled(err), status == http.StatusNotFound:
		items, err = []T{}, nil
	default:
		slog.WarnContext(ctx, what+" not read", slog.String("repo", repo), slog.Int("status", status))
		items, ttl = last.items, advisorycache.Retry
		err = fmt.Errorf("%w of %s", notRead, repo)
	}

	cache.Update(key, func(now liveEntry[T], _ bool) (liveEntry[T], time.Duration) {
		if now.generation != last.generation {
			return now, 0
		}

		return liveEntry[T]{items: items, generation: last.generation}, ttl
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
