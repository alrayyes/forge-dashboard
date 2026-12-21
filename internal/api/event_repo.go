package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

// eventRepoShape is what GitHub and Forgejo allow in a repository's name.
// Nothing else is stored from a request, so an email address or a query string
// sent in its place never is.
var eventRepoShape = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$`)

// eventRepoName reports whether s is an "owner/repo" an event can name.
func eventRepoName(s string) bool {
	_, _, ok := splitFullName(s)

	return ok && eventRepoShape.MatchString(s)
}

// maxSubjectBody is how much of a request's body is kept to read its subject
// from. A longer one names nothing.
const maxSubjectBody = 64 << 10

type requestSubjectKey struct{}

// withRequestSubjectSlot returns a context carrying a slot routePattern fills
// with what the request is about, read back the way the route pattern is.
func withRequestSubjectSlot(ctx context.Context) (context.Context, *map[string]string) {
	slot := new(map[string]string)

	return context.WithValue(ctx, requestSubjectKey{}, slot), slot
}

// copiedBody keeps the start of what a handler reads of a request's body.
type copiedBody struct {
	io.ReadCloser
	kept bytes.Buffer
}

func (b *copiedBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	b.kept.Write(p[:min(n, maxSubjectBody-b.kept.Len())])

	return n, err //nolint:wrapcheck // the handler has to see io.EOF as it is
}

// copySubjectBody makes r keep its body as the handler reads it, on the routes
// whose body can name a repository. An MCP call's arguments are never kept.
func copySubjectBody(r *http.Request) *copiedBody {
	if r.Body == nil || r.Method == http.MethodGet ||
		!strings.HasPrefix(r.URL.Path, "/api/v1/") || r.URL.Path == "/api/v1/mcp" {
		return nil
	}
	body := &copiedBody{ReadCloser: r.Body}
	r.Body = body

	return body
}

// requestSubject is the repository an answered request named, as an event's
// attributes: nil when it named none. The number is kept only where a route's
// number is a pull request's or an issue's.
func requestSubject(r *http.Request, body *copiedBody) map[string]string {
	var named struct {
		Forge    string `json:"forge"`
		FullName string `json:"fullName"`
		Number   int    `json:"number"`
	}
	switch {
	case r.PathValue("owner") != "" && r.PathValue("repo") != "":
		named.Forge, named.FullName = r.PathValue("forge"), r.PathValue("owner")+"/"+r.PathValue("repo")
	case body != nil:
		// A body that isn't this shape names nothing.
		_ = json.Unmarshal(body.kept.Bytes(), &named)
	default:
		q := r.URL.Query()
		named.Forge, named.FullName = q.Get("forge"), q.Get("fullName")
		named.Number, _ = strconv.Atoi(q.Get("number"))
	}
	attrs := map[string]string{}
	if eventRepoName(named.FullName) {
		attrs["repo"] = named.FullName
		if _, known := dashboard.CapabilitiesOf(dashboard.Forge(named.Forge)); known {
			attrs["forge"] = named.Forge
		}
		if named.Number > 0 && numbersAPullRequest(r.Pattern) {
			attrs["number"] = strconv.Itoa(named.Number)
		}
	}
	// A dialog's first read asks for what is kept: say so, so a 404 that
	// was only that can be told from one that wasn't (#8117).
	if keptCopyRoutes[r.Pattern] {
		attrs["cached"] = strconv.FormatBool(cachedOnly(r))
	}
	if len(attrs) == 0 {
		return nil
	}

	return attrs
}

// keptCopyRoutes are the routes that answer from what is kept when asked
// with cached=true.
var keptCopyRoutes = map[string]bool{
	"GET /api/v1/pull-requests/details": true,
	"GET /api/v1/issues/details":        true,
	"GET /api/v1/releases/details":      true,
	"GET /api/v1/pull-requests/checks":  true,
}

// numbersAPullRequest reports whether a route's number is a pull request's or
// an issue's, and not, say, a milestone's.
func numbersAPullRequest(pattern string) bool {
	for _, part := range []string{"/pull-requests/", "/issues/", "/checks/"} {
		if strings.Contains(pattern, part) {
			return true
		}
	}

	return strings.HasSuffix(pattern, "/queued-actions")
}
