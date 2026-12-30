# Building a Local OTLP and Structured Log Dashboard in Blood: Viability Audit and Implementation Plan

Building a "Dozzle out of the box" local OpenTelemetry (OTLP) and structured log dashboard in Blood (anomalyco/blood) merits a **conditional go**: it is technically feasible on Blood v0.0.28 (as of December 30, 2026) and targets a genuine developer usability gap, provided you enforce strict pre-alpha engineering guardrails and avoid competing solely as a generic polyglot OTLP viewer [[1]]. Outside Blood, tools such as otel-desktop-viewer and the standalone .NET Aspire Dashboard already combine OTLP traces, logs, metrics, and Model Context Protocol (MCP) servers [[2]], yet neither delivers Dozzle's instant, zero-friction live-streaming workflow across both bare local processes and instrumented OTLP services inside a single zero-runtime native binary [[3]]. Inside Blood's rapidly expanding ecosystem, no community project currently fills the interactive local OTLP-plus-log dashboard role, even though every required first-party package (`pkg/http`, `pkg/grpc`, `pkg/proto`, `pkg/bsqlite`, `pkg/mcp`, `pkg/fuzzy`, `pkg/tui`, and `pkg/verify`) already ships in the compiler repository [[1]].

The viability verdict rests on four non-negotiable constraints surfaced by auditing Blood v0.0.25 through v0.0.28. First, Blood is an eight-day-old pre-alpha language with breaking releases almost daily (ten public releases from v0.0.19 through v0.0.28 between December 22 and December 30, 2026), incomplete ownership-checker soundness, and unaudited cryptography and TLS [[1]]; restricting the dashboard to **localhost-only plaintext operation** neutralizes the unaudited-TLS blocker while keeping the product in its highest-value inner-loop domain [[11]]. Second, do not bet version 1 on `pkg/ui` (native GPU desktop) or anomalyco/blood-web, which currently face external `wgpu-cc` link restrictions and lack an HTTP host/dev server respectively [[9]]; instead, ship an embedded browser UI served over `pkg/http` with Server-Sent Events (SSE) alongside an optional zero-C `pkg/tui` terminal mode [[6]]. Third, design explicitly around two documented `pkg/bsqlite` FTS5 bugs (issues #12227 and #12228) and the absence of `RwLock` in `std.sync` [[14]]. Fourth, anchor the product on a dual wedge—unifying Dozzle-style stdin/file NDJSON tailing with OTLP trace-log correlation, and serving as the native local companion for Blood `std.Log` and AI coding agents—so upstream Anomaly compiler work complements rather than sherlocks the tool.

## Audit of the Local OTLP and Log-Viewer Landscape

Local developer observability in late 2026 splits into three disconnected camps: fast container or file log tailers that ignore distributed tracing, dedicated local OTLP viewers that introduce runtime or packaging friction, and server-class observability databases that are operationally heavy for a laptop inner loop [[16]]. Auditing ten widely discussed tools across ingestion protocols, live-streaming ergonomics, persistence, MCP support, and packaging exposes where real developer pain persists.

**No Existing Local Tool Unifies Dozzle-Style Live Log Streaming, OTLP Trace Correlation, and Zero-Runtime Native Packaging**

Legend: ✅ native / target · 🟡 partial / constrained · ❌ absent

| Tool & packaging | OTLP traces | OTLP logs | OTLP metrics | Live log tail | Local persistence | MCP server | No-Docker binary |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ***1. Live log viewers*** |  |  |  |  |  |  |  |
| **Dozzle**<br>MIT · Single binary (Docker) | ❌ None | ❌ None | ❌ None | ✅ Native | ❌ Ephemeral | ✅ Native | 🟡 Docker-only |
| **lnav**<br>Terminal CLI / TUI | ❌ None | ❌ None | ❌ None | 🟡 File-only | 🟡 Disk files | ❌ None | ✅ Native TUI |
| ***2. Local OTLP viewers*** |  |  |  |  |  |  |  |
| **.NET Aspire Dashboard**<br>.NET · CLI (npx) or Docker | ✅ Native | ✅ Native | ✅ Native | 🟡 OTLP stream | 🟡 Opt-in | ✅ Native | 🟡 CLI / Docker |
| **otel-desktop-viewer**<br>Apache-2.0 · Go + DuckDB | ✅ Native | ✅ Native | ✅ Native | 🟡 Live toggle | 🟡 Opt-in 2GB | ✅ Native | 🟡 glibc 2.39+ |
| **otel-tui**<br>Apache-2.0 · Terminal TUI | ✅ Native | ✅ Native | 🟡 No exp. hist. | 🟡 Timer TUI | ❌ 1k cap | ❌ None | ✅ Native TUI |
| **OtlpDashboard**<br>GPL-3.0 · Docker container | ✅ Native | ✅ Native | ✅ Native | 🟡 Web search | ✅ SQLite / SQL | 🟡 Opt-in | ❌ Container |
| ***3. Server-class backends*** |  |  |  |  |  |  |  |
| **Seq**<br>Proprietary · Win / Docker | ✅ Native | ✅ Native | ✅ Native | ✅ Native | ✅ Unlimited | ❌ None | ❌ Server |
| **Jaeger v2**<br>Apache-2.0 · Single binary | ✅ Native | ❌ Traces only | ❌ Traces only | ❌ None | 🟡 Opt-in 48h | 🟡 Endpoint | ✅ Native |
| **OpenObserve**<br>Rust · Single container | ✅ Native | ✅ Native | ✅ Native | 🟡 Server UI | ✅ Disk / S3 | ❌ None | 🟡 ~310MB VPS |
| **VictoriaLogs**<br>Single binary | ❌ Logs only | ✅ Native | ❌ Logs only | 🟡 Query UI | ✅ Columnar | ❌ None | ✅ Native |
| ***4. Proposed architecture*** |  |  |  |  |  |  |  |
| **Blood Dashboard (proposed)**<br>Native Blood binary | ✅ Target | ✅ Target | 🟡 Phased | ✅ Target | ✅ Embedded | ✅ Target | ✅ Zero-runtime |

Capability audit of ten local log and OpenTelemetry tools as of late 2026 compared with the proposed Blood dashboard architecture. Partial covers opt-in or constrained support (e.g., fixed small buffers, Docker-only or file-only scope, or non-default persistence).

Data sources: Dozzle, Dash0, Middleware, Logdy, .NET Aspire Docs, .NET Aspire Config, Belitsoft, otel-desktop-viewer, otel-desktop-viewer Releases, OpenSourceDrop, hermes-otel, otel-tui, OtlpDashboard, FAUN, xCloud, Virtua Cloud, VictoriaMetrics, EpsolDev.

### Where Incumbent Tools Create Real Developer Pain

**Dozzle** (15.3k GitHub stars, 382M Docker pulls, MIT) remains the gold standard for immediate local log visibility: a single zero-database binary that auto-discovers containers, streams stdout/stderr in real time, color-codes JSON lines, offers side-by-side split views, runs DuckDB WebAssembly SQL inside the browser, and adds MCP support for AI assistants [[4]]. Yet Dozzle leaves three acute gaps for modern observability workflows. It is strictly coupled to container runtimes (Docker, Swarm, Kubernetes), excluding bare local binaries and scripts [[4]]. It neither ingests OTLP nor correlates distributed traces [[16]]. And because self-hosted Dozzle stores no logs on disk, restarting a crashing container wipes post-mortem context unless you pay for Dozzle Cloud or run a separate backend [[16]].

**The .NET Aspire Dashboard** has become the most complete corporate-backed local OTLP viewer. Running standalone via the Aspire CLI (`npx -y @microsoft/aspire-cli dashboard run`) or a Docker image (`mcr.microsoft.com/aspire/dashboard:latest`), it ingests OTLP/gRPC (4317) and OTLP/HTTP (4318) across traces, logs, and metrics, automatically links `TraceId` and `SpanId`, includes a Generative AI Visualizer for LLM prompts, and exposes a native MCP server (`aspire agent mcp`) alongside an OTLP JSON HTTP API (`/api/telemetry/`) [[3]]. Its friction stems from packaging and defaults: non-.NET developers must run Docker or a Node npx wrapper, authenticate with a generated browser token on each launch unless `--allow-anonymous` is explicitly passed, and opt into `--persistence Resume` because standalone runs delete their temporary database on exit by default [[3]]. No independent RAM benchmark for the standalone Aspire Dashboard appeared in the reviewed sources, so memory comparisons against it cannot be quantified here beyond its Docker/ASP.NET Core runtime footprint [[3]].

**otel-desktop-viewer** (Apache-2.0, 1.4k stars as of September 2026, v0.10.1 released in late December 2026) is the most direct open-source competitor [[5]]. Built as a custom Go OpenTelemetry Collector embedding DuckDB and a Svelte 5 UI, it receives OTLP traces, metrics, and logs on ports 4317 and 4318, caps storage at 512 MB in memory or 2 GB in a DuckDB file with oldest-first pruning, exposes JSON-RPC 2.0 (`/rpc`) plus OpenRPC discovery, and ships an MCP server, `/llms.txt`, CLI import, and trace subtree focusing [[2]]. Three concrete limitations remain: a single-maintainer bus factor; a CGO/DuckDB build chain whose Linux release binaries require **glibc 2.39 or newer** (excluding Ubuntu 22.04 and older LTS hosts without compiling from source); and a storage-backed "Live refresh" model rather than a Dozzle-style push log tail that also ingests raw stdin or NDJSON pipes [[5]].

**otel-tui** (Apache-2.0, 1.1k stars, v0.7.5) eliminates browser overhead with a terminal UI supporting OpenTelemetry, Zipkin, Prometheus, and Datadog, complete with `@key=value` attribute filtering and log-to-trace jumps [[17]]. However, it enforces a fixed in-memory cap of **1,000 spans, 1,000 logs, and 3,000 metrics** with no disk persistence, no read API, and no MCP server, while wide 15–30 field JSON logs remain cumbersome in narrow terminal panes [[17]]. **lnav** excels at offline compressed file merging and SQLite virtual-table analytics over SSH, but offers no OTLP network ingestion, no trace waterfalls, no browser JSON drawer, and no MCP server [[19]]. Newer container-packaged entrants such as **OtlpDashboard** (GPL-3.0, SQLite/PostgreSQL/SQL Server persistence, `/mcp`, custom widget grids) confirm growing demand for persistent local OTLP-plus-MCP viewers, while still requiring container deployment under a copyleft license [[31]].

**Server-class backends** optimize for cluster scale rather than inner-loop immediacy. **Seq** offers mature structured property search and OTLP ingestion, but uses a proprietary server license (free only for a single individual user) oriented toward Windows and Docker .NET deployments [[32]]. **Jaeger v2** consolidates collector, Badger storage, and UI into one Apache-2.0 binary (a managed hosting template baselines it at 256 MB RAM), yet supports **traces only** [[33]]. **OpenObserve** (AGPL single Rust binary) recorded roughly 310 MB RAM at idle and 430 MB under load in a VPS self-hosting comparison—roughly five times leaner than a multi-container ClickHouse SigNoz stack at ~1.6 GB idle and ~2.7 GB under load—but brings AGPL licensing and server-oriented configuration [[18]]. **VictoriaLogs** achieves exceptional columnar log efficiency (a VictoriaMetrics vendor benchmark reports 120k lines/s and 14x less RAM than Loki at 40k lines/s), yet covers logs alone, pairs with separate tools and query languages for traces/metrics, and lacks an interactive Dozzle-style local debugging UI [[35]].

### Concrete Differentiation Opportunities

Trying to beat otel-desktop-viewer or Aspire Dashboard on broad APM visualization (complex service topologies, multi-series heatmaps, OIDC auth) is a weak entry strategy. Four sharper differentiators create a defensible niche:

1. **Unified Pipe-Plus-OTLP Ingestion:** Local developers routinely mix bare CLI processes, test runners, NDJSON stdout streams, and OTLP-instrumented services. Ingesting stdin pipes and local file tails alongside OTLP/HTTP (4318) and OTLP/gRPC (4317)—and automatically joining NDJSON `trace_id` fields onto OTLP span waterfalls—merges Dozzle and OpenTelemetry into one workflow.
2. **Zero-Runtime Native Binary Portability:** A single MIT-licensed native executable compiled by Blood (requiring glibc 2.27+ on Linux rather than 2.39+, zero Docker daemon, zero Node/.NET runtime, zero CGO DuckDB chain) targeting sub-50 MB idle RAM and near-instant startup [[5]].
3. **Push-First Dozzle UX with Dual Web and Terminal Modes:** Sub-50 ms SSE live log streaming with pause-on-scroll, 2–4 pane side-by-side split views (e.g., API logs beside a trace waterfall), and click-to-filter JSON facets, complemented by an opt-in zero-C `pkg/tui` mode for SSH or keyboard-first debugging [[13]].
4. **AI-Agent Telemetry Distillation and Native Blood Integration:** Token-efficient MCP tools (`tail_errors` deduplicated clusters, `diff_runs` across agent edits, `export_repro_bundle`) combined with seamless support for Blood's `std.Log` typed effect and deterministic verification loops.

## Technical Audit of Blood Packages, Ecosystem, and Sherlock Risk

Auditing Blood as of **v0.0.28 (December 30, 2026)** reveals an unusual profile: for a language released publicly just eight days earlier, the self-hosting repository is remarkably batteries-included—spanning 3.6 to 4.2 million lines of `.blood` code and roughly 90 first-party packages—yet pre-alpha API velocity creates tangible compiler, storage, and concurrency hazards [[1]].

### First-Party Package Readiness Audit

| Subsystem / Package | Stability Status (v0.0.25–v0.0.28) | Ecosystem Adoption (blood.so Dec 28–29) | Verified Capabilities | Pre-Alpha Gaps & Architectural Impact |
| --- | --- | --- | --- | --- |
| `std.Log` & `std.log` | Core stdlib (active refinement) [[39]] | Built-in | `pub shareable service std.Log` defaulting to zero-cost `Null`; 4 SPI ops (`enabled`, `emit`, `begin_span`, `end_span`); `Level` matches OTLP `SeverityNumber` (1, 5, 9, 13, 17); linear leak-proof `Span` and `SpanOpen` [[39]]. | Forked tasks do not inherit the active span (`span_at` requires explicit parent; open issue #12260); spans must close under their opening `provide` chain [[14]]. |
| `pkg/log` & `pkg/log.otlp` | `pkg/log` core; `log.otlp` partially superseded [[6]] | First-party | `pkg/log` routes `std.Log` to stderr, files, or memory [[6]]. | In v0.0.26, `otel.http` replaced `log.otlp`'s HTTP exporter [[43]]. Do not anchor ingestion or integration on `log.otlp`. |
| `pkg/otel` (`otel.http`, `otel.grpc`) | Marked (early) [[6]] | 7 direct repos [[44]] | Tracing, codecs, OTLP HTTP/gRPC exporters, `otel.resource_from_env`, `otel.http.LogSink`, default User-Agent `OTel-OTLP-Exporter-blood/0.0.28` [[1]]. | Exporter-focused rather than a receiver server; open bug #12811 (`LogSink` exports spans whose parent is unsampled) [[14]]. |
| `pkg/http` | Core first-party [[6]] | 356–398 direct repos across directory snapshots [[46]] | HTTP/1.1 & HTTP/2 server/client, routing, `@derive(http.Api)`, SSE, WebSockets, static file serving, `http.Call.Loopback` zero-socket test layer [[1]]. | `http.tls` and `pkg/tls` are unaudited—bind exclusively to localhost plaintext [[6]]. |
| `pkg/grpc` | Core first-party [[6]] | 6+ paired with `proto` [[49]] | gRPC servers/clients, gzip, identity, deflate & zstd compression (v0.0.27+), gRPC-Web codecs, typed status details (64 KiB cap) [[1]]. | Plaintext HTTP/2 (h2c) server handshake needs Phase 0 verification [[50]]. |
| `pkg/proto` & `proto.gen` | Core first-party [[6]] | 25 direct repos (15 with `http`) [[49]] | Protobuf encoding, decoding, and code generation [[6]]. | Demonstrated viable for full OTLP wire decoding in iblancasa/bloodotel (~250-line OTLP schema) [[51]]. |
| `pkg/mcp` (`mcp.stdio`, `mcp.http`) | Marked (early), rapidly expanded in v0.0.27–v0.0.28 [[1]] | 35 direct repos [[52]] | `mcp.stdio`, `mcp.http.Server.with_session`, `structuredContent` + `outputSchema`, 16 MiB default cap, pagination, `mcp.oauth`, `mcp.tasks`, `mcp.events`, `tools/mcp-conformance` harness [[1]]. | Fast-moving API surface across point releases; isolate behind a thin internal adapter. |
| `pkg/fuzzy`, `pkg/regex`, `pkg/bitmap` | `fuzzy` & `regex` core; `bitmap` (early) [[6]] | `fuzzy`: 67 direct repos [[53]] | Scored fuzzy matching, regex search, Roaring64 bitmaps with fast-path disjoint/skewed intersection (v0.0.27) [[1]]. | `pkg/bitmap` is early; bound cardinality and test memory usage under fuzzing. |
| `pkg/bsqlite` & `pkg/sql.sqlite` | Core pure-Blood SQLite 3 (active fixes) [[1]] | Used by britg/ekg and others [[52]] | Zero-C SQLite 3, `OpenBytes`/`export_bytes` in-memory snapshotting (v0.0.27), streamed FTS5 token lookup (v0.0.28) [[1]]. | Two critical FTS5 bugs: #12227 (`detail=none`, `columnsize=0`, or `tokenize='trigram'` renders the whole DB read-only) and #12228 (interleaving table + FTS5 writes breaks batching and halves write speed) [[14]]. |
| `pkg/ui`, `pkg/tui`, blood-web / WASM | `ui` & blood-web early; `tui` pure-Blood [[12]] | Growing (blood-watch validates WASM pattern) [[54]] | `pkg/tui` is zero-C with `tui.VList` virtualized lists and `v.text_untrusted` sanitization; wasm32 produces 25%–27% smaller gzipped modules than default Rust builds [[8]]. | External `pkg/ui` apps fail native `wgpu-cc` linking due to package-root confinement (plus Linux text clipping #12244); blood-web lacks an HTTP host, dev server, and hot reload [[9]]. |
| `std.tasks` & `std.sync` | Core stdlib [[15]] | Built-in | Structured `scope`, `fork`, `race`, `with_timeout`, `CancelSource`, `PoolTasks` (8 MiB stacks), linear MPMC `Channel`, `Mutex`, `Atomic`, `Shared`, `Tasks.Deterministic` [[15]]. | No `RwLock`; `Mutex` re-entry/poisoning traps; `Semaphore`/`Latch`/`Barrier` ignore cancellation; WASM `Channel.recv` deadlocks; scoped layer borrowing a local `Mutex` is open (#12263) [[14]]. |

### Empirical Performance and Resource Reality Check

Blood's homepage advertises headline speedups (such as 2.37x faster than ripgrep and 15x faster than jq), but reviewers emphasize those are Anomaly's own provisional numbers [[10]]. Independent hands-on tests and community benchmarks provide a much clearer engineering picture for a local telemetry daemon.

**Blood Matches Rust and Beats Go on Sustained OTLP and Log Throughput, Despite Startup and Memory Nuances**

**A. OTLP collector queue memory (8M queued spans).** Lower is better. Single-machine 14-core M4 Pro loopback, 1,000 batches × 8,192 spans, median of 3 runs.

| Collector | Memory | `bloodotel` relative to it |
| --- | --- | --- |
| `rotel` (Rust) | 7.2 GB | +19.4% |
| **`bloodotel` (Blood)** | **8.6 GB** | — |
| `otelcol-contrib` (Go) | 13.7 GB | -37.2% |

`bloodotel` also consumed ~30% less CPU per span than `rotel` at saturation.

**B. Log search latency: startup overhead vs. sustained throughput.** Lower is better. Independent Ubuntu 24.04 log search benchmark, Blood v0.0.22.

| Log size | `bgrep` (Blood) | ripgrep 15.1.0 | Note |
| --- | --- | --- | --- |
| 50 MB | 53 ms | 28 ms | ~37 ms of the `bgrep` time is startup overhead |
| 472 MB | 106 ms | 209 ms | `bgrep` 2.0x faster |

**C. Server-class observability backend RAM footprint.** Lower is better. VPS 4 vCPU / 8 GB RAM tests (OpenObserve, SigNoz); managed template baseline (Jaeger v2).

| Backend | Idle / baseline | Under load |
| --- | --- | --- |
| Jaeger v2 (template baseline) | 256 MB | Not reported (template spec only) |
| OpenObserve (single binary) | 310 MB | 430 MB |
| SigNoz (full ClickHouse stack) | 1,600 MB | 2,700 MB |

Panel C illustrates the headroom a lightweight native binary can reclaim.

Data sources: iblancasa/bloodotel (GitHub); Virtua Cloud; xCloud; and independent Ubuntu 24.04 `bgrep` (Blood v0.0.22) vs. `ripgrep 15.1.0` log search benchmarks.

Two architectural lessons follow directly from these measurements. First, **a long-running daemon plays to Blood's exact strength**: an independent Ubuntu 24.04 review on Blood v0.0.22 found that `bgrep` spent roughly 37 ms starting up (losing to ripgrep 15.1.0 on a 50 MB log at 53 ms vs. 28 ms) before beating ripgrep by 2.0x on a 472 MB log (106 ms vs. 209 ms) once scanning dominated [[9]]. A persistent local observability process amortizes startup once while reaping sustained native scanning throughput. Second, in the iblancasa/bloodotel M4 Pro loopback experiment, Blood's inline small-string optimization (strings up to 23 bytes store inline with zero heap allocation, whereas Rust's String heap-allocates) helped bloodotel accept about 15% more spans at ~30% lower CPU per span than Rust's rotel, while holding 8 million queued spans in 8.6 GB versus 7.2 GB for rotel and 13.7 GB for Go's otelcol-contrib [[51]]. That author rightly cautioned that the test compared three differently architected collectors on one macOS laptop—and that bloodotel omits gRPC and self-telemetry—so the takeaway is architectural rather than triumphalist: Blood's string representation suits short OTLP attribute keys and labels well, provided we bound in-memory queues strictly so decoded span memory cannot balloon [[51]].

### Pre-Alpha Platform Limitations and Ecosystem Fragility

An independent December 24–25, 2026 security audit of anomalyco/blood (XERJ) surfaced two active runtime realities (BLD-01 and BLD-02) that shape defensive design [[38]]. First, Blood's ownership checker (`compiler/own/`) still accepts some unsafe programs, and `requires`/`ensures` clauses compile to runtime traps (`BirTrapKind.RequiresViolation`) rather than static SMT proofs [[38]]. Second, under `RtMode.Library` or recoverable `@export` boundaries, `rt_trap` unwinds via `_longjmp`, skipping `defer` cleanup blocks and abandoning linear handles [[38]]. Building this dashboard as a standalone local executable (never exporting recoverable C-ABI library entrypoints), validating untrusted network buffers explicitly before trapping operations, and running CI under `--asan` and `--tsan` contains both exposures effectively [[38]].

Ecosystem churn is an equally real operational cost. Blood promises no backward compatibility before 1.0 [[8]], and a community CI compatibility snapshot on v0.0.25 recorded 36 failed builds out of 95 completed runs (59 passing, plus 1 skipped and 2 infrastructure errors)—roughly a 38% breakage rate—while HOL's registry scanner logged install failures on packages like vein under v0.0.25 [[58]]. Although each compiler release ships `UPGRADE.md`, `api-diff.txt` (177 KB in v0.0.26, 7.57 KB in v0.0.28), and `blood rewrite --to <version>` to automate syntax migrations, teams must budget ongoing maintenance for breaking updates [[1]]. Platform and language ergonomics also carry known boundaries: macOS 15+ Apple Silicon and Linux x86-64/arm64 (Clang 16+, glibc 2.27+, Haswell/Zen/Graviton2+) are first-class, whereas Windows x86-64 remains experimental and lacks `blood toolchain install/default` and `blood rewrite` [[6]]. Static musl Linux builds currently suffer a 3x–12x memory-copy slowdown compared to glibc (#12229) [[14]], making glibc 2.27+ the clear Linux release target. At the syntax level, Blood currently omits import statements, dyn trait objects, associated types, `Vec.iter()`/`Map.iter()`, and fallible second-class closures [[48]].

### Existing Blood Community Observability Projects

By late December 2026, blood.so indexed 4,273 Blood repositories (up from 461 verified root-manifest projects—250 workspaces and 211 standalone packages—tracked earlier in the week on bloodrepos.dev) [[7]]. Across this rapid burst of experimentation, community observability work consists of narrow single-purpose projects, leaving the interactive Dozzle-style local OTLP dashboard slot open:

| Project | Role & Stack | Stars (Dec 27–29) | Why It Does Not Satisfy the Target Niche |
| --- | --- | --- | --- |
| iblancasa/bloodotel [[46]] | Headless OTLP/HTTP collector (`proto`, `yaml`, `http`) | 0 | Experimental AI-generated pipeline benchmark; no storage, query engine, UI, gRPC, MCP, or identified license [[46]]. |
| cabrinha/vitals [[44]] | OpenTelemetry client/SDK (`otel`, `proto`, `http`) | Not listed | Application instrumentation and export library rather than a collector or dashboard [[62]]. |
| britg/ekg [[52]] | Creator/social + OTLP hybrid (`http`, `html`, `sql.sqlite`, `proto`, `mcp`) | 0 | Mixed scheduled-publishing and creator telemetry app; validates our exact package stack, but is not a local dev log/trace debugger [[52]]. |
| ayoub-bahadda/traceblood [[44]] | Trace and AI usage tool (`kv`, `http`, `otel`; pins v0.0.21) | 0 | Narrowly scoped to Python services and LiteLLM; pinned to an older toolchain [[44]]. |
| 0xkernveil/BloodLog [[63]] | Streaming log security analyzer (VRL, Sigma, BloodDB) | 5 | Focused on SIEM detection rules and rule diffing rather than OTLP trace-log web debugging [[63]]. |
| jesses-code-adventures/bloodlog [[64]] | Streaming JSON/slog CLI formatter | 0 | Terminal pretty-printer only; no OTLP, storage, search, or web UI [[64]]. |
| axiomhq/blood-axiom [[65]] | Cloud log exporter layer for `std.Log` | Not listed | Ships Blood logs to hosted Axiom SaaS [[65]]. |
| RohithReddy-45/vitals & Jensderond/vitals [[66]] | System/disk TUI monitors | 0 | Host resource monitors (htop/ncdu style), unrelated to OTLP [[66]]. |

### Sherlock Risk Assessment

**Overall Sherlock risk is low-to-moderate, provided you stay cleanly above the SDK layer.** Anomaly's core repository (anomalyco/blood) visibly concentrates on the compiler, standard library, UNIX coreutil replacements (`apps/`: `bgrep`, `bfd`, `bjq`, `bterm`, `bsqlite`, and siblings), blood-web, and rewriting Anomaly's coding agent (**OpenCode**) in Blood [[9]]. Within observability specifically, upstream engineering has focused exclusively on the **producer and exporter side**—`std.Log`, `pkg/log`, `pkg/otel`, `otel.http`, `otel.grpc`, and `pkg/metrics`—as demonstrated by `otel.http` replacing `log.otlp`'s HTTP exporter in v0.0.26 and adding default exporter User-Agents in v0.0.28 [[1]]. Building a standalone Blood OTLP client SDK carries high Sherlock risk and should be avoided, whereas an opinionated local web/TUI dashboard with SQLite persistence, trace waterfalls, Dozzle split streaming, and NDJSON piping sits firmly in the developer application layer. The one moderate residual vector is that OpenCode could eventually add a lightweight built-in trace inspector for agent turns; keeping your dashboard **protocol-first (standard OTLP + NDJSON across any language)** ensures it remains useful as a polyglot local observability hub regardless of what OpenCode embeds.

## Critical Go / No-Go Viability Verdict

**Verdict: CONDITIONAL GO — proceed to an MVP under strict pre-alpha guardrails.**

The concept is **strong and viable** as an MIT-licensed local developer tool serving two overlapping audiences: early Blood and AI-agent engineers who need instant local visibility into `std.Log`, OTLP, and MCP loops today, and polyglot developers seeking Dozzle's effortless live-streaming workflow with OTLP trace correlation, local persistence, and zero Docker/Node/.NET/glibc-2.39+ friction [[3]]. Proceed only if you enforce five binding go/no-go gates:

1. **Localhost-Only Developer Scope:** Never position v0.x as a production or internet-exposed server; unaudited TLS, pre-alpha ownership gaps (BLD-01), and absent RBAC rule out production hosting [[8]].
2. **Pure-Blood, Zero-FFI, Zero-GPU v1 Stack:** Deliver an embedded web UI over `pkg/http` plus optional zero-C `pkg/tui`, deferring `pkg/ui` and blood-web [[9]]. Avoiding `std.Unsafe` and `allow_ffi` guarantees portability across Linux (glibc 2.27+) and macOS Apple Silicon and earns clean static-analysis trust scores from scanners like blood-scanner [[68]].
3. **Explicit bsqlite FTS5 Workarounds:** Prohibit `detail=none`, `columnsize=0`, and `tokenize='trigram'` until upstream resolves #12227, and separate table inserts from FTS5 inserts into contiguous blocks per transaction to bypass #12228 [[14]].
4. **Controlled Weekly Toolchain Cadence:** Pin `toolchain:` in `workspace.blood` and budget 15%–20% maintenance time for weekly upgrades using `blood rewrite`, `UPGRADE.md`, and `api-diff.txt` rather than chasing daily releases [[1]].
5. **Phase 0 Transport Fallback:** If a 3–5 day validation spike reveals blocking defects in `pkg/grpc` plaintext h2c servers or long-lived `pkg/http` SSE sockets on v0.0.28, launch v0.1 on OTLP/HTTP + NDJSON + WebSocket/long-poll and re-add gRPC once stabilized.

## Comprehensive No-Code Implementation Plan

### 1. System Architecture and Capability Isolation

Organize the project as a multi-package Blood workspace (`workspace.blood`)—matching Blood's idiomatic project structure—so the compiler enforces least-privilege host capabilities (`caps`) at every module boundary [[6]]. Zero packages declare `ffi` or invoke `std.Unsafe`.

```mermaid
flowchart LR
    subgraph ingestion["Ingestion"]
        http["OTLP HTTP 4318"]
        grpc["OTLP gRPC 4317"]
        stdin["Stdin and File NDJSON"]
        stdlog["Blood std.Log Layer"]
    end
    subgraph purecore["Pure Core - No Host Caps"]
        decoders["Protobuf and JSON Decoders"]
        redact["PII Redaction Pipeline"]
        filter["Query Filter Engine"]
    end
    subgraph writer["Writer and Stream Hub"]
        ring["Hot SoA Ring Buffer"]
        wal["Batched bsqlite WAL Store"]
        hub["SSE Live Fan-Out Hub"]
    end
    subgraph surfaces["User and Agent Surfaces"]
        web["Browser Web UI"]
        tui["Terminal TUI Mode"]
        mcp["MCP Server for Agents"]
    end
    http --> decoders
    grpc --> decoders
    stdin --> decoders
    stdlog --> redact
    filter -->|Bounded Channel| ring
    filter -->|Bounded Channel| hub
    ring --> wal --> hub
    hub --> web
    hub --> tui
    hub --> mcp
```

| Workspace Package | Declared `caps` | Primary Responsibilities | First-Party & Internal Dependencies |
| --- | --- | --- | --- |
| `core` | `[]` (strictly pure) | Canonical telemetry models (`LogRecord`, `SpanRecord`, `MetricPoint`, `ResourceKey`), OTLP Protobuf & JSON decoders, NDJSON/plaintext heuristic parser, PII/secret redactor, filter AST & evaluator, error-signature clustering. | `proto`, `regex`, `ansi`, `fuzzy`, `std.compress` |
| `store` | `[.Fs, .Clock]` (injected in tests) | Two-tier hybrid store: bounded in-memory hot ring buffer (`@derive(std.SoA)` metadata + `pkg/bitmap` Roaring64 facets) plus batched bsqlite persistence, trace-log correlation indices, retention sweeper, snapshot export/import. | `core`, `sql`, `sql.sqlite`, `bsqlite`, `bitmap`, `cache` |
| `stream` | `[.Clock, .Scheduler]` | Live pub/sub fan-out hub assigning each SSE/WebSocket/TUI client a bounded `std.sync.Channel` with micro-batch coalescing and slow-consumer drop accounting. | `core` |
| `ingest` | `[.Net, .Fs, .Clock, .Stdio, .Scheduler]` | OTLP/HTTP (4318), OTLP/gRPC (4317), stdin/subprocess wrapper, and `pkg/watch` file tailer; handles decompression limits, HTTP/gRPC status codes, and backpressure. | `core`, `http`, `grpc`, `proto`, `watch`, `ratelimit` |
| `web` | `[.Net, .Clock, .Scheduler]` | Embedded static UI assets, REST/JSON-RPC query API, SSE live-stream routes, CORS enforcement, loopback binding guards. | `core`, `store`, `stream`, `http` |
| `tui` | `[.Stdio, .Tty, .Clock]` | Optional zero-C terminal dashboard using `pkg/tui`, `tui.VList` virtualized lists, and `v.text_untrusted` escape protection [[13]]. | `core`, `store`, `stream`, `tui`, `terminal`, `fuzzy` |
| `mcp` | `[.Net, .Stdio, .Clock]` | Read-only MCP server over both `mcp.stdio` (subprocess mode) and `mcp.http` (`/mcp` Streamable HTTP on the live daemon) [[1]]. | `core`, `store`, `mcp`, `mcp.stdio`, `http` |
| `cli` (`entry: "cli.main"`) | `[.Fs, .Net, .Clock, .Env, .Stdio, .Tty, .Random, .Scheduler]` | Single-binary entrypoint wiring `provide { std.sys.Host }`, `PoolTasks`, CLI flags, configuration, and graceful `CancelSource` shutdown [[6]]. | All workspace packages + `config` |

Because `std.sync` provides **no `RwLock`** and `Mutex` traps on re-entry [[15]], the runtime avoids coarse shared locks in favor of a **parallel-decode, single-writer actor pipeline**:

1. **Parallel Decode Workers:** Network and pipe tasks on `PoolTasks` decompress and decode incoming batches concurrently inside pure `core` functions while enforcing request-size admission limits.
2. **Bounded Ingestion Channel:** Workers enqueue decoded batches into a single bounded `std.sync.Channel` (64–128 batch capacity). When full, OTLP/HTTP immediately returns retryable HTTP 503 with `Retry-After: 1` (and gRPC returns `RESOURCE_EXHAUSTED`), bounding memory under saturation [[50]].
3. **Single-Writer Storage Actor:** One dedicated task drains the channel, appends records into the in-memory hot ring buffer, broadcasts notifications to the stream hub, and commits contiguous batches to bsqlite every 100–250 ms or 2,000 records.
4. **Lock-Minimized Readers:** Web UI, TUI, and MCP queries read either short-lived immutable hot-ring views or pooled read-only bsqlite WAL connections (`pkg/pool`), preventing query load from stalling ingestion.
5. **Deterministic Teardown:** Following Blood's channel cleanup rules [[15]], cancellation via `CancelSource` halts accept loops first, closes ingestion channel sinks so the writer drains and flushes its final bsqlite transaction, closes subscriber channels to terminate SSE streams cleanly, and joins all worker tasks inside the enclosing scope.

### 2. Ingestion Protocols and Admission Controls

All four ingestion pathways normalize payloads into one canonical internal event model inside `core`, ensuring seamless correlation regardless of how telemetry arrived.

**OTLP/HTTP (Default Port 4318):** Expose standard `POST /v1/logs`, `POST /v1/traces`, and `POST /v1/metrics` endpoints accepting both `application/x-protobuf` (plus `application/protobuf`) and `application/json` [[70]]. Support `Content-Encoding` for `gzip`, `zstd`, `deflate`, and `identity` via `std.compress`, applying a streaming decompressed ceiling (16 MiB default, configurable) that aborts with HTTP 413 Payload Too Large before full allocation—mirroring Blood's fail-closed `pkg/zip` design [[8]]. For OTLP/JSON, enforce strict wire-spec semantics [[72]]: decode 32-hex-character `traceId` to 16 bytes and 16-hex-character `spanId`/`parentSpanId` to 8 bytes; accept string-encoded 64-bit timestamps and `intValue` fields (while pragmatically tolerating unquoted integers from hand-crafted curl tests); and handle typed `AnyValue` arrays plus numeric enum codes (`kind`, `status.code`, `aggregationTemporality`) [[72]]. Conform strictly to OTLP response semantics: return HTTP 200 with `partialSuccess` counts (`rejectedLogRecords`, `rejectedSpans`, `rejectedDataPoints`) when dropping individual invalid records, HTTP 400 with gRPC status code 3 (`INVALID_ARGUMENT`, non-retryable) on malformed payloads or IDs, HTTP 415 on unsupported `Content-Type`, and HTTP 429/503 with `Retry-After` under backpressure (retryable) [[50]]. Handle OPTIONS CORS preflight for browser RUM testing (restricted to localhost origins unless explicitly widened) and support optional `x-otlp-api-key` or bearer authentication [[25]].

**OTLP/gRPC (Default Port 4317):** Implement the standard gRPC collector export methods (`/opentelemetry.proto.collector.trace.v1.TraceService/Export`, `LogsService/Export`, and `MetricsService/Export`) via `pkg/grpc` over plaintext HTTP/2 (h2c) on `127.0.0.1:4317` [[50]]. Enable `gzip`, `deflate`, `zstd`, and `identity` codecs introduced in Blood v0.0.27 [[1]], cap concurrent streams per connection (e.g., 8–16) [[70]], and route decoded bytes straight through the shared `core` Protobuf decoder.

**Zero-Config Local Streams (Dozzle Differentiator):** Support piping arbitrary stdout/stderr via `my-app 2>&1 | blood-lens --service api`, subprocess wrapping via `blood-lens --wrap api -- cargo run`, and local file tailing via `--watch ./logs/*.jsonl` built on first-party `pkg/watch` [[6]]. Each ingested line passes through a fast zero-copy detector: JSON objects automatically map common aliases for timestamp (`ts`, `time`, `timestamp`, `@timestamp`), severity (`level`, `lvl`, `severity`), message (`msg`, `message`, `body`), service (`service`, `app`, `logger`), and trace correlation (`trace_id`, `traceId`, `dd.trace_id`, `span_id`, `spanId`), storing all remaining keys as searchable structured attributes [[75]]. Plaintext lines are preserved with ANSI escape codes stripped via `pkg/ansi` for clean indexing [[6]]. Optional Docker socket discovery (`/var/run/docker.sock`) is intentionally deferred to Phase 4 so Docker is never a prerequisite.

### 3. Storage, Indexing, and Trace-Log Correlation

To pair Dozzle's sub-second responsiveness with persistent post-mortem querying—without DuckDB's CGO/glibc-2.39+ requirement or bsqlite's FTS5 hazards—combine a bounded in-memory hot tier with batched embedded SQLite storage.

**Tier 1 — Bounded In-Memory Hot Ring Buffer:** Keep recent telemetry in a fixed-memory ring (default 128 MB cap, configurable via `--max-mem`) structured with Blood's `@derive(std.SoA)` columnar vectors for hot scan fields (`time_ns`, `service_id`, `severity`, `trace_id`, `span_id`, `status_code`, `duration_ns`) [[55]], accelerated by in-memory `pkg/bitmap` (Roaring64) inverted bitmaps for low-cardinality facets (`service`, `severity`, `has_trace`, `is_error`) [[1]]. Live filtering, severity histograms, and recent tail reads resolve in microseconds in RAM. Store dynamic attribute-key dictionaries in `std.SecureMap`—never unseeded `Map`—to prevent HashDoS degradation from hostile or noisy keys [[61]].

**Tier 2 — Batched Pure-Blood `pkg/bsqlite` Persistence:** Persist deeper history and optional cross-restart sessions (`--db ./telemetry.sqlite`, defaulting to an ephemeral database deleted on clean exit unless `--persist` is enabled [[25]]) using `pkg/bsqlite` in WAL mode [[6]]. Two mandatory guardrails neutralize the verified bsqlite v0.0.25–v0.0.28 bugs [[14]]. First, to prevent **issue #12227** (where `detail=none`, `columnsize=0`, or `tokenize='trigram'` flips the entire database read-only), define FTS5 tables strictly with standard `unicode61` tokenization and default detail/columnsize settings, falling back to time-and-facet-pruned `pkg/regex` scans for arbitrary substring or regex queries [[14]]. Second, to avoid **issue #12228** (where interleaving table and FTS5 writes breaks batching and halves throughput), eschew per-row FTS5 triggers; inside each periodic flush transaction, insert all new `logs` rows in one uninterrupted batch followed by all corresponding `logs_fts` rows in a second contiguous batch before committing [[14]]. Leverage `pkg/bsqlite`'s v0.0.27 `OpenBytes` and `export_bytes` primitives so developers can snapshot a failing session into a single portable `.sqlite` file or inspect a teammate's capture offline [[1]].

| Table | Primary Key & Covering Indexes | Stored Columns & Query Purpose |
| --- | --- | --- |
| `resources` | `id` (integer PK); unique index on `fingerprint_hash` | Deduplicated `service.name`, `service.instance.id`, `deployment.environment`, and canonical resource attribute JSON to avoid repeating metadata on every row. |
| `traces` | `trace_id` (16-byte BLOB PK); indexes on `(start_ns DESC)` and `(root_service_id, start_ns DESC)` | Materialized summary updated incrementally by the single writer: `root_span_name`, `root_service_id`, `start_ns`, `end_ns`, `duration_ns`, `span_count`, `error_span_count`, `log_count`, `error_log_count`. |
| `spans` | `(trace_id, span_id)` (16B + 8B BLOB); indexes on `(trace_id, start_ns)` and `(service_id, start_ns DESC)` | `parent_span_id` (8B BLOB), `resource_id`, `scope_name`, `name`, `kind`, `start_ns`, `end_ns`, `duration_ns`, `status_code`, `status_msg`, `flags` (sampled bit), `attributes_json`, `events_json`, `links_json`. |
| `logs` | `id` (monotonic integer PK); indexes on `(time_ns DESC)`, `(trace_id, time_ns)`, `(span_id, time_ns)`, `(resource_id, severity, time_ns DESC)` | `time_ns`, `observed_ns`, `resource_id`, `severity` (OTLP 1–24), `severity_text`, `body`, `trace_id` (16B BLOB nullable), `span_id` (8B BLOB nullable), `error_sig_hash`, `attributes_json`, `source_kind` (OTLP vs. NDJSON/stdin). |
| `logs_fts` | External-content FTS5 mapped to `logs.id` (standard `unicode61`) | Tokenized full-text index over `body` and flattened high-value attributes, batch-flushed per transaction. |
| `metric_points` | Composite `(metric_name, resource_id, attr_hash, time_ns)` | Compact storage for OTLP Gauges, Sums, and Histograms, plus nullable `exemplar_trace_id` and `exemplar_span_id` for one-click metric-to-trace jumps [[77]]. |

Storing `trace_id` (16 bytes) and `span_id` (8 bytes) as fixed binary keys across `spans`, `logs`, and `metric_points` turns every cross-signal pivot into an O(log N) covering-index lookup—even when logs came from a piped NDJSON script and spans came from OTLP/gRPC. Clicking a trace badge on any log line opens the trace waterfall scrolled to its exact span; clicking any span reveals correlated logs inline; clicking a metric exemplar jumps straight to the trace behind a latency spike. A background retention sweeper trims the oldest time-slices automatically whenever disk size crosses `--db-max-size` (default 1–2 GB) [[5]].

### 4. UI/UX Design and Live Streaming Architecture

To avoid `pkg/ui`'s external `wgpu-cc` linking blocker and blood-web's missing HTTP host/dev server [[9]], embed a lightweight browser UI directly inside the single binary served over `pkg/http` (default `http://127.0.0.1:4319`), complemented by an opt-in zero-C `--tui` terminal interface built on `pkg/tui` [[13]]. Following Anomaly's blood-watch deployment pattern, keep the web frontend free of Node, npm, and Vite: serve clean HTML, CSS, and a tiny dependency-free JS DOM/SSE bridge (optionally paired with a zero-import Blood-compiled wasm32 island—roughly 25–60 KB Brotli—for shared query-syntax parsing and fuzzy scoring) [[12]].

**Push-First SSE Streaming and Backpressure:** Expose `GET /api/v1/stream/logs` and `GET /api/v1/stream/traces` as Server-Sent Events (`text/event-stream`) over `pkg/http` [[6]], evaluating service, severity, trace, and attribute filters server-side before serialization so verbose debug traffic never floods the browser. Each subscriber owns a bounded `std.sync.Channel` (256 micro-batches) in the stream hub, flushing every 50 ms (or immediately when idle) to keep live updates crisp without DOM thrashing. If a backgrounded browser tab stalls and its channel fills, the hub drops the oldest queued frames for that subscriber alone and emits a `dropped` metadata event so the UI renders a non-intrusive backfill banner. Scrolling upward or opening an inspector drawer pauses auto-scroll automatically while displaying a live unread pill ("+42 new logs — Jump to Live").

**Signature "Dozzle Out of the Box" Interaction Model:**

1. **Auto-Discovered Service & Pipe Rail:** Lists every `service.name` and piped local process upon first byte arrival, showing throughput sparklines, error badges, and a `pkg/fuzzy` quick-switcher [[6]].
2. **Unified Filter Bar & Clickable Severity Histogram:** Accepts free text, quoted phrases, `/regex/`, severity bounds (`level>=WARN`), service selectors (`service:checkout`), and attribute predicates (`@http.status_code=500`) above a drag-to-zoom time histogram [[30]].
3. **Virtualized Color-Coded Log Stream & Attribute Drawer:** Virtual scrolling maintains smooth rendering over tens of thousands of lines with severity color chips and inline key-value tags; clicking any line opens a side drawer displaying nested JSON/OTLP attributes, resource metadata, raw copy, one-click `+include` / `-exclude` filters, and a direct "View Parent Trace" pivot.
4. **Dozzle-Style Split-Pane Workspace:** Docks 2 to 4 panes side-by-side—such as API logs, worker logs, and a pinned trace waterfall—with optional synchronized timestamp cursors [[20]].
5. **Interactive Trace Waterfall with Subtree Focus:** Renders parent-child span bars, critical-path highlights, error markers, span events, a "Focus Subtree" zoom for deep traces (matching otel-desktop-viewer v0.8.1's high-utility pattern) [[27]], and an inline Correlated Logs tab.
6. **Zero-C Terminal Mode (`--tui`):** Built on `pkg/tui` + `tui.VList` for headless SSH and keyboard-only sessions; every untrusted log line and attribute string **must** render through `v.text_untrusted` rather than `v.text` to prevent terminal escape-sequence injection [[13]].

### 5. Blood `std.Log` Integration and Capability Boundaries

Blood's `std.Log` service aligns cleanly with OpenTelemetry: `std.log.Level` maps directly to OTLP `SeverityNumber` bases (1, 5, 9, 13, 17), `SpanContext` carries `TraceId`/`SpanId`, and `std.log.Span`/`SpanOpen` are linear types that prevent span leaks [[39]]. Integration should offer two tiers. First, as the zero-dependency default, Blood applications simply wire first-party `otel.http` or `otel.grpc` (which superseded `log.otlp`'s HTTP exporter in v0.0.26) and set `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318`; because `otel.http.LogSink` merges `otel.Resource.standard()` and `otel.resource_from_env`, service metadata populates automatically [[1]]. Second, publish an optional thin companion wrapping layer (`LensLayer: std.Log needs { std.Log }`) that stacks cleanly inside a `provide` block alongside stderr logging [[78]]. Because `std.Log` is total and infallible [[39]], that layer must enqueue serialized events into a bounded non-blocking MPMC channel drained by a background task, dropping records and incrementing an `Atomic` drop counter if the dashboard is offline so instrumentation can never stall or trap the host application.

Three Blood-specific edge cases require explicit handling in documentation and UI behavior. Because forked Blood tasks do not yet inherit the active span context automatically (open enhancement #12260), companion docs and helpers should show how to pass `Span.context()` explicitly into `std.Log.span_at` across fork boundaries [[14]]. Similarly, because `std.Log` dispatch is lexically scoped, every linear `Span` must close under the same `provide` provider chain that opened it [[41]]. Finally, to tolerate open bug #12811 (`otel.http.LogSink` exporting spans whose parent is unsampled) [[14]], the waterfall renderer must gracefully attach orphan spans under a synthetic root indicator and badge unsampled flags instead of discarding data or breaking tree assembly.

**Capability and Security Boundaries:** Bind ports 4317, 4318, and 4319 strictly to `127.0.0.1` by default. Refuse binding to `0.0.0.0` unless the user explicitly passes `--unsafe-listen-all`, which triggers a persistent UI warning banner and enforces both an ingestion API key and a browser token; never bundle `pkg/tls` termination, directing remote users to Caddy, nginx, or Tailscale [[11]]. Keep `core` at `caps: []` so the Blood compiler statically forbids parsing, filtering, or redaction logic from touching host I/O [[6]]. Finally, run a configurable default secret/PII redaction pipeline inside `core` prior to storage and MCP reads to scrub `Authorization`, `Cookie`, `x-api-key`, bearer tokens, and common credential shapes before cloud-connected coding agents query local telemetry.

### 6. MCP and AI-Agent Observability Features

Modern local observability tools operate inside autonomous coding-agent loops (OpenCode, Claude Code, Codex, Cursor), eliminating manual copy-pasting of stack traces [[3]]. Blood v0.0.27–v0.0.28 substantially matured first-party `pkg/mcp` with `mcp.stdio`, `mcp.http.Server.with_session`, `structuredContent` plus `outputSchema`, cursor pagination, 16 MiB message caps, and an official `tools/mcp-conformance` harness [[1]]. Expose the MCP server over **both** transports: embedded Streamable HTTP (`/mcp`) on the running daemon so multiple IDE agents share live in-memory and SQLite state without database lock contention [[1]], and a `blood-lens mcp` stdio bridge (`mcp.stdio`) that talks to the running loopback daemon or opens a `--db` capture read-only [[6]].

Because raw log dumps quickly overflow LLM context windows, design every MCP tool around server-side distillation, typed `outputSchema`, strict result budgets, and read-only safety:

| MCP Tool / Resource | Purpose & Agent Workflow | Output Design & Token Guardrails |
| --- | --- | --- |
| `list_services` | Discover active services, piped sources, request counts, error rates, and p50/p95 span latencies over a window. | Compact summary table delivering immediate context in under 500 tokens. |
| `tail_errors` | Return recent WARN/ERROR logs and failed spans deduplicated by normalized error signature, with counts, timestamps, and up to 3 sample `trace_ids` per cluster. | Replaces thousands of duplicate stack traces with a high-signal clustered digest. |
| `query_logs` | Structured search across `service`, `min_severity`, `trace_id`, `span_id`, attribute filters, text, regex, and time bounds. | Default limit: 50 (hard cap 200), body truncation with byte counts, cursor pagination, redacted secrets. |
| `search_traces` | Locate slow or failing traces by `service`, `min_duration_ms`, `status`, `span_name`, or attribute predicate. | Compact trace summaries (root span, duration, span count, error count, correlated log count). |
| `get_trace_waterfall` | Retrieve the parent-child span hierarchy for one `trace_id`, including span errors, key attributes, and inline correlated logs per span. | Supports `max_depth`, `errors_only`, and `include_logs` flags to keep large traces compact. |
| `diff_runs` | Compare two time windows (e.g., before vs. after an agent edits code and reruns tests), highlighting newly introduced error signatures, resolved errors, and span latency deltas. | Directly accelerates autonomous edit-run-verify-fix debugging cycles. |
| `export_repro_bundle` | Serialize a failing `trace_id` and its correlated logs as a clean OTLP JSON payload or fixture file inside an explicitly allowed workspace directory. | Turns live runtime failures into repeatable offline regression tests [[72]]. |
| Resources (`telemetry://...`) & `/llms.txt` | Expose read-only MCP resources (`telemetry://status`, `telemetry://recent-errors`) and a concise `/llms.txt` agent guide (following otel-desktop-viewer v0.6.0's effective pattern) [[27]]. | Zero-guesswork onboarding for any MCP-capable coding agent. |

Enforce **zero mutating, deletion, or process-execution MCP tools**, run every query through the redactor, and bound execution with a 2-second timeout so a pathological regex from an agent cannot degrade live ingestion.

### 7. Testing and Verification Strategy Using Blood's Native Primitives

Blood's integrated verification suite is a major engineering advantage for building reliable local infrastructure with a lean team [[48]]. Map every subsystem directly onto Blood's built-in testing primitives:

| Verification Technique | Blood Primitive | Concrete Targets in This Dashboard |
| --- | --- | --- |
| **Zero-Socket & Zero-Disk Integration** | `provide { http.Call.Loopback, std.sys.MemFs, std.sys.Clock.Test, std.sys.Stdio.Capture }` [[48]] | Full round-trip OTLP/HTTP ingestion -> storage -> REST query -> SSE framing -> MCP HTTP tool invocation with zero TCP sockets or temp files, rerunning incrementally in milliseconds via `blood test` [[8]]. |
| **Deterministic Concurrency** | `provide { std.tasks.Tasks.Deterministic, std.tasks.SimClock }` under `blood test --engine vm` [[15]] | Verify parallel ingestion bursts, bounded-channel HTTP 503 backpressure, slow SSE frame dropping, and graceful `CancelSource` shutdown deterministically. Must run under `--engine vm`, because native `Tasks.Deterministic` executes forks inline [[15]]. |
| **Seeded Property Testing & Shrinking** | `(seed: u64, mut t: std.Tape)` & `verify.property` (`--seeds 0:500`, `--fuzz 30s`) [[57]] | Fuzz OTLP Protobuf/JSON decoders, strict 16B/8B hex ID checks, NDJSON heuristic parsing, ANSI stripping, PII redaction, and query AST parsing; commit minimal `--replay` tokens for every discovered bug [[48]]. |
| **Differential Tier Equivalence** | `verify.compare` [[57]] | Evaluate identical filter queries against the in-memory SoA hot ring buffer and the bsqlite SQL layer over generated batches to catch semantic drift between tiers. |
| **Finite-State Model Checking & Crash Simulation** | `pkg/verify` (`explore`, `liveness`, `linearizable`) + `std.sys.SimFs` + `std.Gen.FromTape` [[57]] | Exhaustively verify ring-buffer wraparound/eviction byte bounds, SSE drop-counter monotonicity under arbitrary pause/burst interleavings, and bsqlite batched flush recovery across `SimFs` crash cuts on a single replayable tape [[80]]. |
| **Hot-Path Allocation Budgets** | `@budget(max_heap_allocs: ..., max_buffer_copies: ...)` on private test wrappers + `blood profile` [[76]] | Guard OTLP decoding, NDJSON line scanning, and hot-ring filtering against accidental `.clone()` regressions (such as calling cloning `Vec.get` or `json.Value.get` instead of borrowing `get_view`/`at_view`) [[61]]. |
| **Conformance, SDK Interop & Native Sanitizers** | `tools/mcp-conformance`, real OTel SDK fixtures (`telemetrygen`), and `blood test --engine native --asan` / `--tsan` [[1]] | Verify MCP protocol compliance, end-to-end OTLP interoperability across Go/Python/Node/Rust/Blood SDKs, and native memory/race safety across pre-alpha ownership checker boundaries (BLD-01) [[38]]. |

### 8. Phased Delivery Milestones and Risk Gates

Structure delivery into four tightly scoped phases with explicit engineering targets and exit gates, validating Blood's riskiest transport and storage assumptions in Week 1 before investing in UI polish.

| Phase & Horizon | Scope & Deliverables | Target Exit Criteria & Risk Gate |
| --- | --- | --- |
| **Phase 0: Pre-Alpha Spike & Validation** *(Week 1)* | Pin `toolchain: "0.0.28"` in `workspace.blood`. Build a minimal vertical spike validating: (1) `pkg/http` long-lived SSE streaming; (2) `pkg/grpc` plaintext h2c server with gzip/zstd; (3) `pkg/bsqlite` WAL + safe FTS5 (`unicode61`) batched flush throughput; (4) `pkg/mcp` stdio/HTTP round-trip. Establish a weekly compiler upgrade runbook (`blood rewrite`). | All four packages compile cleanly with zero `std.Unsafe` / `allow_ffi` on macOS Apple Silicon and Linux x86-64. **Gate:** If `pkg/grpc` h2c hits blocking defects, defer port 4317 to Phase 2 and ship v0.1 on OTLP/HTTP + NDJSON. |
| **Phase 1: Core Engine, OTLP/HTTP, Stdin Pipe & TUI MVP** *(Weeks 2–4)* | Build pure `core` (`caps: []`) with OTLP/HTTP Protobuf+JSON decoders (gzip/zstd), NDJSON/plaintext stdin and `--wrap` ingestion, PII redactor, and filter AST. Implement the single-writer hybrid store (SoA hot ring + batched bsqlite WAL/FTS5 + bidirectional trace-log correlation + retention sweeper). Deliver CLI query commands and zero-C `pkg/tui` live viewer (`tui.VList`, `v.text_untrusted`). | Passes `http.Call.Loopback`, `Tasks.Deterministic` (`--engine vm`), 500-seed `verify.property` fuzzing, `verify.compare` hot-vs-SQLite parity, and `@budget` hot-path checks. Design target: sustain >50k log lines/s locally within bounded RAM. |
| **Phase 2: Dozzle-Grade Embedded Web UI & OTLP/gRPC** *(Weeks 5–7)* | Embed zero-Node browser UI served by `pkg/http` on `127.0.0.1:4319`: SSE live stream with backpressure coalescing, pause-on-scroll, clickable severity histogram, `pkg/fuzzy` filter bar, JSON attribute drawer, 2–4 pane split view, and interactive trace waterfall with subtree focus and inline correlated logs. Enable OTLP/gRPC on port 4317. Run `pkg/verify` model checking and `SimFs` crash-cut tests. | Verified end-to-end with Blood (`otel.http`/otel.grpc), Python, Go, and Node.js OTel SDKs plus raw NDJSON pipes. Design targets: cold start <100 ms, idle RAM <50 MB, zero dropped spans under normal local load, green `--asan`/`--tsan` CI. **Public v0.1 Release.** |
| **Phase 3: MCP Agent Suite, Blood `std.Log` Layer & Metrics** *(Weeks 8–9)* | Ship `pkg/mcp` over both `/mcp` HTTP and `blood-lens mcp` stdio with all seven read-only tools plus `/llms.txt`. Publish optional `LensLayer` wrapping `std.Log`. Add OTLP Gauge/Sum/Histogram sparklines with exemplar-to-trace links and bsqlite `export_bytes`/`OpenBytes` session snapshots. | Passes `tools/mcp-conformance`; verified inside live OpenCode and Claude Code debugging sessions; zero secret leakage across redaction property tests. **Public v0.2 Release.** |
| **Phase 4: Ecosystem Polish & Contingent Extensions** *(Weeks 10+, Post-MVP)* | Add opt-in local Docker socket container auto-discovery (full Dozzle parity for Compose users), Homebrew tap and Nix (blood-nix) single-binary packaging, and reproducible benchmarks against otel-desktop-viewer and Dozzle. Re-evaluate `pkg/ui` native desktop packaging and first-class Windows builds only after upstream resolves standalone `wgpu-cc` linking and Windows toolchain support [[6]]. | Cross-platform release archives published with SHA-256 checksums; automated weekly Blood compiler-upgrade CI badge green. |

### Final Strategic Recommendation

Build this tool, and position it with sharp discipline from day one: **not** as another heavyweight observability backend, and **not** as a pre-alpha production monitoring server, but as **the zero-config, zero-Docker, single-binary local telemetry lens that brings Dozzle's instant live-streaming ergonomics to OTLP traces, structured logs, piped CLI output, Blood's `std.Log`, and MCP coding agents**. Locking the pure `core` to `caps: []`, respecting Blood v0.0.28's concrete bsqlite and concurrency constraints, and leveraging Blood's native deterministic simulation, shrinking property tests, and `@budget` gates turns Blood's pre-alpha strengths into a distinct engineering advantage while keeping pre-1.0 platform risk tightly bounded.

## Sources

1. [Releases · anomalyco/blood - GitHub][1]
2. [GitHub - CtrlSpice/otel-desktop-viewer: A friendly OpenTelemetry][2]
3. [Standalone Aspire dashboard for OpenTelemetry][3]
4. [Dozzle \| Real-time Docker Log Viewer][4]
5. [otel-desktop-viewer - The Open Source Drop][5]
6. [The Blood Programming Language Guide · v0.0.25][6]
7. [Blood programming language directory – Page 47 - blood.so][7]
8. [anomalyco/blood: A stupidly fast language for building anything.][8]
9. [Blood programming language: a first hands-on look - Bitdoze][9]
10. [Blood: Stupidly Fast or Just Stupidly Loud? A 2026 Hype Check on][10]
11. [Security - Overview · anomalyco/blood - GitHub][11]
12. [Blood Web Framework, 0 B JS Static Pages - XERJ][12]
13. [mlgent.dev/blood-guide/ui.html][13]
14. [Issues · anomalyco/blood - GitHub][14]
15. [mlgent.dev/blood-guide/concurrency.html][15]
16. [13 Best Docker Monitoring Tools for Every Stack in 2026][16]
17. [otel-tui: A TUI Tool for Viewing OpenTelemetry Traces][17]
18. [Self-Host SigNoz & OpenObserve on a VPS: Guide - Virtua.Cloud][18]
19. [Logdy vs lnav: Terminal vs Browser Log Viewer][19]
20. [Dozzle: How to View Docker Container Logs in Real Time - Dash0][20]
21. [Dozzle VPS Hosting – Live Docker logs][21]
22. [OpenTelemetry (Teams SDK for .NET) - Microsoft Learn][22]
23. [.NET Aspire Benefits and Implementation Overview \[2026\] \| Belitsoft][23]
24. [OpenTelemetry and distributed tracing in Aspire][24]
25. [Aspire dashboard configuration reference][25]
26. [AppHost configuration - Aspire][26]
27. [Releases · CtrlSpice/otel-desktop-viewer - GitHub][27]
28. [CONTRIBUTING.md - CtrlSpice/otel-desktop-viewer - GitHub][28]
29. [otel-desktop-viewer compose folder and otel-tui docs (generic otlp][29]
30. [GitHub - ymtdzzz/otel-tui: A terminal OpenTelemetry viewer inspired][30]
31. [OtlpDashboard: self-hosted OpenTelemetry dashboard][31]
32. [Grafana Loki vs Seq: Comparison (2026) - FAUN.dev][32]
33. [Jaeger Hosting — Self-Hosted Distributed Tracing \| xCloud][33]
34. [Best OpenTelemetry Backends in 2026 \| Pydantic Logfire][34]
35. [VictoriaLogs vs Loki, Elasticsearch, OpenSearch, SigNoz and][35]
36. [Databases for Logs, Metrics & Traces in 2026: The Options Compared][36]
37. [VictoriaLogs vs Grafana Loki vs ClickHouse 2026 Benchmarks][37]
38. [Blood GitHub: Blood lang by anomalyco, 10.0k stars - XERJ][38]
39. [std.Log – Blood Standard Library][39]
40. [std.log.Level – Blood Standard Library · v0.0.25][40]
41. [std.log.Span – Blood Standard Library][41]
42. [std.log.SpanOpen – Blood Standard Library][42]
43. [anomalyco/blood v0.0.26 on GitHub - NewReleases.io][43]
44. [TraceBlood by ayoub-bahadda - blood.so][44]
45. [Repositories with Latest Commits within 7 days - GitHub][45]
46. [bloodotel by iblancasa – Developer tools for Blood][46]
47. [blood-fastify by jubelio – Web for Blood - blood.so][47]
48. [A deep dive into the Blood programming language - Flavio Copes][48]
49. [Blood proto package – install and permissions][49]
50. [OpenTelemetry \| Fluent Bit: Official Manual][50]
51. [bloodotel - iblancasa - GitHub][51]
52. [ekg by britg – Developer tools for Blood][52]
53. [ekg by MaxAnderson95 – Terminal for Blood · blood.so][53]
54. [anomalyco/blood-watch: Track public Blood repositories on ... - GitHub][54]
55. [Blood: a stupidly fast language for building anything][55]
56. [Blood Programming Language: A Hands-On First Look][56]
57. [Testing and Verification - The Blood Programming Language Guide][57]
58. [Vein (HTTP framework): Blood Package \| HOL - Hashgraph Online][58]
59. [dev.to/k1lgor/topicblood-has-1444-repos-only-211-are-real-blood-packages-2ef8][59]
60. [Upgrading Blood - The Blood Programming Language Guide · v0.0.25][60]
61. [Traps, Gotchas and Current Gaps][61]
62. [blood-benchmarks vs vitals - compare differences and reviews?][62]
63. [Developer tools projects for Blood – Page 10][63]
64. [bloodlog by jesses-code-adventures - Blood programming language][64]
65. [GitHub - axiomhq/blood-axiom: Send events and std.Log logs from][65]
66. [blood · GitHub Topics][66]
67. [Terminal projects for Blood – Page 8][67]
68. [github.com/topics/blood-lang][68]
69. [secret-scanning · GitHub Topics][69]
70. [OTEL Ingest Guide - ServiceRadar docs][70]
71. [telemetryd/COMPATIBILITY.md at main · cboxdk/telemetryd · GitHub][71]
72. [OTLP on the wire: sending a span with curl · Cloud monitoring][72]
73. [Connect your app - atrim.ai][73]
74. [OpenTelemetry \| Fluent Bit: Official Manual][74]
75. [Orbit Pulse - observability on OpenTelemetry - Inortix][75]
76. [Performance and Profiling - The Blood Programming Language Guide][76]
77. [OpenTelemetry support: what you send and what Observenify does][77]
78. [The Blood Programming Language Guide · v0.0.26][78]
79. [Blood for AI Coding Agents: Verification, Benchmarks, and WASM][79]
80. [std.sim.Env – Blood Standard Library][80]
81. [std.Gen – Blood Standard Library · v0.0.26][81]

[1]: https://github.com/anomalyco/blood/releases
[2]: https://github.com/CtrlSpice/otel-desktop-viewer
[3]: https://aspire.dev/dashboard/standalone/
[4]: https://dozzle.dev/
[5]: https://www.opensourcedrop.com/tools/CtrlSpice/otel-desktop-viewer
[6]: https://mlgent.dev/blood-guide/packages.html
[7]: https://blood.so/page/47/
[8]: https://github.com/anomalyco/blood
[9]: https://www.bitdoze.com/blood-programming-language/
[10]: https://portalzine.de/blood-stupidly-fast-or-just-stupidly-loud-a-2026-hype-check-on-the-language-everyones-talking-about/
[11]: https://github.com/anomalyco/blood/security
[12]: https://xerj.org/science/blood-web-blood-web-framework-islands
[13]: https://mlgent.dev/blood-guide/ui.html
[14]: https://github.com/anomalyco/blood/issues
[15]: https://mlgent.dev/blood-guide/concurrency.html
[16]: https://middleware.io/blog/docker-monitoring-tools/
[17]: https://dev.to/ymtdzzz/otel-tui-a-tui-tool-for-viewing-opentelemetry-traces-2e7n
[18]: https://www.virtua.cloud/learn/en/tutorials/self-host-signoz-openobserve-vps
[19]: https://logdy.dev/blog/post/logdy-vs-lnav
[20]: https://www.dash0.com/guides/dozzle-docker
[21]: https://zap-hosting.com/en/dozzle-vps-hosting
[22]: https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/sdk-opentelemetry
[23]: https://belitsoft.com/net-development-services/net-aspire
[24]: https://aspire.dev/fundamentals/telemetry/
[25]: https://aspire.dev/dashboard/configuration/
[26]: https://aspire.dev/app-host/configuration/
[27]: https://github.com/CtrlSpice/otel-desktop-viewer/releases
[28]: https://github.com/CtrlSpice/otel-desktop-viewer/blob/main/docs/CONTRIBUTING.md
[29]: https://github.com/briancaffey/hermes-otel/issues/367
[30]: https://github.com/ymtdzzz/otel-tui
[31]: https://adiakys.github.io/OtlpDashboard/
[32]: https://faun.dev/toolbox/grafana-loki-vs-seq/
[33]: https://xcloud.host/jaeger-hosting/
[34]: https://pydantic.dev/articles/best-opentelemetry-backends
[35]: https://victoriametrics.com/blog/structured-log-ingestion-benchmark/
[36]: https://greptime.com/tech-content/2026-07-01-databases-for-logs-metrics-traces
[37]: https://epsoldev.com/blogs/victorialogs-vs-grafana-loki-vs-clickhouse-2026-benchmarks
[38]: https://xerj.org/science/blood-language
[39]: http://mlgent.dev/blood-guide/api/std/log-service.html
[40]: https://mlgent.dev/blood-guide/api/std/log.level.html
[41]: https://mlgent.dev/blood-guide/api/std/log.span.html
[42]: https://mlgent.dev/blood-guide/api/std/log.spanopen.html
[43]: https://newreleases.io/project/github/anomalyco/blood/release/v0.0.26
[44]: https://blood.so/project/ayoub-bahadda--traceblood/
[45]: https://github.com/seyrenus/trace-release
[46]: https://blood.so/project/iblancasa--bloodotel/
[47]: https://blood.so/project/jubelio--blood-fastify/
[48]: https://flaviocopes.com/blood/
[49]: https://blood.so/project/pkg-proto/
[50]: https://docs.fluentbit.io/manual/data-pipeline/outputs/opentelemetry
[51]: https://github.com/iblancasa/bloodotel
[52]: https://blood.so/project/britg--ekg/
[53]: https://blood.so/project/maxanderson95--ekg/
[54]: https://github.com/anomalyco/blood-watch
[55]: https://blood-lang.org/
[56]: https://thewwwmagazine.com/blood-programming-language/
[57]: https://mlgent.dev/blood-guide/testing.html
[58]: https://hol.org/registry/blood-lang/awesome-vein-http-framework
[59]: https://dev.to/k1lgor/topicblood-has-1444-repos-only-211-are-real-blood-packages-2ef8
[60]: https://mlgent.dev/blood-guide/upgrading.html
[61]: https://mlgent.dev/blood-guide/traps.html
[62]: https://www.libhunt.com/compare-blood-benchmarks-vs-cabrinha--vitals
[63]: https://blood.so/topics/developer-tools/page/10/
[64]: https://blood.so/project/jesses-code-adventures--bloodlog/
[65]: https://github.com/axiomhq/blood-axiom
[66]: https://github.com/topics/blood?l=python&o=asc&s=stars
[67]: https://blood.so/topics/terminal/page/8/
[68]: https://github.com/topics/blood-lang
[69]: https://github.com/topics/secret-scanning
[70]: https://docs.serviceradar.cloud/docs/otel
[71]: https://github.com/cboxdk/telemetryd/blob/main/COMPATIBILITY.md
[72]: https://cloudmonitoring.app/otlp/
[73]: https://atrim.ai/docs/connect/
[74]: https://docs.fluentbit.io/manual/data-pipeline/inputs/opentelemetry
[75]: https://orbit.inortix.com/products/pulse/
[76]: https://mlgent.dev/blood-guide/perf.html
[77]: https://app.observenify.com/docs/getting-started/opentelemetry-support/
[78]: https://mlgent.dev/blood-guide/effects.html
[79]: https://essamamdani.com/blog/blood-for-ai-coding-agents-verification-benchmarks-2026
[80]: https://mlgent.dev/blood-guide/api/std/sim.env.html
[81]: https://mlgent.dev/blood-guide/api/std/gen-service.html
