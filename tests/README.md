# Tests

They open the app in real browsers, use it with the mouse, keyboard and touch, and check the PDFs it saves with other PDF libraries.

```
node tests/run.mjs              all of them, in about three minutes
node tests/run.mjs pages find   only those with one of these words in their name
```

You need:

- Windows, as the browsers run on a desktop of their own, out of your way
- Node.js 22 or later
- Python, with two libraries: `py -m pip install pymupdf pypdf`
- Chrome. Edge and Firefox are used if you have them

Close PDF View's update page first, as the tests use the same address. Your browsers' own profiles aren't touched. Results, logs and screenshots go to `pdfview-tests` in the folder for temporary files.

| Path | Purpose |
|---|---|
| `run.mjs` | Runs the tests, five at a time |
| `engine-*.mjs`, `headings.mjs`, `titles.mjs`, `selection-ends.mjs` | Test parts of the app without a browser |
| The other `.mjs` files | Test the app in a browser. The first line of each says what it covers |
| `released.mjs` | Checks the website after a release. `run.mjs` leaves it out |
| `lib/` | Drives the browsers and the engine, and reads PDFs |
| `samples/` | PDFs made for these tests. Nothing in them is real |
| `extra/` | Files made by others, which aren't in the repository |

Without the files in `extra/`, some checks of long contents lists and of real forms are left out. To include them, save these there:

- [Attention Is All You Need](https://arxiv.org/pdf/1706.03762) as `attention.pdf`
- IRS [Publication 501](https://www.irs.gov/pub/irs-pdf/p501.pdf), [Form W-4](https://www.irs.gov/pub/irs-pdf/fw4.pdf), [Form W-9](https://www.irs.gov/pub/irs-pdf/fw9.pdf) and [Form 1040](https://www.irs.gov/pub/irs-pdf/f1040.pdf), under the names they have

Newer editions may need other numbers in `contents.mjs`.

After a release, check the website in both browsers:

```
node tests/released.mjs chrome 1.6.0
node tests/released.mjs edge 1.6.0
```
