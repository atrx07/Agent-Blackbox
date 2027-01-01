# Local index and incremental ingestion

`npm run indexed` opts into a persistent cache of **opened** Claude Code recordings. Startup still discovers files from the filesystem. It does not crawl their contents or prebuild an index of every project. The UI automatically opens the newest recording. `npm start` and `npm run demo` do not open the cache. Stopping indexed mode does not clear prior data.

## What gets stored

The dedicated `~/.agent-blackbox/` directory contains an SQLite database (`index.sqlite`, with a possible transient journal) and a private random 32-byte key (`index.key`). New directories and files request owner-only POSIX permissions. On Windows, use a private user profile with appropriate ACLs. Do not share the directory or put it in a synchronized folder.

| Data | Purpose |
| --- | --- |
| Sanitized [trace v1](TRACE.md) observations in ordered blocks of up to 512 events | Reconstruct the same timeline and findings without reading unmodified transcripts |
| Keyed source tag, file identity, size, creation/modification/change times, random revision | Locate the cached recording, detect replacements and guard concurrent writes |
| Byte offset, keyed prefix tag, event count, clock origin and elapsed time | Resume at the last complete record without renumbering events |
| Per-recording keyed lookup tags and local ordinals | Preserve deduplication, target aliases, parallel tool joins and response usage links |
| Sanitized provisional EOF events | Show the same final row as normal mode even without a line terminator |

No raw prompts, paths, commands, response bodies, provider IDs, malformed lines or partial UTF-8 buffers are stored. Lookup tags use HMAC-SHA-256 with separate recording and identifier domains. File verification stores a keyed tag over the SHA-256 digest of the complete prefix. The key file is separate from SQLite, **not** an OS key vault. This design protects against casually reading raw identifiers, not someone with access to both files testing guesses. Event patterns and dates can still identify a session. The cache is not encrypted, and the database is trusted local application state, not an import format.

## Load algorithm

The picker response includes `X-Blackbox-Index: enabled` or `off`. An indexed recording response indicates its read mode. Open **Local · Indexed** for the corresponding explanation. The API does not expose tags, paths, checkpoint contents or the clock origin.

1. **`initial`** — Capture a new file. Split bytes at CR/LF boundaries before decoding, retaining an unfinished line in memory only. Use the shared recorder to generate IDs and timing.
2. **`hit`** — Matching device, inode, birth time, size, modification time and change time allow a metadata-only source check, followed by SQLite playback. Filesystems with coarse or unreliable metadata can hide same-size rewrites. Clear the cache or launch without indexing if in doubt.
3. **`append`** — When the same file grows, verify every byte through the prior complete-line offset. If the tag matches, restore the recorder and adapter checkpoint and parse only the remaining bytes. This includes the former unterminated line. The cache does **not** assume all growth is append-only.
4. **`rebuild`** — Replacement, shrinkage, a changed same-size fingerprint or a prefix mismatch replaces the old blocks atomically. A renamed file at a new path receives a new source tag. Entries for disappeared paths remain until cleared.

A provisional last row is projected at EOF, but it does not advance the saved checkpoint. When the line is completed, that provisional projection is replaced, not added a second time. A malformed partial line can therefore appear as a skipped row temporarily. Empty files, split multibyte characters and CRLF boundaries are tested.

The index bounds reads to the opening size and checks metadata before committing. A moving source can fail the load; reselect the recording after writes settle. Concurrent requests for the same recording share one pending capture. SQLite transactions update blocks, tail and checkpoints together; a revision check rejects stale writes. A failed transaction leaves the previous revision available. The database uses an application ID and `user_version` with ordered transactional migrations. Unknown versions or an unrelated database fail closed.

## Clear and recover

Stop all indexed servers, then run `npm run index:clear`. It clears recording rows and blocks, vacuums SQLite, and leaves the empty database and key. It does not open the projects directory or delete recordings. To remove all state or recover after key loss or an incompatible format, close the app, check the contents of the dedicated index directory, and remove that directory only. Restarting indexed mode will create a new key and rebuild on demand. This is not secure erasure of backups or filesystem history.

## Reproduce the benchmark

```sh
npm run bench                         # 2,500 synthetic pairs × 5 samples
npm run bench -- 25000 7              # workload below
```

The [benchmark](../benchmarks/ingest.ts) generates a temporary corpus, never reads local sessions, and checks the resulting event and byte counts. Seed 42 selects among 128 invented files in a fixed cycle. Each pair contains a read tool call and its result with a 3,700-character dummy body; every 31st result starting at zero fails. The large workload has 25,000 pairs (50,000 events), 101,683,271 bytes, then an append of 100 pairs (406,910 bytes).

Measured at `40ae8a0` on Windows 11 x64 build 26300, Intel Core Ultra 9 275HX, Node 24.18.0. Seven samples per operation, same process, fresh SQLite connection for each indexed operation. Each sample writes the input immediately before running the direct parser, creating the initial index, reopening unchanged, then appending. Filesystem caches were not flushed. The median is the fourth sorted sample; nearest-rank p95 is the maximum of seven and should not be treated as a stable tail estimate.

| Operation | Median | p95 |
| --- | ---: | ---: |
| Direct parse, no index | 200.38 ms | 213.16 ms |
| First index and load | 631.66 ms | 756.08 ms |
| Reopen unchanged | 17.54 ms | 26.99 ms |
| Verify prefix, parse append and load | 168.84 ms | 184.15 ms |

Peak process RSS across all phases was 323 MiB, not a per-mode memory measurement. Timings include constructing the normalized trace, not directory discovery, connection setup, fixture generation, clearing, UI rendering, HTTP transfer or analysis. These numbers are for one synthetic workload, not guarantees. Smaller records, different storage and larger identifier tables can change the result.

**Tradeoff:** initial indexing costs more than a direct parse. A hit reads no source bytes but still loads the normalized trace. An append parses only the suffix yet reads the whole committed prefix for verification and rewrites the checkpoint tables. Full timeline rendering, replay and lookup state still consume memory proportional to the recording. This is not constant-time tailing or a historical query engine.
