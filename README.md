# PDF View

A small, fast PDF viewer for Windows, which also works on Android phones. It opens files in tabs, prints them, fills in forms, adds text, shapes and signatures, turns, straightens, deletes and reorders pages, pulls pages out, joins files together, and stays out of the way.

PDF View runs as an installed web app in Chrome or Edge. It has its own window, icon and Start menu entry, works without an internet connection, updates itself, and never sends your files anywhere. There is no EXE, so it also runs on PCs where Smart App Control blocks unsigned programs.

![PDF View with several files open in tabs](docs/screenshot.png)

## Status

| Feature | Status |
|---|---|
| Open several files as tabs | Working |
| Zoom, fit width, fit page, go to page | Working |
| Remove page backgrounds for laser printing | Working |
| Contents panel, from bookmarks or headings | Working |
| Text search | Working |
| Select and copy text | Working |
| Print, at actual size or fitted to the page | Working |
| Extract pages (such as `1,3,6-8`) into a new PDF | Working |
| Merge several PDFs into one | Working |
| Password-protected files | Working |
| Phones: layout, touch, opening shared files | Working |
| Fill in forms and save them | Working |
| Add text, shapes and signatures to any page | Working |
| Links, to websites and to other pages | Working |
| Turn, delete and reorder pages | Working |
| Straighten scanned pages | Working |

Changing the text a PDF already has, comments and OCR are deliberately left out.

## Install

1. Open **[sanjayvsingh.github.io/pdfviewer](https://sanjayvsingh.github.io/pdfviewer/)** in Chrome or Edge on Windows.
2. Click **Install PDF View**, and confirm. If the button isn't there, use the install icon at the end of the address bar.

PDF View is now in the Start menu, and works without the internet.

The page also works in Firefox, but Firefox can't install it. There, new files go to the browser's downloads instead of asking where to save.

### On an Android phone

1. Open **[sanjayvsingh.github.io/pdfviewer](https://sanjayvsingh.github.io/pdfviewer/)** in Chrome on the phone.
2. Tap **Install PDF View**.
3. To open a PDF from another app, share it and pick **PDF View**.

Android doesn't let web apps be the default app for a type of file, so tapping a PDF still opens it in another app.

### Make it your default PDF app on Windows

1. Right-click any PDF in File Explorer and choose **Open with > Choose another app**.
2. Pick **PDF View** and click **Always**.
3. The first time, the browser may ask whether PDF View can open PDF files. Allow it.

## Use

Files open with the whole page fitted to the window. Open them by double-clicking them in File Explorer, dropping them on the window, clicking **Open**, or copying them in File Explorer and pasting them into PDF View. A file you open while PDF View is running is added as a tab in the same window.

The tabs show file names. The title of the window, or of the browser tab, is the document's own title if it has a useful one, or else the file name.

| Shortcut | Action |
|---|---|
| `Ctrl+O` | Open files |
| `Ctrl+P` | Print |
| `Ctrl+T` | Add text, shapes or a signature |
| `Ctrl+Z` / `Ctrl+Y`, while adding | Undo / redo |
| Arrow keys, on something you added | Move it a little, or more with `Shift` |
| `Ctrl+G` | Organize pages |
| `Alt+←`, after following a link to another page | Go back |
| `Ctrl+S` | Save your changes |
| `Ctrl+Shift+S` | Save it, and choose again where to |
| `Tab` / `Shift+Tab` | Next / previous field of a form |
| `Ctrl+B` | Show or hide the contents |
| Arrow keys, in the contents | Up and down the list, or show (`→`) and hide (`←`) subheadings |
| `Ctrl+F` | Find text |
| `Enter` / `Shift+Enter`, or `F3` / `Shift+F3` | Next / previous match |
| `Ctrl+E` | Extract pages |
| `Ctrl+M` | Merge files |
| `Ctrl+C` | Copy the selected text |
| `Ctrl+A` | Select all the text in the file |
| `Ctrl+V` | Open PDF files copied in File Explorer |
| `Esc` | Close search, clear the selection, stop adding, or leave a field as it was |
| `Ctrl+W`, or middle-click a tab | Close tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Ctrl++` / `Ctrl+-`, or `Ctrl` + mouse wheel | Zoom in / out |
| `Ctrl+0` | Fit width |

### On a phone

Pages fill the width of the screen. Buttons that don't fit in the toolbar are in the **⋮** menu.

- **Zoom:** pinch with two fingers, or tap twice to zoom in and out again.
- **Select text:** hold a finger on a word, then drag the blue dots to select more. **Copy** and **Select all** appear beside it.
- **Forms:** tap a field to type in it. The page zooms in, and **Next** on the keyboard goes to the next field. Saving puts a copy in the phone's downloads.
- **Text, shapes and signatures:** **⋮ > Add text, shapes or signature**. Tap to place text, draw shapes, drag things and sign with your finger. While you draw a shape, scroll with two fingers. Android has its own serif and monospace letters, so a line can become a little shorter or longer once you tap **Done**.
- **Organize pages:** **⋮ > Organize pages**. Tap pages to choose them. To move one, hold it and then drag it.
- **Contents:** the list lies over the page, and closes once you pick a section or press Back.
- **Share:** **⋮ > Share** sends the file to another app.
- **Print:** Android prints from its sharing window. Pick the paper size in PDF View, then choose **Print** there.
- **New files,** from extracting, merging or removing backgrounds, go to the phone's downloads.

### Password-protected files

PDF View asks for the password when you open a protected file. It tries a password that worked on other files you open later, so a set of statements that share one only asks once. Passwords are kept in memory until you close the window, and never saved.

New files made from a protected one, by extracting, merging or saving a clean copy, open without a password (a filled-in form keeps it), and don't keep its author's restrictions. The original stays protected.

If a file's author has turned off printing, PDF View asks for the author's password before printing it.

### Fill in forms

Fields you can fill in are tinted blue. Click one and type, tick boxes, or pick from lists. `Tab` goes to the next field, also on the next page. The page shows what you filled in the way it will print. Printing, extracting, merging and sharing include it, even before you save.

Press `Ctrl+S` or click the disk to save. The first time, you can save it in the file itself or as a new file. After that, `Ctrl+S` saves to the same place. A dot on the tab means there are changes that aren't saved, and PDF View asks before you close it. The fields stay fields, so you can go on filling them in later, here or in another program.

- **Totals aren't worked out.** Some forms do sums by themselves in Adobe Reader. PDF View says so, and lets you type in those fields.
- **Letters:** English and Western European letters work. Others, such as ż, Greek or Chinese, are stored but left blank on the page. PDF View tells you when this happens, and when text is too long for its field.
- **Buttons** in forms, such as Submit and Reset, do nothing.
- **Signed files** can be filled in, but other programs will show that they were changed after signing.
- **Passwords** stay on the file. If its author has turned off filling in the form, PDF View asks for the author's password first.

This only works for PDFs that have real form fields. For a form that is just a scan or a printout, add text and ticks yourself, as below.

### Add text, shapes and signatures

Press `Ctrl+T` or click the pencil. A bar opens under the toolbar:

- **Text:** click on the page and type. `Enter` starts a new line.
- **Tick:** click where the tick goes.
- **Rectangle, oval and arrow:** drag from one corner to the other, or from the arrow's tail to its tip. Hold `Shift` for a square, a circle or a neat angle. You can still click and type inside a rectangle or an oval.
- **Signature:** draw one with the mouse, a pen or a finger, or use a photo of your signature on white paper. PDF View takes out the paper and leaves the ink.

Drag something to move it, and click text again to change it. The dot at the corner of a shape or a signature changes its size, and an arrow has one at each end. Color, **Font** (sans serif, serif or monospace), **Size** and **Line** (how thick) change what is selected, and otherwise what you add next. Click **Done** when you are ready.

Save as you would a form. The page itself isn't changed, because what you add lies on top of it, as a stamp does. So you can open the file in PDF View again later, and move, change or remove it. Printing, extracting, merging and sharing include it.

- **Signatures are pictures of your handwriting.** They aren't digital signatures, which prove who signed and that nothing changed since.
- **Signatures you keep** stay in this browser on this device, and are never sent anywhere. Anyone who uses PDF View on it can use them. Clear **Keep it for next time** if you share the device, or click the cross on one to forget it.
- **Find** doesn't look in the text you add.
- **Anyone can remove it.** Another PDF editor can move or delete what you added. To prevent that, print the file to a new PDF.
- **Digitally signed files:** other programs will show that they were changed after signing. What you saved in such a file and removed later stays in its history.
- **Passwords** stay on the file. If its author has turned off adding things, PDF View asks for the author's password first.

### Links

Click a link to follow it. Links to a website or an email address open in your browser or mail program, and the address shows when you point at one. Web addresses that are only text work too. After a link to another page, `Alt+←` goes back.

You can still select the text of a link by dragging over it. Links that would open another file or start a program do nothing.

### Organize pages

Press `Ctrl+G` or click the four squares to see all pages at once. Click a page to choose it, `Ctrl`+click to add more, `Shift`+click for a run of pages, or `Ctrl+A` for all.

- **Turn:** the two arrows at the left of the bar turn the chosen pages a quarter.
- **Straighten:** the page standing on a line, for scans. See below.
- **Delete:** the trash can, or `Del`.
- **Reorder:** drag the chosen pages where you want them. The arrows in the bar, or `Alt+←` and `Alt+→`, move them one place.
- **Undo:** `Ctrl+Z` and `Ctrl+Y` undo and redo, also after you save, for as long as the tab is open.

Double-click a page, or press `Enter`, to go back to reading there. **Extract pages** starts with the pages you chose.

The file only changes when you save. Then deleted pages, and form fields that were only on them, are really gone from it. In some unusual files, a picture from a deleted page can stay in the file, though no page shows it. Bookmarks, links and form fields keep working.

- **Things you added** turn along with their page. To change them, turn the page back first.
- **Page labels** such as i, ii, iii are dropped when you delete or reorder pages, so other programs count from 1.
- **Digitally signed files:** other programs will show that they were changed after signing, and deleted pages stay in the file's history.
- **Passwords** stay on the file. If its author has turned off changing the pages, PDF View asks for the author's password first.

### Straighten scanned pages

A phone's scanner often guesses the corners of the paper wrong, and leaves a page slanted or with lines that fan out. Press `Ctrl+G`, choose the pages (`Ctrl+A` for all), and click **Straighten**. PDF View finds the lines that are ruled or printed on each page and makes them level and square again. It takes about half a second a page.

- **The table** around the paper is taken off, if it is darker than the paper. It has to show on three sides, or be only a thin strip, as a page can have a dark edge of its own. If the paper has both, that edge goes too.
- **What the scanner cut off** is gone from the file, so it can't be brought back. Corners that were never in the picture get the color of the paper.
- **Pages without ruled lines** are turned until their lines of text are level. Pages with neither stay as they are, and PDF View says which.
- **Paper that was bent** gets better, but not perfectly straight.
- **Going back:** click **Straighten** again, or press `Ctrl+Z`. This works for as long as the tab is open, also after you save.
- **Straighten first, then add** text, shapes or signatures. Pages that have those, or links, can't be straightened. What you add to a straightened page goes away if you put the page back as it was scanned.

The picture is saved anew as a JPEG at the same resolution. Text that a program recognized in the scan can still be found and copied.

### Contents

Press `Ctrl+B` to list the file's sections, and click one to go there. The arrow beside a section shows or hides its subheadings. A list of more than 20 starts with only the main sections showing. The section you are reading is highlighted. In a narrow window, the list lies over the page and closes once you pick something.

The list comes from the best source the file has:

1. Its own bookmarks.
2. Headings marked as such in the file. Word, Google Docs and Chrome can do this when they save a PDF.
3. Text that looks like a heading, because it is larger, bolder or numbered. The panel says when it does this, because some headings may be missing or wrong.

If the list starts with the document's title, and the window already shows it, PDF View leaves it out. PDF View only looks for headings when you open the panel. A scan needs a text layer.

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

## Updates

PDF View updates itself. A few seconds after it opens, and every six hours while it stays open, it looks for a new version and downloads it in the background. The new version takes over the next time you open PDF View, and a note says so. It never restarts by itself while files are open.

The version is shown in the PDF View window when no file is open, and under **About**. A change to the app's name, icon or file types may take longer to show up, because the browser updates those separately.

## Uninstall

Open PDF View, click the **⋮** menu in its title bar, and choose **Uninstall PDF View**.

## Privacy

- PDFs are read and drawn on your computer or phone.
- Once the offline copy is made, on the first visit, a content security policy blocks the app from connecting to any other site.
- Scripts inside a PDF never run, also not while printing, when the browser's own viewer gets the file. A field that a script works out isn't updated by that.
- There is no tracking, account or telemetry.
- The app comes from GitHub Pages, so GitHub sees that a computer looked for an update, as with any website. It sees nothing about your files.
- On Android, files you share to PDF View are caught by the offline copy and stay on the phone. If you clear the site's data in Chrome, that copy is gone, so open PDF View once before you share a file to it again. Otherwise Android sends the file to the website, which rejects it.

## How it works

PDFs are drawn by [PDFium](https://pdfium.googlesource.com/pdfium/), the engine Chrome itself uses, compiled to WebAssembly. The rest is plain HTML, CSS and JavaScript, with no framework.

- **Offline:** a service worker copies the whole app into the browser, and the app always loads from that copy.
- **Updates:** each version has a list of its files and their SHA-256 hashes. Only files that changed are downloaded, and a version is used only if every file matches the list.
- **Responsive:** PDFium runs in a background thread, so a slow page doesn't freeze the window.
- **New files and printing:** these are made by a second PDFium with its own memory. If a damaged file crashes it, the files you have open are safe. Only between an update and the next restart does printing use the first one.
- **Removing backgrounds:** in a digital PDF, each page is drawn with and without its text, and the difference is the text. For the rest, and for scans, the most common shade around each spot is taken as the background, and only what stands out from it is kept.
- **Straightening:** every dark spot that could be on a line votes for the lines it could be on, and the ones with the most votes win. How their slopes change over the page gives its perspective, which is then undone.
- **Light on memory:** only the pages near the visible area are drawn. The file itself is held in memory while its tab is open.

| Path | Purpose |
|---|---|
| `build.mjs` | Gets the files ready: adds the version, the file list and the security policy |
| `.github/workflows/release.yml` | Puts a release on the website |
| `update.cmd`, `server.mjs` | Install a test copy from this folder |
| `app/index.html`, `app/style.css` | The window |
| `app/main.js` | Tabs, passwords, scrolling, zoom, links, selecting, forms, printing, extracting, merging |
| `app/engine.js` | Background thread that runs PDFium |
| `app/clean.js` | Finds text and photos, and removes the rest |
| `app/headings.js` | Works out headings from how text looks |
| `app/find-text.js` | Text matching for search |
| `app/select-text.js` | Which text the mouse is on, and what to highlight and copy |
| `app/page-list.js` | Reads and writes page lists such as `1,3,6-8` |
| `app/forms.js` | The boxes that lie over a form's fields |
| `app/pages.js` | The window to turn, straighten, delete and reorder pages |
| `app/straighten.js` | Finds the lines on a scanned page, and works out how to make them straight |
| `app/add.js`, `app/stamps.js` | Adding text, ticks, shapes and signatures |
| `app/signature.js` | The signature window, and taking ink from a photo |
| `app/inflate.js` | Unpacks the text of pages, to see which pictures they use |
| `app/pdf-extras.js` | Keeps layers, links and comments when pages are copied, writes the new order of pages, and tidies up filled-in forms |
| `app/pdf-writer.js` | Writes the clean copy as a PDF |
| `app/sw.js` | Keeps the offline copy, and takes in files shared on a phone |
| `app/manifest.webmanifest` | Name, icon and `.pdf` file association |
| `app/manifest-phone.webmanifest` | The same for Android, with sharing instead of file association |
| `app/icons/` | App icon: `icon.svg` is the original, the PNGs are made from it |
| `app/update.*` | The page `update.cmd` opens. It isn't on the website |
| `app/vendor/pdfium/` | PDFium and its licenses |
| `tests/` | The tests, which aren't part of the app. See [tests/README.md](tests/README.md) |

## Develop

You need [Node.js](https://nodejs.org/) 22 or later.

1. Clone the repository and change the code.
2. Double-click `update.cmd`. It copies the app from this folder into Chrome, at `localhost:47823`, and a page tells you when it is ready.
3. The first time, click **Install PDF View** on that page. After that, click **Restart now** in the test copy if it is open.

The test copy is separate from the one installed from the website, and has a date for a version. Both are called PDF View, so uninstall the test copy if you don't need it.

To run the tests: `node tests/run.mjs`. [tests/README.md](tests/README.md) says what they need.

### Release

Pushing to `main` changes nothing for users. To send out a new version, publish a release with a tag such as `v1.2.0`:

```
gh release create v1.2.0 --title "PDF View 1.2.0" --notes "What changed"
```

A workflow then puts it on the website, usually within a couple of minutes. **What's new** in the app opens the release's notes. Pre-releases are put on the website only once you turn them into full releases.

For a copy of this repository, set this up once: under **Settings > Pages**, set the source to **GitHub Actions**, and under **Settings > Environments > github-pages**, allow deployments from tags that match `v*`.

To undo a bad release, revert the change and release it with a new, higher version number.

## Troubleshooting

**There is no Install button.** PDF View is probably installed already. Check the Start menu, or open `chrome://apps` (`edge://apps` in Edge). Other browsers can't install it.

**Printing says it needs the browser's PDF viewer.** In Chrome, go to `chrome://settings/content/pdfDocuments` and choose **Open PDFs in Chrome**.

**PDF View stopped working after clearing browsing data.** That removes the offline copy. Open PDF View once while connected to the internet to restore it.

**`update.cmd` says an update page is already open.** Close the other update page, wait a few seconds, and run it again.

## Third-party software

PDF View includes [`@embedpdf/pdfium`](https://www.npmjs.com/package/@embedpdf/pdfium) 2.15.1 (MIT), which contains PDFium (Apache 2.0). Their licenses are in `app/vendor/pdfium/`.

The icons in the app are [Material Symbols](https://github.com/google/material-design-icons) by Google (Apache 2.0), inlined as SVG in `app/index.html`.

© Sanjay Singh, 2026
