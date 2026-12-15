# Public browser regression corpus

These are upstream WPT files, retained verbatim for attribution and local adaptation. The WPT license is in `WPT-LICENSE.md`. The test runner removes external harness references and translates the assertions into bounded local observations. It does not run the original WPT harness or claim that a current browser still exhibits the historical behavior.

| File | Origin | Context |
|---|---|---|
| wpt-multicol.html | [WPT at 5d633e7](https://github.com/web-platform-tests/wpt/blob/5d633e713e60a5470195c74293d38fbb3703cd13/css/css-multicol/multicol-percent-height-in-flex-item-001.html) | [Mozilla bug 2089710](https://bugzilla.mozilla.org/show_bug.cgi?id=2089710), percentage heights in multicolumn flex items |
| wpt-inline-offset.html | [WPT at 57bbaa1](https://github.com/web-platform-tests/wpt/blob/57bbaa12ff3515848cc0b3d3791791086a563047/css/cssom-view/offsetTopLeft-inline-offsetParent.html) | [WebKit bug 329858](https://bugs.webkit.org/show_bug.cgi?id=329858), regression coverage for inline containing blocks and offsets |
| Ahem.ttf | [WPT at 57bbaa1](https://github.com/web-platform-tests/wpt/blob/57bbaa12ff3515848cc0b3d3791791086a563047/fonts/Ahem.ttf) | [W3C Ahem](https://www.w3.org/Style/CSS/Test/Fonts/Ahem/) states public domain with CC0 fallback |

The first adapter checks the same offsetHeight values with the WPT one-pixel tolerance. The second preserves the test's geometry assertions with a small local assertion adapter and embeds the public-domain font. These adaptations retain the original sources and their licenses. A non-reproducing result is recorded as such. No customer data is included.
