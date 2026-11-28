// The API's request and response shapes, by their schema name in
// api/openapi.yaml. Don't write a copy of one by hand (#5182).
import type { components } from './api-schema.js';

export type Schema<Name extends keyof components['schemas']> =
  components['schemas'][Name];

// For code that checks every value before using it: the contract's field
// names, so a rename fails the type check, with nothing promised about what
// arrived under them.
export type Unchecked<Name extends keyof components['schemas']> = Partial<
  Record<keyof Schema<Name>, unknown>
>;

type FieldOf<Name> = Name extends keyof components['schemas']
  ? keyof components['schemas'][Name]
  : never;

// Fields of a schema declared again by hand, looser than the contract or
// through a type of the page's own. Their types are the page's; their names
// stay the contract's, so a rename fails the type check. With several schemas,
// a name from any of them will do.
export type Retyped<
  Name extends keyof components['schemas'],
  Fields extends {
    [K in keyof Fields]: K extends FieldOf<Name> ? unknown : never;
  },
> = Fields;
