package api

import (
	"bytes"
	"context"
	"image"
	"image/png"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/imageproxy"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func widePNG(t *testing.T, w int) []byte {
	t.Helper()
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, w, 40))))

	return buf.Bytes()
}

func TestFetchSized_AResizedImageKeepsWhetherItWasReadWithCredentials(t *testing.T) {
	t.Parallel()
	for _, credentialed := range []bool{true, false} {
		src := imageproxy.Image{ContentType: "image/png", Data: widePNG(t, 1000), Credentialed: credentialed}

		out, err := fetchSized(context.Background(), 320, func() (imageproxy.Image, error) { return src, nil })

		require.NoError(t, err)
		require.Less(t, len(out.Data), len(src.Data), "the image was really scaled")
		assert.Equal(t, credentialed, out.Credentialed)
	}
}
