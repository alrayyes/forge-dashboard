import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseSpec } from './spec-validator';

export function loadSpec(file: string): Record<string, unknown> {
  return parseSpec(readFileSync(file, 'utf8'));
}

export function defaultSpecFile(): string {
  return path.join(__dirname, '..', '..', 'api', 'openapi.yaml');
}
