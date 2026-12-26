# PDF View

A small, fast PDF viewer for Windows. It opens files in tabs, prints them, pulls pages out, joins files together, and stays out of the way.

PDF View runs as an installed web app in Chrome. It has its own window, icon and Start menu entry, works without an internet connection, and never sends your files anywhere. There is no EXE to build or sign, so it also runs on PCs where Smart App Control blocks unsigned programs.

![PDF View with several files open in tabs](docs/screenshot.png)

## Status

| Feature | Status |
|---|---|
| Open several files as tabs | Working |
| Zoom, fit width, fit page, go to page | Working |
| Remove page backgrounds for laser printing | Working |
| Text search | Working |
| Select and copy text | Working |
| Print, at actual size or fitted to the page | Working |
| Extract pages (such as `1,3,6-8`) into a new PDF | Working |
| Merge several PDFs into one | Working |
| Password-protected files | Planned |
| Fill in forms | Planned |
| Page thumbnails | Planned |

Editing, annotations, signatures and OCR are deliberately left out.

## Install

You need Windows, [Google Chrome](https://www.google.com/chrome/), and [Node.js](https://nodejs.org/) 22 or later. Node is only used to install and update the app, not to run it.

1. Download this repository, or clone it:
   ```
   git clone https://github.com/sanjayvsingh/pdfviewer.git
   ```
2. Double-click `update.cmd`. A page opens in Chrome.
3. When the page says the version is ready, click **Install PDF View**.
4. Close the page. The command window closes by itself a few seconds later.

PDF View is now in the Start menu. Edge is built on the same engine and may work too, but it hasn't been tested.

### Make it your default PDF app

1. Right-click any PDF in File Explorer and choose **Open with > Choose another app**.
2. Pick **PDF View** and click **Always**.
3. The first time, Chrome may ask whether PDF View can open PDF files. Allow it.

## Use

Files open with the whole page fitted to the window. Open them by double-clicking them in File Explorer, dropping them on the window, clicking **Open**, or copying them in File Explorer and pasting them into PDF View. A file you open while PDF View is running is added as a tab in the same window.

| Shortcut | Action |
|---|---|
| `Ctrl+O` | Open files |
| `Ctrl+P` | Print |
| `Ctrl+F` | Find text |
| `Enter` / `Shift+Enter`, or `F3` / `Shift+F3` | Next / previous match |
| `Ctrl+E` | Extract pages |
| `Ctrl+M` | Merge files |
| `Ctrl+C` | Copy the selected text |
| `Ctrl+A` | Select all the text in the file |
| `Ctrl+V` | Open PDF files copied in File Explorer |
| `Esc` | Close search, or clear the selection |
| `Ctrl+W`, or middle-click a tab | Close tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Ctrl++` / `Ctrl+-`, or `Ctrl` + mouse wheel | Zoom in / out |
| `Ctrl+0` | Fit width |

### Find text

Press `Ctrl+F` and type. Every match is highlighted, and the current one is orange. Search ignores case and accents, and finds words and phrases that run over a line break.

Scanned pages can only be searched if the scanner or another program added a text layer to them.

### Select and copy text

Drag over text to select it, then press `Ctrl+C` or right-click and choose **Copy**. Double-click selects a word, triple-click a line, and `Shift`+click extends the selection. A selection can run over several pages: keep dragging past the edge of the window to scroll.

Text is copied without its fonts and colors, and with a line break wherever the page has one. As with search, a scan needs a text layer.

### Print

**Print** first asks how to place pages on the paper:

- **Centre on page** (the default) prints at actual size in the middle of the sheet. You get a warning if any page is larger than the paper and would be cut off.
- **Fit to page** shrinks or enlarges each page to fill the sheet, inside the 4.3 mm edge that most laser printers can't reach.

Chrome's own print dialog follows, with the printer, page ranges and two-sided printing. Pick the same paper size there, and leave its **Scale** setting on **Default**. Text and lines stay sharp, because pages are never turned into pictures (unless you remove the background, below).

### Remove background

Click the eraser to turn tinted paper, colored panels and dark slides into black text on white, which saves toner and prints sharply on a laser printer. The page on screen shows the result.

![A report with its tinted page and colored panels removed](docs/remove-background.png)

- **Keep: Text only** makes everything pure black and white. **Text and photos** also keeps pictures, in gray.
- **Strength** decides how much counts as background. Move it right if traces remain, or left if faint text disappears.
- **Show original** switches the view back for comparison. Printing and saving still use the clean version.
- **Save clean copy** writes a new PDF. The original is never changed.

While the eraser is on, **Print** prints the clean version. Light text on a dark background is turned black automatically.

Cleaned pages are 600 dpi images, so text in a clean copy can't be searched or selected. Cleaning takes about a second a page.

### Extract pages

Press `Ctrl+E` and type the pages you want, such as `1, 3, 6-8`. They are saved together as one new PDF.

Pages keep the order you type them in: `8, 1-3` puts page 8 first, and `5-1` reverses them. `6-` runs to the last page.

### Merge files

Press `Ctrl+M`. The list starts with your open tabs. Add more with **Add files** or by dropping them on the window, drag them into order (or use the arrows), and save them as one PDF. Files added here don't open as tabs.

Extracting and merging never change the original files, and text stays sharp and searchable. In the new file:

- Filled-in form fields keep what they show, but can't be edited any more. Hidden fields are left out.
- Layers keep working, and layers that are switched off stay off. Their contents are still in the file, as in the original.
- Bookmarks, and links that jump to another page, don't carry over. Web links and comments do.
- Pages you left out are really gone, not just hidden.

A new file can be about 1 to 2 GB, depending on the files it is made from. PDF View tells you if they are too large.

## Update

After changing the code, or pulling a newer version:

1. Double-click `update.cmd`.
2. Wait for the page to say the new version is ready, then close it.
3. If PDF View is open, click **Restart now** in its yellow bar. Restarting closes your open tabs.

You don't need to install it again. The version is shown in the PDF View window when no file is open. A change to the app's name, icon or file types may take longer to show up, because Chrome updates those separately; reinstalling applies them at once.

## Uninstall

Open PDF View, click the **⋮** menu in its title bar, and choose **Uninstall PDF View**. Then delete this folder.

## Privacy

- PDFs are read and drawn on your computer.
- The app's content security policy blocks it from connecting to any other site.
- There is no tracking, account or telemetry.
- The update server only accepts connections from your own computer, and only runs while the update page is open.

## How it works

PDFs are drawn by [PDFium](https://pdfium.googlesource.com/pdfium/), the engine Chrome itself uses, compiled to WebAssembly. The rest is plain HTML, CSS and JavaScript, with no framework and no build step.

- **Offline:** `update.cmd` starts a small local server. A service worker copies the whole app into Chrome, and the server stops. From then on the app loads from that copy.
- **Responsive:** PDFium runs in a background thread, so a slow page doesn't freeze the window.
- **Removing backgrounds:** in a digital PDF, each page is drawn with and without its text, and the difference is the text. For the rest, and for scans, the most common shade around each spot is taken as the background, and only what stands out from it is kept.
- **Light on memory:** only the pages near the visible area are drawn. The file itself is held in memory while its tab is open.

| Path | Purpose |
|---|---|
| `update.cmd` | Installs or updates the app |
| `server.mjs` | Local server used by `update.cmd` |
| `app/index.html`, `app/style.css` | The window |
| `app/main.js` | Tabs, scrolling, zoom, selecting, printing, extracting, merging |
| `app/engine.js` | Background thread that runs PDFium |
| `app/clean.js` | Finds text and photos, and removes the rest |
| `app/find-text.js` | Text matching for search |
| `app/select-text.js` | Which text the mouse is on, and what to highlight and copy |
| `app/page-list.js` | Reads page lists such as `1,3,6-8` |
| `app/pdf-extras.js` | Keeps layers, links and comments when pages are copied |
| `app/pdf-writer.js` | Writes the clean copy as a PDF |
| `app/sw.js` | Keeps the offline copy |
| `app/manifest.webmanifest` | Name, icon and `.pdf` file association |
| `app/icons/` | App icon: `icon.svg` is the original, the PNGs are made from it |
| `app/update.*` | The install and update page |
| `app/vendor/pdfium/` | PDFium and its licenses |

The app is tied to the address `localhost:47823`. Changing the port in `server.mjs` makes Chrome treat it as a different app, which has to be installed again.

## Troubleshooting

**The update page has no Install button.** PDF View is probably already installed in this Chrome profile. Check the Start menu, or open `chrome://apps`.

**"An update page is already open."** Close the other update page, wait a few seconds, and run `update.cmd` again.

**Printing says it needs the browser's PDF viewer.** Go to `chrome://settings/content/pdfDocuments` and choose **Open PDFs in Chrome**.

**PDF View stopped working after clearing browsing data.** Clearing Chrome's site data removes the offline copy. Run `update.cmd` to restore it.

## Third-party software

PDF View includes [`@embedpdf/pdfium`](https://www.npmjs.com/package/@embedpdf/pdfium) 2.15.1 (MIT), which contains PDFium (Apache 2.0). Their licenses are in `app/vendor/pdfium/`.

The toolbar icons are from [Font Awesome Free](https://fontawesome.com) 7.3.1 ([CC BY 4.0](https://fontawesome.com/license/free)), inlined as SVG in `app/index.html`.

© Sanjay Singh, 2026
