# Run LiquidityMapperFast on your computer

Your own copy of the page, with a local server that records Bitcoin for you: the order books of up to 29 venues, the trades, footprint,
liquidations and open interest, kept for a rolling week. It records while it runs, with or without a browser tab open, as long as the
computer is awake and online. Other coins work as on the website: the page reads the exchanges itself, in your browser.

A new copy starts empty and fills in as it records. It records the recommended venues at first; the Venues button switches on the
rest. The website also draws older Bitcoin books from its archive; your copy has what it recorded.

## The easy way: ask your AI assistant

On [liquiditymapper.com](https://liquiditymapper.com/), press **Run locally** at the right end of the bar along the bottom, then
**Copy for AI**, and paste the prompt into an AI assistant that can run commands on your computer. It checks what you have, asks before it
installs anything, sets the copy up, starts it in a window you can see and tells you where it is. Pasted into an AI chat that cannot run
commands, the same prompt makes the assistant guide you one command at a time.

The panel shows the whole prompt before you copy it: read it first.

## What you need

- **Git**: [git-scm.com/downloads](https://git-scm.com/downloads).
- **Node.js 22.13 or later on the 22 line, or 23.4 or later**; the current LTS is best: [nodejs.org/en/download](https://nodejs.org/en/download).
  Older versions cannot load the database module the server keeps its history in.
- **About 2 GB of disk** for a week of history across some 25 markets (it stays about that size: the oldest day goes as a new one comes).
- A few minutes for the first build.

## By hand

In a terminal (PowerShell, Terminal, any shell), in the folder you want the copy in, one line at a time:

```bash
git clone https://github.com/Karlheinzniebuhr/LiquidityMapperFast.git
cd LiquidityMapperFast
npm ci --include=dev
npm run build
npm run live
```

When it prints `LiquidityMapperFast local server listening at http://127.0.0.1:8787 (live feeds enabled)`, open
[http://127.0.0.1:8787/?coin=BTC](http://127.0.0.1:8787/?coin=BTC). The bar along the bottom says **Data: Server** once the page reads
your recorder; the venues come in over the first half minute. Keep that window open: closing it stops the recording.

Put the folder somewhere OneDrive, iCloud or Dropbox does not sync: a database being synced while it is written to can be damaged.

## Every day

- **Start it again** after a restart: in the folder, `npm run live`.
- **Stop it**: Ctrl+C in its window.
- **Update it**: stop it, then in the folder:

  ```bash
  git pull --ff-only origin master
  npm ci --include=dev
  npm run build
  npm run live
  ```

  The recorded history in `data/runtime/` stays. Or give your assistant the prompt again: it updates a copy it finds.
- **Remove it**: stop it and delete the folder. `data/runtime/` holds the history, if you want to keep it.

## Another port

The server listens on port 8787, on this computer only. If another program uses that port, start it on another one:

```powershell
$env:PORT=8788; npm run live      # PowerShell
```

```bash
PORT=8788 npm run live            # macOS, Linux
```

Keep the port you chose. The page keeps its settings, layouts, scripts and drawings in the browser for each address, and
`http://127.0.0.1:8787`, `http://127.0.0.1:8788` and `http://localhost:8787` are three addresses to it.

## Your layouts and settings

They live in the browser, for each address, so your copy starts with the page's defaults. To bring yours: on the website, open
**Layouts** (the map's top right corner) › **Back up and restore…** › **Save a backup**; then on your copy, the same place ›
**Restore a backup…**. The Run locally panel has the same two steps under **Bring your layouts**.

## Without a window

It records only while it runs. To keep it running without a terminal window, start `npm run live` in the folder from whatever starts
programs on your system (Task Scheduler on Windows, launchd on macOS, a systemd user service or tmux on Linux). Stop it the same way
(Ctrl+C, or the tool's own stop), so it closes its database cleanly.

## If something goes wrong

- **"running scripts is disabled on this system"** (Windows PowerShell, on `npm`): type `npm.cmd` instead of `npm`
  (`npm.cmd ci --include=dev`, `npm.cmd run build`, `npm.cmd run live`). Allowing scripts for your user
  (`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`) also works; it is a setting of your system, so it is your choice.
- **"needs Node.js 22.13 or later"**, or `ERR_UNKNOWN_BUILTIN_MODULE` for `node:sqlite`: install the current Node.js LTS, open a new
  terminal and start again.
- **"SQLite is an experimental feature"**: a notice from Node.js, not an error. The server runs.
- **"Port 8787 is already in use"**: the server says what holds it and how to start on another port (above). Leave a program that is not
  yours running.
- **"You installed esbuild for another platform"**: the install and the build ran in different systems (Windows and WSL). Delete
  `node_modules`, then run every command in the same one.
- **Behind a proxy**: `npm config set proxy http://host:port` and `npm config set https-proxy http://host:port`, and
  `git config --global http.proxy http://host:port`.
- **Only some venues are live**: some exchanges refuse some countries, and a venue that drops is tried again by itself. The Venues button
  says which are drawing.
- **The bottom bar says Data: This browser**: the page is on another coin (your copy records Bitcoin; other coins read the exchanges in
  the browser), or it is not the address your copy printed.

## What it does and does not do

The server reads the exchanges' public feeds from your computer and writes what it records into `data/runtime/` in its folder. It
answers only this computer (127.0.0.1). It places no orders and needs no account or API key. The page it serves works as the website's
does: it reads the exchanges and, only to read, liquiditymapper.com's liquidation levels and history.
