# ACCE Archive

Departmental archive for the Department of Applied Chemistry and Chemical Engineering, GSTU. It holds books, lecture material, question banks, lab manuals and theses, served from Google Drive with a moderated contribution workflow.

**Live:** <https://accearchive.web.app>

## Features

- **Catalogue-first.** Every work is one record (details plus a pointer to where its bytes live: Google Drive, Cloudflare R2 or a link). Browsing, search and permalinks are built from the records, so files can be re-filed or moved between storage providers without breaking anything.
- **Virtual library:** collection → year/term → course → material type, generated from metadata, with a curriculum filter. One work can sit under several curricula without duplicates.
- **Import / sync from Drive:** existing files are catalogued automatically, with details inferred from file and folder names, then refined by staff.
- **Browse** the original Drive folders as before: breadcrumbs, sorting, filtering, list or grid view, and shareable deep links to any folder or file.
- **Course pages** (`#/course/ACCE-301`): everything for one course on one shareable page, grouped by material with book covers, what is still missing, and the previous and next course.
- **Home that knows you:** find your course by term, continue where you left off, and see what is new since your last visit.
- **Saved items and reading lists:** keep items on the device, no account needed, and share a list as a link.
- **Wanted** (`#/wanted`): gaps worked out from the catalogue, plus requests from students that others can back with a vote and staff can resolve.
- **Search everything** at once, instantly, with facets (collection, course, year/term, material type, format, year), course-code-aware matching and typo correction. Press <kbd>/</kbd> or <kbd>Ctrl</kbd>+<kbd>K</kbd> anywhere.
- **Preview** files inline, step through a list with the arrow keys, then download, open in Drive, copy a permalink, copy a citation, or report a problem.
- **Student entry as before:** name + session + student ID, checked on the device, with each visit logged. No Google account needed to browse or download. **Google sign-in** is optional, for contributors and staff; a student who signs in gets their profile filled from their student details.
- **Free-plan friendly:** files download straight from Google Drive (never through Firebase), and the catalogue is published as a compact snapshot, so a visit costs about 2 Firestore reads. See [docs/STORAGE.md](docs/STORAGE.md#staying-on-the-free-spark-plan).
- **Contribute:** drag-and-drop batch uploads or links, a guided metadata form, a rights declaration, resumable chunked uploads with progress, and duplicate detection before upload.
- **Review dashboard:** queue with inline preview, metadata correction, a folder picker with per-course filing suggestions, consistent renaming, approve or decline with a note, and email notices to contributors.
- **Works offline:** after the first visit the site opens without a connection, with the catalogue saved on the device. The files themselves still need the internet.
- **Curation:** edit any catalogue record or many at once, spot likely duplicates, export the catalogue (JSON or CSV), fill the course list from the catalogue, take files down, handle reports, keep a course catalogue across curriculum changes, block abusive contributors, and view a full audit log.
- **Team roles:** a permanent owner (muhammadshamsularefin01@gmail.com) adds owners, **admins** (curation) and **reviewers** (moderation) from the dashboard.
- **Storage management:** quota meter, largest files, size and rate limits, automatic upload pause before the quota runs out, and nightly clean-up.
- **Sign-in that is always one click away:** a *Sign in* button in the top bar, a sign-in page (`#/signin`) with separate paths for contributors and for staff, and a *Staff & editor sign-in* link in the footer. After signing in you land where you were going (the dashboard, the upload page…). Signed-in staff reach the dashboard from the top bar or the account menu.
- **Uploads switched on from the dashboard:** owners paste the Apps Script web app URL in *Dashboard → Settings → Upload service*, test it and save; no code edit.
- **Design:** colours taken from the department crest's navy with a blue–cyan–green accent, the crest shown large and clear on a light disc, Tenorite type where installed (with Figtree as the open fallback), favicon and app icons, light and dark themes that follow the device, a phone layout with a bottom tab bar, keyboard shortcuts and reduced-motion support. Installable as an app.

## How it fits together

```
Browser ──(Firebase Auth + Firestore SDK)───► catalogue (source of truth), profiles, roles, submissions
   │            each record points at its bytes: Drive · R2 · URL
   ├──(API key, read-only)──────────────────► public Google Drive folders (files, folder view, import)
   │
   └──(ID token)──► Apps Script web app ────► private Pending folder → approved into public folders
                    (runs as the Drive owner)
```

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Documentation

| | |
|---|---|
| [docs/SETUP.md](docs/SETUP.md) | **Start here.** Firebase, the Apps Script backend, admins, and verification |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, data model, security model |
| [docs/COLLECTION_POLICY.md](docs/COLLECTION_POLICY.md) | What to keep, and how to organise for changing faculty and curricula |
| [docs/STORAGE.md](docs/STORAGE.md) | Living within 15 GB, and how to scale beyond it |
| [docs/RESEARCH.md](docs/RESEARCH.md) | Survey of other archives, and what was adopted |

## Repository layout

```
public/          the website (deployed as-is; there is no build step)
apps-script/     submission/review backend, pasted into script.google.com
firestore.rules  Firestore security rules (+ firestore.indexes.json)
tests/           unit (backend), rules (emulator), e2e (Playwright + emulators)
docs/            setup and policy documentation
```

## Deploying

- **Website:** push to `main`. GitHub Actions deploys `public/` to Firebase Hosting, and pull requests get a preview channel.
- **Firestore rules and indexes:** `npm run deploy:rules`, or set the repository variable `DEPLOY_FIRESTORE=true` (see SETUP §1.5).
- **Backend:** paste `apps-script/` into the Apps Script project and deploy a new version (see SETUP §2).

GitHub Actions credentials are stored in the repository's Firebase service account secret. Never commit service account keys or other deployment credentials.

## Developing

```bash
npm install
npm test             # unit + security rules + end-to-end (needs Java for the emulators)
npm run serve        # http://127.0.0.1:5055
```

The only file to edit for configuration is `public/js/config.js`.
