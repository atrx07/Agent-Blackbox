# Agent Blackbox roadmap

**Goal:** let a developer answer “What did the agent do, when did it go wrong, and what evidence supports that?” without sending a transcript anywhere. The order below expresses dependencies, not delivery dates. A milestone is complete when its exit check passes, not when its UI exists.

## Engineering constraints

- Keep the engine deterministic, offline and usable without a browser, a database or an LLM. Use TypeScript modules first; split packages only when independent consumers need them.
- Discard arbitrary strings at the provider boundary. Index only sanitized events, keep demo labels outside the canonical trace, and rebuild share artifacts from an allowlist. Never use real sessions in tests, benchmarks, CI, screenshots or issues.
- Preserve evidence. Distinguish observations from derived relationships and estimates. Missing usage, outcomes and parent links are not zero, success or proof of causation.
- Separate the recording from its views. A compact timeline may fold a result into its call; historical replay must never show the outcome before it arrives.

## Milestones

### v0.1 · Local replay — shipped

Claude Code discovery and parsing, scrubbable playback, costs and context, file heatmap and history, basic detectors, anonymous HTML and PNG downloads, and an invented demo. See the [walkthrough](../README.md) and [privacy boundaries](../README.md#privacy-guarantees-and-boundaries).

### v0.2 · Blackbox Core — implemented

[Trace v1 and Node example](TRACE.md) · [Adapter contract tests](../tests/adapters.test.ts) · [Replay tests](../tests/replay.test.ts)

- Define a versioned, provider-neutral trace with local event identity, ordered relative time, typed tool starts and results, and response usage snapshots.
- Move provider parsing behind an adapter contract. Derive the existing UI timeline, retry links and metrics in a shared engine. Keep the demo and local sessions on the same path.
- Document schema evolution and add synthetic golden traces, marker tests and stream/batch equivalence tests.

**Exit check:** a Node consumer can parse and analyze a fixture without importing the web app. Replay of the same input produces identical event identities, counts and findings. Out-of-order tool completions, duplicate records and partial data have explicit tests.

### v0.3 · Persistent index and incremental ingestion — implemented

[Storage design and benchmark results](INDEX.md) · [Recovery tests](../tests/storage.test.ts)

Add an opt-in SQLite index, schema migrations, session-local alias handling, append offsets and atomic checkpoint updates. Handle split UTF-8, partial lines, file truncation, replacement and interrupted writes. Document what is stored, how to delete it, and the tradeoff between privacy and resumability. Avoid storing raw paths or prompts to simplify resumption.

**Exit check:** arbitrary chunking, restart and rotation produce the same sanitized result as a clean parse. Reopening an unchanged collection avoids reparsing it. A user can remove the index without touching source recordings.

### v0.4 · Time-travel debugging — next

Build a reducer for state at event N: files read and edited, pending calls, outcomes, costs and context known so far. Add checkpoints and comparisons between two cursors. Mark compaction boundaries. Reconstruct workspace history only from available evidence; any future Git snapshots require explicit opt-in.

**Exit check:** replaying from a checkpoint matches replaying the prefix from scratch. A call is pending before its result. Later usage corrections cannot change the past.

### v0.5 · Performance profiler

Extract detectors with version, severity, confidence and event references. Investigate retry storms, slow tools, read amplification, edit churn, context spikes and post-compaction rereads. Add declarative rules with bounded evaluation, not executable plugins. Start with evidence-backed incident reports, not unverifiable savings scores.

**Exit check:** each finding links to the triggering events, names its rule, and has both positive and near-miss fixtures. Known gaps and false positives are documented.

### v0.6 · Live monitoring

Tail multiple recordings using filesystem notifications plus reconciliation. Stream sanitized updates over server-sent events with resume cursors, bounded queues and cancellation. Offer opt-in local cost and retry alerts.

**Exit check:** disconnecting, reconnecting or slowing a client does not duplicate completed events, grow memory without bound or block unrelated sessions.

### v0.7 · Other providers and execution graphs

- **Codex:** normalize synthetic local session records, command outcomes and cumulative versus incremental usage.
- **Gemini CLI:** map synthetic history, tool responses and provider-specific accounting. Report unsupported measurements explicitly.
- Model subagents, parallel tools, conversation branches and resumed work. Show observed edges separately from inferred links. Account for overlap when attributing time and cost.

**Exit check:** every adapter passes the same contract suite. A fixture with parallel children preserves ordering, missing parents and join evidence without double-charging usage.

### v0.8 · Developer tools

Expose `sessions`, `inspect`, `analyze`, `watch`, `compare` and `export` through a CLI using the same engine. Add structured filters before temporal queries. Define a portable redacted `.blackbox` format with validated imports, version negotiation and size limits. Evaluate OpenTelemetry mappings without adding a remote exporter by default.

**Exit check:** the CLI and dashboard agree on the same trace. A portable round trip preserves observations and rejects unsupported versions without replaying commands or exposing payloads.

### v0.9 · Comparative analytics

Compare runs with the same task, starting revision and acceptance checks. Show cost, time, verification outcomes and historical trends with pricing versions, missing values and provider caveats. Explore flame graphs, structural fingerprints and context recovery analysis.

**Exit check:** comparisons explain their denominators, never equate unverified work with a passing run, and identify metrics that cannot be compared.

### v1.0 · Distribution and reliability

Ship a documented npm entry point, compatibility policy, privacy threat model, migration and recovery instructions, and reproducible benchmarks. Run synthetic adapter, replay, privacy and browser suites across supported operating systems. Consider an editor interface only after the CLI and browser share a stable public contract.

**Exit check:** a fresh installation can replay a demo offline after setup, analyze a synthetic collection, export a sanitized report and remove generated state on Windows, Linux and macOS.

## Performance goals

See [the v0.3 ingestion benchmark](INDEX.md#reproduce-the-benchmark) for measurements on one synthetic workload. The following are targets, not guarantees.

| Workload | Initial target |
| --- | --- |
| Parse 100 MB of generated JSONL | Under 2 seconds |
| Query 100,000 indexed events | Under 100 ms |
| Scroll a 100,000-event timeline | Virtualized rows; p95 frame time under 20 ms |
| Process an appended event | Under 10 ms median |
| Open 10,000 already indexed sessions | Under 1 second to first page |
| Idle monitor | Under 1% of one CPU core |

Publish the generator seed, corpus shape, hardware, OS, runtime, warm/cold cache conditions, sample counts, percentiles and peak memory with results. Profile before adding workers or native code.

## How to contribute

Each milestone should include tests and a short decision record for consequential tradeoffs. Start with invented minimal fixtures, add a failing case, and compare against a simple reference implementation where possible. Keep CI output free of source payloads. Record intentional schema changes explicitly rather than silently refreshing golden files.
