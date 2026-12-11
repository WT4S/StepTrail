# StepTrail

**Download:** https://wt4s.github.io/StepTrail/

Record clicks on a website, then edit them into a step-by-step guide you can send as an HTML file or PDF.
Works in Chrome and Microsoft Edge. Nothing is uploaded anywhere: guides stay in your browser until you export them.

## What's in this repository
- `extension/`: the browser extension itself (load this folder with **Load unpacked**).
- `docs/`: the download page served by GitHub Pages, with the Trailhead zip (StepTrail-Trailhead.zip) and the START HERE install guide.
- `steptrail-launcher.applescript`: optional Mac Spotlight shortcut to open the dashboard.

## Install (Chrome or Edge)
1. Download the zip from the link above and unzip it to a folder you'll keep (e.g. Documents/StepTrail).
2. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
3. Turn on **Developer mode** (top right in Chrome, left sidebar in Edge).
4. Click **Load unpacked** and choose the unzipped folder.
5. Pin the extension to the toolbar (puzzle-piece icon, then the pin).
6. Recommended: click **Details** on StepTrail's card and turn on **Allow access to file URLs**, so the **Guide Me** button in exported guide files starts Guide Me right away.

## If you move the folder
The browser runs StepTrail from the folder you loaded. If it's moved, renamed or deleted, StepTrail stops working: open `edge://extensions` or `chrome://extensions`, click **Load unpacked** and pick the new location. Guides should survive because the extension ID is fixed, but click **Back up all** first and don't click **Remove** on the old card (that deletes its guides).

## Privacy
- No server, no account, no tracking. The extension makes no internet requests; guides stay in the browser until you export them.
- **No website permissions.** Installing it and recording show no "read and change all your data" warning or prompt. Clicking the icon lets it see only that tab; the browser removes that access when you leave the site or close the tab. If a task moves to another website, the icon shows **!** and one click on it picks the new site up. Other tabs are paused: only tabs showing **REC** are recorded, and a new tab joins only if you say so: when the task opens a new tab, StepTrail asks **Keep recording on this tab?**; after **Yes**, one click on the icon (green **+**) adds it. **Record this tab too** in the pop-up does the same for any tab.
- **Optional: Record new tabs automatically** (Privacy tab). Off by default. Turning it on asks the browser for access to all websites (it shows the "read and change all your data" warning once); then new tabs join the recording with no click, their first screen is captured as a step, and that snapshot is dropped if your next action is a click in that tab. Turn it off to remove the access.
- **Typing is never recorded**, only where you clicked plus a screenshot.
- **Blurs are permanent on export**, in the exported file and in the copy saved in the browser.
- Optional: Privacy tab > **Delete a guide from this browser after I export it**.
The dashboard's **Privacy** tab explains all of this for everyone you share StepTrail with.

## Dashboard
Click the extension icon, then **Open dashboard**. It has three tabs:
- **Guides**: totals at the top, then every guide with its website, step count and blur count. Edit, download HTML, save as PDF or delete from each row.
- **Editor**: the guide you opened.
- **How to**: the three-step how-to for new StepTrail users.

## Safari (Mac, temporary)
Safari only runs extensions that aren't from the App Store as "temporary" ones, which it removes when you quit Safari or after 24 hours.
1. Safari > Settings > Advanced: tick **Show features for web developers**.
2. Safari > Settings > Developer: tick **Allow unsigned extensions**, then click **Add Temporary Extension…** and pick `Claude_Projects/StepTrail`.
3. Click the extension's toolbar icon and choose **Always Allow on Every Website**, so it can take screenshots on any site.
Redo step 2 each time you reopen Safari. Guides saved in Safari may not survive that; export the ones you want to keep.
The Spotlight shortcut opens Chrome or Edge, not Safari.

## Spotlight shortcut (Mac)
1. Keep the unzipped folder at `~/Claude_Projects/StepTrail` (load that folder in Chrome as above).
2. In Terminal, run:
   `osacompile -o ~/Applications/StepTrail.app ~/Claude_Projects/StepTrail/steptrail-launcher.applescript`
3. Press Cmd+Space, type **StepTrail**, press Enter. The dashboard opens (or jumps to its tab if already open).
   The first time, macOS asks to let StepTrail control Chrome. Click **OK**.

The extension has a fixed ID (`coadhmfbgpiiehfpkgpcfkmpejilnood`) set by the `key` in manifest.json, which is how the shortcut finds it.

## Keyboard shortcut
Option+Shift+K (Alt+Shift+K on Windows) opens the extension, same as clicking its icon. Change it at `edge://extensions/shortcuts` or `chrome://extensions/shortcuts`.

## Make a guide
1. Easiest: in the dashboard click **New recording**, type the website and a name, press Enter. The site opens with the StepTrail icon showing **GO**; click it once (or press Option+Shift+K) and recording starts.
   Or go to the page yourself, click the icon, type a name and press Enter (or **Start recording**).
2. A red REC badge on the icon shows it's on.
3. Click through the site as normal. Each click becomes a step with a screenshot and a highlight.
   Moving between form boxes with the Tab key is recorded too. What you type is never recorded; steps just say which field to fill in.
4. Click the icon again, then **Stop and edit**.

## Pause, tips, notes and zoom
- **Pause** in the pop-up while recording (icon shows **II**); **Resume recording** to carry on.
- **Add tip** (yellow tip or red "watch out" box), **Add note below** (text-only step), **Zoom in** (crop the exported picture around the highlight, or drag a box when there's no highlight), **Zoom in on every step**.
- Highlight box: drag it to move, drag its white squares to resize, and pick color, line thickness and shape (box or oval); **Use this look on every step** applies it to all. Tick **Gray out background** if you want everything outside the box darkened (off by default).
- Drag the **⋮⋮** handle to reorder; **Undo** or Cmd/Ctrl+Z reverses the last change.
- Links that open a new tab are recorded as "Click X (it opens in a new tab)".

## Trails (folders)
- **+ New trail** on the Guides tab: give it a name, a color and (optionally) websites. New guides recorded on those websites go into it automatically, and unfiled guides from them can be swept in.
- Drag a guide row onto a trail card to move it, or use the **Trail** menu in the row. Deleting a trail keeps its guides (they become Unfiled).
- New recording and the pop-up let you pick a trail (default: automatic by website). Recording while a trail is open files the guide there.
- Optional (Privacy tab): **Save downloaded guides into folders** saves HTML files to `Downloads/StepTrail/<trail name>/` and backups to `Downloads/StepTrail/Backups/` (asks once for the downloads permission).

## Back up and share editable guides
- **Back up all** (Guides tab) saves every guide to a `.steptrail` file; **Load guides** brings them back on any computer.
- **Save editable copy** (editor) saves one guide for someone on your team to load and edit. Blurs are made permanent before saving.

## Add to or combine guides
- **Record more steps** (in the editor, or "Save the steps to" in the pop-up): new steps go to the end of an existing guide.
- **Add steps from another guide** (in the editor): copies another guide's steps onto the end of this one.
- **Combine guides** (Guides tab): tick guides in the order you want; StepTrail makes a new guide from them and leaves the originals alone.

## Edit
- Rewrite any step's text. Wrap words in `**double stars**` to make them bold.
- **Blur area**: drag over private info (names, SSNs, account numbers). It is permanently pixelated in exports.
- **Redraw highlight**: drag a new box if the highlight landed in the wrong spot. **No highlight** removes it.
- Reorder with the arrows, or delete steps you don't need.

## Send
- **Download HTML**: one self-contained file with all screenshots inside. Attach it to an email; it opens in any browser.
- **Save as PDF**: opens a print view; choose "Save as PDF" as the printer. Best for sharing as a link from
  Google Drive or OneDrive, since those preview PDFs but not HTML files.

## Known limits (v0.1)
- Screenshots show only the visible part of the page, at the moment you press the mouse.
- Very fast clicks (more than about 2 per second) can make a screenshot show the next page instead.
- Clicks inside embedded frames (some payment or login widgets) aren't recorded yet.
