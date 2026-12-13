# S2-PR6 expression decision for item 55

Dan approved the [CEL engine](../adr/0067-propose-cel-for-cached-playlist-expressions.md)
and the exact contract below on Orca item 55, event `e995`, at
[draft head `32a61635`](https://github.com/danships/teletron-v2/commit/32a61635fe56114e32543d50ff6700f7f47a3bfa).
Before that decision, Development checked memory and Orca items 41
and 42. Repository history and the owner discussion on scheduling-plan
[PR #21](https://github.com/danships/teletron-v2/pull/21) supplied no specific
approval. Fetched `origin/main` and GitHub both place [PR #26](https://github.com/danships/teletron-v2/pull/26)
at `d6ef88f5776e90e259ffde0656f915aedac9f649`.

## Exact input and freshness policy

| CEL variable                  | Cached source and field                 | Value                                                                    | Age at selection                                               |
| ----------------------------- | --------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------- |
| `weatherTemperatureC`         | `weather.home` → `temperature.current`  | Finite CEL double, Celsius                                               | Cache retrieval and provider observation each under 30 minutes |
| `weatherApparentTemperatureC` | `weather.home` → `temperature.apparent` | Finite CEL double, Celsius                                               | Same weather policy                                            |
| `youtubeFollowerCount`        | `youtube.followers` → `count`           | Nonnegative safe integer converted to CEL signed int, rounded by YouTube | Successful cache retrieval under 10 minutes                    |

Copy only these primitives into a fresh binding object. The three names are the
complete input namespace. Keep timestamps, icons, source identifiers, response
metadata, credentials, provider objects and host capabilities outside it.
Require known successful cache samples. Use one wall-clock timestamp to
calculate all ages in a scan. Age must satisfy `0 <= age < freshMs`.
Unparseable or future timestamps, invalid types, initial failures and cold
sources make the corresponding data unavailable. A failed refresh retains a
previous success only until its original age limit. Equal successful values
refresh the retrieval age even if the display revision stays the same.

Extract referenced identifiers from the admitted AST. A referenced unavailable
value skips the entry even when CEL would short-circuit that reference. An
unreferenced binding can be absent. Evaluation takes an immutable projection
from the current runner state and adds zero provider calls or subscriptions.

## Admission, execution and outputs

- Admit CEL boolean literals, signed integer literals, finite double literals,
  the three identifiers, parentheses, unary `!` and `-`, binary `+ - * / % == != < <= > >= && ||`,
  and ternary `?:`. Require the documented arity and reject calls with a target.
  AST nodes outside that allowlist are rejected, including lookups,
  containers, comprehensions, macros that expand to unsupported nodes and
  function invocations. Register zero extensions or host functions.
- Cap each expression at 256 UTF-8 bytes before parsing, with 12 nested
  delimiters pre-parse and 48 AST nodes at depth at most 12 after parse.
  Cap a saved configuration at 512 expression occurrences within the existing
  256 KiB config cap. Reject invalid syntax, unsupported syntax and unknown
  variables at authoring time. Probe permitted plans with representative
  typed bindings in tests. Enforce the result type on actual evaluation.
- Use one hub-owned evaluator worker, one in-flight job and no internal job
  backlog. Batch one playlist scan, at most 64 entries and two expressions per
  entry. Authoring compilation uses batches of at most 128 expressions.
  Reuse plans by source text in a 512-entry least-recently-used cache for that
  worker. After eviction, startup or restart, compile missing plans with the
  same admission checks and compilation budget before evaluating a scan.
  Use a 1-second startup deadline, a 250 ms compilation deadline and a 50 ms
  evaluation deadline per batch. Set worker limits
  of 32 MiB old generation, 8 MiB young generation and 2 MiB stack. Start with
  empty worker environment and execution arguments. Terminate overdue work
  and let the next decision restart the worker. Worker resource limits cover
  the V8 heap and stack. The scalar projection and admitted AST bound the
  input and results. [Node 24 worker documentation](https://nodejs.org/docs/latest-v24.x/api/worker_threads.html)
- Conditions pass only on boolean `true`. `false` skips normally. CEL errors,
  a nonboolean condition and a nonnumeric or nonfinite duration skip the entry.
  Evaluate a qualifying entry's duration once per activation. Clamp finite CEL
  signed integers and doubles to positive safe-integer `minMs` and `maxMs`.
  Clamp integers before converting from bigint. Clamp doubles before rounding to
  the nearest whole millisecond, with ties upward.
- Keep error reports to stable categories such as `unavailable_input`,
  `invalid_result`, `evaluation_failed` and `evaluation_limit`. A timed-out
  batch retires that decision's expression entries. Preserve fixed-only
  eligibility and fallback, with the existing 5-second retry and earlier
  window boundaries. Before any asynchronous result can change the effective
  assignment, confirm its session, active or candidate config, and activation
  identity in the existing write path.

## Implementation plan after approval

- Hub scheduling owns authoring validation, expression evaluation, entry
  selection and the activation guard. Hub sources own the read-only projection.
  Reuse the current schedule config, node document storage, scene delivery,
  runner cache and fallback timer.
- The only proposed package addition is the exact CEL pin in the hub.
  Tables, database schema, wire messages and protected paths require zero changes.
  Later work covers transforms, new sources, done durations and preview rollout.
- Implement AT-SCH08 tests first. Cover author-time limits and runtime output
  kinds, fresh and stale inputs including exact thresholds, failure before and
  after a good refresh, same-value retrieval refresh, repeated references with
  zero fetches or subscriptions, selection skips and clamping, fallback
  recovery after a visible scene warms the source, and superseded results.
  Then run evaluator, source, selector and activation suites, `pnpm check`,
  the size gate, CI and an exact-head public preview.

## Verified evidence

The [disposable fixture](s2-pr6-cel-fixture.mjs) passed four tests on Node
24.22.2 and pnpm 11.18.0. It verified scalar results and output bounds,
restricted AST admission, missing inputs, ordinary evaluation errors, a
128-expression scan, and termination and replacement after an injected delay.
The 128 distinct plans compiled in 45 ms and evaluated in 3 ms inside the worker.
The fixture
exercises V8 resource settings on ordinary scalar work. Forced heap exhaustion,
production activation and provider integration remain outside this evidence.

The disposable lock resolved `@bufbuild/cel@0.6.2`, `@bufbuild/cel-spec@0.6.2`,
`@bufbuild/re2@0.6.2` and peer `@bufbuild/protobuf@2.17.0`. It installed with
the 4,320-minute minimum age and scripts disabled. `pnpm audit --prod`
reported zero advisories across four packages at collection. The CEL registry
manifest identifies Apache-2.0, SHA-512
`AcZd2OnTqtiViJw2U+UQdUxjKQn3MqK1i1QyJtG5+wUKRPS5LzdkXLV3bWbKysuuUlZGJECm6wl3uLp1Cy+eQA==`
and an SLSA provenance pointer. [Registry manifest](https://registry.npmjs.org/@bufbuild%2fcel/0.6.2)

Before installing the workspace lock, `pnpm audit signatures --prod` verified
all four disposable packages. Sigstore verified their SLSA bundles and
transparency log entries against the GitHub Actions OIDC issuer and each
repository's tagged `.github/workflows/publish.yaml` identity. The attested
tag commits were `34f0bee39b639661577e83301c5b31780d9a10f7` for CEL,
CEL-spec and RE2, and `01a8c3b7c95d17758c641b2b9e8ee2f14a3ee9d7` for Protobuf.
SHA-512 computed from all four published tarballs matched the signed subjects,
registry manifests and the exact workspace lock resolutions. Frozen install
with scripts disabled and the full production audit then passed.

The draft baseline passed 286 unit tests with one skip. That pass covered
independent cache behavior while the runtime contract was awaiting approval.
The implementation adds AT-SCH08 coverage for authoring, source projection,
selection, fallback recovery and activation supersession.

Reproduce the fixture from the repository root in PowerShell after installing
the locked baseline dependencies and making Node 24 available.

```powershell
$probe = Join-Path (Get-Location) 'node_modules/s2-pr6-probe'
New-Item -ItemType Directory -Force $probe | Out-Null
Set-Content "$probe/package.json" '{"name":"s2-pr6-probe","private":true,"type":"module","packageManager":"pnpm@11.18.0","dependencies":{"@bufbuild/cel":"0.6.2"}}'
Set-Content "$probe/pnpm-workspace.yaml" @('packages: []', 'minimumReleaseAge: 4320', 'onlyBuiltDependencies: []')
Copy-Item docs/blockers/s2-pr6-cel-fixture.mjs "$probe/s2-pr6-cel-fixture.mjs"
pnpm --dir $probe install --ignore-scripts
pnpm --dir $probe audit --prod
Push-Location $probe
node --test ./s2-pr6-cel-fixture.mjs
Pop-Location
```
