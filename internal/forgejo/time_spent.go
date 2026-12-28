package forgejo

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// Forgejo's timeline types for a change to an issue's tracked time, from
// commentStrings in models/issues/comment.go. A stopwatch that was started or
// cancelled logs nothing.
var timeEvents = map[string]bool{"add_time_manual": true, "stop_tracking": true, "delete_time_manual": true}

// maxTimePages bounds one issue's tracked times read.
const maxTimePages = 10

// timeSpent is the seconds logged on owner/name#number, as far as the token may
// see them: Forgejo answers one that can't write issues with its own entries
// only. It is zero where the total can't be had whole, since part of it would
// read as all of it: the read failed, the entries go past maxTimePages, or the
// repository has time tracking off, which Forgejo answers with a 404. The time
// is an addition to the thread, so none of those fail the read. Forgejo takes
// negative entries, so a total of zero or less is zero too.
func (c *Client) timeSpent(ctx context.Context, owner, name string, number int) int64 {
	var seconds int64
	seen := 0
	for page := 1; page <= maxTimePages; page++ {
		path := fmt.Sprintf("/repos/%s/%s/issues/%d/times?page=%d&limit=%d", owner, name, number, page, pageLimit)
		slog.Debug("forgejo request", "method", http.MethodGet, "url", path)
		body, resp, err := c.rawRequest(ctx, http.MethodGet, path, nil)
		if resp != nil && resp.StatusCode == http.StatusNotFound {
			// Time tracking off is a setting, not a failure worth a warning.
			c.recordRequest(ctx, http.MethodGet, path, resp.StatusCode, string(dashboard.ForgeErrorNotFound))

			return 0
		}
		if err != nil {
			slog.Debug("forgejo tracked times unavailable", "repo", owner+"/"+name, "issue", number, "err", c.forgejoError(ctx, http.MethodGet, path, resp, err))

			return 0
		}
		var batch []struct {
			Time int64 `json:"time"`
		}
		if err := decodeRaw(ctx, path, resp, body, &batch); err != nil {
			return 0
		}
		for _, entry := range batch {
			seconds += entry.Time
		}
		seen += len(batch)
		// Forgejo may give shorter pages than asked for, so the count of all
		// entries says when to stop, and an empty page does where it is absent.
		total, err := strconv.Atoi(resp.Header.Get("X-Total-Count"))
		if len(batch) == 0 || (err == nil && seen >= total) {
			return max(seconds, 0)
		}
	}

	return 0
}
