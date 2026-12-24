# desktop

An Electron application with React and TypeScript

## Recommended IDE Setup

- [VSCode](https://code.visualstudio.com/) + [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) + [Prettier](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode)

## Project Setup

### Install

```bash
$ npm install
```

### Development

```bash
$ npm run dev
```

### Build

```bash
# For windows
$ npm run build:win

# For macOS
$ npm run build:mac

# For Linux
$ npm run build:linux
```

### Preview a local document inbox

In Settings, open **Local document inbox**. Save only PDFs that you own or
have permission to use locally into a dedicated, non-synced local folder. Confirm the rights
checkbox, then choose the folder and start preview. File names and sizes refresh
roughly every 15 seconds while Settings is visible and focused. Stop, uncheck
the rights box, or leave Settings to end the session. A replaced folder also
ends the session; choose it again to resume. No folder or preview is retained.
Unchanged files are not reopened by foreground polling. Stop and choose the
folder again to force a fresh read. Use a dedicated small folder: when the
preview reports a limit, some newly saved files may be outside the scan.

The scan is non-recursive, limited to 128 immediate directory entries and
24 distinct PDFs, with a 16 MiB per-file and 64 MiB per-scan read budget. It
does not follow links, parse the PDF, add documents to the library or send
anything to an AI provider. This is not a Telegram or cloud sync connector.
A PDF signature check is not a guarantee that a document is valid or safe.
Folder identity checks are a best-effort safety measure for normal local use,
not an atomic confinement guarantee against a hostile process replacing paths.
Do not choose folders controlled by other users or untrusted processes.
