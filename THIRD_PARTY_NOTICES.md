# Third-Party Notices

MOS is released under the MIT License (see `LICENSE`) for its own source code
and documentation. This file lists third-party software, model files, and
assets that are bundled with, used by, or optionally installed for MOS, and
explains which materials are deliberately excluded from the public repository.
Third-party materials are **not** covered by the MOS MIT license.

Last reviewed: 2026-12-15. This is a practical compliance summary, not legal
advice. Re-check the upstream license and model card before updating a
component or making a commercial release.

## 1. First-party code (MIT)

The following are original MOS code and are covered by `LICENSE`:

- `src/` (console, MediaPipe tracking, Live2D integration, particle library,
  services), `index.html`, `styles.css`, `server.mjs`
- `bridge/` (local WebSocket bridge; Windows mouse/keyboard helper)
- `scripts/` (desktop shell launcher and helper scripts)
- `test/` (test harness code)
- `start-global.bat`
- `assets/icon.png`, `assets/icon.ico` (created for MOS; maintainers should
  confirm ownership before publishing)
- The particle library (`src/particles.js`, `src/particles.css` when present):
  original WebGL/Canvas code with no third-party runtime dependency.

Third-party files under `vendor/`, `models/`, and all Live2D materials are
outside this list.

## 2. Bundled or distributed third-party components

### 2.1 MediaPipe Tasks Vision (`vendor/tasks-vision/`) — Apache-2.0

- Upstream: `@mediapipe/tasks-vision`, Google AI Edge / MediaPipe
  (<https://github.com/google-ai-edge/mediapipe>).
- Vendored files: `vision_bundle.mjs`, `vision.d.ts`, `README.md`,
  `wasm/vision_wasm_internal.js`, `wasm/vision_wasm_internal.wasm`,
  `wasm/vision_wasm_module_internal.js`, `wasm/vision_wasm_module_internal.wasm`,
  `LICENSE`, `NOTICE`.
- License: Apache License 2.0. The repository keeps the upstream `LICENSE`
  and `NOTICE` files; both must stay with any redistribution. `NOTICE`
  contains third-party notices and the MediaPipe Tasks Privacy Notice (see
  Section 5).
- The exact package version is not recorded in the vendored files. Record or
  pin the version when updating the vendor directory.

### 2.2 MediaPipe model files (`models/`) — Apache-2.0

The model files are unmodified Google MediaPipe task bundles. The MediaPipe
model cards for the bundled networks state that they are licensed under the
Apache License, Version 2.0. A copy of the Apache-2.0 text is provided at
`vendor/tasks-vision/LICENSE`.

| File | SHA-256 | Upstream download | Contents |
| --- | --- | --- | --- |
| `models/face_landmarker.task` | `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff` | <https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task> | `face_detector.tflite` (BlazeFace short range), `face_landmarks_detector.tflite` (Face Mesh V2), `face_blendshapes.tflite` (Blendshape V2), `geometry_pipeline_metadata_landmarks.binarypb` |
| `models/gesture_recognizer.task` | `97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482` | <https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task> | `hand_landmarker.task` (hand detector + hand landmarks detector), `hand_gesture_recognizer.task` (gesture embedder + canned gesture classifier) |

Model card / documentation references (Google):

- Face Landmarker: <https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker>
  - "MediaPipe BlazeFace Model Card (Short Range)"
  - "Model Card MediaPipe Face Mesh V2"
  - "Model Card Blendshape V2"
- Gesture Recognizer: <https://developers.google.com/edge/mediapipe/solutions/vision/gesture_recognizer>
  - "MediaPipe Hand Gesture Recognizer" model card
    (`model_card_hand_gesture_classification_with_faireness_2022.pdf`)
  - MediaPipe Hand Landmarker documentation/model card

Caveats:

- The checksums above match the upstream artifact hashes published for the
  pinned `/1/` versions (as recorded by the `litert-community` mirrors of the
  Google artifacts). Re-verify the current model card and hash when updating a
  model file.
- The model cards describe intended uses and out-of-scope uses. In particular,
  surveillance and identity recognition are out of scope. MOS uses the models
  only for local hand/face tracking and gesture control; do not repurpose them
  for identification or surveillance.
- Do not remove the Apache-2.0 license text or the MediaPipe `NOTICE` when
  redistributing these files.

### 2.3 Kalidokit 1.1.5 (`vendor/kalidokit.js`) — MIT

- Upstream: <https://github.com/yeemachine/kalidokit>
- Copyright (c) 2021 yeemachine.
- `vendor/kalidokit.js` is a local esbuild bundle of the `kalidokit` npm
  package (exports `Kalidokit` with `Face`, `Hand`, `Pose`, `Utils`, `Vector`).
  MOS uses `Kalidokit.Face` for Live2D head-pose solving.
- The bundle itself has no copyright header; the required MIT notice is
  supplied by this file and by `vendor/kalidokit.LICENSE` (copied from the
  upstream package).

### 2.4 npm dependencies (not vendored; installed by `npm install`)

These are declared in `package.json` / `package-lock.json` and are installed
from npm rather than committed to the repository. Their license texts are
available in the installed packages and upstream repositories.

| Package | Version | License | Role |
| --- | --- | --- | --- |
| `pixi.js` | 6.5.10 | MIT; Copyright (c) 2013-2017 Mathew Groves, Chad Engler | devDependency; bundled into locally built Live2D bundles (`vendor/live2d4.js`, `vendor/live2d2.js`) |
| `pixi-live2d-display` | 0.4.0 | MIT; Copyright (c) 2020 Guan | devDependency; Live2D rendering. Its `cubism4` build additionally contains Live2D Cubism Components, which are **not** MIT; see Section 3 |
| `ws` | 8.23.2 | MIT; Copyright (c) 2011 Einar Otto Stangvik; 2013 Arnout Kazemier and contributors; 2016 Luigi Pinca and contributors | runtime dependency of `bridge/server.mjs` |
| `qrcode` | 1.5.4 | MIT; Copyright (c) 2012 Ryan Day | runtime dependency; QR code for LAN phone-camera pairing (`server.mjs`, `src/remote-camera.js`) |
| `selfsigned` | 5.5.0 | MIT; Copyright (c) 2013 José F. Romaniello | runtime dependency; local self-signed HTTPS certificate for the LAN phone camera page |
| `puppeteer-core` | 24.x | Apache-2.0; Copyright 2017 Google Inc. | devDependency for browser tests; no browser is bundled (tests use a locally installed Chrome/Edge) |
| `esbuild` | 0.28.2 | MIT; Copyright (c) 2020 Evan Wallace | devDependency; local Live2D bundle build only |

`puppeteer-core` is Apache-2.0; a copy of the Apache-2.0 text is at
`vendor/tasks-vision/LICENSE`, and the upstream license is at
<https://github.com/puppeteer/puppeteer/blob/main/LICENSE>. Chrome, Edge,
Node.js, and Python are installed by the user and are not distributed with
MOS.

### 2.5 Optional desktop shell (not vendored)

- **pywebview** — BSD-3-Clause, Copyright (c) 2014-2017 Roman Sirokov.
  Installed separately with `python -m pip install pywebview`; not included
  in this repository. See `npm run setup:desktop`.
- **Pillow** — HPND (Historical Permission Notice and Disclaimer); Copyright
  (c) 1995-2011 by Secret Labs AB and contributors. Optional local Python
  dependency used only by `scripts/pointer_overlay.py` to draw the system-wide
  pointer ring overlay; installed with `npm run setup:desktop` (pywebview +
  pillow), not included in this repository. If Pillow is absent, the overlay is
  unavailable and in-app pointing still works.
- **Microsoft Edge WebView2 Runtime** — a Windows system component provided by
  Microsoft. It is not bundled with MOS and is subject to Microsoft's own
  terms. No Microsoft code is stored in this repository.
- The desktop shell uses Python, pywebview, and WebView2 to open the local
  server in a frameless window. The BSD-3-Clause text for pywebview is in
  Section 6.

### 2.6 Original LAN / overlay code

The following are original MOS code under the project MIT license (no
third-party runtime is vendored):

- `remote/` (phone pairing page, WebRTC offerer, camera preview, front/back
  camera switching, Wake Lock) and `src/remote-camera.js` (PC pairing / WebRTC
  answerer / reconnect state).
- `scripts/pointer_overlay.py` (Win32 layered, click-through pointer-ring
  overlay; uses Pillow, listed above).
- `server.mjs` LAN pairing routes (`/remote-pair`, `/remote-info`,
  `/remote-qr`, `/remote-ws`, HTTPS 4174) and its self-signed certificate
  generation (via `selfsigned`; generated files go to `.certs/`, which is
  gitignored and never distributed).

Privacy: the phone camera uses WebRTC peer-to-peer on the local network (no
cloud, STUN, or TURN); the pairing page is served over local self-signed HTTPS;
signaling relays SDP/ICE only; video is not recorded or persisted by MOS. The
pairing URL and QR encode a one-time token and a LAN address; treat them as
short-lived local secrets and do not publish screenshots of live pairing
details. Camera frames and microphone audio are processed locally; MediaPipe
telemetry caveats are covered in Section 5.

## 3. Live2D materials — NOT included in this repository, NOT MIT

MOS ships Live2D **integration code** only (for example `src/live2d.js` and
the Live2D tests). The public repository does **not** include the Live2D
Cubism Core, Live2D framework bundles, Live2D sample models, or any
user-supplied model files. All of these are ignored and must be supplied
locally; see `docs/LIVE2D_SETUP.md`.

### 3.1 Live2D Cubism Core (`vendor/live2d/live2dcubismcore.min.js`)

- Proprietary to Live2D Inc.; distributed under the **Live2D Proprietary
  Software License Agreement**
  (<https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html>).
- The file's own header identifies it as "Redistributable Code" under that
  agreement. Redistribution is permitted only under the agreement's
  conditions (including use inside a derivative work with major functions
  that use the Core, redistribution as-is, equivalent protections for
  recipients, and no relicensing under a non-Live2D license).
- Publication may require a separate Live2D Publication License Agreement.
  Live2D's "Expandable Application" rules apply to applications that use and
  generate an indefinite number of models by adding or combining files
  (for example avatar and streaming applications). MOS can load arbitrary
  user-supplied models, so maintainers should review whether MOS is treated as
  an Expandable Application; Live2D states that Expandable Applications need
  review and a special Publication License even for individuals and
  small-scale enterprises.
- **Decision:** excluded from the repository and from Git. Not covered by
  MIT. Obtain it from Live2D's official Cubism SDK for Web distribution and
  keep it local.

### 3.2 Live2D Cubism 2.1 runtime (`vendor/live2d/live2d.min.js`)

- Legacy Cubism 2.1 runtime. Live2D stopped distributing it from the official
  site on 2019-09-04; its redistribution terms are not included in this
  repository and may differ from the current agreements.
- **Decision:** excluded from the repository and from Git. Only the moc3 path
  is required for normal use; the moc2 path needs this legacy runtime and the
  user is responsible for obtaining it from an authorized source.

### 3.3 Locally built Live2D bundles (`vendor/live2d4.js`, `vendor/live2d2.js`)

- Both files are local esbuild builds that expose `{ PIXI, Live2DModel }` and
  are loaded by `src/live2d.js` after the corresponding Core script.
- `vendor/live2d4.js` contains `pixi.js` (MIT), `pixi-live2d-display`
  (MIT, Cubism 4 entry), **and** the Live2D Cubism Web Framework (a Live2D
  Cubism Component under the **Live2D Open Software License Agreement**,
  <https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html>).
  It references the global `Live2DCubismCore` and does **not** embed the
  Cubism Core binary. The generated bundle preserves only pixi.js license
  comments; Live2D's notices are not preserved.
- `vendor/live2d2.js` contains `pixi.js` and `pixi-live2d-display` (MIT) plus
  the Cubism 2.1 patches from pixi-live2d-display; it references the global
  `Live2D` runtime and does **not** embed the Cubism Core or the Cubism Web
  Framework. It depends on the legacy `live2d.min.js`.
- **Decision:** both generated bundles are excluded from the repository and
  from Git. Rebuild them locally from the npm packages if you need Live2D
  (see `docs/LIVE2D_SETUP.md`). Do not treat them as MIT-licensed; do not
  redistribute the generated bundles without confirming Live2D's terms and
  restoring the required notices.

### 3.4 Live2D sample models (Haru, Shizuku)

- Haru and Shizuku are Live2D Original Characters / sample data supplied by
  Live2D Inc. Their use is governed by the **Live2D Free Material License
  Agreement**
  (<https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html>)
  and the **Terms of Use for Live2D Cubism Sample Data**
  (<https://www.live2d.com/en/learn/sample/model-terms/>).
- Redistribution of sample data is restricted: the Free Material License
  Agreement provides a limited right to use, alter, and distribute the
  character subject to its terms, while its "No Redistribution" clause
  prohibits redistributing the Material except as expressly permitted. The
  terms also require a copyright notice when the sample data is used in a
  work, and Shizuku has individual conditions (use the character directly
  without changing its name or settings; sound data has additional
  restrictions).
- **Decision:** excluded from the repository and from Git. Download the
  samples from Live2D's official sample page
  (<https://www.live2d.com/en/learn/sample/>) if you want the demo buttons to
  work locally, and observe the applicable terms and copyright notice.

### 3.5 User models (`test/assets/live2d/user/` and similar)

- User-supplied or third-party character models (including models previously
  used for local testing) are copyrighted by their respective authors and are
  not covered by MOS's MIT license. They are not distributed here and must
  never be committed. Use "your own model folder" via the model-folder picker,
  drag-and-drop, or a local `?model=` URL.

## 4. Test media, screenshots, and removed components

- **Test videos and screenshots** (`test/assets/*.y4m`, `test/shots/`) are
  local test artifacts and are excluded from Git. They may contain private
  models, personal desktop content, or unverified media; do not publish them.
- **Test images and short clips** (`test/assets/*.jpg`, `test/assets/clip.mp4`)
  are not required for the core app. Their provenance and licenses are not
  documented in the repository (for example, `face1.jpg` and derived fixtures
  use an official portrait of a public figure; the hand images are from an
  undocumented source). Unless the maintainer documents and verifies their
  licenses, they should stay excluded from the public repository. The whole
  `test/assets/` tree is currently ignored by `.gitignore`; any curated image
  published under `docs/` should have its source recorded.
- **Removed or excluded components:** earlier working copies contained VRM /
  three.js / `@pixiv/three-vrm` support, a VRM sample model
  (`models/avatar.vrm`, (c) 2022 pixiv Inc., VRM 1.0 license), a Python
  backend (OpenSeeFace BSD-2-Clause, rtmlib Apache-2.0, DWPose/RTMW models
  Apache-2.0, plus NumPy/OpenCV/onnxruntime), and their tests. These are not
  part of the final MOS app and must not be published. If any remain in a
  working copy, exclude them from Git; if they are ever distributed, their
  own licenses and notices apply.
- `vendor/mocap-vendor.js` (three.js + three-vrm + Kalidokit) and
  `docs/opensource-mocap.md` were removed during the MOS slim-down; do not
  restore them to the public repository.

## 5. Privacy and telemetry notes

- Camera frames, microphone input, and model files are processed locally in
  the browser/WebView. MOS's application code does not upload camera frames
  or audio; the static server binds to `127.0.0.1` and serves local models and
  wasm.
- **MediaPipe telemetry:** `vendor/tasks-vision/NOTICE` includes the
  "MediaPipe Tasks Privacy Notice", which states that MediaPipe Tasks processes
  input data on device but "send[s] metrics about the performance and
  utilization of the APIs in your app to Google" and that app developers are
  responsible for obtaining informed consent where required. The maintainer
  should verify the behavior of the vendored web build. README and the UI
  footnote already qualify the claim (camera/microphone media stay local;
  MediaPipe may send usage metrics under its privacy notice); keep that wording
  aligned with this notice.
- **Local bridge:** `bridge/server.mjs` listens on `127.0.0.1:8765` and can
  inject system mouse/keyboard input through a local PowerShell helper. It is
  intended for local use only; do not expose it to a network or run untrusted
  pages that can reach it. The bridge checks the WebSocket `Origin` header.
- **Desktop shell / profiles:** the WebView2 profile (`.desktop-profile/`)
  and Chrome test profile (`.chrome-mocap-profile/`) may contain cookies,
  history, local storage, and cached data. They are ignored by Git and should
  be deleted before archiving or sharing a working copy.
- **Logs** (`*.log`) and `out/` are local run artifacts and may contain local
  absolute paths, stack traces, or URLs. They are ignored and should not be
  published.

## 6. License texts

### MIT License

The following copyright notices apply to the MIT-licensed components listed
in Sections 2.3 and 2.4:

- Kalidokit: Copyright (c) 2021 yeemachine
- pixi.js: Copyright (c) 2013-2017 Mathew Groves, Chad Engler
- pixi-live2d-display: Copyright (c) 2020 Guan
- ws: Copyright (c) 2011 Einar Otto Stangvik; Copyright (c) 2013 Arnout
  Kazemier and contributors; Copyright (c) 2016 Luigi Pinca and contributors
- esbuild: Copyright (c) 2020 Evan Wallace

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

### Apache License 2.0

Applies to MediaPipe Tasks Vision (`vendor/tasks-vision/`), the MediaPipe
model files (`models/*.task`), and `puppeteer-core` (devDependency). The full
Apache-2.0 text is included at `vendor/tasks-vision/LICENSE`. The MediaPipe
`NOTICE` file is at `vendor/tasks-vision/NOTICE`.

### BSD 3-Clause License (pywebview)

Applies to pywebview, which is installed separately and is not bundled:

Copyright (c) 2014-2017, Roman Sirokov
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
   this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors
   may be used to endorse or promote products derived from this software
   without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE
LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.

## 7. Live2D references

- Live2D Proprietary Software License Agreement (Cubism Core):
  <https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html>
- Live2D Open Software License Agreement (Cubism Components / Web Framework):
  <https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html>
- Live2D Free Material License Agreement (sample data):
  <https://www.live2d.com/eula/live2d-free-material-license-agreement_en.html>
- Terms of Use for Live2D Cubism Sample Data:
  <https://www.live2d.com/en/learn/sample/model-terms/>
- Cubism SDK for Web (Cubism Core download):
  <https://www.live2d.com/en/sdk/download/web/>
- SDK Release License / Publication License:
  <https://www.live2d.com/en/sdk/license/>
- Expandable Applications:
  <https://www.live2d.com/en/sdk/license/expandable/>
- Cubism Web Framework:
  <https://github.com/Live2D/CubismWebFramework>

The Live2D terms are governed by Japanese law and may change; consult Live2D
or your legal counsel if you intend to distribute a build that includes
Cubism Core, framework code, or Live2D models.
