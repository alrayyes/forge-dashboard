package api

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
)

// writeJSONWithETag answers v with a tag taken from its bytes, and 304 with no
// body to a request that already holds them. For the closed lists, which are
// long and change rarely.
func writeJSONWithETag(w http.ResponseWriter, r *http.Request, v any, failed string) {
	var body bytes.Buffer
	if err := json.NewEncoder(&body).Encode(v); err != nil {
		serverError(w, r, err, failed)

		return
	}
	sum := sha256.Sum256(body.Bytes())
	etag := `"` + hex.EncodeToString(sum[:16]) + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "private, no-cache")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)

		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body.Bytes())
}
