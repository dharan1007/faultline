# FAULTLINE

**Reduce reviewed browser source while checking a configured failure predicate.**

FAULTLINE is a local browser failure reduction workbench. It imports selected Playwright snapshots, runs a configured action and oracle, and tests source deletions. Matching observations provide bounded evidence and do not establish a unique root cause.

[Live workbench](https://faultline-webmcp.vercel.app) · [Production contract](docs/PRODUCTION.md) · [Security](docs/SECURITY.md) · [Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md)

## Execution and evidence

Review source before authorizing execution. Browser-only mode cannot prevent every navigation or network effect. Untrusted source is unsupported. The browser API requires explicit session trust, and CLI analysis requires the --trust-source flag.

Reduction checks the configured predicate and compatible observations. A terminal claim applies to the selected axis and admissible atomic deletions under the observed conditions. Budget exhaustion and unresolved trials leave minimality incomplete. Autopilot visits axes sequentially and does not certify a joint minimum.

An HTML export is a source page. The verified evidence JSON can be checked with the matching local CLI using faultline verify <file> --trust-source. Its digest checks consistency and does not authenticate an issuer.

## Supported ways to use it

### Public browser workbench

Open `https://faultline-webmcp.vercel.app`. The browser owns the workspace and revision history. You can load a case, import a `faultline.capture.v1` artifact, run the oracle, probe individual removals, pin required units, reduce one axis or run Autopilot, restore prior revisions, inspect evidence, and export a standalone reproducer.

The hosted application does not provide a server-side customer source workspace and does not fetch a capture's `source.url`.

### Local CLI / CI runner

Clone a reviewed commit and install the exact lockfile:

```bash
git clone https://github.com/dharan1007/faultline.git
cd faultline
npm ci
npx playwright install chromium
```

These CLI commands require a local artifact produced from a real, authorized Playwright failure using the capture workflow below. `failure.faultline.json` is an example local path, not a sample file shipped in this repository.

Validate or inspect a capture without printing source:

```bash
node bin/faultline.mjs validate failure.faultline.json
node bin/faultline.mjs inspect failure.faultline.json
```

Reproduce and reduce the failure through the canonical browser runtime:

```bash
node bin/faultline.mjs analyze --trust-source failure.faultline.json \
  --browser chromium \
  --axes html,css,js \
  --max-trials 80 \
  --out faultline-report.json
```

The default CI report contains hashes, byte counts, summarized capture provenance, reduction statistics, final failure evidence and containment evidence. Predicate values, selectors and error messages can contain sensitive data. Review the report and command output before sharing. The optional bundle contains the reduced case and must be handled as source:

```bash
node bin/faultline.mjs analyze --trust-source failure.faultline.json \
  --out faultline-report.json \
  --bundle faultline-reproducer.json
```

CLI exit classes are stable:

- `0` — requested validation/analysis completed and failure preservation succeeded;
- `2` — invalid input or unsupported capture/CLI contract;
- `3` — failure did not reproduce or was not preserved;
- `4` — containment violation detected;
- `5` — FAULTLINE/browser/runtime failure.

### GitHub Action

The repository ships a composite action that runs the same CLI analysis on the caller's CI runner:

```yaml
- uses: dharan1007/faultline@<immutable-commit-or-reviewed-tag>
  with:
    capture: artifacts/failure.faultline.json
    trust-source: 'true' # Set only after reviewing the captured source.
    report: artifacts/faultline-report.json
    browser: chromium
    axes: html,css,js
    max-trials: '80'
```

Pin an immutable commit SHA or a reviewed release tag in production. Do not use a moving branch as the trust anchor for a security-sensitive workflow.

## Capture a real Playwright failure

The capture adapter receives a `page` your test already owns. It does not navigate to arbitrary remote targets or extract credentials.

Capture from the Playwright test that already reproduces the failure:

1. Keep the actual page setup and interaction in the existing test. First confirm the failure is repeatable there.
2. Pass the caller-owned `page`, the exact source needed for reproduction, the same deterministic oracle/action that detects the failure, provenance from that test, and a local output path to `captureFaultlineCase`.
3. Validate and inspect the captured artifact locally before running reduction with the CLI. Confirm the final case still returns the same `FAIL`.

The Playwright test remains responsible for reaching the scenario. The standalone FAULTLINE artifact contains only the bounded page source and oracle/action needed to rerun that failure. The handoff is manual; FAULTLINE does not automatically import an arbitrary Playwright test.

Use real user-owned or otherwise authorized page/source data. Do not include credentials or unrelated source in the capture.

The v1 capture contract is deliberately bounded:

- HTML, CSS and JavaScript are each limited to 1 MiB;
- the complete artifact is limited to 4 MiB;
- inaccessible/external dependencies are surfaced instead of silently reconstructed;
- import must independently reproduce `FAIL` before canonical state can change;
- validation failure, cancellation, stale revision, non-reproduction or persistence failure cannot replace the active case;
- v1 snapshots already-authorized observable state; it does not pretend to reconstruct an arbitrary SPA bundle.

## Failure oracles

Production oracle classes include:

- `dom_property`
- `dom_attribute`
- `dom_exists`
- `computed_style`
- `runtime_error`

Actions include `none`, `click`, `set_value`, `set_checked`, and bounded `sequence`. Waits and oracle delays are bounded. Results are always one of:

```text
PASS
FAIL
UNRESOLVED
```

`UNRESOLVED` is a first-class result for unsupported execution, blocked capabilities, missing action targets, timeouts or other cases where FAULTLINE cannot truthfully prove PASS/FAIL.

## Reduction model

The canonical reducer extracts semantic units for HTML/CSS/JavaScript, protects pinned units and required ancestors, verifies the baseline, and performs bounded delta-debugging trials. JavaScript reduction requires a successful pinned Acorn parse. Invalid JavaScript is rejected for reduction.

Reduction is one source axis at a time. A candidate is committed only after final verification preserves the compatible `FAIL` observation. Budget exhaustion may still commit verified removals and reports incomplete minimality. Autopilot processes axes sequentially, so earlier verified revisions can remain if a later axis fails or is cancelled. Final export preserves revision-bound provenance and bounded experiment history.

## Security boundary

The browser uses an opaque origin iframe and restrictive policies as defense in depth. Arbitrary JavaScript can navigate its own frame. Review source before granting session trust. The CLI intercepts HTTP requests and WebSockets through Playwright, but this does not establish operating system egress isolation. Use an independently controlled environment for sensitive work. Browser-only execution of untrusted source is unsupported.

Read [the security boundary](docs/SECURITY.md) and [production contract](docs/PRODUCTION.md).

## WebMCP and Browser API

The workbench exposes the same canonical operations through `window.faultline` and, where supported, browser WebMCP via `document.modelContext.registerTool()`. The production WebMCP surface has 17 tools covering inspection, capture import, case loading/reset, run, oracle/source mutation, semantic-unit discovery, probe, reduction, pinning, revisions/history, structured export and Autopilot.

Agent surfaces call the same canonical runtime used by the human workbench. Long-running tools support native abort signals and request-ID cancellation. Cancellation is cooperative and cannot undo a revision already committed or interrupt all same-thread work. Check the current revision and history after cancellation.

## Supply-chain and release evidence

The manually dispatched qualification workflow installs the lockfile with `npm ci --ignore-scripts`, installs browsers, and runs unit tests, syntax checks, browser and CLI checks, public corpus adaptations, dependency audit, build, SBOM generation, package verification and clean-consumer replay. It also exercises the composite Action with synthetic inputs. It has read-only repository permissions and does not publish an archive or deploy production. A dry run does not validate an installed package.

Acorn and Playwright are exact-version dependencies. The parser staging script checks the locked Acorn version and tarball integrity string and a separately pinned SHA-256 of the extracted ESM file. The build rechecks the staged parser. See [the production contract](docs/PRODUCTION.md) for provenance limits. Dependabot is configured for npm and GitHub Actions.

Build outputs include `release.json` and `integrity.json`. The SBOM is generated from the lockfile. Collect these and any test or benchmark results from the actual qualification run.

## Performance evidence

The reducer benchmark can record original and reduced bytes, semantic-unit counts, trials, wall time and failure preservation. Run `node tests/reducer-benchmark.mjs` and retain the output when qualifying performance. Results depend on source size, oracle cost, browser startup, selected axes and trial budget.

## Run the repository verification locally

```bash
npm ci
npm audit --audit-level=high --omit=dev
npm test
npm run check
npm run build
npm run sbom
npm run verify:package
npx playwright install chromium firefox webkit
npm run test:browser
node tests/cross-browser-production.mjs
node tests/cli-browser.mjs
```

A release should not claim browser readiness from syntax/unit checks alone.

## Production deployment and rollback

The build emits source identity metadata and a SHA-256 manifest for staged assets. Repository configuration alone does not establish the current Vercel deployment, branch protection, promotion or rollback. The qualification workflow does not perform post-release verification.

An authorized release owner should verify the deployed source identity and compare each served asset with the accepted build. If verification fails, investigate and use the authorized deployment rollback or reviewed revert process. Check storage and capture compatibility and repeat qualification before accepting the deployment.

## Non-goals

FAULTLINE does not provide CAPTCHA/bot-defense bypass, credential scraping, arbitrary capture-URL fetching, a hosted remote-browser farm, or VM-grade hostile-code execution. Those are intentionally outside the current product boundary.

## Contributing

High-value contributions include reproducible browser failures, capture fixtures, reducer/oracle regressions, containment tests and integrations that turn real failures into trustworthy standalone reproducers. See [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

MIT — see [`LICENSE`](LICENSE).
