import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { load } from 'js-yaml';

// No Node imports: the component tests run this in the browser
// (web/mock-spec-guard.ts). Reading the spec from disk is spec-file.ts.

// Checks a mocked API response against api/openapi.yaml: is the route in the
// spec, is the status documented for it, and does a JSON body match the
// schema of that response. Pure, so unit tests can drive it without a browser;
// tests/mock-spec/guard.ts feeds it every route.fulfill of a spec, and
// web/mock-spec-guard.ts every mocked fetch of a component test.

type Json = Record<string, unknown>;

export type Verdict =
  | { kind: 'ok' }
  | { kind: 'skipped'; why: string }
  | {
      kind: 'violation';
      code: 'unknown-route' | 'undocumented-status' | 'not-json' | 'schema';
      // One entry per distinct problem, so the baseline can name each one:
      // "GET /api/v1/foo/{id} 200 schema /items/*/name required".
      problems: Problem[];
    };

export interface Problem {
  key: string;
  detail: string;
}

export interface Mock {
  method: string;
  path: string;
  status: number;
  contentType?: string;
  // The parsed JSON body, a string that was not JSON, or undefined for none.
  body?: unknown;
  hasBody: boolean;
}

interface Operation {
  template: string;
  responses: Json;
}

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head'];
const SPEC_ID = 'urn:forge-dashboard:openapi';

export function parseSpec(text: string): Json {
  return load(text) as Json;
}

function pointerPart(s: string): string {
  return s.replaceAll('~', '~0').replaceAll('/', '~1');
}

export class SpecValidator {
  private readonly ajv: Ajv2020;
  private readonly paths: {
    template: string;
    regex: RegExp;
    params: number;
    ops: Map<string, Operation>;
  }[] = [];

  constructor(private readonly doc: Json) {
    this.ajv = new Ajv2020({ strict: false, allErrors: true });
    addFormats(this.ajv);
    this.ajv.addSchema(doc, SPEC_ID, true);
    const paths = (doc.paths ?? {}) as Record<string, Json>;
    for (const [template, item] of Object.entries(paths)) {
      const ops = new Map<string, Operation>();
      for (const m of METHODS) {
        const op = item[m] as Json | undefined;
        if (op) {
          ops.set(m.toUpperCase(), {
            template,
            responses: (op.responses ?? {}) as Json,
          });
        }
      }
      const params = (template.match(/\{[^}]+\}/g) ?? []).length;
      const source = template
        .split(/(\{[^}]+\})/)
        .map((part) =>
          part.startsWith('{')
            ? '[^/]+'
            : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        )
        .join('');
      this.paths.push({
        template,
        regex: new RegExp(`^${source}$`),
        params,
        ops,
      });
    }
    // /pull-requests/actions before /pull-requests/{id}.
    this.paths.sort((a, b) => a.params - b.params);
  }

  private deref(
    node: unknown,
    pointer: string,
  ): { node: Json; pointer: string } {
    let cur = node as Json;
    let at = pointer;
    while (typeof cur.$ref === 'string') {
      at = (cur.$ref as string).slice(1);
      cur = at
        .split('/')
        .slice(1)
        .reduce<unknown>(
          (acc, p) =>
            (acc as Json)[p.replaceAll('~1', '/').replaceAll('~0', '~')],
          this.doc,
        ) as Json;
    }
    return { node: cur, pointer: at };
  }

  validate(mock: Mock): Verdict {
    const method = mock.method.toUpperCase();
    // A literal path can match without having this method while a templated
    // sibling has it, so take the first match that does.
    const matches = this.paths.filter((p) => p.regex.test(mock.path));
    const hit = matches.find((p) => p.ops.has(method)) ?? matches[0];
    const op = hit?.ops.get(method);
    if (!hit || !op) {
      return this.violation(
        'unknown-route',
        `${method} ${hit?.template ?? mock.path}`,
        mock.status,
        `the spec has no ${method} operation for ${mock.path}`,
      );
    }
    const s = String(mock.status);
    const statusKey = [s, `${s[0]}XX`, 'default'].find(
      (k) => k in op.responses,
    );
    if (!statusKey) {
      return this.violation(
        'undocumented-status',
        `${method} ${op.template}`,
        mock.status,
        `${s} is not a documented response (${Object.keys(op.responses).join(', ')})`,
      );
    }
    const pointer = `#/paths/${pointerPart(op.template)}/${method.toLowerCase()}/responses/${statusKey}`;
    const response = this.deref(op.responses[statusKey], pointer);
    const content = (response.node.content ?? {}) as Record<string, Json>;
    const mediaType = Object.keys(content).find((k) => k.includes('json'));
    if (!mediaType) return { kind: 'ok' };
    const base = `${method} ${op.template}`;
    if (!mock.hasBody) {
      // A 200 that documents a JSON body and sends none.
      return this.violation(
        'not-json',
        base,
        mock.status,
        'the response documents a JSON body and the mock sends none',
      );
    }
    if (typeof mock.body === 'string') {
      return this.violation(
        'not-json',
        base,
        mock.status,
        `the body is not JSON: ${mock.body.slice(0, 60)}`,
      );
    }
    const schemaRef = `${SPEC_ID}${response.pointer}/content/${pointerPart(mediaType)}/schema`;
    const validate = this.ajv.getSchema(schemaRef);
    if (!validate) {
      return this.violation(
        'schema',
        base,
        mock.status,
        `no schema at ${schemaRef}`,
      );
    }
    if (validate(mock.body)) return { kind: 'ok' };
    const problems = new Map<string, string>();
    for (const e of validate.errors ?? []) {
      // The index of an array item is not part of the problem.
      let at = e.instancePath.replace(/\/\d+(?=\/|$)/g, '/*');
      const extra =
        e.params.missingProperty ?? e.params.additionalProperty ?? undefined;
      if (typeof extra === 'string') at = `${at}/${extra}`;
      const key = `${base} ${mock.status} schema ${at || '/'} ${e.keyword}`;
      if (!problems.has(key)) {
        problems.set(key, `${e.instancePath || '/'} ${e.message}`);
      }
    }
    return {
      kind: 'violation',
      code: 'schema',
      problems: [...problems].map(([key, detail]) => ({ key, detail })),
    };
  }

  private violation(
    code: 'unknown-route' | 'undocumented-status' | 'not-json' | 'schema',
    operation: string,
    status: number,
    detail: string,
  ): Verdict {
    return {
      kind: 'violation',
      code,
      problems: [{ key: `${operation} ${status} ${code}`, detail }],
    };
  }
}
