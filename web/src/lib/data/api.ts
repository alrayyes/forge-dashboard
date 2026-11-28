// The API's request and response shapes, by their schema name in
// api/openapi.yaml. Don't write a copy of one by hand (#5182).
import type { components, paths } from './api-schema.js';

export type Schema<Name extends keyof components['schemas']> =
  components['schemas'][Name];

// For code that checks every value before using it: the contract's field
// names, so a rename fails the type check, with nothing promised about what
// arrived under them.
export type Unchecked<Name extends keyof components['schemas']> = Partial<
  Record<keyof Schema<Name>, unknown>
>;

// Fields of a schema declared again by hand, looser than the contract or
// through a type of the page's own. Their types are the page's; their names
// stay the contract's, so a rename fails the type check. It takes one schema:
// a field two schemas share is checked against each, or a rename in one would
// pass on the strength of the other.
export type Retyped<
  Name extends keyof components['schemas'],
  Fields extends {
    [K in keyof Fields]: K extends keyof Schema<Name> ? unknown : never;
  },
> = Fields;

// A request body with the fields the page holds as something looser, mostly a
// forge it has only as a string. Like Retyped, it takes one schema.
export type Loose<
  Name extends keyof components['schemas'],
  Fields extends {
    [K in keyof Fields]: K extends keyof Schema<Name> ? unknown : never;
  },
> = Omit<Schema<Name>, keyof Fields> & Fields;

type QueryParams<Path extends keyof paths> = NonNullable<
  NonNullable<paths[Path]['get']>['parameters']['query']
>;

// A GET's query parameters as they go into a URL: the contract's names, each a
// string.
export type Query<Path extends keyof paths> = {
  [K in keyof QueryParams<Path>]: string;
};
