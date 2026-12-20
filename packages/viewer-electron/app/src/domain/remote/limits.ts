const second = 1000;
const minute = 60 * second;
const MiB = 1024 * 1024;
const serverPathBytes = 4096;

/** Shared bounds keep transport, desktop policy and presentation in agreement. */
export const remoteLimits = Object.freeze({
  connections: 8,
  savedConnections: 256,
  sshConfigEntries: 4096,
  promptSockets: 32,
  channelsPerConnection: 3,
  requestsPerChannel: 64,
  readBytesPerStream: 8 * MiB,
  packetBytes: MiB,
  codecStringBytes: 64 * 1024,
  codecNameBytes: 4096,
  codecExtensionPairs: 128,
  trashInfoAttempts: 1000,
  trashListItems: 4000,
  proofEntries: 10_000,
  resourceGrants: 256,
  namesPerReply: 10_000,
  listingEntries: 20_000,
  symlinkStatsConcurrent: 16,
  symlinkStatsPerListing: 2000,
  pollFoldersPerConnection: 4,
  pollBaseMs: 5 * second,
  pollMaximumMs: 30 * second,
  pollListingTimeMultiplier: 10,
  metadataTimeoutMs: 30 * second,
  metadataSlowMs: 4 * second,
  transferStallTimeoutMs: 60 * second,
  /** The least time between two progress reports of one transfer. */
  transferProgressIntervalMs: 100,
  /** The names tried for a copy beside its original: "name copy", then "name copy 2". */
  copyNameAttempts: 1000,
  sshConnectTimeoutSeconds: 15,
  sshServerAliveIntervalSeconds: 15,
  sshServerAliveCountMax: 3,
  promptTimeoutMs: 120 * second,
  thumbnailImageBytes: 16_000_000,
  thumbnailsPerConnection: 2,
  previewCacheFileBytes: 256 * MiB,
  previewCacheTotalBytes: 1024 * MiB,
  /**
   * A file read whole into memory for its preview (64 MB as sizes are shown, in thousands), and
   * all such files held at once.
   */
  previewMemoryFileBytes: 64_000_000,
  previewMemoryTotalBytes: 128 * MiB,
  searchResults: 20_000,
  searchVisited: 100_000,
  searchTimeoutMs: 120 * second,
  reconnectDelayMs: Object.freeze([2, 5, 15, 30, 60].map((value) => value * second)),
  reconnectAttempts: 10,
  idleBrowseMs: 5 * minute,
  controlPersistSeconds: 600,
  /** macOS `sun_path`, terminating NUL included. */
  controlPathBytes: 104,
  /** OpenSSH binds a master at `<ControlPath>.<16 random characters>` before renaming it. */
  controlTemporarySuffixBytes: 17,
  /** `ssh -O check` only talks to the local socket; a slower answer is "unknown", not gone. */
  masterCheckTimeoutMs: 5 * second,
  /** OpenSSH's standard error kept for classification, in UTF-16 code units. */
  sshStderrCharacters: 64 * 1024,
  quitTimeoutMs: 2 * second,
  connectionIDMinCharacters: 6,
  connectionIDMaxCharacters: 16,
  connectionNameCharacters: 200,
  serverPathBytes,
  addressCharacters: 3 * serverPathBytes + 1024,
  serverNameBytes: 1024,
  serverPromptCharacters: 2000,
  jumpHosts: 3,
  sshConfigDepth: 4,
  sshConfigBytes: MiB,
});
