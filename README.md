# SoundWave

A browser-based music player with a locally managed music library.

## Current features

- Import audio files into the browser's local library.
- Play tracks and navigate the library.
- Edit track metadata and cover artwork.
- Search and browse recently played tracks.
- Persist the library using IndexedDB.

## Run locally

This is a static web application. Open it through a local HTTP server or publish the repository with GitHub Pages.

For example, with Python installed:

```bash
python -m http.server 8080
```

Then open `http://localhost:8080`.

## Local data and backups

Imported audio files, edited metadata, and artwork are stored in the browser's IndexedDB for the current browser profile and origin. They are not automatically synchronized to another device or browser.

Clearing site data, deleting the browser profile, or using a different browser can make the local library unavailable. Export/restore of the complete library is a required release feature and is not yet implemented. Keep original audio files elsewhere.

## Development checks

GitHub Actions runs `node --check script.js` on pushes and pull requests. This catches JavaScript syntax errors; it is not a substitute for browser-based interaction and storage tests.

## Security notes

Track metadata is user-controlled input. The UI escapes metadata before inserting it into HTML and validates cover-image URL schemes. Continue treating imported metadata and image files as untrusted input.
