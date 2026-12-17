package sdkspec

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const base = `openapi: 3.0.3
info:
  title: t
  version: "1"
tags:
  - name: kept
  - name: browser
paths:
  /a:
    get:
      operationId: getA
      tags: [kept]
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Shared"
  /b:
    get:
      operationId: getB
      tags: [browser]
      x-sdk-excluded: "Draws the page only."
      parameters:
        - $ref: "#/components/parameters/OnlyB"
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/OnlyB"
components:
  parameters:
    OnlyB:
      name: q
      in: query
      schema:
        type: string
  schemas:
    Shared:
      type: object
      properties:
        inner:
          $ref: "#/components/schemas/Inner"
    Inner:
      type: string
    OnlyB:
      type: object
      properties:
        shared:
          $ref: "#/components/schemas/Shared"
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
`

func TestFilterDropsAnExcludedOperationAndWhatOnlyItUsed(t *testing.T) {
	out, err := Filter([]byte(base))
	require.NoError(t, err)

	got := string(out)
	assert.Contains(t, got, "getA")
	assert.NotContains(t, got, "getB")
	assert.NotContains(t, got, "/b:")
	assert.NotContains(t, got, "OnlyB")
	assert.NotContains(t, got, "x-sdk-excluded")
}

func TestFilterKeepsASchemaAKeptOperationReachesThroughAnother(t *testing.T) {
	out, err := Filter([]byte(base))
	require.NoError(t, err)

	got := string(out)
	assert.Contains(t, got, "Shared:")
	assert.Contains(t, got, "Inner:")
	assert.Contains(t, got, "bearerAuth:")
}

func TestFilterDropsATagNoKeptOperationUses(t *testing.T) {
	out, err := Filter([]byte(base))
	require.NoError(t, err)

	got := string(out)
	assert.Contains(t, got, "name: kept")
	assert.NotContains(t, got, "name: browser")
}

func TestFilterKeepsAPathWhenOnlySomeOfItsOperationsAreExcluded(t *testing.T) {
	spec := `openapi: 3.0.3
info:
  title: t
  version: "1"
paths:
  /a:
    get:
      operationId: getA
      responses:
        "200":
          description: ok
    delete:
      operationId: deleteA
      x-sdk-excluded: "Browser only."
      responses:
        "204":
          description: gone
`
	out, err := Filter([]byte(spec))
	require.NoError(t, err)

	got := string(out)
	assert.Contains(t, got, "getA")
	assert.NotContains(t, got, "deleteA")
	assert.Contains(t, got, "/a:")
}

func TestFilterIsByteIdenticalWhenOnlyAnExcludedOperationChanges(t *testing.T) {
	changed := `openapi: 3.0.3
info:
  title: t
  version: "1"
tags:
  - name: kept
  - name: browser
paths:
  /a:
    get:
      operationId: getA
      tags: [kept]
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Shared"
  /b:
    get:
      operationId: getB
      tags: [browser]
      x-sdk-excluded: "Draws the page only."
      summary: A new summary on an operation no SDK offers.
      responses:
        "200":
          description: changed
components:
  schemas:
    Shared:
      type: object
      properties:
        inner:
          $ref: "#/components/schemas/Inner"
    Inner:
      type: string
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
`
	before, err := Filter([]byte(base))
	require.NoError(t, err)
	after, err := Filter([]byte(changed))
	require.NoError(t, err)

	assert.Equal(t, string(before), string(after))
}

func TestFilterRefusesAnExclusionWithNoReason(t *testing.T) {
	for name, marker := range map[string]string{
		"empty":      `x-sdk-excluded: ""`,
		"not string": `x-sdk-excluded: true`,
	} {
		t.Run(name, func(t *testing.T) {
			spec := `openapi: 3.0.3
info:
  title: t
  version: "1"
paths:
  /a:
    get:
      operationId: getA
      ` + marker + `
      responses:
        "200":
          description: ok
`
			_, err := Filter([]byte(spec))
			require.Error(t, err)
			assert.Contains(t, err.Error(), "getA")
		})
	}
}
