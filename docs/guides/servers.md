# Work with folders on servers

Use this guide to open folders on an SSH server in a files plane: browse them, preview files, search
for names, make folders, rename, duplicate and move items to the server's Trash, copy and move items
between this Mac and a server, and open a terminal there. It also covers mounting an `https://`
WebDAV folder through macOS.

**Find it:** **Viewer → Settings…** (**⌘,**), then **Servers** · **Servers** in the sidebar of a
files plane · **⌘K** for **Connect to Server…** and every server command

Servers are in the direct download of Viewer on macOS, not the Mac App Store build. There a server's
plane says "This copy of Viewer does not connect to servers" and "Folders on SSH servers open in the
direct download of Viewer."

Viewer connects with the Mac's own `ssh`. In the words of **Settings → Servers**: "Viewer connects
with the Mac’s own ssh, so the keys, agents and options in ~/.ssh work as they do in Terminal. It
keeps no passwords: it asks when it connects."

## Save a server

1. Choose **Viewer → Settings…** (**⌘,**), then **Servers**, then **Add Server…**.
2. Fill in the fields under **New server**:
   - **Name**: "How Viewer lists the server." For example, `Build box`.
   - **Host**: "A host name, an address, or a Host from ~/.ssh/config."
   - **User**: "Empty uses the name ssh would use in Terminal."
   - **Port**: leave it empty for the port `ssh` would use, usually 22.
   - **Key file**: "Empty lets ssh choose a key, as in Terminal."
   - **Jump hosts**: "Servers to connect through, in order, separated by commas."
   - **Start folder**: "Empty starts in the folder the server opens."
3. Choose **Add Server**. The server shows under **Servers** in the sidebar of every files plane.

To change a server, open its row in **Settings → Servers**, edit the fields and choose **Save
Changes**.

### Remove a server

Use any of these; each opens the server's row in **Settings → Servers** at the question "Remove
“Build box”?":

- Right-click the server under **Servers** in the sidebar and choose **Remove Build box…**.
- Press **⌘K** in a plane of the server and type `remove server`.
- Choose **Remove Server…** in the server's row.

The question says "Viewer forgets this server and disconnects from it. Nothing on the server
changes." In any other plane, **⌘K** offers **Server Settings…**, which lists every saved server.

## Connect and sign in

Viewer connects only when you click. It never connects at launch, and a server's planes restored
after Viewer starts again wait for you.

1. In a files plane, click the server under **Servers** in the sidebar. Viewer connects, then opens
   the server's start folder. **Connect** in **Settings → Servers** connects too.
2. Answer the questions the connection asks. Each opens on the window you clicked in:
   - **First connection to “Build box”** shows the server's key fingerprint: "Trust it only if it
     matches the fingerprint the server’s administrator gives you." Choose **Trust Host Key** only
     when it matches. **Cancel** is the default, so **Return** never trusts a key.
   - **Passphrase for key “id_ed25519”** asks for your key's passphrase: "Enter it to connect to
     “Build box”."
   - **Password for “al”** asks for the account's password.
   - **Build box asks:** shows any other question the server asks, such as a verification code.
3. Wait for the dot beside the server to turn on. The plane lists the folder.

Viewer hands each answer to `ssh` and keeps none of them. A connection that drops tries again by
itself without asking anything: the plane says **Reconnecting to Build box…**, gives the time the
connection was lost and says "Viewer is trying again." Choose **Stop Trying** to stop.

You can also choose **Connect to Server…** in **⌘K** and type the saved server's name or an address
such as `ssh://al@build.example.com/srv/site`. An address that is not a saved server says where to
add it: "build.example.com is not a saved server yet. Add it in Settings → Servers, then connect:
Viewer saves servers only there."

### When a server can't be reached

The server's plane says what went wrong and offers one thing to do:

| The plane says                              | Do this                                                                                                                                                                                |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Not connected to Build box**              | Choose **Connect**.                                                                                                                                                                    |
| **Build box needs you to sign in**          | Choose **Sign In…**: "Viewer asks for the password or the key’s passphrase on this window."                                                                                            |
| **Build box is offline**                    | Choose **Try Again** once the server is back.                                                                                                                                          |
| **Can’t reach Build box**                   | Check the address, your network, and that the server accepts SSH connections, then choose **Try Again**. **Server Settings…** opens the address to change it, or to remove the server. |
| **Build box presents a different host key** | Viewer will not connect. If the server was reinstalled, remove its old key from `~/.ssh/known_hosts`, then choose **Try Again**.                                                       |

## Browse a server's folders

A server's folder works as a folder of this Mac does in a files plane:

- **⌘↓** or a double-click opens the selected folder or file; **⌘↑** goes to the **Parent Folder**.
  **Back** and **Forward** are in **⌘K** and on a mouse's side buttons. **Return** renames.
- **→** opens a folder in its place in the list, and **←** closes it.
- **⌘**-click adds an item to the selection, **⇧**-click takes all up to it, a drag from empty space
  draws a box around several, and **⌘A** selects all. The line below the list counts them and gives
  their size.
- Right-click an item for its menu: **Open**, **Quick Preview**, **Rename…**, **Copy**, **New
  Folder…**, **Get Info…**, **Move to Server Trash…** and the rest by group. Right-click empty space
  for the folder's.
- Type the first letters of a name to jump to it, or one letter again and again to go through the
  names that start with it. Click empty space, or press **Escape**, to clear the selection.
- **Show Hidden Files** (**⇧⌘.**) lists names that start with a dot.
- **Refresh** lists the folder again. **Copy Server Path** copies the selected item's place on the
  server, such as `al@build.example.com:/srv/site/notes.txt`.

### Choose a view

**List View**, **Grid View**, **Columns View** and **Gallery View** are the views of a folder on
this Mac, and **Group by** and **Sort by** arrange the items as they do there. In the list, drag a
heading's edge to resize its column, and right-click the headings to choose the columns.

- Pictures in JPEG, PNG, WebP, AVIF, GIF or TIFF of up to 16 MB show their thumbnail in **Grid
  View** and **Gallery View**. Every other item shows its icon.
- **Columns View** and **Gallery View** preview the selected file once the selection rests on it. A
  file over 20 MB waits: the preview gives its size and offers **Show Preview**.
- The view belongs to the plane, and goes with it from folder to folder. Viewer saves none for a
  server's folder. **Reset This Folder’s View** in **⌘K** returns the plane to your settings.

The **Map** view, lenses, Finder tags and Git status are for folders of this Mac.

### See an item's details

Select an item and choose **Get Info…** (**⌘I**). It gives the item's address, kind, size and date
modified, its permissions, such as `rw-r--r-- (644)`, and where a link points. A server names the
owner and the group by number only. Nothing there changes the item.

### See what a folder holds

Select a folder and press **Space**. Its card gives its size, how many items it holds, its address
with a button that copies it, the date it was changed and what is inside, as for a folder of this
Mac. **Calculate Size** in **⌘K** measures the selected folders and shows the sizes in the list.

Viewer adds the size up by listing every folder inside, over the connection you have. It stops after
100,000 items, 10,000 folders or a minute, and then says "More than 3.2 GB". It also stops when you
close the card. The server's top folder is measured only when you choose **Calculate Size**.

### What a plane lists

A server sends no news of changes, so Viewer looks at a folder in view again every few seconds, and
less often while nothing changes. A change Viewer makes itself shows at once.

A plane lists the first 20,000 items of a folder and says "The first 20,000 items are shown. This
folder holds more." when there are more.

## Preview a file

Open a file to read it in a preview plane beside the folder. The plane says "Reading notes.txt from
Build box…" while it reads. **Space** shows the selected file in **Quick Preview** over the folder;
the arrow keys there go to the next item, and **Space** closes it.

- A file of up to 64 MB is read whole.
- A larger video, sound or PDF is read in parts, as you play or scroll it.
- An archive, a SQLite database, an Office or PostScript document, a HEIC, RAW or TIFF picture, and
  a text, code or data file over 64 MB are copied to this Mac first, up to 268 MB (an Office
  document up to 64 MB). The plane says "Copying “backup.zip” from Build box to this Mac for its
  preview…" with how far it is and **Cancel**. Of a text file that large it then shows the
  beginning.
- Any other file over 64 MB shows **Too large to preview**: "Viewer previews files up to 64 MB from
  a server. This one is 120 MB."

Viewer keeps those copies in a private folder of its own, which only your account can open, and
takes them away when you disconnect or quit. They hold at most 1.1 GB together: the one shown
longest ago makes room for the next.

When a file can't be shown, the plane says **Can’t show this file** and why, such as "The server
does not let this account read it.", "It is not a regular file." or "The server went away while
Viewer read it." Choose **Try Again** to read it again.

A preview follows its file:

- When Viewer renames the file, or a folder that holds it, the plane shows it under its new name.
- When the file changes on the server, the plane reads it again.
- When the file goes, the plane says "It was moved to the server’s Trash." or "It is no longer on
  the server."

A preview plane out of view reads nothing: it says **Preview paused** and "Bring this plane into
view to read the file from the server."

## Make folders, rename, duplicate and move to the Trash

These commands act on what is selected in a server's folder. Each one runs as a file operation, and
**Undo File Operation** (**⌘Z**) takes the latest one back. For several items it is one operation,
with one Undo: an item that can't be done says why, and the rest go on. One operation takes up to
1,000 items.

### Make a folder

1. Choose **New Folder…** (**⇧⌘N**). The folder is made in the one the plane shows, or in the open
   column in **Columns View**.
2. In **New Folder on Build box**, type its name and choose **Create**. The new folder is selected.

When an item already has the name, **File Operations** asks: **Skip** makes nothing, and **Keep
Both** gives the new folder another name. Its **Undo** moves the folder to the server's Trash while
it is still empty.

### Rename an item

1. Select the item and press **Return**, or choose **Rename…**.
2. In **Rename “notes.txt” on Build box**, type the new name and choose **Rename**. A name with `/`,
   or `.` or `..`, is refused: "Enter a name the server can use: without “/”, and not “.” or “..”."
3. When another item already has the name, **File Operations** opens at the question. Renaming to
   `plans.md` there says "“plans.md” already exists." and "Replace moves the existing item to the
   Trash of your account on the server first." Choose **Skip**, **Keep Both** or **Replace**.
   **Replace** asks **Replace existing item?** before it does anything.

### Duplicate items

Select files, links or folders and choose **Duplicate** (**⌘D**). Each copy appears beside its
original, named as a copy on this Mac is, such as `notes copy.txt`. **Undo** moves the copies to the
server's Trash.

### Move items to the server's Trash

1. Select the items and choose **Move to Server Trash…** (**⌘⌫**).
2. Read **Move to the Trash on Build box?**: "“notes.txt” will be moved to the Trash of your account
   on Build box.", or for several, "3 items will be moved to the Trash of your account on Build
   box." Choose **Move to Trash**.
3. The plane says "“notes.txt” is in the Trash on Build box." Choose **Undo** there to put it back.

The Trash of your account is `~/.local/share/Trash` on the server, or `~/.viewer-trash` when that
one can't take the item. When neither can, nothing moves and Viewer says why, such as "Viewer can’t
move “notes.txt” to the server’s Trash. The server’s disk is read-only. Nothing was removed."

### Put an item back

1. Choose **Server Trash…** in **⌘K**. **Trash on Build box** lists what the Trash holds, each with
   the folder it came from.
2. Choose **Put Back** beside the item. "An item goes back to the folder it was removed from."
3. Choose **Done**.

### Undo while disconnected

An Undo stays offered while the server is disconnected. Running it then says "Connect to this server
first." Connect, then choose **Undo File Operation** (**⌘Z**) again.

## Copy and move between this Mac and a server

A copy or a move with a server runs as a file operation, as a copy on this Mac does. It goes from a
folder of this Mac to a server's, from a server to this Mac, between two servers, or between two
folders of one server.

### Start a copy or a move

1. In a files plane of this Mac, choose **View Side by Side** in **⌘K**. A second plane of the
   folder opens beside it, and the two planes are a pair. **Pair With…** pairs any two files planes.
2. In one plane of the pair, click the server under **Servers** in the sidebar. That plane shows the
   server's folder; the other stays on this Mac.
3. Choose what goes where, in **⌘K**:
   - From this Mac: select items in its plane and choose **Copy to** or **Move to** with the other
     plane's folder, such as **Copy to site**. At the server's top folder, `/`, the command names
     the server: **Copy to Build box**.
   - From the server: select items in its plane and choose **Copy to** or **Move to** with the
     folder of this Mac, such as **Move to Projects**.

The same commands copy and move between the planes of two servers, and between two folders of one
server. They are offered while every server they name is connected. They have no key: **⌃⌘C** and
**⌃⌘X** copy and move between folders of this Mac only.

### Copy, paste and drag

The keys of a folder of this Mac work in a server's folder too:

- **Copy** (**⌘C**) copies the selected items. **Paste Here** (**⌘V**) pastes them into the folder
  of the plane you are in, on a server or on this Mac, in this window or another. **Move Copied
  Items Here** (**⌥⌘V**) moves them there instead.
- Files copied on this Mac, in Viewer or in Finder, paste into a server's folder the same way.
- Drag items from a server's plane to a folder of this Mac or of a server, or drag files from a
  plane of this Mac or from Finder to a server's plane. Drop on a folder's row to put them inside
  it.

A drag within one server moves. A drag between this Mac and a server, or between two servers,
copies. Hold **⌥** to copy or **⌘** to move.

The card under the pointer names one item. For several files it gives their number and size, "at
least" that size while a folder among them is not measured. Over a folder that takes them, a line
beside the pointer says what a drop does, such as "Copy to releases on Build box", and changes as
you press **⌥** or **⌘**. Over a folder that does not take them it says why, such as "Already in
site". Once a copy has gone the same way since the window opened, it adds how long a longer one
takes: "About 25 seconds".

In another app, an item copied on a server pastes as its address, such as
`al@build.example.com:/srv/site/notes.txt`; several paste as one address a line. Items don't drag
from a server to Finder or to another app: copy them to a folder of this Mac first.

### Follow it in File Operations

**File Operations** lists the job as **Copy** or **Move**, with the item and the folder it goes to.
A server's places read as `al@build.example.com:/srv/site`. The line below says how far the job has
come, how fast it goes and about how long is left, such as "40 MB of 120 MB · 8 MB/s · about 10
seconds left". A job of several items gives the time left when its whole size was known as it was
dropped. The **File operations** button in the title bar shows the same progress as a ring, and the
new items glow once where they arrive. An item that fails says why there, and the next one goes on.

### When the name is taken

When the folder already has an item of that name, **File Operations** opens at the question, such as
"“notes.txt” already exists." Choose:

- **Skip** to leave both items as they are.
- **Keep Both** to give the copy a free name, such as `notes copy.txt`, on either side.
- **Replace** to put the existing item in the Trash of its side. **Replace existing item?** asks
  first. On a server: "“notes.txt” moves to the Trash of your account on the server, or stays beside
  its name under another one when that Trash can’t take it." On this Mac: "“notes.txt” moves to the
  Trash once its replacement is ready."

**Use for remaining conflicts** gives the same answer for every other taken name of the job. A copy
into the server folder its item is already in asks nothing: the copy is named as a duplicate is,
such as `notes copy.txt`.

### Move an item

A move copies the item first and checks the copy. Only then does the original go to the Trash of its
own side: an item of this Mac to this Mac's Trash, an item of a server to the Trash of your account
on that server. Between two folders on one disk of a server, a move renames the item instead.

When that Trash refuses the original, or the original changed after it was copied, the move ends as
a copy. Both items stay, and **File Operations** says why, then "The copy is in place, and the
original stays where it was." On a volume of this Mac without a Trash, for example: "notes.txt was
not moved: this volume has no Trash, and Viewer never deletes items."

### What each side keeps

A copy on a server has the original's contents, its permissions and its date modified, to the
second. Your account on the server owns it. Finder tags and resource forks stay on this Mac; when an
item has either, **File Operations** says so once the copy is there: "“notes.txt” has a resource
fork, which the server does not keep. Its copy there has its contents, permissions and date." The
server keeps none of the other things macOS adds to a file either, such as a Finder comment,
**Locked** in Get Info or the date created.

A copy on this Mac has the server file's contents and date modified. Its permissions are the
server's, without the ones this Mac leaves off every new file, such as writing by other accounts.
Viewer marks every file it brings to this Mac as downloaded, as a browser marks a file from the web.
A file it can't mark is not kept: "“report.txt” could not be marked as downloaded, so its copy was
not kept."

A link is copied as a link that points where it pointed, also outside the folder. A link to
`/etc/hosts` on a server points to `/etc/hosts` of this Mac once copied.

### What is refused before anything is made

Viewer checks each item before it makes anything, and refuses what the other side can't hold. The
job names the item and says why, such as "“docs” was not copied. It holds “README” and “Readme”,
whose names this Mac’s disk does not tell apart." It refuses:

- a name longer than the other side takes: "Its name is longer than the server takes (255 bytes).";
- a path longer than the other side takes;
- two names of one folder that this Mac's disk would give one item: names that differ only in case
  on most disks, or only in how an accented letter is written;
- a pipe, a socket or a device: "It is neither a file, a link nor a folder.";
- a folder of more than 10,000 items, or with folders more than 64 deep;
- a server disk that is read-only, or has too little room: "It needs 2 GB and the disk there has 1.2
  GB free.";
- your home folder on a server, and any folder that holds your Trash there: "This folder holds the
  Trash of your account on the server."

### Pause or cancel a copy

Choose **Pause operation** beside the job in **File Operations** to stop the transfer and leave the
connection to other work; **Resume operation** goes on from the same place. The next jobs on that
server wait until then.

Choose **Cancel operation** beside the job in **File Operations**. The items already copied stay.

- The part of an item already copied to a server goes to the Trash of your account there: "The part
  already copied is in the Trash of your account on the server." When that Trash can't take it, the
  part stays in the folder under a hidden name, and the job gives that name.
- The part already copied to this Mac goes to this Mac's Trash, in a folder named
  `Viewer incomplete transfer` and a short code. When the Trash can't take it, the job names where
  it stays.

Quitting Viewer while a copy runs asks first: "A file operation is still in progress." Choose **Wait
for them**, **Cancel them and quit** or **Keep Viewer open**. When Viewer stops before a copy ends,
the job is back as failed at the next start: "Interrupted operation. Completed items were kept.
Review the recorded source, destination and any temporary transfer before retrying." Its **Recovery
paths** name the item, the place it was going and its part.

### Undo a copy or a move

Choose **Undo File Operation** (**⌘Z**), or **Undo Copy** or **Undo Move** in **File Operations**.

- A copy's Undo moves the copy to the Trash of its side. The original stays.
- A move's Undo puts the original back from its Trash first, then moves the copy to the Trash of its
  side.

Undo checks every step before it takes one. When something is in the way, it changes nothing and
stays offered, such as "“notes.txt” changed on the server after it was made, so it stays there."
While a server it needs is disconnected, Undo says "Connect to this server first." Connect, then
choose it again.

## Search a folder for names

1. In a server's folder, choose **Search This Folder…** in **⌘K**, or the search button in the
   plane's header.
2. Type a name, or a query such as `ext:pdf size>10mb` with the
   [search syntax](../reference/search.md). Without **Subfolders**, it filters the folder's items
   and asks the server nothing.
3. Turn on **Subfolders** to search every folder below on the server. Matches arrive as Viewer reads
   the folders; each one shows the folder it is in. The search line says how far it has come, such
   as "Searching folders… 1,200 items checked", then **Search finished** or **Partial coverage**.
4. Choose **Cancel search** to stop it, or **Close search** to close the row.

A search matches names only, and leaves out:

- what is inside a link: a link that matches is listed, and opens as its target does;
- hidden folders, while **Show Hidden Files** is off;
- folders the account can't read, which it counts: "1 folder could not be read.";
- the account's Trash: "The Trash of your account on the server is not searched."

A search stops at its bounds and says which, such as "Stopped after 100,000 items." Finder tags stay
on this Mac: "Finder tags are kept on this Mac. Items on a server have none to search for."

## Open a terminal on the server

1. In a server's folder, choose **Open Terminal Plane** in **⌘K**.
2. The plane says **Terminal on Build box** and "Its shell starts in this folder on the server when
   you choose Start Terminal." Choose **Start Terminal**.
3. Your account's login shell starts in that folder. When Viewer can't enter the folder, the
   terminal says "Viewer couldn’t open this folder on the server, so the shell starts in your home
   folder."

When the connection ends, the terminal says "The connection to Build box ended." Choose **Connect to
Build box** to start it again. A terminal plane restored after Viewer starts again shows **Start
Terminal** and runs nothing until you choose it.

## Disconnect

Choose **Disconnect from Build box** in **⌘K**, the eject button beside the server in the sidebar,
or **Disconnect** in **Settings → Servers**. Viewer then:

- ends that server's terminals and searches;
- stops previews that read in parts: "The server went away while Viewer read it.";
- takes away the copies it made of that server's files for previews;
- shows **Not connected to Build box** with **Connect** in the server's planes.

Quitting Viewer disconnects every server.

## Mount a WebDAV folder

macOS mounts a WebDAV folder and asks for its name and password; Viewer never sees them.

1. Choose **Connect to Server…** in **⌘K**.
2. In **Server address**, replace `smb://` with the folder's `https://` address, such as
   `https://files.example.com/team`, and choose **Connect**.
3. Sign in in the macOS window. macOS can keep the password in your Keychain if you choose.
4. The folder opens as a volume of this Mac. **Eject** beside it under **Volumes** unmounts it.

Viewer refuses what would expose a password:

- an `http://` address: "Viewer mounts WebDAV servers only over https://. Over http://, your
  password and your files would cross the network unencrypted.";
- a password in the address: "Viewer does not keep passwords in addresses. Enter the address without
  it; macOS asks for the password."

When mounting fails, Viewer says so in one sentence, such as "files.example.com did not show a
certificate this Mac trusts, so nothing was mounted." or "The sign-in was canceled. Nothing was
mounted." Once mounted, the folder follows the rules of any network volume: an item you remove goes
to that volume's Trash, and on a volume without one Viewer refuses: "notes.txt was not moved: this
volume has no Trash, and Viewer never deletes items."

## What Viewer never does on a server

- **Delete.** Removing an item moves it to the Trash of your account on the server, and so do a move
  from the server and a Replace there. When that Trash can't take it, the item stays and Viewer says
  why. "Viewer deletes nothing on a server."
- **Empty the Trash.** "Viewer never empties a server’s Trash." Empty it on the server yourself.
- **Save passwords.** Viewer asks each time it connects and passes the answer to `ssh`. A key's
  passphrase is kept only if your own `ssh` setup keeps it.
- **Connect by itself.** Every connection starts from your click.
- **Let agents act there.** A [connected agent](automate.md#connect-an-agent) can't browse, preview,
  search, change, connect to or mount a server, copy or move items to or from it, open a terminal
  there or type into one. Viewer refuses it: "Server folders are available only to the person using
  Viewer."
