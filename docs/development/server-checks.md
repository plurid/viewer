# Qualify server planes at the screen

These checks are for a person at a packaged direct build, against real servers, before the
`VIEWER_REMOTE=1` gate of [remote planes](../research/remote-planes.md) comes off (package 14). The
tests cover the services: the fake-server tests in every run, and the loopback `sshd` tests
(`VIEWER_TEST_SSHD=1`, see [testing](testing.md)) against a real OpenSSH server. What they cannot
show is what a person sees and does: sheets and native questions, the Keychain, a network that goes
away, a real link's speed, and how each screen reads. The [user guide](../guides/servers.md) is what
the screens should match.

Work as [usability qualification](usability.md) asks: keep generated fixtures, and leave removal on
this Mac to the person's explicit approval. On a server, use a folder made for these checks; Viewer
moves items only within it and to the Trash of the account there.

## Before you start

`pnpm try <number>` prepares most of these checks: it opens the packaged app with sample files where
the check starts, prints its steps and records your answer. Server A and server B are then one
OpenSSH container on this Mac; see [Try a feature](features.md#try-one). The rest of this section is
for the checks it does not prepare, and for a run against servers of your own: a container on this
Mac says nothing about a slow or distant link.

- Build with `pnpm package`. While the gate exists, start the build from the repository root with it
  on:

  ```sh
  VIEWER_REMOTE=1 packages/viewer-electron/app/out/Viewer-darwin-arm64/Viewer.app/Contents/MacOS/Viewer
  ```

- **Server A**: an SSH server whose host key this Mac does not know yet, that takes a key with a
  passphrase and a password, with a test account. A server you run or this Mac with **Remote Login**
  on (System Settings → General → Sharing, off again afterwards) both work. In the account's home
  make a folder `viewer-checks` with: JPEG and PNG pictures, one picture over 16 MB, a text file, a
  video and a PDF each over 64 MB, another file over 64 MB (`.bin`), a few levels of subfolders, a
  hidden folder, a link to a folder, a link to its own folder, a folder the account can't read
  (mode 000) and a name with spaces and non-ASCII letters, such as `Raport ș 100%`.
- **Server B**, for checks 10, 62 and 75: a server reachable only through a jump host.
- **A WebDAV server** over `https://` whose certificate this Mac trusts, with a test account.
- **An agent client**, from **Settings → Agents**, with **Metadata and discovery**, **Read file
  contents**, **Navigate without review** and **Propose changes**, for checks 52 to 55 and 66.
- A Terminal window signed in to server A, to change things there outside Viewer.

For each session record the candidate hash, the macOS version, each server's system and OpenSSH
version, the checks run, their result and what was seen. Keep screenshots and notes in a timestamped
evidence folder outside the repository, without personal file contents.

## Connection and sign-in

1. **Save a server.**
   - Setup: no saved servers.
   - Steps: in **Settings → Servers**, choose **Add Server…**, fill in **Name**, **Host**, **User**
     and **Key file**, choose **Add Server**.
   - Must see: the server's row with its address and **Not connected**; the server under **Servers**
     in a files plane's sidebar; no connection and no question.
2. **Trust a new host key.**
   - Setup: server A's key is not in `~/.ssh/known_hosts`.
   - Steps: click server A in the sidebar; press **Return** at the question; click again and choose
     **Trust Host Key**.
   - Must see: a sheet on the window clicked in, **First connection to “A”** with the key type and
     fingerprint; **Return** cancels and nothing connects; **Trust Host Key** connects and the
     folder lists.
3. **Sign in with a key's passphrase.**
   - Setup: a key with a passphrase, not held by `ssh-agent`.
   - Steps: connect; type a wrong passphrase, then the right one; disconnect and connect again.
   - Must see: **Passphrase for key “name”** with a secure field; a wrong one asks again or ends at
     **A needs you to sign in**; the right one connects; the second connection asks again, unless
     your `ssh` setup adds keys to the agent.
4. **Sign in with a password.**
   - Setup: a server that takes passwords, with no key for it.
   - Steps: connect, type the password; disconnect and connect again.
   - Must see: **Password for “user”**; it connects; the second connection asks again.
5. **Questions go to the window that clicked.**
   - Setup: two Viewer windows.
   - Steps: connect from the second window; then close that window while its question is open.
   - Must see: the sheet on the second window only; closing it ends the question and the attempt.
6. **A changed host key stops the connection.**
   - Setup: a host alias whose known hosts file holds another key for server A (`UserKnownHostsFile`
     in a test `ssh_config`).
   - Steps: connect; choose **Try Again**.
   - Must see: **A presents a different host key** with the key's type and fingerprint; no way to
     connect from Viewer.
7. **A dropped connection reconnects without asking.**
   - Setup: connected, a folder of server A open.
   - Steps: turn the network off for a minute, then on; repeat and choose **Stop Trying**.
   - Must see: **Reconnecting to A…** with the time it was lost; back to the folder with no
     question; **Stop Trying** leaves **Not connected to A**.
8. **An unreachable server says so.**
   - Steps: save a server with a host that does not exist; connect.
   - Must see: **Can’t reach** with the address and **Try Again**.
9. **Nothing connects at launch.**
   - Steps: with a server folder and a server terminal open, quit and start Viewer again.
   - Must see: **Not connected to A** with **Connect**, the terminal at **Start Terminal**, no
     question and no connection until a click.
10. **A jump host.**
    - Setup: server B with **Jump hosts** set.
    - Steps: connect; then make the jump host unreachable and connect again.
    - Must see: B's folder lists; with the jump host down, a failure that waits for a click.
11. **Connect to Server with an SSH address.**
    - Steps: in **Connect to Server…**, type `ssh://user@hostA/path/in/viewer-checks`, then an
      address of a server not saved.
    - Must see: the saved server connects and opens that folder; the other address says where to add
      the server.

## Browsing and previews

12. **List and Grid.**
    - Steps: open `viewer-checks`; choose **Grid View**; scroll; move with the arrow keys; choose
      **List View**; click empty space below the files; type the first letter of a name that others
      share, and type it again.
    - Must see: **Name**, **Date Modified**, **Kind** and **Size** in the list; thumbnails for the
      pictures as their tiles come into view, the icon for the picture over 16 MB and every other
      item; the arrows move a tile, and a row up and down; the click clears the selection, the
      letter selects the first name that starts with it and then the next.
13. **Hidden items, Refresh and Copy Server Path.**
    - Steps: **⇧⌘.**; **Refresh**; select a file, **Copy Server Path**, paste in a text field.
    - Must see: the hidden folder shown and hidden again; `user@host:/path` pasted.
14. **A change made elsewhere shows.**
    - Steps: in Terminal on server A, create a file in the open folder.
    - Must see: the file in the list within half a minute, without **Refresh**.
15. **Preview small files.**
    - Steps: open the text file and a picture.
    - Must see: a preview plane beside the folder, **Reading name from A…**, then the file.
16. **A video over 64 MB plays from ranges.**
    - Steps: open it; play; seek near the end; watch the network in Activity Monitor.
    - Must see: it plays and seeks; the bytes received stay far below the file's size.
17. **A PDF over 64 MB scrolls from ranges.**
    - Steps: open it and scroll to its last page.
    - Must see: pages appear as they are reached.
18. **Another file over 64 MB is refused.**
    - Must see: **Too large to preview** and "Viewer previews files up to 64 MB from a server. This
      one is …" with its size.
19. **A file the account can't read.**
    - Setup: a file with mode 000.
    - Must see: **Can’t show this file** with "The server does not let this account read it."
20. **A file that changes while shown.**
    - Steps: with the text file shown, change it in Terminal; with the video playing, overwrite it.
    - Must see: the text read again; the video read again from its new version, or stopped with "It
      changed on the server while Viewer read it."; never a mix of the two versions.
21. **A preview out of view reads nothing.**
    - Steps: move a preview plane out of view, then bring it back.
    - Must see: **Preview paused** while out of view; the file once back.
22. **A preview follows its file.**
    - Steps: rename the shown file with **Rename…**; then rename it in Terminal; then move a shown
      file to the server's Trash with **Move to Server Trash…**.
    - Must see: the plane under the new name, nothing read again; "It is no longer on the server."
      after the outside rename; "It was moved to the server’s Trash." after the move.

## Changes and Undo

23. **Rename a file, a link and a folder.**
    - Steps: **Rename…** on each; try `a/b` as a name; **⌘Z** three times.
    - Must see: each renamed; the refusal "Enter a name the server can use: without “/”, and not “.”
      or “..”."; each name back after Undo, the folder's contents with it.
24. **Rename onto a taken name.**
    - Steps: rename a file to the name of another; choose **Skip**; again, **Keep Both**; again,
      **Replace** and confirm; **⌘Z**.
    - Must see: **File Operations** opens at the question; Skip changes nothing; Keep Both gives
      another name; Replace puts the other item in the account's Trash first; Undo puts the renamed
      item back, then the other one.
25. **Duplicate a file, a link and a folder.**
    - Steps: **⌘D** on each; duplicate the `.bin` file and cancel it in **File Operations**; **⌘Z**
      on a finished copy.
    - Must see: `name copy` beside each; the progress of the large copy; after Cancel no partial
      file under a visible name, its part in the account's Trash; Undo moves the copy to that Trash.
26. **Move to the server's Trash and Undo.**
    - Steps: **⌘⌫** on a file; press **Return** at the question; choose **Undo** in the notice;
      repeat on a folder.
    - Must see: **Move to the Trash on A?** with "Viewer deletes nothing on a server."; the notice
      “name” is in the Trash on A; the item back after Undo; in Terminal, the item in
      `~/.local/share/Trash/files` (or `~/.viewer-trash/files`) with its record in `info`.
27. **Put an item back from Server Trash.**
    - Steps: **Server Trash…**; **Put Back** on an item; **Done**.
    - Must see: the items with their folders; the item back in its folder, listed at once; no way to
      empty the Trash.
28. **A Trash that can't take the item.**
    - Setup: a folder on another disk of the server, or a read-only one.
    - Steps: **Move to Server Trash…** on an item there.
    - Must see: "Viewer can’t move “name” to the server’s Trash." with the reason and "Nothing was
      removed."; the item still there.
29. **Undo while disconnected, and after a restart.**
    - Steps: rename a file; disconnect; **⌘Z**; connect; **⌘Z**. Rename again; quit; start Viewer;
      connect; **⌘Z**.
    - Must see: "Connect to this server first." with Undo still offered; Undo works once connected,
      and after the restart.
30. **A folder's move and its Undo.**
    - Setup: a preview of a file inside a folder that holds files and subfolders.
    - Steps: rename the folder; **⌘Z**.
    - Must see: the preview follows to the new place and back; Undo brings the folder back with
      everything in it.

## Search

31. **Filter without Subfolders.**
    - Steps: **Search This Folder…**; type part of a name.
    - Must see: the folder's items filtered at once, no **Searching folders…** line.
32. **Search with Subfolders.**
    - Steps: turn on **Subfolders**; search `viewer-checks` for a name in several levels.
    - Must see: matches arriving with their folders; **Partial coverage** with "1 folder could not
      be read."; the links listed and the search ending, the link to its own folder included; the
      hidden folder searched only after **⇧⌘.**.
33. **The account's Trash is left out.**
    - Steps: search the home folder for a name in the Trash.
    - Must see: no match from the Trash and "The Trash of your account on the server is not
      searched."
34. **Cancel, change and close.**
    - Steps: start a long search; **Cancel search**; start it again and change the query; **Close
      search**.
    - Must see: each stops the search under way; the old results gone.
35. **A large tree and a slow link.**
    - Setup: a tree of more than 100,000 items, and a link slowed with a network conditioner.
    - Steps: search it; meanwhile open other folders of the same server.
    - Must see: a bound such as "Stopped after 100,000 items." or the time bound; the other folders
      list without waiting for the search. Note how long it took.
36. **Disconnect during a search, and tags.**
    - Steps: disconnect while a search runs; then search for `tag:red`.
    - Must see: "Connect to this server first."; "Finder tags are kept on this Mac. Items on a
      server have none to search for."

## Terminals

37. **Start a terminal in a folder.**
    - Steps: **Open Terminal Plane** in `Raport ș 100%`; **Start Terminal**; run `pwd`.
    - Must see: **Terminal on A**; the shell in that folder. Repeat with bash, zsh and fish as login
      shells where the server has them.
38. **A folder that can't be entered.**
    - Steps: open a terminal plane on a folder, remove access to it in Terminal, start it.
    - Must see: "Viewer couldn’t open this folder on the server, so the shell starts in your home
      folder."
39. **Full-screen programs and keys.**
    - Steps: run `top` and `vi`; resize the plane; press **Control-C**.
    - Must see: the program fills the plane and follows its size; keys reach the server.
40. **The connection ends under a terminal.**
    - Steps: disconnect; choose **Connect to A** in the terminal; quit and start Viewer again.
    - Must see: "The connection to A ended."; a new shell after connecting; after the restart,
      **Start Terminal** and no shell until chosen.

## WebDAV

41. **Mount, remember the password, eject.**
    - Steps: **Connect to Server…** with the `https://` address; sign in and choose to remember;
      **Eject** under **Volumes**; connect again.
    - Must see: the macOS sign-in window, not Viewer's; the volume opened in the plane; Eject
      unmounts it; the second time no password is asked.
42. **A wrong password.**
    - Must see: "host refused the sign-in. Check the name and password, then connect again." with
      the host's name.
43. **Cancel.**
    - Steps: **Cancel** in the macOS window; then connect and close Viewer's dialog while macOS
      asks.
    - Must see: "The sign-in was canceled. Nothing was mounted."; nothing mounted either time.
44. **The same folder twice.**
    - Steps: connect to a mounted folder again.
    - Must see: the mounted volume opened, nothing mounted a second time.
45. **Refused addresses.**
    - Steps: an `http://` address; an address with `user:password@`; a server with an untrusted
      certificate.
    - Must see: "Viewer mounts WebDAV servers only over https://. Over http://, your password and
      your files would cross the network unencrypted."; "Viewer does not keep passwords in
      addresses. Enter the address without it; macOS asks for the password."; "host did not show a
      certificate this Mac trusts, so nothing was mounted."
46. **Rename and Trash on the volume.**
    - Steps: rename a file there; move one to the Trash.
    - Must see: the rename; the item in the volume's Trash, or "name was not moved: this volume has
      no Trash, and Viewer never deletes items."

## Disconnect and Quit

47. **Disconnect ends what uses the server.**
    - Setup: a folder, a video playing from ranges, a search running and a terminal, all on A.
    - Steps: the eject button beside A in the sidebar.
    - Must see: **Not connected to A**; "The server went away while Viewer read it."; the search
      ended; "The connection to A ended."
48. **Quit ends every connection.**
    - Steps: quit with two servers connected; in Terminal, look for `ssh` processes of Viewer's.
    - Must see: none left after a few seconds.
49. **Remove a server.**
    - Steps: **Remove Server…** in **Settings → Servers**.
    - Must see: "Viewer forgets this server and disconnects from it. Nothing on the server
      changes."; its planes say **This server is no longer saved**.
50. **Nothing is deleted on a server.**
    - Steps: after checks 23 to 30, list `viewer-checks` and the account's Trash in Terminal.
    - Must see: every item either in its folder or in the Trash; nothing gone.
51. **The Store build has no servers.**
    - Setup: a Mac App Store build, when there is one.
    - Must see: no **Servers** in Settings or the sidebar; a server address in **Connect to
      Server…** says "Folders on SSH servers open in the direct download of Viewer."

## What agents are refused

52. **Server planes are not an agent's.**
    - Setup: a server folder open in the active plane; the agent client connected.
    - Steps: ask the agent for the context, the planes and the commands it may propose.
    - Must see: no server plane, path or command in its answers.
53. **Server paths are refused.**
    - Steps: have the agent read the metadata and the content of a server file by its
      `viewer-sftp://` place, and search it.
    - Must see: each refused; nothing read from the server.
54. **Server commands are refused.**
    - Steps: have the agent propose `server-rename`, `server-trash`, `server-terminal` and
      `server-search`.
    - Must see: each refused before any review opens; nothing changes on the server.
55. **Server terminals and sign-in are the person's.**
    - Steps: have the agent write to a terminal on server A; have it navigate a window it drives to
      a server folder.
    - Must see: the write refused; the navigation refused; no sign-in sheet and no connection.

## Transfers

For these checks, pair a plane of a folder of this Mac with a plane of server A's `viewer-checks`:
**View Side by Side** in **⌘K**, then server A in the sidebar of one of the two planes. Keep **File
Operations** open, and **Show Hidden Files** on in A's plane.

56. **A large file each way.**
    - Setup: a file of 1 GiB on this Mac, `large.bin` (`mkfile 1g large.bin` in Terminal), and
      another on A, `big.bin`.
    - Steps: select this Mac's `large.bin`, choose **Copy to viewer-checks**; once it is done, put
      the cursor on A's `big.bin` and choose **Copy to** this Mac's folder. Compare each copy with
      its original by `shasum -a 256`; on this Mac, run `xattr -p com.apple.quarantine big.bin`.
    - Must see: a **Copy** job naming the item and the folder it goes to, A's as `user@host:…`; the
      line "… of 1.1 GB transferred" moving while it runs and ending at "1.1 GB of 1.1 GB
      transferred"; no `.large.bin.viewer-copy-…` left in A's folder; the same checksums; a
      quarantine mark with `Viewer` in it. Note how long each way took.
57. **Cancel half way.**
    - Steps: start the upload of check 56 again, into another folder of A; choose **Cancel
      operation** at about half; then the same for a download into another folder of this Mac.
    - Must see: the upload **Canceled** with "The part already copied is in the Trash of your
      account on the server."; nothing of it in A's folder, its part under its hidden name in
      `~/.local/share/Trash/files` (or `~/.viewer-trash/files`); the download **Canceled**, nothing
      under its name on this Mac, its part in this Mac's Trash in a `Viewer incomplete transfer …`
      folder; the original untouched both times.
58. **A taken name, with each answer.**
    - Setup: a `notes.txt` on this Mac and another `notes.txt`, with other contents, in A's folder.
    - Steps: copy this Mac's `notes.txt` to A; choose **Skip**; again, **Keep Both**; again,
      **Replace** and confirm; **⌘Z**. Then copy A's `notes.txt` to this Mac and answer the same
      way.
    - Must see: **File Operations** at "“notes.txt” already exists." with "Replace moves the
      existing item to the Trash of your account on the server first." toward A and "Replace moves
      the existing item to the Trash once its replacement is ready." toward this Mac; Skip changes
      nothing; Keep Both makes `notes copy.txt`; Replace puts the replaced file in the Trash of its
      own side; Undo brings the replaced file back and puts the copy in that Trash.
59. **A move each way, and its Undo.**
    - Steps: select a file on this Mac, choose **Move to viewer-checks**; **⌘Z**. Put the cursor on
      a folder of A that holds files and subfolders, choose **Move to** this Mac's folder; **⌘Z**.
      Then move a file from the folder of check 28, on another disk of A, to this Mac.
    - Must see: the copy on A and the original in this Mac's Trash; Undo brings the original back
      first, then the copy goes to A's Trash. The folder on this Mac with all it holds and the
      original in A's Trash with its record in `info`; Undo puts it back on A and the copy in this
      Mac's Trash. From the other disk, a **Failed** job that ends with "The copy is in place, and
      the original stays where it was.", both items in place and **Undo Move** offered.
60. **A folder with links.**
    - Setup: on this Mac, a folder `linked` with subfolders, a link to a file inside it, a link to
      its own folder, a link to `/etc/hosts` and a file with a Finder tag.
    - Steps: copy `linked` to A; list it there with `ls -lR`; copy A's `linked` back to another
      folder of this Mac; list it with `ls -lR@`.
    - Must see: on A, the links as links with the same targets, the link to its own folder copied
      once, and "1 item in “linked” has Finder tags, which the server does not keep. Its copy there
      has its contents, permissions and date."; back on this Mac, the same links, the one to
      `/etc/hosts` pointing to this Mac's, and every file with `com.apple.quarantine`.
61. **A name the other side can't hold.**
    - Setup: on this Mac, a file whose name is 130 letters `ș` (260 bytes); on A, a folder `docs`
      holding `README` and `Readme`, which needs a disk that tells case apart, as Linux's do.
    - Steps: copy the file to A; copy A's `docs` to this Mac.
    - Must see: the file's name in quotes, then "was not copied. Its name is longer than the server
      takes (255 bytes)."; "“docs” was not copied. It holds “README” and “Readme”, whose names this
      Mac’s disk does not tell apart."; nothing made on either side, hidden names included.
62. **A copy between two servers, and within one.**
    - Setup: A and B connected; a plane of A's `viewer-checks` paired with a plane of B (**Pair
      With…**).
    - Steps: copy A's `large.bin` to B, with Activity Monitor's **Disk** tab open; move a small file
      from A to B and **⌘Z**; then pair two planes of A, at `viewer-checks` and a subfolder, and
      copy and move a file between them; with both planes at `viewer-checks`, copy a file there.
    - Must see: the progress line moving; Viewer writing nothing near 1 GB on this Mac; the same
      checksum on B; the move's original in A's Trash and back after Undo; within A, the copy and
      the move done, the copy into its own folder named `name copy`.
63. **A transfer beside a job of this Mac.**
    - Steps: start the upload of check 56 again; while it runs, **Duplicate** (**⌘D**) a file in a
      folder beside the one `large.bin` is in; then **Rename…** the `large.bin` being sent.
    - Must see: the duplicate done at once, beside the upload; the rename **Waiting** until the
      upload ends, then done; the upload's copy whole on A.
64. **Disconnect during a transfer.**
    - Steps: start the upload of check 56 again and disconnect A with the eject button in the
      sidebar; connect, start the download, disconnect; then the same with a move.
    - Must see: each job **Failed**, saying the connection is gone (such as "Connect to this server
      first."); the upload naming the part it may have left in A's folder under its hidden name; the
      download's part in this Mac's Trash; each move's original where it was.
65. **Quit while a transfer runs.**
    - Steps: start the upload of check 56; quit; choose **Keep Viewer open**; quit again, **Wait for
      them**. Start Viewer, start the upload again, quit, **Cancel them and quit**, start Viewer.
      Last, start the upload, force Viewer to quit in Activity Monitor and start it again.
    - Must see: "A file operation is still in progress." with **Wait for them**, **Cancel them and
      quit** and **Keep Viewer open**; Keep Viewer open changes nothing; Wait quits once the upload
      is done; after Cancel, the job listed as ended with no part under a visible name on A; after
      the forced quit, a failed job with "Interrupted operation. Completed items were kept. Review
      the recorded source, destination and any temporary transfer before retrying." and **Recovery
      paths** naming the item, its place on A and the hidden part; no connection until a click.
66. **Transfers are the person's.**
    - Steps: have the agent client propose `copy-to-server-pair`, `move-to-server-pair`,
      `server-copy-to-pair` and `server-move-to-pair`; have it ask for a copy of a file of this Mac
      to a `viewer-sftp://` place of A.
    - Must see: each refused before any review opens; none of the four in the commands it is
      offered; nothing made on A.

## Clipboard and drag

The review can't drag with the pointer, so these are the first real drags. Use the pair of the
transfer checks, and for checks 74 to 76 a second window (**⌥⌘N**) with a plane of this Mac and a
plane of server A side by side.

67. **Copy and paste each way.**
    - Steps: select a file in A's plane, **⌘C**; select this Mac's plane, **⌘V**. Copy a file of
      this Mac, then **⌘V** in A's plane. Do both again from **Edit → Copy** and **Edit → Paste**,
      then from the right-click menu of the item and of the empty space, then once with **⌥⌘V**.
    - Must see: one **Copy** job each time, then one **Move**; the file in the plane's folder; for
      the move, the original in the Trash of its own side.
68. **What other apps get.**
    - Steps: **⌘C** on a file of A, then paste in TextEdit and in a Finder window. Copy a word in
      TextEdit, then **⌘V** in a Viewer folder of this Mac.
    - Must see: the address, `user@host:/path`, in TextEdit; nothing pasted in Finder; after the
      word is copied, the server's file is not pasted.
69. **⌘D and ⌘⌫ on a server.**
    - Steps: select a file of A; **⌘D**; select the copy; **⌘⌫** and confirm. Then the same from
      **File → Duplicate** and **File → Move to Trash…**.
    - Must see: the duplicate beside the file; **Move to the Trash on …?** before anything moves;
      the item in A's Trash.
70. **Drag from a server to this Mac.**
    - Steps: drag a file from A's plane onto this Mac's plane; again onto a folder's row there;
      again holding **⌘**.
    - Must see: a **+** at the pointer and the row under it highlighted; a **Copy** job, then with
      **⌘** no **+** and a **Move** job.
71. **Drag to a server, from Viewer and from Finder.**
    - Steps: drag a file of this Mac's plane onto A's plane, then onto a folder's row there; drag a
      file from a Finder window onto A's plane; drag one with **⌘**; select several files of this
      Mac's plane and drag them onto a folder's row there, twice.
    - Must see: an upload each time, as a **Copy**; with **⌘** a **Move**, the original in this
      Mac's Trash. For several files, one card under the pointer with their number and size; beside
      it, "Copy to … on …", and the second time, for a copy of more than a few seconds, about how
      long it takes; at the drop, that line sinks into the folder; the new rows glow once where they
      are listed.
72. **Drag within a server.**
    - Steps: all in A's plane. Drag a file onto a folder's row; again holding **⌥**. Drag a file
      over a folder's row, then onto the empty space below the rows, and let go. Drag a folder over
      another folder's row, then back onto its own, and let go. Repeat the first in **Grid View**.
    - Must see: a **Move**; with **⌥** a **Copy**; "Already in …" beside the pointer over the empty
      space; "A folder cannot go inside itself" over its own row. In these two nothing is marked,
      the card goes back where it came from and there is no job. In **Grid View**, tiles highlight
      as rows do.
73. **Where a server's item can't go.**
    - Steps: drag a file of A onto Finder, the Desktop, a TextEdit window, the sidebar, a terminal
      plane, and a plane of a server that is not connected.
    - Must see: nothing made, no text put in, no job.
74. **A drag between windows, to this Mac.**
    - Steps: drag a file of A from the first window onto the second window's plane of this Mac, and
      drop it. `pnpm try 74` watches the drag for you; without it, run the two listeners below in
      the second window's console first.
    - Must see: the types `application/x-viewer-server-items` and
      `application/x-viewer-server-from-…` during the drag; a 36-character token at the drop; the
      row highlighted; one **Copy** job. If nothing highlights, the types were lost between the
      windows. "That drag has ended. Drag the item again." means the token was.

      ```js
      addEventListener('dragover', (e) => console.log([...e.dataTransfer.types]), true);
      addEventListener(
        'drop',
        (e) => console.log(e.dataTransfer.getData('application/x-viewer-server-items')),
        true,
      );
      ```

75. **A drag between windows, to a server.**
    - Steps: drag a file of A from the first window onto a folder's row in the second window's plane
      of A; again with **⌥**; then onto a plane of server B.
    - Must see: a **Move**; a **Copy**; a **Copy**.
76. **The clipboard between windows.**
    - Steps: **⌘C** on a file of A in the first window; **⌘V** in the second window's plane of this
      Mac.
    - Must see: one **Copy** job and the file in that folder.

## Copies for previews

77. **A file that needs a copy.**
    - Setup: in `viewer-checks`, an archive and a text file each over 64 MB, a HEIC picture, a
      SQLite database and a file over 268 MB that needs a copy, such as a `.zip`.
    - Steps: open each; look at the data folder's `server-preview-copies` with `ls -la` while one is
      open; **Cancel** one half way.
    - Must see: "Copying “…” from … to this Mac for its preview…" moving, then the file; the folder
      at mode `drwx------`, files at `-rw-------` under random names; "Viewer previews files up to
      268.4 MB from a server." for the largest; after **Cancel**, no part left there.
78. **Copies go at Disconnect and at Quit.**
    - Steps: open two of them, **Disconnect**; connect, open them again, quit; open one again, then
      end Viewer with `kill -9` and start it again.
    - Must see: the folder empty after each, the last time once Viewer has started; a file of your
      own put in that folder left where it is.

## Several items, new folders and views

79. **Make a folder.**
    - Steps: **⇧⌘N** in a folder of A; try `a/b`, then `Drafts`; make `Drafts` again and choose
      **Keep Both**; **⌘Z** twice. In **Columns View**, open a folder and press **⇧⌘N** there.
    - Must see: **New Folder on A**; the refusal of `a/b`; the new folder selected; a second one
      under another name; both gone after Undo and in the account's Trash; in Columns, the folder
      made in the open column.
80. **Get Info.**
    - Steps: **⌘I** on a file, a folder and a link; compare with `ls -ln` in Terminal.
    - Must see: the address, kind, size, date, permissions, and the owner and group as numbers; for
      the link, where it points; nothing that can be edited.
81. **Several items at once.**
    - Steps: in a folder of A, select three items with **⌘**-click, then with **⇧**-click, then by
      dragging a box from empty space. Press **⌘D**, then **⌘Z**; press **⌘⌫**, confirm, then
      **⌘Z**. Copy them with **⌘C** and paste them in a folder of this Mac; drag them there too.
    - Must see: "3 selected" with their size below the list; one job for each action, and one Undo
      that puts all three back; "3 items" in the question and in the notice; all three pasted; "3
      items" on the card of the drag.
82. **The keys and views of a folder on this Mac.**
    - Steps: in a folder of A, press **Return** on an item, **Escape**, then **⌘↓**; **→** and **←**
      on a folder in the list; **Space** on a file. Choose **Columns View** and open two folders;
      choose **Gallery View** in a folder of pictures; choose **Group by Kind**; hide a column and
      drag the edge of another; quit and start Viewer again, and connect.
    - Must see: a rename, then the item opened; the folder opened in its place and closed; **Quick
      Preview**; a file's preview at the end of the columns; the picture over its strip; headings by
      kind; the plane's view kept after the restart; the folders of this Mac with their own view as
      before.
83. **Space on a folder.**
    - Steps: in a folder of A, press **Space** on a folder that has folders inside; press **↓** a
      few times; choose the button beside the path and paste it in a text field; choose **Open**.
      Press **Space** on a folder of this Mac. Press **Space** on a server folder with many
      thousands of files and close the card before its size is there.
    - Must see: the size, the items, the address, the date and what is inside; the next items in
      their turn, each folder with its own card; `user@host:/path`; the folder opened in the same
      plane; the same card for this Mac, with **Created** too; the list still quick after the card
      closed.

## Results

Record each session's results here, with checks not run marked **not observed**.

### By script

`tests/native/server-checks.ts` goes through the checks that need no person: the packaged app, in
hidden windows, against the container of `pnpm try`, reading the result from the server's disk as
well as from the screen. It needs Docker running, takes under a minute and prints each check with
its result. A failed one leaves a picture. From `packages/viewer-electron/app`:

```sh
VIEWER_TEST_PRESERVE=1 VIEWER_TEST_NO_REMOVAL=1 node --import tsx tests/native/server-checks.ts
```

A group's name after it runs that group alone. A pass there covers the main path of a check, not all
of it. These parts stay with a person:

- 7: a network that goes away, and **Stop Trying**. The script ends the session on the server.
- 11: an address of a server that is not saved. 13: **Copy Server Path**, which uses the clipboard.
- 20: a video that changes while it plays. 22: a move to the Trash under an open preview.
- 25: the file, the link and the canceled copy. 34: **Cancel search** and **Close search**.
- 37: zsh and fish. 39: `top`, `vi` and a resized plane. 48: two servers at once.
- 57, 60 and 64: the way from the server. 58 and 59: one direction each.
- 63: the rename that waits. 77: **Cancel**, and files other than an archive.

| Check                                              | Candidate                           | macOS | Server                                                     | Result          | Findings                                                                                                                                                                                                                                 |
| -------------------------------------------------- | ----------------------------------- | ----- | ---------------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, 7 to 11, 13 to 15, 18 to 20, 22 to 40, 47 to 50 | `3d4d4865` and the changes after it | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass, by script | See [By script](#by-script) for what a script leaves out. It found two faults, fixed since: a terminal showed ș as `M-HM-` on a server without this Mac's locale, and a failed move showed no reason unless **File Operations** was open |
| 2 to 6, 12, 16, 17, 21, 41 to 46, 51 to 55         |                                     |       |                                                            | Not observed    |                                                                                                                                                                                                                                          |
| 56 to 61, 63, 64                                   | `3d4d4865` and the changes after it | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass, by script | Files of 208 MB, not 1 GiB; both checksums matched                                                                                                                                                                                       |
| 62, 65, 66                                         |                                     |       |                                                            | Not observed    |                                                                                                                                                                                                                                          |
| 67                                                 | `c2c4572c`                          | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass            | By the Edit menu, the keys and **⌘K**. A server’s folder had no right-click menu; it has one since                                                                                                                                       |
| 68-70                                              |                                     |       |                                                            | Not observed    |                                                                                                                                                                                                                                          |
| 71                                                 | `1de18ee3`                          | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass            | Answered as one pass for the whole check, with no notes                                                                                                                                                                                  |
| 72                                                 | `20ef9456`                          | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass            | A move and an ⌥ copy arrived. The refusal showed only at the bottom of the window, and stayed there through the moves after it; since changed, so the two refused drops are worth another look                                           |
| 73                                                 | `3c506729`                          | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass            | Answered as one pass for the whole check, with no notes                                                                                                                                                                                  |
| 74                                                 | `d8307f69`                          | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass            | The types and the token crossed; the file was copied and the server kept its own                                                                                                                                                         |
| 75                                                 | `853051d1`                          | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass            | A move and an ⌥ copy within server A, and a copy to server B with no key held; the copies kept their dates                                                                                                                               |
| 76                                                 | `3c506729`                          | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass            | `robots.txt` copied from the server’s window and pasted into a folder of this Mac                                                                                                                                                        |
| 77, 79, 80                                         | `3d4d4865` and the changes after it | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass, by script |                                                                                                                                                                                                                                          |
| 78                                                 |                                     |       |                                                            | Not observed    |                                                                                                                                                                                                                                          |
| 81                                                 | `70e17f18`                          | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass            | Answered as one pass for the whole check, with no notes                                                                                                                                                                                  |
| 82                                                 | `70e17f18`                          | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass            | **Space** on a folder did nothing, on a server and on this Mac alike; it shows the folder’s card since, which is check 83                                                                                                                |
| 83                                                 | `3d4d4865` and the changes after it | 15.1  | OpenSSH 10.0p2 on Debian 13.8, the container of `pnpm try` | Pass, by script |                                                                                                                                                                                                                                          |
