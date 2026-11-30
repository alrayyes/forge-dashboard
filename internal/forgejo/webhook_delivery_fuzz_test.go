package forgejo_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/require"
)

// A webhook delivery's body comes straight off the network, so reading it must
// never panic and must hold its own promises whatever it is handed (#892).
// testdata/fuzz holds more seeds. Run one for longer with
// go test -fuzz=FuzzReadDelivery ./internal/forgejo.
func FuzzReadDelivery(f *testing.F) {
	for _, seed := range []string{
		`{"repository":{"name":"a","full_name":"alrayyes/a","owner":{"login":"alrayyes"}}}`,
		`{"zen":"Keep it logically awesome.","hook_id":1}`, // a ping with no repository
		`{"repository":null}`,
		`{"repository":{"owner":{"login":""},"name":"","full_name":""}}`,
		`{"repository":{"name":"a","full_name":"x/a","owner":{"login":"x"}}} trailing`,
		`[]`,
		`null`,
		``,
	} {
		f.Add([]byte(seed))
	}

	f.Fuzz(func(t *testing.T, body []byte) {
		d := forgejo.ReadDelivery(http.Header{}, body)

		if d.FullName == "" {
			require.Empty(t, d.Owner+d.Name, "a refused payload names no repository")
		} else {
			require.NotEmpty(t, d.Owner)
			require.NotEmpty(t, d.Name)
		}

		// Reading is deterministic.
		require.Equal(t, d, forgejo.ReadDelivery(http.Header{}, body))
	})
}
