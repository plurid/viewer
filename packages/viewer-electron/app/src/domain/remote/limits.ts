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
   * Server files copied for their previews at once, for all servers: two keep one large copy from
   * holding up the next, and leave the transfer lane room for the readers that read in ranges.
   */
  previewCacheCopies: 2,
  /** What a copy leaves free on this Mac's disk, beyond its own size. */
  previewCacheSpareBytes: 1024 * MiB,
  /**
   * A file read whole into memory for its preview (64 MB as sizes are shown, in thousands), and
   * all such files held at once.
   */
  previewMemoryFileBytes: 64_000_000,
  previewMemoryTotalBytes: 128 * MiB,
  /**
   * A larger picture, video, sound or PDF is read in the ranges its reader asks for: one server
   * read takes at most this much of a range, and all server previews run at most
   * `previewRangeReads` such reads at once, so what they hold never passes 16 MiB.
   */
  previewRangeReadBytes: 2 * MiB,
  previewRangeReads: 8,
  /** Matches a search on a server keeps: as many as a folder search on this Mac. */
  searchResults: 20_000,
  /**
   * Names a search on a server looks at. A fifth of what a folder search on this Mac reads: every
   * name crossed the connection, and the walk lane is shared with the server Trash's proofs.
   */
  searchVisited: 100_000,
  /** How long a search on a server may hold its walk lane before it stops and says so. */
  searchTimeoutMs: 120 * second,
  /**
   * Folders a search on a server lists. Each is an open, two reads or more and a close: at this
   * bound a tree of small folders costs at most about 40,000 requests, which the items bound
   * alone would not limit.
   */
  searchFolders: 10_000,
  /**
   * How many levels below the searched folder a search goes: deeper than trees people name their
   * files in, and short of where a looping mount makes a path too long for the server.
   */
  searchDepth: 32,
  /**
   * Folders a search lists at once. Requests in flight hide the link's delay; two searches fill
   * the walk lane's sixteen, and never the browse lane a folder's listing uses.
   */
  searchFoldersAtOnce: 8,
  /** A running search reports to its window once a folder is read and this long has passed. */
  searchReportMs: 200,
  /**
   * How long a folder's size on a server is added up before it answers what it counted. Its items,
   * folders and depth are bound as a search's are.
   */
  sizeTimeoutMs: 60 * second,
  /** Folders one measurement lists at once: half of a search's, which it may run beside. */
  sizeFoldersAtOnce: 4,
  /** Measurements running at once on one connection, as on this Mac. */
  sizesPerConnection: 2,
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
  /**
   * The items a folder's copy on a server may hold, the folder itself included: as many as a proof
   * lists, so the copy's Undo can check every item it would move to the server's Trash.
   */
  copyFolderItems: 10_000,
  /** Folders inside the copied folder, one in another: deeper is a loop or a generated tree. */
  copyFolderDepth: 64,
  /** The longest WebDAV address Connect to Server takes: as long as its field. */
  webdavAddressCharacters: 2048,
  /**
   * How long a WebDAV mount may take, the system's sign-in window included: as long as Viewer
   * waits for the answer to an SSH question.
   */
  webdavMountTimeoutMs: 120 * second,
  /** The mount helper's one reply: a mount point in a little JSON. */
  webdavReplyBytes: 4096,
  /** The items one copy or move between this Mac and a server, or between servers, names. */
  transferSources: 1000,
  /** A path on this Mac in bytes, its ending NUL left out (macOS `PATH_MAX` is 1,024). */
  macPathBytes: 1023,
  /** A name on a disk of this Mac in UTF-16 code units, as APFS and HFS+ count them. */
  macNameUnits: 255,
  /**
   * How long a drag of server items is held for its drop: a person holding the pointer still
   * longer starts the drag again.
   */
  dragTokenMs: 2 * minute,
  /** How long a drag's items stay held after its window says it ended, for a drop the end beat. */
  dragAfterEndMs: 10 * second,
});
