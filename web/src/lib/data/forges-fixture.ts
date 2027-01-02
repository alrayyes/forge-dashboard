// Test fixture: what a read of the API teaches about the forges the server
// ships, from the table the Go tests generate. For a test that needs the page
// to know them: the app holds no such table, it learns them from a read. Call
// it in a `beforeEach`, after an `afterEach(resetForgeCapabilities)`.
import generated from '../../../../tests/generated/forge-capabilities.json';
import { type ForgeCapabilities, registerForgeCapabilities } from './forges';

const table = generated as { forges: Record<string, ForgeCapabilities> };

export function teachShippedForges() {
  registerForgeCapabilities(
    Object.entries(table.forges)
      // The table is alphabetical; the server lists them the other way round.
      .reverse()
      .map(([forge, capabilities]) => ({
        forge,
        capabilities,
      })),
  );
}
