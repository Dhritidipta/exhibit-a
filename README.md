# Exhibit A

A Chrome extension that records a bug while you reproduce it, then writes the bug report.

![A case with its prime suspect and lettered exhibits](docs/case.jpg)

## What it is for

A good bug report takes longer to write than the bug takes to happen, so most are missing something. Exhibit A writes down what you did and what the page did, while it happens.

Click the icon, make the bug happen, press Stop. You get a case file with:

- every click, typed value and page change as a lettered exhibit, with a photo and a marker on the spot
- uncaught errors, console errors, missing files, and failed or slow requests, each pinned to the step that caused it
- buttons that do nothing: no error, no change on the page, just silence
- a **prime suspect**: the request or error that most likely started the trouble, judged by timing
- a replay that retraces your pointer over the photos

From there you can copy the report as Markdown for Jira or GitHub, save it as one HTML file, copy a failed request as curl, or copy a Playwright test in C# or TypeScript. The test fails while the bug is there and passes once it is fixed.

## When it works for someone else

Record the same steps once where they fail and once where they work, for example with another value, another account or on another server. Then choose **Compare** at the bottom of either case. The two are laid side by side, with the first step that differs, the faults that only one of them met, and what was different in the browser or system around them.

The other recording can come from a colleague. They press **Save as HTML** and send you the file. Anyone can read it in a browser, and you can open it in your own Exhibit A with **Compare with a saved report**, or by dropping it on the list of cases. The file holds nothing that the report doesn't show, and opening one only ever adds a case.

## Install

1. Download `exhibit-a.zip` from the [latest release](https://github.com/Dhritidipta/exhibit-a/releases/latest) and unzip it somewhere it can stay.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped `exhibit-a` folder. If you cloned this repository, choose `extension` instead.
4. Pin Exhibit A from the puzzle-piece menu. A welcome page opens with a sample case.

The shortcut is `Alt+Shift+E`. Change it at `chrome://extensions/shortcuts`. Right-click the icon and choose **Options** to see all your cases.

## Try it on a real bug

`npm run demo` starts a small tea shop on http://localhost:4173. Start recording, add a tea, and check out with the coupon `monsoon10` in small letters.

## Privacy

Nothing leaves your computer. The extension makes no network requests of its own, and cases are kept in the browser until you delete them.

| Permission | Why |
|---|---|
| `activeTab` | See the tab you clicked the icon on, and only that one |
| `scripting` | Put the recorder into that tab |
| `storage` | Remember which tab is being recorded |

It does not ask to read all your sites. The access ends when the tab moves to another site, so the icon shows `||` there and one more click carries on.

Passwords, card numbers, PINs, one-time codes and tokens are recognised by field name or shape and dropped before anything is stored. In photos those fields show dots. The recogniser can miss an oddly named field, or one inside an iframe or web component, and photos show whatever else was on the page. So look through a case before you share it. **Black out** paints over part of a photo for good.

## Limits

- Chrome allows two photos a second, so very quick steps may share one.
- Errors thrown before you press the icon are not seen, nor those in the first moments of a page load.
- Content inside iframes shows in photos, but its clicks and errors are not recorded.
- A button counts as silent when nothing on the page changed within a second. One that only copies to the clipboard looks the same.
- A link that opens a new tab is not followed.
- Chrome's own pages and the Web Store cannot be recorded. For `file://` pages, turn on **Allow access to file URLs** in the extension's details.

## How it works

| Part | Runs in | Job |
|---|---|---|
| `background.js` | service worker | starts, stops, follows the tab, takes photos, scrubs, stores |
| `recorder/recorder.js` | the page, isolated | notices what you do and shows the control strip |
| `recorder/reaction.js` | the page, isolated | notices a click that changed nothing |
| `recorder/probe.js` | the page's own world | watches `console`, `fetch`, XHR and errors, and undoes itself on Stop |
| `lib/case.js` | anywhere | turns events into exhibits and picks the suspect |
| `lib/exporters.js`, `lib/html-report.js` | anywhere | Markdown, curl, Playwright, HTML |
| `lib/case-file.js` | anywhere | puts a case into its report as data, and reads it back without trusting it |
| `lib/compare.js` | anywhere | pairs up the steps of two cases and finds the differences |
| `pages/` | extension pages | the case, the comparison and the list of cases |

A request counts against the step that was current when it *started*, so a slow answer is not blamed on a later click. When an uncaught error lands within 1.5 seconds after a failed request, the request is the suspect and the error is listed as what followed.

There is no build step and nothing to install at run time.

## Tests

```
npm test            # logic, Node 22 or later
npm run test:e2e    # the real extension in Chromium, needs Playwright
```

The browser tests need `npm install --no-save playwright` and `npx playwright install chromium` once. They click the real toolbar icon, so permissions behave as they do for you. `node test/e2e/make-sample.mjs` records the sample case again.

## Releases

Every push to `main` runs the logic tests. To release, raise the version in `extension/manifest.json` in your change. When that reaches `main`, GitHub makes the release with its notes and download. A version that is already out is never replaced.

## Licence

MIT, see [LICENSE](LICENSE).
