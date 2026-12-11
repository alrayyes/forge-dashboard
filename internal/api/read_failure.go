package api

import (
	"errors"
	"fmt"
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

// readFailureMessage is what a failed on-demand read tells the person. GitHub
// answers Not Found, not Forbidden, when an installation's token lacks a
// permission for a private repo, so with several installations a Not Found
// names the account whose installation read it.
func readFailureMessage(src dashboard.Source, owner, name string, err error) string {
	var clientErr *dashboard.ClientError
	if !errors.As(err, &clientErr) || clientErr.Kind != dashboard.ForgeErrorNotFound {
		return err.Error()
	}

	r, ok := src.(routedSource)
	if !ok {
		return err.Error()
	}

	if _, account, _ := r.RouteOf(owner, name); account != "" {
		return fmt.Sprintf("%s (the %s installation may be missing a permission)", err.Error(), account)
	}

	return err.Error()
}
