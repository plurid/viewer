# Remote planes spikes: what was measured

This page records the S0 spikes of
[ADR 0023](../adr/0023-remote-planes-over-system-openssh.md#spikes-to-run) that have results: each
one's question, how it was measured, the numbers and what they decide. S1 is a status: what the
tests already show and the check left for a person at the screen. S3 is one check a person made. S4
(NetFS WebDAV) is not recorded here.

The scripts are in
[`tools/remote-spikes/`](../../packages/viewer-electron/app/tools/remote-spikes/). They print plain
tables and keep what they make in a folder from `tools/temporary.ts`. The raw output of the runs
below is kept with them, outside the repository. The runs were made on 2026-12-21 on one Apple
Silicon Mac (Mac16,6, 14 cores) with macOS 15.1 and OpenSSH 9.8p1, while other agents ran tests on
it. Each timing ran three times at different moments; the load average is given beside each run.

## Run them again

From `packages/viewer-electron/app`:

```sh
VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 node --import tsx tools/remote-spikes/readdir.ts
VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 node --import tsx tools/remote-spikes/helper-start.ts
node --import tsx tools/remote-spikes/fsid.ts --local . /private/tmp / /usr/bin /Users /System/Volumes/Data
node --import tsx tools/remote-spikes/fsid.ts <ssh destination> [path...]
```

`readdir.ts` makes about 132,000 empty files the first time; `--fixture <folder>` lists those of an
earlier run again. `helper-start.ts` keeps 30 APFS clones of Electron's bundle, which share their
disk blocks with the original. `fsid.ts` with a destination uses your own SSH configuration and
changes nothing on the server.

## S1 · Master reuse, the askpass relay and Local Network (status)

Nothing was run for S1. The loopback `sshd` tests (`tests/remote-sshd.test.ts`, opt-in with
`VIEWER_TEST_SSHD=1`, run by `pnpm test:full`; they last passed on 2026-12-20 with OpenSSH 9.8 on
macOS 15.1) already show:

- **The master.** Connect starts one `ssh -f -N` with `ControlMaster=yes` and `ControlPersist=600`.
  Viewer never passes `-M`, which the ADR explains, so the spike's `ssh -f -M` is answered by that
  form. One sign-in with a passphrase-locked key: the server's log counts one accepted key.
- **Reuse.** The browse, walk and transfer lanes each list a folder through that master, and so does
  a lane after the idle close shut its channels; the count of sign-ins stays one and nothing more is
  asked.
- **No sign-in without the master.** With every ssh process of the test killed, a channel fails
  instead of signing in, and the automatic reconnect waits for a click (needs sign-in) without
  asking anything.
- **The askpass relay.** The test builds `tools/askpass.swift` with `xcrun swiftc`, and OpenSSH runs
  it for the host key and the passphrase. It reaches the broker over the attempt's private socket
  with its token, and the answers go back the same way. The test's answer function stands in for the
  AppKit sheet.
- **Quit.** Every master ends within two seconds.

Not shown by them: ControlPersist ending an idle master by itself after 600 seconds (a test with a
stand-in runner covers how Viewer reacts), the AppKit secure sheet (its tests replace the native
binding), and Local Network attribution. Loopback is not part of the local network on macOS, and the
tests run under Node, not inside the app, so a person has to check it at the screen.

**The check at the screen.** It needs the packaged direct build, a Mac with macOS 15 or later on
which Viewer has not yet been asked about the local network, and an SSH server on the same local
network (another Mac with Remote Login on, or a Linux machine) that your key signs in to.

1. From the repository root run `pnpm package`. The app is
   `packages/viewer-electron/app/out/Viewer-darwin-<architecture>/Viewer.app`.
2. Open **System Settings → Privacy & Security → Local Network** and note whether Viewer is listed.
   macOS asks an app once; if Viewer is listed, use a user account in which it never ran.
3. Start the app with
   `open --env VIEWER_REMOTE=1 packages/viewer-electron/app/out/Viewer-darwin-<architecture>/Viewer.app`.
   Start it with `open`, not by running its binary in Terminal, so that the question is about Viewer
   and not about Terminal.
4. In **Settings → Servers**, add the server by its local address (such as `192.168.1.20` or
   `build.local`), your user name and your key.
5. Open the server from the sidebar's **Servers** group and click **Connect**.
6. Write down whether macOS asks, whether its question names Viewer (not ssh and not Terminal),
   whether the text under it is Viewer's purpose text (“Viewer connects to SSH servers you choose
   for file browsing and to local model endpoints you choose for AI actions and dictation.”), and
   whether it comes before or after the passphrase sheet. Take a screenshot of it.
7. Click **Allow**. Expect the passphrase sheet on the window, then the server's home folder in the
   plane.
8. Disconnect the server (**Disconnect from …** in the **Servers** group), turn Viewer off in
   **Local Network**, and click **Connect** in the plane again. Expect “Can’t reach …” with the
   server's name, and no sign-in. Write down what the plane says, then turn Viewer back on.
9. Connect to a server that is not on the local network. Expect no question from macOS.

## S2 · `READDIR` pipelining and reply ordering

**Question.** Does OpenSSH's `sftp-server` answer several `READDIR` requests outstanding on one
handle, in what order, with every entry once, and does it ever answer requests out of order? What do
several `READDIR` on one handle, and several folders listed at once, buy? Is eight folders at once a
sound bound for a search on a server?

**Method.** `readdir.ts` starts this Mac's `/usr/libexec/sftp-server` as a child over pipes, as the
`VIEWER_TEST_SFTP_SERVER=1` tests do, read-only and answering only OPENDIR, READDIR, CLOSE, LSTAT,
STAT, REALPATH and the limits request, and talks to it with Viewer's own SFTP client. Its fixture is
three folders of 1,000, 10,000 and 100,000 empty files and a tree of 1,000 folders of 20 entries
each (ten folders in a folder, three levels deep), read once before the timings so that the server
finds them in the file cache.

- **One folder.** Listed as Viewer lists one (`list` in `src/desktop/remote/primitives.ts`: OPENDIR,
  READDIR until END OF FILE, CLOSE), with 1, 2, 4, 8 or 16 READDIR kept outstanding on its handle.
- **The tree.** Walked breadth first with 1 to 32 folders listed at once on one channel, each folder
  as Viewer lists one, one READDIR at a time.
- **Distance.** Pipes on one Mac have no delay, so both were run again through a relay that holds
  every chunk for half a round trip on its way in each direction. This is a model of a link's delay
  and nothing else: no bandwidth limit, no SSH encryption, no channel window. Asked for 20 and 100
  ms, the round trips measured 22 to 24 ms and 102 to 104 ms, because timers fire a little late.
- **Repeats.** Each run took every timing over pipes five times and kept the median, and every
  timing through the model once. Every listing was checked to hold each entry exactly once.

**What the server does.**

- It handles one request at a time and answers in the order it received them. Its debug log
  (`-l DEBUG3`) shows each request's lines together, in the order of their IDs. No reply arrived
  before the reply to a request sent earlier: not with 16 READDIR on one handle, and not with
  READDIR on four handles in turn and an LSTAT between rounds.
- Several READDIR outstanding on one handle are answered with successive parts of the folder, at
  most 100 names each. Put in the order the requests were sent, the parts are those of a listing
  that waits for each reply. Every entry came once, and each READDIR sent after the last part got
  END OF FILE.
- It offers packets of 262,144 bytes. A name costs about 130 bytes in its reply (a 16-byte name, its
  attributes and the `ls -l` line OpenSSH adds), so 10,000 entries are 1.3 MB.

The manual page on this Mac (`man sftp-server`) says none of this: neither the order of replies nor
how many names one holds. It is observed on OpenSSH 9.8p1 only; its source is not on this Mac and
nothing was downloaded. Viewer's client matches every reply to its request by ID, so it does not
need the order.

**One folder**, time to list it with 1 to 16 READDIR outstanding (the median of the three runs'
medians):

| Entries | Round trip   | 1 at a time | 2       | 4       | 8       | 16      |
| ------- | ------------ | ----------- | ------- | ------- | ------- | ------- |
| 1,000   | pipes        | 3.5 ms      | 2.4 ms  | 2.4 ms  | 2.6 ms  | 2.5 ms  |
| 1,000   | 20 ms model  | 327 ms      | 205 ms  | 136 ms  | 113 ms  | 96.6 ms |
| 1,000   | 100 ms model | 1.5 s       | 938 ms  | 619 ms  | 518 ms  | 420 ms  |
| 10,000  | pipes        | 32.0 ms     | 25.2 ms | 25.3 ms | 25.4 ms | 25.4 ms |
| 10,000  | 20 ms model  | 2.4 s       | 1.2 s   | 663 ms  | 357 ms  | 218 ms  |
| 10,000  | 100 ms model | 11 s        | 5.7 s   | 3.0 s   | 1.7 s   | 1.0 s   |
| 100,000 | pipes        | 331 ms      | 263 ms  | 261 ms  | 261 ms  | 261 ms  |
| 100,000 | 20 ms model  | 24 s        | 12 s    | 5.9 s   | 2.9 s   | 1.4 s   |
| 100,000 | 100 ms model | 105 s       | 53 s    | 27 s    | 14 s    | 6.9 s   |

**The tree** of 1,000 folders, time to walk it with 1 to 32 folders listed at once:

| Folders at once | pipes   | 20 ms model | 100 ms model |
| --------------- | ------- | ----------- | ------------ |
| 1               | 144 ms  | 89 s        | 412 s        |
| 2               | 106 ms  | 45 s        | 205 s        |
| 4               | 85.8 ms | 24 s        | 103 s        |
| 8               | 76.6 ms | 12 s        | 52 s         |
| 16              | 73.3 ms | 6.0 s       | 26 s         |
| 32              | 71.9 ms | 3.0 s       | 14 s         |

**Runs.** Run 1 began at 05:43 UTC with a load average of 7.5 over one minute, run 2 at 06:07 with
3.3 and run 3 at 06:32 with 3.2; within the runs it went from 1.9 to 8.1. Over pipes the three runs'
medians differed by up to 17 % for 10,000 entries or more and up to 12 % for the tree; the folder of
1,000 entries lists in about 3 ms, where a few tenths of a millisecond make up to 30 %. With the 20
ms model they differed by up to 11 %, as its round trip measured 22 to 24 ms, and with the 100 ms
model by up to 2.4 %. The order observations were the same in all three runs.

**Conclusions.**

- **Eight folders at once is a sound bound.** Over pipes the server is the limit: eight already
  brings the walk from 144 ms to 77 ms, and 32 only to 72 ms; more requests wait at the server. Over
  a link the walk is bound by round trips, four per folder, and its time halves with every doubling
  up to 32: 1,000 folders take 12 s at eight with the 20 ms model and 52 s with the 100 ms model,
  where a search's 120 seconds reach about 2,300 small folders. Sixteen at once would halve that
  time, and would fill the walk lane's sixteen with one search. A listing that sent its second
  READDIR without waiting for the first reply, and did not wait for CLOSE, would need two round
  trips per folder instead of four; that is reckoned, not measured.
- **Pipelined READDIR is worth building for big folders on distant servers.** With 16 outstanding, a
  folder of 10,000 entries took 0.22 s instead of 2.4 s with the 20 ms model, and 1.0 s instead of
  11 s with the 100 ms model; one of 20,000 entries, Viewer's listing limit, would take about 2 s
  instead of 22 s at 100 ms. Over pipes it saves a fifth. To keep small folders cheap, a listing can
  send one READDIR first and keep 8 or 16 outstanding once a reply comes back with 100 names,
  stopping at the first END OF FILE; the surplus is at most 15 requests per folder. Sixteen per
  listing and eight listings at once would pass a channel's 64 requests, which the client queues.

**Still open.** Other SFTP servers: one that read a folder from two threads at once could give parts
in another order or worse, which only a test against it shows. A real link: its bandwidth (at 10
Mbit/s the 2.6 MB of a 20,000-entry listing take about 2 s by themselves), SSH's channel window and
encryption. A folder the server has to read from its disk.

## S3 · A drag between two windows

**Question.** Does a drag that starts in one window of Viewer reach another one with its own types,
and can the drop there read its token?

**Method.** A person ran `pnpm try 74` ([Try a feature](../development/features.md)) on 2026-12-21:
the packaged direct build of that day (Electron 45.1.0) on macOS 15.1, against its container (Debian
13.8, OpenSSH 10.0p2). With the pointer, they dragged `robots.txt` from the server's folder in one
window onto a folder of this Mac in another. Listeners in the second window recorded what the drag
and the drop carried.

**Result.** `application/x-viewer-server-items` and `application/x-viewer-server-from-…` were there
during the drag, and the drop read the token of 36 characters. The file was copied to this Mac, and
the server kept its own.

**What it decides.** A drag between windows works as built. The rule of
[ADR 0023](../adr/0023-remote-planes-over-system-openssh.md) stays: nothing depends on the types
arriving, so a drag that lost them would do nothing. This was one drag on one macOS version; a later
Electron or macOS is checked the same way.

## S5 · The filesystem ID from `statvfs` (macOS part)

**Question.** The server Trash moves an item only when its folder and the Trash's `files` folder
give the same nonzero `fsid` from `statvfs@openssh.com` (`usable` in
`src/desktop/remote/server-trash.ts`). Does that value tell filesystems apart, and does it stay?

**Method.** `fsid.ts --local` started this Mac's `/usr/libexec/sftp-server` over pipes, read-only
and answering only REALPATH, LSTAT and statvfs, twice per run, and asked each path; `df` named its
volume. It ran twice, 25 minutes apart, so the server started four times. Nothing was mounted, made
or attached for it.

| Path                                                                     | Volume                                             | fsid                 | Same as the home |
| ------------------------------------------------------------------------ | -------------------------------------------------- | -------------------- | ---------------- |
| the home folder, `/System/Volumes/Data`                                  | `disk3s5`, Data                                    | `0x100000d`          | yes              |
| `/Users`, `/Applications`, `/usr/local` (firmlinks)                      | `disk3s5`, Data                                    | `0x100000d`          | yes              |
| `/private/tmp`, and `/tmp`, a link to it                                 | `disk3s5`, Data                                    | `0x100000d`          | yes              |
| `/` and `/usr/bin`                                                       | `disk3s1s1`, the sealed system snapshot            | `0x1000013`          | no               |
| `/Volumes/Local`, a link to `/`                                          | `disk3s1s1`                                        | `0x1000013`          | no               |
| `/System/Volumes/VM`, `/Preboot`, `/Update`                              | `disk3s6`, `disk3s2`, `disk3s4`                    | three other values   | no               |
| `/System/Volumes/xarts`, `/iSCPreboot`, `/Hardware`                      | `disk1s2`, `disk1s1`, `disk1s3`, another container | three other values   | no               |
| `/Volumes/com.apple.TimeMachine.localsnapshots`, `/Volumes/.timemachine` | `disk3s5` (plain folders, nothing mounted)         | `0x100000d`          | yes              |
| `/dev`                                                                   | `devfs`                                            | `0xffffffff8f91371d` | no               |

**Findings.**

- The fsid is the device number of the volume a path is on: `0x100000d` is 16777229, the device `df`
  and `stat` give for the Data volume.
- APFS volumes of one container report different values: Data, the system snapshot, VM, Preboot and
  Update are five filesystems to the Trash, as a rename between them would fail.
- A firmlinked path reports the volume it is on, Data, and not the system volume that holds the
  firmlink. A link is followed, so `/tmp` reports `/private/tmp`.
- `stat` gives the files of the system volume the Data volume's device number (the two form one
  volume group); statvfs gives the snapshot its own. So the fsid tells the system volume from Data
  where `st_dev` does not.
- Every APFS volume reports the whole container's size (994.7 GB): size can't tell volumes apart,
  the fsid can.
- devfs gives a 64-bit value with the sign of a 32-bit one carried into its upper half. Viewer
  compares the values whole, as bigints, so that is no problem.
- The values were the same at each of the four server starts.

**Conclusion.** On a macOS server the home and `~/.local/share/Trash` are both on the Data volume,
so the server Trash works there. An item on the system volume, on another APFS volume of the same
container or on another disk gives another fsid and is refused, which is right: its rename into the
Trash would fail.

**Still open, and who can close it.** These need servers this Mac is not: anyone with such a server
runs `fsid.ts <destination>` against the home, the Trash places and an item's folder, and records
the table here.

- ext4 and xfs: one nonzero value per filesystem, the same for every folder of it.
- btrfs: whether subvolumes give different values. A home and its Trash in one subvolume must agree;
  a nested subvolume, such as one made for snapshots inside the home, must differ, since a rename
  across subvolumes fails.
- zfs: whether each dataset gives its own value.
- NFS homes: whether the client's statvfs gives a nonzero value, the same for the item's folder and
  the Trash folder of one export. Zero on both is refused as unknown, so a home on NFS would have no
  server Trash.
- The same filesystem mounted twice (bind mounts, containers): statvfs reads the filesystem, so the
  values would agree, but Linux refuses a rename between two mounts. Viewer would then write the
  Trash record and report the failed rename. An item that is itself a mount point is judged by its
  folder in the same way.
- tmpfs, overlayfs and FUSE filesystems (sshfs, rclone): what they give.
- A value after a restart or a remount: the Trash compares two values read in the same moment, so
  this matters only if a value is ever kept.

## S6 · Starting the askpass helper

**Question.** OpenSSH starts the askpass helper for every question it asks. Is the Swift
`viewer-askpass` quick enough, and would Electron's own binary run as Node
(`ELECTRON_RUN_AS_NODE=1`) do as well?

**Method.** `helper-start.ts` builds `tools/askpass.swift` as `tools/build-helpers.ts` does
(`xcrun swiftc -O` for macOS 14; 83,920 bytes) and writes a JavaScript relay that does the same work
for Electron 45.1.0 from `node_modules`. Each helper started 30 times from Node with the environment
Viewer gives it, connected to a private socket the script answered at once, sent the question with
the attempt's token and printed the answer. First byte is when the answer reached the script; exit
is when the helper had ended. `/usr/bin/true` shows what starting any process costs here. Cold is
the first run of a fresh APFS clone of the binary, for Electron of its whole bundle: a new file,
none of it in the file cache, never run before. Warm is the same file again, after one run that is
not counted. The helpers took turns, run by run. No window opened.

| Helper                  | Start | First byte, median     | First byte, p95        | Exit, median           | Exit, p95              |
| ----------------------- | ----- | ---------------------- | ---------------------- | ---------------------- | ---------------------- |
| viewer-askpass (Swift)  | cold  | 106 (97 to 108)        | 116 (116 to 333)       | 106 (98 to 108)        | 117 (116 to 333)       |
| Electron 45.1.0 as Node | cold  | 1,620 (1,536 to 1,648) | 1,693 (1,642 to 2,311) | 1,628 (1,543 to 1,658) | 1,700 (1,649 to 2,319) |
| viewer-askpass (Swift)  | warm  | 6.2 (5.6 to 7.0)       | 8.5 (6.4 to 8.7)       | 6.5 (5.9 to 7.3)       | 8.9 (6.8 to 9.0)       |
| Electron 45.1.0 as Node | warm  | 46 (45 to 52)          | 53 (47 to 62)          | 54 (52 to 58)          | 61 (54 to 68)          |
| `/usr/bin/true`         | warm  |                        |                        | 3.1 (3.0 to 3.2)       | 3.5 (3.4 to 4.6)       |

Milliseconds: the median of the three runs' values, with the lowest and highest of them. Run 1 began
at 06:05 UTC with a load average of 4.5 over one minute, run 2 at 06:31 with 3.3, and run 3 at 06:56
with 3.7, which rose to 9.7 during its cold runs as other tests started; that run gave the high p95
values.

**Conclusion.** Warm, the Swift helper relays a question and ends in about 6.5 ms, 3.4 ms more than
`/usr/bin/true`; Electron run as Node takes about 54 ms. The first run of a new copy, close to what
the first question after an install or an update meets, costs about 0.1 s for the Swift helper and
about 1.6 s for Electron. A sign-in asks once or twice, so either would do once warm, but Electron's
first start is a pause a person notices. The numbers keep the ADR's choice, and something else rules
Electron out: the packaged Viewer turns off Electron's `RunAsNode` fuse (`forge.config.ts`), so its
binary could be a helper only with that fuse on, which would let any program run its own JavaScript
with Viewer's signature and permissions. The Swift helper stays.

**Not measured.** A start right after a restart (emptying the file cache needs root), an Intel Mac,
and the helper inside the signed and notarized app: the build here is signed ad hoc by the linker.
