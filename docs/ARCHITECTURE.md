# Architecture

FAULTLINE has one canonical browser state graph shared by the human workbench, the `window.faultline` browser API, and WebMCP tools. `src/runtime.js` owns the active case, optimistic revision, direct pins, capture provenance, bounded revision snapshots, and experiment ledger. Browser execution is delegated to isolated sandbox iframes built from the canonical case; candidate results return through a private message channel.

Reducers never decide whether an edit is correct. The locked oracle is authoritative. A candidate is accepted only when isolated execution returns `FAIL`. `PASS` and `UNRESOLVED` never count as failure preservation, and every committed reduction receives an independent final `FAIL` verification.

## Structural unit model

`src/reducer-engine.js` is the canonical structural scanner.

HTML is scanned with a deterministic stack/token scanner. Proven balanced elements become units with exact source ranges, `parentId`, and `depth`. Void elements are self-contained units. Comments/declarations are skipped, and `script`/`style` bodies are treated as raw text rather than recursively tokenized as HTML. Malformed boundaries are handled conservatively: FAULTLINE emits only ranges whose end boundary is known.

CSS is scanned with brace, string, escape, and comment awareness. Rules are structural units; direct declarations are child units of the containing rule. Nested rules retain parent/depth relationships.

JavaScript uses the pinned Acorn parser shipped with the production artifact. The runner executes classic scripts, so reduction requires classic-script syntax. Removable units come from syntax positions where removing a complete list member is structurally meaningful. Nested statement units receive deterministic `parentId` and `depth` metadata. Mandatory expressions such as an `if` condition are not independently exposed as removable units. Reduction rejects JavaScript that fails parsing.

`removeUnits()` accepts ancestor/descendant selections safely: a descendant already covered by a selected ancestor is collapsed, while partially overlapping non-hierarchical ranges are rejected with `OVERLAPPING_UNIT_RANGES` instead of producing corrupt source.

## Hierarchical reduction

HTML, CSS, and parser-backed JavaScript reduction are coarse-to-fine under one global trial budget per invocation.

1. The complete inspected source is independently verified as `FAIL`.
2. FAULTLINE computes direct pins and closes protection upward over every ancestor of a pinned descendant.
3. It partitions removable units for coarse search, then checks admissible atomic deletions.
4. Ancestor and descendant selections can occur in the same partition. Covered ranges are collapsed safely.
5. Accepted removals are applied to an in-memory candidate only; canonical state is unchanged.
6. FAULTLINE restarts the terminal sweep after an acceptance and rescans changed source for further units.
7. Direct pins are resolved against structural descriptors after source offsets move. If a pin cannot be resolved uniquely, the operation fails with `PIN_REMAP_FAILED` before commit.
8. The final candidate is executed again independently and must return `FAIL`.
9. Only then are source and remapped direct pins committed under the original `expectedRevision`.

Budget exhaustion can leave verified removals committed with incomplete minimality. Unresolved trials cannot justify a removal or terminal minimality. Aborted or stale work, lost failure identity, pin-remap failure, and persistence failure prevent the current reduction from committing. Persistence rollback restores the pre-operation checkpoint if durable storage cannot be written. Autopilot visits axes sequentially, and earlier committed revisions can remain after a later failure or cancellation.

## Pin semantics

Only direct user pins are persisted. `protectedByDescendant` is derived from the current unit hierarchy on each inspection and is never stored as a synthetic pin. A protected ancestor cannot be probed or removed, because doing so would indirectly remove the pinned descendant.

`faultline_units` and `window.faultline.units()` expose the same unit contract:

- `id`
- `kind`
- `text`
- `parentId`
- `depth`
- `pinned`
- `protectedByDescendant`

This structural metadata is generated once by the canonical runtime; the human UI and WebMCP do not maintain separate hierarchy implementations.

## Capture and reduction boundary

Playwright Capture v1 converts a caller-owned prepared browser state into a bounded `faultline.capture.v1` artifact. Capture import is transactional: validate → normalize → isolated baseline execution → confirm `FAIL` → revision recheck → canonical commit. FAULTLINE rejects captures it cannot reproduce deterministically rather than treating unsupported external dependencies as successful imports.

Once imported, captured cases use the same hierarchical reduction path as manually loaded cases.

## Browser parser supply chain

The production browser loads the parser from the staged application. `scripts-vendor.mjs` checks the lockfile version and tarball SRI, the installed version, and a separately pinned SHA-256 of the extracted ESM file before materializing `vendor/acorn.js`. The build rechecks the staged parser. The tarball SRI covers the package archive, while the file digest covers the extracted module. These checks depend on the integrity of the checked-in script and lockfile. Deployment comparison requires a separate authorized verification step.

## WebMCP and concurrency

FAULTLINE currently registers 17 bounded WebMCP tools over the same canonical runtime used by the human interface. Mutating and long-running operations use optimistic `expectedRevision` guards. Cancellable operations support native WebMCP abort signals and request-ID compatibility cancellation. Cancellation is cooperative. Same-thread work may continue until a checkpoint, and previously committed revisions remain. Agent-visible semantic-unit discovery includes the same hierarchy and protection metadata rendered by the workbench.

## Minimality boundary

For HTML, CSS, and parseable JavaScript, each reduction invocation performs bounded delta debugging over structural units. Terminal minimality applies to the admissible atomic deletions tested for the selected axis under the observed conditions. Budget exhaustion or unresolved verification leaves that claim incomplete. Autopilot visits axes sequentially. Arbitrary equivalent rewrites and joint global minimality remain outside the supported scope.
