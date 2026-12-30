# Third-party notices

What in this repository was made by others, and under which licence. ClaudeQL itself is under the [MIT licence](../LICENSE) and has no npm packages.

## Lucide icons

Most line icons in the app come from [Lucide](https://lucide.dev), some with small changes. They are written as SVG paths in `web/icons.mjs` and, in part, in `web/analysis.mjs`, `web/claude.mjs`, `web/card-dialog.mjs` and `web/view-page.mjs`. Lucide is under the ISC licence. Some of its icons come from Feather, under the MIT licence.

```text
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

For the icons that Lucide took from Feather:

```text
The MIT License (MIT)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Google "G"

`web/signin.mjs` (`GOOGLE`) draws the four-colour Google "G" on the "Continue with Google" button. It is a trademark of Google LLC, used only to name that way of signing in. The MIT licence of this repository gives no right to it. Where this drawing of it was copied from is not recorded.

## Loaded while running, not in the repository

When `CLAUDEQL_CLERK_KEY` is set, the sign-in page loads [ClerkJS](https://github.com/clerk/javascript) from the Clerk address of that key. Without the key, the app loads nothing from another company.

## Fonts

No font file is in the repository. The pages use Inter if it is installed, else a font of the system.

## Our own pictures

- The pictures in `docs/images/` and `demo/` show ClaudeQL's own graph and pages with made-up data.
- The C in `web/icon.svg` is an outline. The repository does not record whether it was drawn from nothing or from a typeface.

## Names

ClaudeQL is an independent product. It is not affiliated with, endorsed by or sponsored by Anthropic. Claude and Claude Code are trademarks of Anthropic, PBC. Other product names in the app and the examples belong to their owners.

Something is missing or wrong here? Please open an issue.
