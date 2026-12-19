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
	if !isSignedAttachment(prefix, origin, raw) {
		return rawFile{}, false
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil {
		return rawFile{}, false
	}
	parts := strings.Split(strings.TrimPrefix(u.Path, "/"), "/")
	if len(parts) < 4 {
		return rawFile{}, false
	}
	f := rawFile{owner: parts[0], name: parts[1], ref: parts[2], path: strings.Join(parts[3:], "/")}

	return f, f.safe()
}

// safe reports whether every part is one the contents API can be asked about
// without the path leaving the repository.
func (f rawFile) safe() bool {
	if !safeRepoSegment(f.owner) || !safeRepoSegment(f.name) || !rawRefPattern.MatchString(f.ref) || strings.Contains(f.ref, "..") {
		return false
	}

	return f.path != "" && !strings.ContainsAny(f.path, `\%`) && !strings.HasSuffix(f.path, "/")
}

// repoFileOf reads owner, repository, ref and path out of the forge's page
// address for a file (prefix/owner/repo/blob|raw/ref/path). A blob address is a
// file only with raw=true; a raw one is always. Nothing else in the query is
// read, and only the item's own repository (fullName) is accepted, so a body
// can't make the server read a file elsewhere the token reaches (#7917).
//
// page is whether raw has the shape of such an address at all, which is never
// worth fetching as written: its answer is a redirect or an HTML page. ok is
// whether it may be read.
func repoFileOf(prefix, origin, fullName, raw string) (f rawFile, page, ok bool) {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || !isSignedAttachment(prefix, origin, raw) {
		return rawFile{}, false, false
	}
	parts := strings.Split(strings.TrimPrefix(u.Path, "/"), "/")
	if len(parts) < 3 || (parts[2] != "blob" && parts[2] != "raw") {
		return rawFile{}, false, false
	}
	if len(parts) < 5 || (parts[2] == "blob" && u.Query().Get("raw") != "true") {
		return rawFile{}, true, false
	}
	f = rawFile{owner: parts[0], name: parts[1], ref: parts[3], path: strings.Join(parts[4:], "/")}
	owner, name, named := splitFullName(fullName)
	if !named || !strings.EqualFold(f.owner, owner) || !strings.EqualFold(f.name, name) {
		return rawFile{}, true, false
	}

	return f, true, f.safe()
}

// repoFileAddress is repoFileImage for the forge's capabilities, if it has any
// repository file address. Such an address never serves the file to the server
// as written, so the API read comes first (#7917).
func repoFileAddress(ctx context.Context, deps Deps, creds settings.Credentials, forge, fullName, raw string, limit int) (imageproxy.Image, bool, error) {
	caps, ok := dashboard.CapabilitiesOf(dashboard.Forge(forge))
	if !ok || caps.RepoFileURL == "" {
		return imageproxy.Image{}, false, nil
	}

	return repoFileImage(ctx, deps, creds, forge, caps, fullName, raw, limit)
}

// repoFileImage reads the file a repository file address names through the API
// with the account's token. ok is false when raw isn't such an address, and the
// caller goes on as before.
func repoFileImage(ctx context.Context, deps Deps, creds settings.Credentials, forge string, caps dashboard.ForgeCapabilities, fullName, raw string, limit int) (imageproxy.Image, bool, error) {
	f, page, ok := repoFileOf(caps.RepoFileURL, deps.ImageOrigins[forge], fullName, raw)
	if page && !ok {
		return imageproxy.Image{}, true, imageproxy.ErrNotImage
	}
	if !ok {
		return imageproxy.Image{}, false, nil
	}

	return readRepoFile(ctx, deps, creds, forge, f, limit)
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

// readRepoFile reads f through the API and checks that it is an image. ok is
// false when the forge has no source that can read repository files.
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
