# Security boundary

## Supported execution

Only reviewed, trusted local source may execute. A browser session requires an explicit source acknowledgement. Source edits invalidate that acknowledgement. Imported captures require explicit trust before their baseline runs. WebMCP cannot grant trust and can import only source already trusted in the current session.

The iframe has an opaque origin and a restrictive content policy. Browser support for iframe CSP varies. An iframe can navigate itself and static source scanning cannot prevent all navigation. Never treat the browser workbench as a hostile code boundary. A trusted source acknowledgement does not provide network isolation.

The CLI requires explicit source trust and uses Playwright routing to reject unexpected HTTP requests and WebSockets. Service workers are blocked. Browser routing does not control every browser network channel or provide process isolation. Use a separately managed execution environment with network and resource controls where required. A browser timeout cannot interrupt all same-thread work.

## Data and evidence

Source exports may contain sensitive application content. Review them before sharing. Default summaries omit URLs, titles, test paths and arbitrary metadata. Capture artifacts can still contain source and diagnostic data. Protect them according to the source application’s policy.

Evidence digests establish content consistency under the stated trust model. They do not authenticate an issuer or prove a unique cause. The independent verifier replays the declared action and compares the observed predicate evidence with the bundle.

## Reporting

Report security issues privately through the repository security reporting channel when available. Include a minimal authorized reproduction and the affected revision. Avoid including credentials or private source.
