package imageproxy_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/imageproxy"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var pngHeader = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")

func TestFromBytes_AcceptsAnImageByWhatItIs(t *testing.T) {
	t.Parallel()

	img, err := imageproxy.FromBytes(pngHeader, 100)

	require.NoError(t, err)
	assert.Equal(t, "image/png", img.ContentType)
}

func TestFromBytes_RefusesSVGAndOversizeBodies(t *testing.T) {
	t.Parallel()

	_, svgErr := imageproxy.FromBytes([]byte("<svg xmlns='http://www.w3.org/2000/svg'></svg>"), 100)
	_, bigErr := imageproxy.FromBytes(pngHeader, 5)

	require.ErrorIs(t, svgErr, imageproxy.ErrNotImage)
	assert.ErrorIs(t, bigErr, imageproxy.ErrTooLarge)
}
