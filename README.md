# Agent Blackbox

**A local flight recorder for coding agents.** Replay a Claude Code session, find repeated failures, and see which files were edited between attempts. No cloud service, telemetry, or API keys.

![Synthetic walkthrough: scrub to a failed checkout test, jump to its retry, and inspect the preceding edit and file history](docs/replay.gif)

In this synthetic session, the checkout test fails at **01:32** and again at **03:37**. Open **Insights → Repeated failed command**, jump to the retry, then select the preceding edit to see the history of **validation.ts**.

[Try the demo](#setup) · [Static screenshots](#screenshots) · [Privacy](#privacy-guarantees-and-boundaries) · [Roadmap](docs/ROADMAP.md)

## Setup

Use **Node.js 22.18+** (Node 24 recommended), npm, and a recent browser with `Object.groupBy` and CSS `light-dark()` support. From the checkout, install the development tools once:

```sh
npm ci --ignore-scripts --no-audit --no-fund
```

Start with the synthetic demo (no transcript discovery):

```sh
npm run demo
```

Or launch with local Claude Code recordings:

```sh
npm start
```

Open **http://127.0.0.1:4317**. Use that exact address, not `localhost`. Set `PORT` in the environment to change the port. Stop with Ctrl+C. The install may contact the npm registry for TypeScript and type definitions; after installation the app builds and runs offline.

| Command | What it does |
| --- | --- |
| `npm run demo` | Launches with just an invented checkout debugging session, without scanning the Claude directory. |
| `npm start` | Scans `~/.claude/projects/**/*.jsonl` for session metadata. Opens the most recently modified recording, or the demo if none are found. |
| `npm run indexed` | Opt in to a persistent local SQLite index for opened recordings. |
| `npm run index:clear` | Clear indexed recordings and checkpoints. Stop indexed servers first. |
| `npm run bench` | Compare direct, cold indexed, warm and append loads on temporary synthetic data. |
| `npm test` | Type-checks, builds, and runs the parser, HTTP, analysis and export tests against synthetic data. |
| `npm run build` | Compiles TypeScript into `dist/`. |

## Optional SQLite index

[Design, recovery and reproducible benchmark results](docs/INDEX.md)

**The default launch and demo do not open the index.** Use `npm run indexed` to cache the recordings you open, including the automatically selected first session. Click **Local · Indexed** for the most recent read status. The synthetic demo is never indexed. Node may print an experimental SQLite warning on some versions.

- On an unchanged file, Blackbox loads normalized events without reading transcript contents. When a recording grows, it verifies the earlier bytes before parsing the new and unfinished lines. Reselect to refresh; this is not live tailing. If the file changes during capture, retry after the writer pauses.
- The private `~/.agent-blackbox/` directory holds `index.sqlite` and a separate `index.key`. The database stores anonymous trace events, the initial clock timestamp, size and filesystem metadata, offsets, and keyed lookup tags for paths, file targets, commands and identifiers. It does not store original strings or incomplete lines. **This is pseudonymization, not encryption.** Protect both files. Someone with the key and database can test guesses. Do not sync, share or commit them.
- Cached entries can outlive deleted or renamed transcripts. Stop the server and run `npm run index:clear` to clear all entries. This leaves the empty database and key. To fully reset, or recover from a missing key or incompatible database, close Blackbox and remove only its dedicated index directory after checking its contents. Neither method modifies transcripts or guarantees forensic erasure.

## Replay a session

1. **Sessions** groups recordings by project alias and last modified date in local time. The synthetic demo is always available. Restart the server to discover new files; reselect a session to reread it.
2. **Session timeline** lets you step through actions, play at one event per second, drag the scrubber, or filter to failures, retries, edits and other event types. The slider advances by event, not wall time. The clock shows elapsed minutes and seconds. Select a row for timing, usage and retry links. Tool results are folded into their calls, including parallel results joined by ID.
3. **Token usage** switches between context per response and cumulative tokens. Hover for exact counts, click to jump, or use the arrow keys and Enter on the graph. The table button shows exact values without relying on color.
4. **Insights** lists patterns worth investigating. Open one and select an occurrence to jump to it. These are heuristics, not proof of waste.
5. **File heatmap** ranks files by total read and edit calls. Columns group events in order into at most 12 windows. The colors mean 0, 1, 2 and 3+ touches per window. Select a file for its complete recorded history, not a diff of its contents.
6. **Export HTML** downloads a standalone, script-free report with summary metrics, linked findings and a redacted timeline. **Summary card** previews a 1200 × 630 PNG of aggregate counts, duration and estimated cost. Neither action publishes anything.

## Screenshots

Only the built-in synthetic demo is pictured.

![Desktop replay showing token usage, failed commands, insights and file activity](docs/replay.png)

<details>
<summary>Mobile layout and cumulative usage</summary>

<img src="docs/mobile.png" width="320" alt="Mobile replay of the synthetic checkout session">
</details>

## Privacy guarantees and boundaries

- The server binds only to IPv4 loopback. It checks Host and Origin, rejects cross-site browser requests, sets `no-store`, and serves an allowlist of assets. No analytics, cloud models, external fonts, CDNs or outbound app requests.
- Discovery reads directory entries and file metadata. Only a selected recording is streamed for parsing. The process reads, but never modifies, transcripts. It never runs recorded commands or opens files named in their contents. No raw lines or source paths are logged, cached in a database or returned by an API.
- The parser builds a new allowlisted representation. Local prompts, replies, thinking, diffs, tool output, commands, unknown tool names, original IDs, filenames and paths are not displayed. Aliases like `File 01` and `Command 02` preserve equality within a recording. The readable examples are added **only** by the in-code demo generator. Unindexed comparisons use process memory. Indexed comparisons use the keyed tags described above.
- The local UI receives anonymous project/session labels, modification times, relative event timing, known tool/model categories, counts and results. Exports are rebuilt from metrics and categories, with fresh target aliases in HTML and no dates, original IDs or descriptive text. Patterns and timing may still identify a session. Review downloads before sharing.
- The service is not authenticated. Other processes or users with local access may be able to read the sanitized endpoints. Do not forward the port or expose it through a proxy. Protect the original transcript directory and downloads separately. Browser extensions and operating-system backups are outside the app's control.
- Never contribute real transcripts, logs or private screenshots. JSONL files are ignored by Git except for the named synthetic fixture. Build new examples from scratch.

## Architecture

[Blackbox Core: trace v1](docs/TRACE.md) describes the adapter contract and shows how to replay an event prefix from Node without launching the UI.

```text
Claude JSONL or synthetic generator
  → streaming Claude adapter → TraceV1 → replay → Timeline
  → read-only loopback HTTP API → TypeScript replay UI
  → derived metrics, histories and insights → local HTML / PNG downloads
```

- `src/server.ts` indexes session metadata and maps ephemeral UUIDs to files. `GET /api/sessions` lists recordings; `GET /api/sessions/:id` returns a sanitized trace. The API never takes a filesystem path.
- `src/storage/` handles optional byte-offset ingestion, resume checkpoints and transactional SQLite storage. Cached and uncached playback use the same adapter and reducer.
- `src/core/timeline.ts` defines `Timeline`, `Activity` and `Usage`. `src/model.ts` adds the picker and demo display types. `src/adapters/claude.ts` normalizes user and assistant content blocks, skips malformed lines, deduplicates UUIDs and tool IDs, and emits separate calls, results and usage snapshots. `src/core/replay.ts` derives retry links and keeps the last snapshot per response at the selected cursor. `src/demo.ts` feeds synthetic lines through the same adapter.
- `src/core/analysis.ts` derives metrics and findings. `web/app.ts` handles navigation and replay, `web/charts.ts` draws the graph and heatmap, and `web/export.ts` builds offline share artifacts. The browser uses native modules and no runtime dependencies.
- `tests/fixtures/synthetic.jsonl` includes split responses, parallel tool calls, a retry, unknown metadata and a deliberately truncated final line. Tests check that marker text cannot cross the adapter or export boundary.

### Counting and pricing

Context is recorded input tokens plus cache reads and writes. Cumulative tokens sum that context and output across responses, including repeated cached tokens. This is not the number of unique tokens or a live measurement of the remaining context window. Missing usage is not inferred from text.

Estimated USD uses a static standard API rate table, **not** a subscription invoice. Per million tokens:

| Recognized family | Input | Output | Cache read |
| --- | ---: | ---: | ---: |
| Opus 5.5 / 5.6 | $4 | $20 | $0.20 |
| Opus 4.6–4.8 / 5 | $5 | $25 | $0.50 |
| Sonnet 5 / 5.5 / 5.6 | $2 | $10 | $0.10 |
| Sonnet 4.6 or unknown model (flagged fallback) | $3 | $15 | $0.30 |
| Haiku 4.5 | $1 | $5 | $0.10 |

Cache writes use 1.25× input pricing, or 2× for explicitly reported one-hour writes. Discounts, speed tiers, provider differences and separate tool charges are not modeled. Update `src/adapters/claude.ts` and `src/core/analysis.ts` together as IDs and prices change.

### Detection rules and limits

- **Repeated reads:** at least three reads of the exact same file path in one recording.
- **Repeated failed command:** at least two error results for the exact same command. A retry is the next call with the same tool and target after a failure, even if it succeeds. For edits the comparison is by file, not patch content.
- **Long tool loop:** at least eight consecutive calls without a prompt or assistant event. Legitimate batches may qualify.
- The MVP treats each JSONL file as one recording, including nested subagent files. It preserves file order rather than rebuilding conversation branches. Missing timestamps use the last elapsed time; missing results remain unconfirmed. Unsupported records are skipped. Large traces can take time and memory because the normalized event list and timeline rows are held in memory.

## Roadmap

See the [engineering roadmap](docs/ROADMAP.md) for release milestones, acceptance checks and performance targets.

- **Codex:** add a local session discovery adapter, synthesize fixtures for reasoning boundaries, command outcomes and usage snapshots, and normalize them into the same `TraceV1` model without carrying over payloads.
- **Gemini CLI:** add a local history reader, map tool responses and model usage to shared event types, and test its privacy boundary with invented recordings.
- Next: historical state and comparison between two replay cursors. Later: live tailing, virtualized timelines and versioned pricing. Keep new providers offline and exports allowlist-based.
