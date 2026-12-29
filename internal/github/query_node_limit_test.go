package github

import (
	"regexp"
	"strconv"
	"strings"
	"testing"

	ghsdk "github.com/google/go-github/v75/github"
	"github.com/stretchr/testify/assert"
)

// graphQLNodeLimit is what GitHub allows one query to return: it rejects a
// larger one with MAX_NODE_LIMIT_EXCEEDED before running it.
const graphQLNodeLimit = 500_000

var pageSize = regexp.MustCompile(`(?:first|last):\s*(\d+)`)

// potentialNodes counts the nodes a query can return by GitHub's rule: each
// connection (a field with first or last) is the product of the page sizes of
// the connections it sits in. Arguments are read whole, so an object argument
// such as orderBy: {...} is not taken for a selection.
func potentialNodes(query string) int {
	total := 0
	sizes := []int{1}
	var header strings.Builder
	args := 0
	for _, ch := range query {
		switch {
		case ch == '(':
			args++
			header.WriteRune(ch)
		case ch == ')':
			args--
			header.WriteRune(ch)
		case args > 0:
			header.WriteRune(ch)
		case ch == '{':
			size := sizes[len(sizes)-1]
			if m := pageSize.FindStringSubmatch(header.String()); m != nil {
				n, _ := strconv.Atoi(m[1])
				size *= n
				total += size
			}
			sizes = append(sizes, size)
			header.Reset()
		case ch == '}':
			sizes = sizes[:len(sizes)-1]
			header.Reset()
		case ch == '\n':
			header.Reset()
		default:
			header.WriteRune(ch)
		}
	}

	return total
}

func TestPotentialNodes_ReadsAnObjectArgumentWhole(t *testing.T) {
	t.Parallel()

	query := `query { a(first: 10, orderBy: {field: X, direction: DESC}) { nodes { b(first: 5) { nodes { id } } } } }`

	assert.Equal(t, 10+10*5, potentialNodes(query))
}

// A run started by hand can be missing from a head's rollup, so every query
// that reads pull requests reads the head's check suites too.
func TestPullRequestQueries_ReadTheHeadsCheckSuites(t *testing.T) {
	t.Parallel()

	appQuery, _ := buildAppRepoQuery([]*ghsdk.Repository{{Name: new("r"), Owner: &ghsdk.User{Login: new("o")}}})

	for name, query := range map[string]string{
		"viewer repositories": reposQuery,
		"one repository":      repoQuery,
		"app batch":           appQuery,
		"later pages":         pullRequestsPageQuery,
	} {
		assert.Contains(t, query, "checkSuites(last: 10)", name)
	}
}

// A pull request's check counts come with one check at most, because the
// checks of every head in every repository would pass the limit: a query that
// does is refused whole, so no refresh would show anything (#5167).
func TestQueries_StayUnderGitHubsNodeLimit(t *testing.T) {
	t.Parallel()

	repos := make([]*ghsdk.Repository, appRepoBatchSize)
	for i := range repos {
		repos[i] = &ghsdk.Repository{Name: new("r"), Owner: &ghsdk.User{Login: new("o")}}
	}
	appQuery, _ := buildAppRepoQuery(repos)

	for name, query := range map[string]string{
		"viewer repositories": reposQuery,
		"one repository":      repoQuery,
		"app batch":           appQuery,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got := potentialNodes(query)
			t.Logf("%d potential nodes", got)
			assert.Positive(t, got)
			assert.Less(t, got, graphQLNodeLimit)
		})
	}
}
