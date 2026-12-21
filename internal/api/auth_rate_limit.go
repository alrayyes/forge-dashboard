package api

import (
	"log/slog"
	"math"
	"net/http"
	"net/netip"
	"strconv"
	"sync"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/ratelimit"
)

// warnNoForwardedClient keeps the misconfiguration to one log line, not one per request.
var warnNoForwardedClient sync.Once

// limitAuthAttempts counts a request to a sign-in or registration endpoint
// against the client's address, and answers 429 with Retry-After once the
// address is over its allowance. These endpoints take requests from anyone, and
// each begin parks a ceremony in a store with a fixed capacity, so an address
// that can call them freely can push the owner's pending sign-in out.
//
// The limit is per address, never per account: the sign-in names no user, and a
// limit on a name would let a stranger lock the owner out. A trusted proxy that
// forwards no client address leaves nothing to tell visitors apart, so those
// requests share one bucket, larger than an address's. That bucket alone, at
// most 70 requests in a ceremony's five minutes, cannot fill the store of 100,
// but it can be used up and 429 the owner for a while. Addresses that do
// forward add their own allowance on top, so the total is not capped at 100.
// A nil limiter lets every request through.
func limitAuthAttempts(deps Deps, next http.Handler) http.Handler {
	return limitAttempts(deps, next, func(w http.ResponseWriter, _ *http.Request, seconds int) {
		w.Header().Set("Retry-After", strconv.Itoa(seconds))
		writeJSON(w, http.StatusTooManyRequests, errorBody(
			"too many sign-in attempts, try again in "+secondsText(seconds),
		))
	})
}

// limitAttempts is limitAuthAttempts with the answer to a refused request left
// to refuse, which gets the whole seconds until the address may try again.
func limitAttempts(deps Deps, next http.Handler, refuse func(http.ResponseWriter, *http.Request, int)) http.Handler {
	return limitClient(deps.AuthLimiter, deps.TrustedProxies, next, refuse)
}

// limitClient is limitAttempts against any limiter. A nil one lets every
// request through.
func limitClient(limiter *ratelimit.Limiter, proxies []netip.Prefix, next http.Handler, refuse func(http.ResponseWriter, *http.Request, int)) http.Handler {
	if limiter == nil {
		return next
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var (
			allowed bool
			wait    time.Duration
		)
		if client, known := ratelimit.ClientAddr(r, proxies); known {
			allowed, wait = limiter.Allow(client)
		} else {
			warnNoForwardedClient.Do(func() {
				slog.Warn("a trusted proxy forwarded no client address, so its requests share one limit;"+
					" forward X-Forwarded-For, or set TRUSTED_PROXIES=none if nothing sits in front (see TRUSTED_PROXIES)",
					"peer", client)
			})
			allowed, wait = limiter.AllowUnattributed()
		}
		if allowed {
			next.ServeHTTP(w, r)

			return
		}

		refuse(w, r, max(int(math.Ceil(wait.Seconds())), 1))
	})
}

func secondsText(n int) string {
	if n == 1 {
		return "1 second"
	}

	return strconv.Itoa(n) + " seconds"
}
