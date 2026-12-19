package api

import (
	"context"
	"errors"
	"log/slog"
	"net/url"
	"regexp"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/imageproxy"
	"github.com/alrayyes/forge-dashboard/internal/settings"
)

// rawFile is a repository file named by a raw link.
type rawFile struct {
	owner, name, ref, path string
}

// rawRefPattern is a commit id or a plain branch or tag name: one segment, no
// slash, nothing that reads as a query, an escape or a path step.
var rawRefPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)

// rawFileOf reads owner, repository, ref and path out of a raw link
// (prefix/owner/repo/ref/path), or reports that raw isn't one that is safe to
// ask the API about. The link's query, which carries the viewer's own session
// token, is dropped here and never used.
func rawFileOf(prefix, origin, raw string) (rawFile, bool) {
	parts, ok := fileParts(prefix, origin, raw)
	if !ok || len(parts) < 4 {
		return rawFile{}, false
	}

	return checkedRawFile(parts[0], parts[1], parts[2], parts[3:])
}

// viewFileOf reads the same out of a repository file's page address
// (prefix/owner/repo/blob/ref/path, or raw in place of blob), the form a ticket
// embeds a committed picture with (#7917). That address answers HTML or a
// redirect to a link signed for the viewer's session, so only the API can read
// the file with the account's token.
func viewFileOf(prefix, origin, raw string) (rawFile, bool) {
	parts, ok := fileParts(prefix, origin, raw)
	if !ok || len(parts) < 5 || (parts[2] != "blob" && parts[2] != "raw") {
		return rawFile{}, false
	}

	return checkedRawFile(parts[0], parts[1], parts[3], parts[4:])
}

// fileParts is the path segments of raw when it is a clean link under prefix.
func fileParts(prefix, origin, raw string) ([]string, bool) {
	if !isSignedAttachment(prefix, origin, raw) {
		return nil, false
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil {
		return nil, false
	}

	return strings.Split(strings.TrimPrefix(u.Path, "/"), "/"), true
}

// checkedRawFile is the file the parts name, or false when any part could leave
// the repository or read as something else to the API.
func checkedRawFile(owner, name, ref string, path []string) (rawFile, bool) {
	f := rawFile{owner: owner, name: name, ref: ref, path: strings.Join(path, "/")}
	if !safeRepoSegment(f.owner) || !safeRepoSegment(f.name) || !rawRefPattern.MatchString(f.ref) || strings.Contains(f.ref, "..") {
		return rawFile{}, false
	}
	if f.path == "" || strings.ContainsAny(f.path, `\%`) || strings.HasSuffix(f.path, "/") {
		return rawFile{}, false
	}

	return f, true
}

// privateRawImage reads the file a raw link names through the API with the
// account's token, for a repository whose raw address refused the link as
// written. It answers the same errors the proxy does, so the caller maps them
// alike; ok is false when raw isn't a link this can read at all.
func privateRawImage(ctx context.Context, deps Deps, creds settings.Credentials, forge string, caps dashboard.ForgeCapabilities, raw string, limit int) (imageproxy.Image, bool, error) {
	f, ok := rawFileOf(caps.RawFileURL, deps.ImageOrigins[forge], raw)
	if !ok {
		return imageproxy.Image{}, false, nil
	}

	return readRepoFile(ctx, deps, creds, forge, f, limit)
}

// readRepoFile reads f through the forge's contents API with the account's
// token. ok is false when no source can.
func readRepoFile(ctx context.Context, deps Deps, creds settings.Credentials, forge string, f rawFile, limit int) (imageproxy.Image, bool, error) {
	src, serr := pickForgeSource(deps, creds, forge)
	if serr != nil {
		return imageproxy.Image{}, false, nil
	}
	reader, ok := src.(dashboard.RepoFileReader)
	if !ok {
		return imageproxy.Image{}, false, nil
	}
	data, err := reader.ReadRepoImage(ctx, f.owner, f.name, f.ref, f.path, limit)
	if err != nil {
		// The error is not logged with the link: its query is a credential.
		slog.Warn("private image read failed", "forge", forge, "kind", err)

		return imageproxy.Image{}, true, rawReadFailure(err)
	}
	img, err := imageproxy.FromBytes(data, limit)

	return img, true, err //nolint:wrapcheck // the kinds are mapped by imageFailure
}

// rawReadFailure maps a failed contents read to the kinds imageFailure knows.
func rawReadFailure(err error) error {
	if clientErr, ok := errors.AsType[*dashboard.ClientError](err); ok && clientErr.Kind == dashboard.ForgeErrorNotFound {
		return imageproxy.ErrNotFound
	}
	if errors.Is(err, dashboard.ErrRepoFileTooLarge) {
		return imageproxy.ErrTooLarge
	}

	return imageproxy.ErrUpstream
}
