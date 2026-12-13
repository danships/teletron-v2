import { celEnv, parse, plan } from '@bufbuild/cel';
import type { ExpressionInputs } from '../sources/expression-inputs.js';

const environment = celEnv();
const names = new Set(['weatherTemperatureC', 'weatherApparentTemperatureC', 'youtubeFollowerCount']);
const operators = [
  new Set(['!_', '-_']),
  new Set(['_+_', '_-_', '_*_', '_/_', '_%_', '_==_', '_!=_', '_<_', '_<=_', '_>_', '_>=_', '_&&_', '_||_']),
  new Set(['_?_:_']),
];
type Ast = ReturnType<typeof parse>['expr'];
type Literal = Extract<Ast['exprKind'], { case: 'constExpr' }>['value']['constantKind'];

function isAllowedLiteral({ case: kind, value }: Literal) {
  if (kind === 'int64Value') return value >= -9_223_372_036_854_775_808n && value <= 9_223_372_036_854_775_807n;
  return kind === 'boolValue' || (kind === 'doubleValue' && Number.isFinite(value));
}

function admit({ exprKind: { case: kind, value } }: Ast, identifiers: Set<string>) {
  if (kind === 'constExpr' && isAllowedLiteral(value.constantKind)) return [];
  if (kind === 'identExpr' && names.has(value.name)) {
    identifiers.add(value.name);
    return [];
  }
  if (kind === 'callExpr' && !value.target && operators[value.args.length - 1]?.has(value.function)) return value.args;
  throw new Error('Unsupported expression');
}

function checkSource(source: string) {
  if (Buffer.byteLength(source) > 256) throw new Error('Expression too long');
  let depth = 0;
  for (const token of source) {
    if ('([{'.includes(token)) depth++;
    if (')]}'.includes(token)) depth--;
    if (depth < 0 || depth > 12) throw new Error('Expression nesting exceeds bounds');
  }
}

export function compileCel(source: string) {
  checkSource(source);
  const parsed = parse(source);
  const identifiers = new Set<string>();
  const pending = [{ node: parsed.expr, depth: 1 }];
  let count = 0;
  while (pending.length > 0) {
    const { node, depth } = pending.pop()!;
    if (++count > 48 || depth > 12) throw new Error('Expression tree exceeds bounds');
    for (const child of admit(node, identifiers)) pending.push({ node: child, depth: depth + 1 });
  }
  const evaluate = plan(environment, parsed);
  return (input: ExpressionInputs) =>
    [...identifiers].every((name) => Object.hasOwn(input, name)) ? evaluate(input) : undefined;
}
