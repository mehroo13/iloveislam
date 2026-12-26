# Third-Party Notices — I Love Islam (iloveislam.life)

This file lists the third-party software and models used by the
microphone / recitation features of this site, with their licences and
the attribution each licence requires. It is a notices file, not a
visible banner. Nothing here changes the site's user-facing copy.

## Gate

The recitation engine MUST stay on Tilawa 1.x/2.x. The Tilawa 0.x
Quran-Lab model is licensed NPL-1.2, which is NOT compatible with an
AdSense-supported free site ("you may not charge for the Work or any
feature it powers"). Verified 2026-12-01: `package.json` pins
`@tilawa/core` at `1.0.0-rc.0` (1.x) and the adapter loads the v1
models `spliced-clean@1-int8` / `spliced-clean-lite@1-int8`
(CC BY 4.0). The gate is satisfied. If the pinned version ever
regressed to 0.x, the microphone upgrade must stop.

## Tilawa — recitation engine and models

- Code: `@tilawa/core` — MIT Licence. Copyright (c) Tilawa.
  Permission is hereby granted, free of charge, to any person
  obtaining a copy of this software and associated documentation
  files (the "Software"), to deal in the Software without
  restriction, including without limitation the rights to use, copy,
  modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the
  Software is furnished to do so, subject to the following
  conditions: The above copyright notice and this permission notice
  shall be included in all copies or substantial portions of the
  Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
  ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
  WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE
  AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
  HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
  WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
  FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
  OTHER DEALINGS IN THE SOFTWARE.
- Models: Tilawa streaming Zipformer2 models (v1/v2, served from
  tilawa.dev) — Creative Commons Attribution 4.0 International
  (CC BY 4.0). Attribution: "Tilawa (tilawa.dev)" and its training
  sources. CC BY 4.0 allows commercial use, including on a free
  AdSense-supported site, provided attribution is given and any
  changes are indicated. Full licence text:
  https://creativecommons.org/licenses/by/4.0/legalcode
  Note (from the model card itself): "Some sources carry no licence
  tag. They were used for training at the project's own risk."
  This is a small residual risk, recorded here rather than hidden.

## Silero VAD — silence / voice-activity detection

- Wrapper: `@ricky0123/vad-web` **0.0.31** (installed 2026-12-01,
  Phase 3) — ISC Licence. `package.json` declares `"license": "ISC"`;
  the upstream repo LICENSE (master branch, read 2026-12-01) is ISC,
  Copyright (c) 2022-present ricky0123. NOTE: the published npm
  package ships NO LICENSE file — the ISC verdict rests on the
  `package.json` field and that upstream LICENSE file. That same
  upstream LICENSE also carries the MIT text for the Silero model
  weights (see below).
- Model weights (Silero VAD, **v5, pinned**): MIT Licence, Copyright
  (c) 2020-present Silero Team — verified 2026-12-01 in the upstream
  snakers4/silero-vad LICENSE (MIT) and in the vad-web repo LICENSE
  ("The file silero_vad.onnx falls under the following license: MIT
  License"). The pinned file is the v5 model shipped in the wrapper's
  own `dist/` (`silero_vad_v5.onnx`, 2,327,524 bytes, sha256
  2623a2953f6ff3d2c1e61740c6cdb7168133479b267dfef114a4a3cc5bdd788f),
  copied verbatim to `public/vad/silero_vad_v5.onnx` and fetched
  same-origin at take start — no CDN fetch, no CSP change. The ONNX
  file itself carries no licence text (binary); byte-identity against
  the upstream Silero release could NOT be verified (GitHub serves
  the upstream file through LFS, so a raw download returns a pointer
  page) — the pin is the wrapper-distributed file, whose licence is
  covered by the two MIT texts above.
- Model weights (Silero VAD, v5): MIT Licence.
  Permission is hereby granted, free of charge, to any person
  obtaining a copy of this software and associated documentation
  files (the "Software"), to deal in the Software without
  restriction, including without limitation the rights to use, copy,
  modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the
  Software is furnished to do so, subject to the following
  conditions: The above copyright notice and this permission notice
  shall be included in all copies or substantial portions of the
  Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
  ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
  WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE
  AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
  HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
  WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
  FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
  OTHER DEALINGS IN THE SOFTWARE.
- Wrapper: `@ricky0123/vad-web` — ISC Licence.
  Permission to use, copy, modify, and/or distribute this software
  for any purpose with or without fee is hereby granted, provided
  that the above copyright notice and this permission notice appear
  in all copies. THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR
  DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING
  ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT
  SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR
  CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
  LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT,
  NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN
  CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
- Note: an older README badge text describing Silero VAD as
  "CC BY-NC" is stale and wrong. The actual licence of the model
  weights is MIT. The pinned v5 model file's licence must be
  re-verified at install time.

## WaveSurfer.js — live waveform and replay

- BSD 3-Clause Licence. Copyright (c) katspaugh and contributors.
  Redistribution and use in source and binary forms, with or without
  modification, are permitted provided that the following conditions
  are met: (1) Redistributions of source code must retain the above
  copyright notice, this list of conditions and the following
  disclaimer. (2) Redistributions in binary form must reproduce the
  above copyright notice, this list of conditions and the following
  disclaimer in the documentation and/or other materials provided
  with the distribution. (3) Neither the name of the copyright
  holder nor the names of its contributors may be used to endorse
  or promote products derived from this software without specific
  prior written permission. THIS SOFTWARE IS PROVIDED BY THE
  COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR
  IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
  WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
  ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
  CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
  SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
  LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF
  USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED
  AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT
  LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN
  ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
  POSSIBILITY OF SUCH DAMAGE.

## onnxruntime-web — ONNX runtime (shared by Tilawa and vad-web)

- MIT Licence. Copyright (c) Microsoft Corporation.
  Permission is hereby granted, free of charge, to any person
  obtaining a copy of this software and associated documentation
  files (the "Software"), to deal in the Software without
  restriction, including without limitation the rights to use, copy,
  modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the
  Software is furnished to do so, subject to the following
  conditions: The above copyright notice and this permission notice
  shall be included in all copies or substantial portions of the
  Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
  ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
  WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE
  AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
  HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
  WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
  FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
  OTHER DEALINGS IN THE SOFTWARE.

## Tilawa v6 (website, 2026-12-26)

`@tilawa/core` 3.0.0, streaming model `tilawa-v6-lite-int8@2` and
verifier `tilawa-v6-verifier-int8@2`: MIT Licence, Copyright (c) Tilawa.
Reference `ref-v6-45.json`: Tanzil Uthmani Quran text CC BY 3.0
(Tanzil Project, https://tanzil.net), phonemization MIT.
ONNX Runtime: MIT Licence, Copyright (c) Microsoft Corporation.
