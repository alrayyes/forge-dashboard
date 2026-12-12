package main

import "context"

// eventsLifetime is how long the event buffer runs: past the shutdown signal in
// ctx, because requests and open streams still end, and record, after it. flush
// ends it once the server has stopped and reports whether what was left got
// written in time.
func eventsLifetime(ctx context.Context) (context.Context, func(done <-chan struct{}) bool) {
	lasting, stop := context.WithCancel(context.WithoutCancel(ctx))

	return lasting, func(done <-chan struct{}) bool {
		stop()

		return waitForEvents(done, eventFlushTimeout)
	}
}
