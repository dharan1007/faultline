# Production contract

## Supported scope

The workbench reduces reviewed local HTML, CSS and JavaScript under a configured action and oracle. Captures are selected snapshots and may omit application state, event handlers, backend behavior and dependencies. The workbench requires explicit trust for executable source. Browser execution cannot prevent every navigation. The CLI adds HTTP and WebSocket interception, with the limitations described in [Security](SECURITY.md).

## Local qualification

Use Node 22 or newer and install the locked dependencies with npm ci --ignore-scripts. Run npm test, npm run check, npm run test:browser, npm run build, npm run sbom and npm run verify:package. Install the supported Playwright browsers before browser qualification. Record the exact operating system and browser versions.

The manually dispatched qualification workflow has read access to repository contents. It runs the local gates and does not deploy. Hosted execution and branch protection require separate verification. The repository does not enforce production promotion or rollback.

## CLI and Action

Run faultline analyze <capture> --trust-source only after reviewing the captured executable source. The Action requires its trust-source input to be true. Exit codes distinguish invalid input, failure not reproduced, detected containment violations and runtime errors. The Action is a composite wrapper and hosted execution remains a separate qualification gate.

Run faultline verify <reproduction.json> --trust-source to validate the digest and replay the recorded action and oracle using the installed matching runner. Source page exports require manual inspection and execution. Evidence bundles contain source and must be handled accordingly.

## Release identity and rollback

The build writes release and integrity descriptors. A local or GitHub build is source bound only when the checked out SHA matches and the worktree is clean. Vercel builds also require a matching clean checkout. The integrity manifest covers staged assets. Verify the actual archive and deployed assets separately.

An authorized release owner must verify the exact source, package, build and deployment. A rollback must check browser storage and capture compatibility with the previous revision. Remote deployment, rollback, branch protection and payment configuration require separate authorization and evidence.
