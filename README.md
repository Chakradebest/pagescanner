# Book Scanner

Scan a book with your phone camera into a **searchable PDF**:

- Text recognition (OCR) runs **on the phone** with Tesseract: free, private, no account, works offline after the first visit.
- Every page gets an invisible text layer placed exactly on the printed words, so you can **select, search and copy** text in any PDF reader, and any program can read it.
- Chapters are detected automatically and become **bookmarks** plus a clickable **contents page**.
- Pages are straightened automatically; optional clean-up makes them sharp and keeps the PDF small.
- Auto-capture: turn the page, hold still, it shoots by itself.

## Put it on GitHub Pages

1. Create a new repository on github.com (for example `book-scanner`), set to Public.
2. Click **Add file → Upload files**, drag in everything in this folder (including the `vendor` and `icons` folders), then **Commit changes**.
3. Go to **Settings → Pages**, set *Source* to **Deploy from a branch**, branch **main**, folder **/ (root)**, and **Save**.
4. After a minute your app is live at `https://YOUR-USERNAME.github.io/book-scanner/`.

## Install it on Android

Open that address in **Chrome** and tap **⋮ → Add to Home screen** (or **Install app**). It then opens full-screen like a normal app and works offline.

## Use it

1. Tap **Scan pages**, allow the camera, and photograph each page (or turn on **Auto**).
2. Tap **Done**. Pages are read in the background. Tap any page to check the text, fix a chapter name, rotate or re-read it.
3. Tap **Save searchable PDF**. It goes to Downloads; **Share / send to PC** sends it straight to email, Drive, etc.

## Files

- `index.html`, `app.js`: the app
- `sw.js`, `manifest.webmanifest`, `icons/`: install + offline support
- `vendor/`: Tesseract.js 7.0.0 (Apache-2.0), English language data, pdf-lib 1.17.1 (MIT). Other languages download once from jsDelivr when you pick them.
