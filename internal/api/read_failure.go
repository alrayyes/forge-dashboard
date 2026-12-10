package api

import (
	"log/slog"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// routedSource is a source made of several installations of one forge.
type routedSource interface {
	RouteOf(owner, name string) (id int64, account string, learned bool)
}

// readFailureAttrs are the log attributes that say which installation a failed
// read went through. With several installations "Not Found" can mean the repo
// was sent to one that cannot see it; routed=false means no fetch had reported
// the repo yet, so the first installation was tried by default.
func readFailureAttrs(src dashboard.Source, owner, name string) []any {
	r, ok := src.(routedSource)
	if !ok {
		return nil
	}
	id, account, learned := r.RouteOf(owner, name)

	return []any{"installation", id, "account", account, "routed", learned}
}

// warnReadFailed logs a failed on-demand read with the installation it used.
func warnReadFailed(msg string, src dashboard.Source, owner, name string, attrs ...any) {
	slog.Warn(msg, append(attrs, readFailureAttrs(src, owner, name)...)...)
}
