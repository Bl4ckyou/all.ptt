<p align="center">
  <img src="assets/logo.png" alt="all.ptt — Local AI, in your language." width="820" />
</p>

# all.ptt

**Local AI, in your language.**

all.ptt is a local-first web frontend for running AI models on your own machine.
It connects to the backends you already use, discovers your local GGUF models,
and exposes their real settings through a translated, approachable interface.

The name is literal: **all** for the many backends it can drive, **ptt** because
it is just a name. Everything stays on your computer: no account, no telemetry,
no remote prompt storage.

![all.ptt interface](assets/screenshot.png)

## Why another frontend?

Most local AI frontends are powerful but assume you already know which flag to
pass to which backend. all.ptt is built around two ideas:

- **Translation is a first-class feature.** Every user-facing string lives in the
  i18n catalogs, and the i18n check refuses incomplete translations.
- **Settings are semantic.** You choose "GPU layers", "context size" or "flash
  attention"; all.ptt maps that to the right flag for the selected backend and
  hides what the installed binary does not support.

Customization stays open: backends, asset patterns, flags and translations are
data-driven and editable.

## Features

- **Local-first web UI**: runs on `127.0.0.1`, served by a small Node server.
- **Pluggable backends** through the OpenAI-compatible API: llama.cpp,
  ik_llama.cpp, Ollama, vLLM, or any other compatible server.
- **Prebuilt binary installer**: detects OS, architecture, CPU (AVX2/AVX512) and
  GPU (NVIDIA/AMD/Intel/Apple), downloads the matching release asset, and prunes
  old versions on update.
- **Progress controls**: install and update jobs show a top progress bar with
  pause, resume and cancel.
- **Backend lifecycle from the UI**: launch a model with an installed backend on
  a free port and stop it again, with a live console window showing the exact
  command, stdout/stderr and launch errors.
- **Model discovery**: scans the Hugging Face cache and extra folders for GGUF
  files, with search, sorting, favourites and "open folder".
- **Metadata-aware classification**: detects mmproj, MTP, assistant, DFlash,
  DSpark, Eagle3, LiliCorr and DFlash2 files from GGUF metadata, not only names.
- **Per-model settings**: a small curated core plus every option discovered from
  the backend's `--help`, split into **Essentials** and **Binary options** tabs.
  Search is available from the start and matches flags, English text and the
  current language; technical flag names stay untranslated while descriptions
  can be translated by PLaMo. Technical fragments stay visibly marked as code
  and URLs are clickable. Enum values documented in the help are inferred and
  offered as selects. Options can be pinned, an explicit **Jinja chat
  template** toggle is included, capability variants survive renamed flags, and
  unsupported mappings are reported as diagnostics. A live RAM/VRAM estimate is
  computed from GGUF metadata.
- **Speculative decoding**: draft models, automatic speculative type selection,
  file-less n-gram/suffix stages, and combinations such as MTP + n-gram.
- **Projects and conversations** stored as plain files, with a `notes.md` context
  file injected as a system message.
- **Five UI languages**: English, French, Spanish, German and Japanese, selected
  from the browser and remembered per user.
- **Self-update** for git checkouts and standalone binaries, with checksum
  verification, an automatic restart and a one-click update from the UI.

## Quick start

Requirements: Node.js 22 or newer, npm, and optionally one AI backend. The
project is tested on Node 26 LTS (see `.nvmrc`).

```bash
npm install
npm start
```

The first run builds the web UI and the server bundle, then serves all.ptt at
<http://127.0.0.1:4750>. Keep the terminal open.

Prebuilt standalone executables are available in
[Releases](https://github.com/Bl4ckyou/all.ptt/releases); see
[Releases and prebuilt binaries](#releases-and-prebuilt-binaries).

For development with hot reload:

```bash
npm run dev
# API on :4750, UI on :5173
```

## Backends

all.ptt never compiles a backend. It can download prebuilt binaries published by
the upstream projects, or connect to a server you already run.

- llama.cpp release binaries
- ik_llama.cpp prebuilt binaries from Thireus
- Ollama
- vLLM
- any server exposing `/v1/models` and `/v1/chat/completions`

### Configure a backend

Create `config.json` (see `config.example.json`):

```json
{
  "host": "127.0.0.1",
  "port": 4750,
  "providers": [
    { "id": "llama-cpp", "kind": "llama-cpp", "baseUrl": "http://127.0.0.1:8080/v1" },
    { "id": "ollama", "kind": "ollama", "baseUrl": "http://127.0.0.1:11434/v1" },
    { "id": "vllm", "kind": "openai-compatible", "baseUrl": "http://127.0.0.1:8000/v1" }
  ],
  "modelDirs": ["/path/to/more/models"]
}
```

Environment overrides: `PTT_HOST`, `PTT_PORT`, `PTT_CONFIG`,
`PTT_BACKEND_ROOT`, `PTT_MODEL_DIRS` (path-delimiter separated),
`PTT_TRANSLATION_PROVIDER`, `PTT_TRANSLATION_MODEL`.

### Optional: translate backend help dynamically

Backend settings that come from `--help` (no curated i18n key) can be
translated on demand. In **Manage → Advanced → Raw binary options**:

- **Download PLaMo 3** fetches the official GGUF (Q4_K_M, ~0.57 GB, 53
  languages including Simplified and Traditional Chinese). It is stored in the
  standard Hugging Face cache (`models--pfnet--…/blobs`, `snapshots`, `refs`),
  so other projects can reuse it and it is found automatically next time.
- Or point to any local GGUF translation model.
- Translations are cached per language under `.ptt/translations/`; only new
  options are translated after an update. Caches from older versions are
  migrated: entries are keyed by source text and remain usable instead of being
  discarded on a version bump.

You can also configure a provider/model explicitly:

```json
{
  "translation": {
    "providerId": "llama-cpp",
    "model": "plamo-3-translate-0.8b-Q4_K_M"
  }
}
```

`PLaMo 3 Translate 0.8B` ships official GGUF files and runs natively on
llama.cpp (about 0.57 GB at Q4_K_M, 53 languages including Simplified and
Traditional Chinese). NLLB and T5 are encoder-decoder models and are **not**
usable through `llama-server`; they are intentionally not supported. When
translation is disabled or fails, descriptions fall back to English.

### Add a custom backend

From **Manage → Add backend** you can register:

- **A local binary**: point to an executable already on disk. It is treated as a
  pre-installed backend, launched with `-m {model} --host {host} --port {port}`
  unless you provide a custom model argument, base arguments or health path.
- **A GitHub release**: enter `owner/repository`, load its releases, pick the
  asset for your machine and the binary name. The backend is stored under
  `.ptt/backends.json` and future updates reuse the normal install/update flow.

Custom backends are stored outside the repository in `.ptt/backends.json`, so
they survive updates of PTT itself.

### Native backend introspection

Once a backend is installed, PTT reads its real `--help` and turns every
discovered option into a setting: booleans, numbers, strings and enums, with
the help description used as the label text. Curated settings keep priority;
generated ones are placed under **Advanced** so they stay available without
cluttering the main form. Nothing is emitted unless the user sets a value.

Quantization names are also read from the backend's sibling `llama-quantize`
(when present), so forks and future releases are covered without editing code.
This applies to built-in, local and GitHub-added backends alike.

### Install binaries from the UI

Open **Manage**, choose a backend variant and click **Install** or **Update**.
The top bar shows the backend name, asset, bytes and percentage, with pause,
resume and cancel. On update, old tags and unused variants are removed so disk
usage stays roughly constant.

The same actions are available from the CLI:

```bash
npm run backend:info
npm run backend:list
npm run backend:install
npm run backend:update
npm run backend:install -- llama-cpp --variant cuda
npm run backend:install -- llama-cpp --dry-run
```

Default policy:

- CPU-only x86 (AVX2/AVX512) uses **ik_llama.cpp** by default.
- Everything else uses **llama.cpp**.
- CUDA is opt-in with `--variant cuda` on either backend.
- ik_llama.cpp is declared for x86 CPU and NVIDIA only.

Sources and asset matching are defined in `backends.json`. Patterns are matched
against GitHub release asset names, with placeholders `{cpu}`, `{cuda}`, `{os}`
and `{arch}`.

## Models and settings

all.ptt scans the Hugging Face cache (`~/.cache/huggingface/hub` by default) and
any folders listed in `modelDirs`. Files are classified from GGUF metadata
(`general.architecture`, `general.type`, `general.tags`) and matched to the
selected model by base architecture and context length. An E2B model therefore
offers E2B MTP files, not a 26B one. Diffusion and other non-text GGUF files are
ignored because they carry no tokenizer. Each card shows the full file name and
the quantization read from metadata or the file name.

Settings are discovered from the installed binary's `--help`, so renamed flags
or new versions are handled automatically. The panel exposes:

- context size, batch size, parallel slots and micro-batch size
- CPU threads, CPU range, CPU affinity, NUMA and process priority
- GPU layers, flash attention, tensor split, main GPU, split mode, KV offload
- KV cache types for K and V (`f32`, `f16`, `bf16`, `f8_e4m3`, `q8_0`, `q4_*`,
  `iq4_nl`, `q5_*`)
- repacking, MTP merge, sampling parameters
- draft model, draft GPU layers, draft context and draft cache types
- mmproj path, projector offload, image token limits
- speculative types such as n-gram, suffix and MTP, with file-less stages that
  can be combined with a draft or MTP stage

A live memory estimate (RAM/VRAM) is computed from the GGUF metadata, the
context size, the number of GPU layers and the KV cache types. It covers model
weights and the KV cache, not runtime compute buffers.

Settings are saved per model in `.ptt/model-configs.json` and applied when the
model is launched.

## Projects and conversations

Projects are plain folders, not a database:

```text
.ptt/projects/<id>/
  project.json                  name and timestamps
  notes.md                      project context, sent as a system message
  conversations/<id>.json       conversation title and timestamps
  conversations/<id>.jsonl      messages, append-only
```

`notes.md` is human-editable and read by all.ptt before each message.
Conversation titles are derived from the first user message. Everything stays
local and gitignored.

## Interface

- Flower identity and a pale-pink glass theme with depth.
- **Righteous** for the logo and headings, **Lobster Two** for accents.
- Decorative leaves scattered around the interface.
- Automatic browser-language detection with a manual language selector.
- The chat header always shows the selected model and backend.

## Docker

```bash
docker build -t all-ptt .
docker run --rm -p 4750:4750 -v "$PWD/config.json:/app/config.json" all-ptt
```

Backends running on the host are reachable at
`http://host.docker.internal:<port>/v1` (Linux may need `--add-host`).

## Install

### One-line installer (recommended)

Linux and macOS:

```bash
curl -fsSL https://github.com/Bl4ckyou/all.ptt/releases/latest/download/install.sh | sh
```

Windows (PowerShell):

```powershell
irm https://github.com/Bl4ckyou/all.ptt/releases/latest/download/install.ps1 | iex
```

The installer detects the platform, downloads the latest release, verifies its
SHA-256 checksum, installs in user space (no administrator), adds a Start Menu shortcut,
a desktop entry, or a macOS launcher, and prints how to launch it. Set `PTT_VERSION=v0.1.4` to pin
a specific release. It does not need Node, npm or a
repository. To remove it:

```bash
curl -fsSL https://github.com/Bl4ckyou/all.ptt/releases/latest/download/install.sh | sh -s -- --uninstall
```

```powershell
$install = [scriptblock]::Create((irm https://github.com/Bl4ckyou/all.ptt/releases/latest/download/install.ps1))
& $install -Uninstall
```

### Manual download

| Platform | Asset |
| --- | --- |
| Linux x64 | `ptt-<version>-linux-x64` |
| Linux arm64 | `ptt-<version>-linux-arm64` |
| macOS Intel | `ptt-<version>-darwin-x64` |
| macOS Apple Silicon | `ptt-<version>-darwin-arm64` |
| Windows x64 | `ptt-<version>-windows-x64.exe` |

```bash
sha256sum ptt-0.1.4-linux-x64   # compare with SHA256SUMS
chmod +x ptt-0.1.4-linux-x64
./ptt-0.1.4-linux-x64
```

Then open <http://127.0.0.1:4750>. Use `--open` to open the browser
automatically, and `--version` to check what you are running. The executable
creates `.backends/` and `.ptt/` next to its working directory, so start it from
a dedicated folder or set `PTT_BACKEND_ROOT` (the installer does this for you).

## Updates

Standalone binaries update themselves from GitHub releases:

```bash
ptt --check-update
ptt --update
```

The **Manage** page also shows a banner when a new version is available, with a
single **Update all.ptt** button that downloads, verifies, replaces the binary
and restarts the server automatically. A git checkout keeps the existing
**Update project** button instead.

Downloads are verified against the release `SHA256SUMS`. When the release is
signed, `SHA256SUMS.asc` is published as well, so the checksums can be verified
with `gpg --verify SHA256SUMS.asc SHA256SUMS`. The updater refuses a download
whose checksum does not match.

## Code signing

The executables are currently **unsigned**: trusted signing requires a
certificate owned by the project, so it cannot be fabricated locally.

- **Windows**: SmartScreen may warn on first launch. A trusted Authenticode
  signature requires an OV/EV certificate, Azure Trusted Signing, or a free
  open-source account such as SignPath. The release workflow supports a PFX
  through `WINDOWS_CERTIFICATE` and `WINDOWS_CERTIFICATE_PASSWORD`. The Windows
  executable already carries an icon, version resource and publisher metadata.
- **macOS**: Gatekeeper blocks quarantined binaries from browsers unless they
  are signed with a Developer ID and notarized by Apple (paid Developer Program).
  The shell installer downloads with `curl`, which avoids the quarantine flag,
  so the recommended install path works without notarization. The workflow
  supports `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`,
  `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_TEAM_ID` and
  `APPLE_APP_PASSWORD` for signing and notarization.
- **Linux**: there is no OS-wide signing authority. Releases publish SHA-256
  checksums and optionally a GPG signature (`GPG_PRIVATE_KEY`, `GPG_KEY_ID`).

Antivirus false positives on unsigned, freshly built executables are common.
Verify the checksum, then report the file to your antivirus vendor and to
Microsoft at <https://www.microsoft.com/en-us/wdsi/filesubmission>. Signing,
stable release channels and reputation over time are the durable fixes.

## Code signing policy

Windows code signing is planned through the free
[SignPath Foundation](https://signpath.org/) open-source program. Once the
project is accepted, releases will state: *Free code signing provided by
SignPath.io, certificate by SignPath Foundation.*

- Author, reviewer and approver: [Bl4ckyou](https://github.com/Bl4ckyou).
- Privacy: all.ptt does not transfer information to other networked systems
  unless the user explicitly requests it. Model files, prompts and settings stay
  local.
- Uninstall: run the installer with `--uninstall` (or `-Uninstall` on Windows),
  or delete the folder created by the installer.
- Release artifacts carry a product name and version resource, as required by
  the SignPath artifact configuration.

Until acceptance, binaries are unsigned. See [SECURITY.md](SECURITY.md) for
checksums, verification commands and false-positive reporting.

## Build a standalone binary

Bun is the only build requirement; no cross-compilation toolchain is needed.

```bash
npm run build:binary    # current platform
npm run build:binaries  # every target
```

Output goes to `dist/binaries/` with a `SHA256SUMS` file. Windows metadata and
the icon are embedded when the build runs on Windows. The release workflow runs
the full test suite on Linux, macOS and Windows, then checks that the tag
matches `package.json`, builds each target on its native OS, signs it when the
corresponding secrets exist, and publishes the GitHub release:

```bash
git tag v0.1.4
git push origin master --tags
```

## Platform support

Unit tests, architecture checks and the binary smoke test run on Linux, macOS
and Windows in CI. Backend discovery and launching are handled by generic,
data-driven code; a platform without a matching prebuilt backend still works
with a local binary or an external OpenAI-compatible server.

## Configuration reference

| Key | Meaning |
| --- | --- |
| `host` / `port` | Address served by the web UI (default `127.0.0.1:4750`) |
| `providers` | Static OpenAI-compatible providers |
| `backendRoot` | Folder containing `.backends/` (default: current folder) |
| `modelDirs` | Extra folders searched for GGUF files |
| `translation` | Optional `{ providerId, model }` used to translate dynamic backend help |

Runtime data lives under `.backends/` (downloaded binaries) and `.ptt/`
(per-model settings and projects). Both are gitignored.

## Architecture

```text
packages/core        domain types, memory estimate, provider contract
packages/providers   OpenAI-compatible client and provider factories
packages/i18n        locale list, detection, Fluent translator
packages/backends    binary install/update, GGUF parsing, settings, launcher
apps/server          HTTP API, jobs, projects, routing, static assets
apps/web             Vite + TypeScript UI (icons, flower, views)
scripts              asset generation, i18n gate, bundling
```

The production server is a single bundled file and needs no `node_modules` at
runtime. The web UI is embedded in it, so a production install is one process.

## Development

```bash
npm run dev          # API + web with hot reload
npm run check        # typecheck + i18n parity + tests
npm test             # unit tests
npm run check:i18n   # translation gate
npm run audit:hardcoded # view hardcoded backend flags, names and repositories
npm run build        # web + server bundle
```

### Add a backend

Add an entry to `backends.json`:

- source repository and asset selection rules
- binary names to discover inside the archive
- a launch template (`baseArgs`) with `{model}`, `{host}`, `{port}`,
  `{alias}`, `{parallel}` and `{context}` placeholders, plus optional `env`
- a launch strategy: `process` (default) or `managed` with `stopArgs` and
  `readyTimeoutMs` for controllers such as Strata that daemonize their engine
- `modelKind`: `gguf` (default) or `directory` for engines such as vLLM that
  consume a Hugging Face folder instead of a single GGUF
- semantic setting mappings
- suggested speculative types per draft category

The setting schema stays generic across engines:

- `type`: `number`, `boolean`, `string`, `enum`, `path`, `list`
- `style`: `separate` (`--flag value`), `equals` (`--flag=value`) or
  `colon` (`--flag:value`)
- `env`: emit an environment variable instead of (or in addition to) a flag
- `list`: comma-separated values emitted as repeated flags
- `variants`: ordered `{ detect, flag, offFlag, env, style }` blocks so a
  renamed capability keeps working
- `compose`/`stage`/`key`: composed arguments such as
  `--spec-type mtp:n_max=4`
- `fileKind`: `model`, `mmproj`, `mtp`, or `file` for the generic picker

Adding a backend therefore means adding data, not code. If a new engine needs
a shape the schema cannot express, add a **generic** shape with tests and a
synthetic backend; do not branch on a backend name. Temporary heuristics are
marked `// FALLBACK:` and listed by `npm run audit:hardcoded`.

The UI and installer pick it up automatically. No code change is required.

### Add a language

1. Copy `packages/i18n/locales/en.ftl` to `<locale>.ftl` and translate.
2. Add the locale code to `SUPPORTED_LOCALES` in `packages/i18n/src/locales.ts`.
3. Run `npm run check:i18n`.

The UI selects the language from the browser; users can always switch manually.
The same check runs in `npm test`: it rejects missing or unknown keys, unknown
`t()` keys, and raw user-facing literals in the web sources (including English
copy returned by shared libraries).

## Current limits

- No MCP tool connections yet.
- No canvas or rich document editor.
- No reasoning/thinking blocks yet.
- No built-in model training or fine-tuning (all.ptt is a frontend, not a
  training library).
- Self-update covers git checkouts with a clean working tree and standalone
  binaries from GitHub releases. Binary updates verify `SHA256SUMS` before
  replacing the executable.

## License

all.ptt is licensed under the **GNU General Public License v3.0 only**
(`GPL-3.0-only`). This is a strong copyleft license: if you distribute a modified
version, the source must stay open under the same terms. See [LICENSE](LICENSE).

Bundled fonts:

- Righteous — SIL Open Font License 1.1
- Lobster Two — SIL Open Font License 1.1

License files are in `apps/web/public/fonts/`.

## Contributing

Contributions are welcome: new backends, better asset patterns, translations,
UI polish, or bug reports. Keep the existing principles in mind:

- one file per responsibility;
- short comments, in English;
- no hardcoded backend names, binaries, repositories, model files or flags:
  they belong in `backends.json`; structural tooling flags (e.g. `--help`) go
  in `scripts/hardcoded-policy.json`. The architecture check fails otherwise;
- every new user-facing string translated in every supported locale;
- comments explain **why**, not what the next line already says. Long blocks
  (>10 lines or >140 columns) and `TODO`/`FIXME`/`HACK` markers are reported as
  warnings by the architecture check. Comments are also scanned by
  `npm run audit:hardcoded` when they mention backend names, flags, binaries or
  repositories, because a stale comment is a bias for the next reader.
