# Production contract

## Supported scope

The workbench reduces reviewed local HTML, CSS and JavaScript under a configured action and oracle. Captures are selected snapshots and may omit application state, event handlers, backend behavior and dependencies. The workbench requires explicit trust for executable source. Browser execution cannot prevent every navigation. The CLI adds HTTP and WebSocket interception, with the limitations described in [Security](SECURITY.md).

## Local qualification

Use Node 22 or newer and install the locked dependencies with npm ci --ignore-scripts. Run npm test, npm run check, npm run test:browser, npm run build, npm run sbom and npm run verify:package. Install the supported Playwright browsers before browser qualification. Record the exact operating system and browser versions.

The manually dispatched qualification workflow has read access to repository contents. It runs the local gates, dependency audit, cross-browser CLI checks, public corpus adaptations, installed-package replay and synthetic Action exercises. It does not deploy or enforce production promotion or rollback. The benchmark requires a separate run. A package dry run does not validate an installed archive. Hosted execution and branch protection require separate verification.

## CLI and Action

Run faultline analyze <capture> --trust-source only after reviewing the captured executable source. The Action requires its trust-source input to be true. Exit codes distinguish invalid input, failure not reproduced, detected containment violations and runtime errors. The Action is a composite wrapper and hosted execution remains a separate qualification gate.

Run faultline verify <reproduction.json> --trust-source to validate the digest and replay the recorded action and oracle using the installed matching runner. Source page exports require manual inspection and execution. Evidence bundles contain source and must be handled accordingly. Reports and command output can also contain sensitive predicate values and error messages.

## Release identity and rollback

The build writes release and integrity descriptors. Source identity is marked source-bound when the local Git checkout is clean and its SHA matches the selected authority. For a local build, the authority is the local Git HEAD. For GitHub Actions and Vercel, the corresponding environment SHA must also match. Missing Git evidence or a dirty checkout produces unverified provenance. This metadata is unsigned and depends on the build environment. Git cleanliness excludes ignored files.

The build verifies the staged Acorn module against a pinned file digest and the lockfile against a pinned package version and tarball SRI. The tarball SRI and extracted-file digest cover different bytes. These checks rely on the integrity of the checked-in script and lockfile. The integrity manifest hashes the bytes staged by the build. Independently compare the actual archive and deployed assets with the accepted source and build. The descriptors alone do not authenticate the build or deployment.

An authorized release owner must verify the exact source, package, build and deployment. Before an authorized rollback, check browser storage and capture compatibility with the previous revision. Repeat qualification and verify the served assets after any rollback. Remote deployment, rollback, branch protection and payment configuration require separate authorization and evidence.

## Owner-controlled handoff

Build from a clean exact checkout with the locked dependencies. Run the qualification workflow and retain its receipts. Verify the build with `node scripts-verify-release.mjs public <sha>` and record the returned buildSha256 alongside the package archive digest. The build digest covers the sorted file inventory including the release descriptor. Provider-specific descriptors can differ between builds.

After the owner has independently reviewed the exact commit, mandatory receipts and artifact digest, the owner can stage an immutable local handoff with `node scripts-stage-release.mjs public <new-directory> <sha> <build-sha256>`. The command refuses an existing destination and verifies the copied bytes. A failed copy can leave an incomplete directory that must never be promoted. Keep the receipt and approved archive with the decision record.

This command cannot authenticate the person supplying the digest. The owner must enforce review, approval and credential access in the chosen hosting account before any upload. Retain the previous approved artifact and its storage compatibility receipt. Upload only the staged bytes, verify served release and asset hashes, run the bounded smoke tests, and record the operator, timestamp and deployment identifier. If verification fails, stop promotion and restore the previous approved bytes under separate authorization. Static rollback does not reverse browser storage changes.

The workbench includes a restrictive meta CSP. Hosting must also set and verify response headers such as frame-ancestors and X-Content-Type-Options. Inline scripts and styles are permitted by the meta policy for the sandbox bootstrap and existing interface. The iframe policy provides additional restrictions subject to browser support. No host configuration is changed by these local commands.
