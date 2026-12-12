# Third-party notices

## Agent marks

The Claude, OpenAI Codex, OpenCode, DeepSeek and Pi marks shown beside each agent (`apps/web/src/sessions/agentMarks.ts`) are the single-colour variants from lobehub/lobe-icons, read at commit `a177c1e817204f8ddc0c8993610ca674fc6d9767`.

| Mark | Source file in lobe-icons |
|---|---|
| Claude | `src/Claude/components/Mono.tsx` |
| OpenAI Codex | `src/Codex/components/Mono.tsx` |
| OpenCode | `src/OpenCode/components/Mono.tsx` |
| DeepSeek | `src/DeepSeek/components/Mono.tsx` |
| Pi (the pi coding agent, pi.dev) | `src/Pi/components/Mono.tsx` |

Source: https://github.com/lobehub/lobe-icons. Licence of the files: MIT, copyright (c) 2023 LobeHub. The licence covers the SVG drawings as files. The marks themselves are trademarks of their owners (Anthropic, OpenAI, the OpenCode project, DeepSeek and the Pi project). Mishu uses them only to say which agent a session runs, and it does not claim to be made, endorsed or partnered by any of them.

The mark of the fake agent (a ring in a rounded square) was drawn for Mishu and is part of Mishu's own code.

```
MIT License

Copyright (c) 2023 LobeHub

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

## Bun

The app and the Debian package carry the official Bun 1.4.2 binary at `runtime/bun/bin/bun`, unmodified, from https://github.com/oven-sh/bun/releases/tag/bun-v1.4.2. Mishu runs it only to download the agent adapters (`bun add`). Bun itself is MIT licensed. It statically links JavaScriptCore and WebKit (LGPL 2), and other libraries under their own licences. The licence terms, the list of libraries and the steps to relink Bun with a changed WebKit are in https://github.com/oven-sh/bun/blob/bun-v1.4.2/LICENSE.md. The patched WebKit source is at https://github.com/oven-sh/webkit.
