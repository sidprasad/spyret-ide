# Spyret IDE — client-side deployment

Spyret IDE is a browser host for upstream Pyret. This repository owns the
editor, compiler packaging, output pane, Google integration, and static
deployment. [Spyret](https://github.com/sidprasad/spyret) is the separate
visualization library that programs import when they want diagrams.

Deploy `build/static/` to a static web host. The compiler, REPL, and Google
integration run in the browser.

## Build and run

Use Node.js 22.12 or later, npm, and Make:

```sh
git submodule update --init --recursive
npm ci --ignore-scripts
npm run build
npm start
```

Open http://localhost:4999/editor/. `npm start` is a local file server, with no application API routes. The backend and CodeMirror language mode come from the unmodified `brownplt/pyret-lang` repository, pinned in `vendor/pyret-upstream`. The build installs its locked dependencies, points `pyret` at its `lang/` directory, and builds the compiler bundle. A fresh build can take several minutes. `npm run build:static` is an alias for `npm run build`.

The IDE checkout, its Pyret submodule, and the npm install are sufficient.
Spyret, Spytial Core, and the old `spyret-lang` fork require no separate checkout.

## Upstream versions

This checkout incorporates CPO's `monorepo-mirror` commit
[`19579c34`](https://github.com/brownplt/code.pyret.org/commit/19579c341d30d179331f471c661cf66e28fe5eab)
and pins Pyret and its editor mode to
[`67e0c4508`](https://github.com/brownplt/pyret-lang/commit/67e0c45081d990cbb156dff27ce527d144d4fff2)
(September 25, 2026). CPO now develops in the Pyret monorepo; the standalone
repository's `horizon` default branch is older. These are reproducible pins,
not an automatic fetch of changing upstream branches on every build.

The current editor, URL import handling, runtime fixes, and optional TypeScript
compiler are included. Open `/editor/?compiler=ts` to try the upstream TS compiler;
ordinary `/editor/` uses the Pyret compiler. Both bundles ship with the static build.
The upstream TS compiler currently supports file and URL imports, but not Drive
imports such as `shared-gdrive` or `gdrive-js`; use the default compiler for Spyret.
The static host retains local drafts and browser Google authorization. Features
that require an Express endpoint, such as a server-side network proxy or the
sticky compiler-selection cookie, belong to the optional server deployment.

For future updates, integrate the current CPO subtree/mirror while preserving the
static-host adapter, advance the `vendor/pyret-upstream` submodule to the matching
monorepo revision, update the lockfile, and run the build and client tests. A
submodule update alone updates the language and mode, not this fork's CPO source.

## Using Spyret

Open the IDE with its default Pyret compiler and use the versioned import line
provided by the Spyret maintainer.

```pyret
import shared-gdrive("spyret-vVERSION.arr", "WRAPPER_DRIVE_FILE_ID") as S

S.diagram([list: 1, 2, 3])
```

Spyret's release script builds the `.arr` wrapper from its published Pyret
rule module and adds a `gdrive-js` import of the matching native JavaScript
file. The native module supplies the diagram functions and loads the release's
pinned Core browser bundle. The IDE ships without either asset.
See the [Spyret release instructions](https://github.com/sidprasad/spyret/blob/main/docs/RELEASING.md).

If a program uses the [earlier IDE builtin](https://github.com/sidprasad/spyret-ide/blob/b34b914efc3ad6682abe289fadf7bc52ab1b31a6/README.md#spytial-diagrams),
replace `import spytial as SP` with the versioned import using the same alias.
`SP.diagram(value, yaml)` still accepts the existing YAML string. The same
import provides typed rules. Edit YAML strings in the program source.

### Drive access in standard CPO

We want the same public Spyret import to work in **unmodified code.pyret.org with
normal Google login**, without asking every user for broader Drive access.
This is a request for upstream behavior, not a claim that CPO has implemented it.

The `.arr` wrapper uses `shared-gdrive`, whose loader can fetch public files.
Its JavaScript dependency uses `gdrive-js`, which calls authenticated
`getFileById`. CPO normally requests `drive.file`, allowing access only to files
authorized for CPO. A JavaScript file being public does not by itself authorize
that authenticated download. The result can be a 403 while loading the dependency.
Spyret-IDE's separate OAuth app currently requests `drive.readonly` as well, so
success here does not prove that the import works in standard CPO.

**Request to CPO maintainers:** support public-file retrieval for `gdrive-js`,
using the existing shared-file transport where appropriate, while preserving
access to authorized private modules and surfacing retrieval errors correctly.
Relevant code: [native locator](https://github.com/brownplt/pyret-lang/blob/67e0c45081d990cbb156dff27ce527d144d4fff2/code.pyret.org/src/web/js/gdrive-locators.js#L293)
and [shared-file transport](https://github.com/brownplt/pyret-lang/blob/67e0c45081d990cbb156dff27ce527d144d4fff2/code.pyret.org/src/web/js/google-apis/drive.js#L176).
Acceptance should include two ordinary-login accounts importing the same public
module, plus private and denied-file cases, using real Google authorization.
There should be no requirement for a broader OAuth scope or per-user setup for
public library imports.

For now, Spyret's `release:drive` script guides saving JavaScript through CPO and
building its wrapper. It cannot grant permissions to all users. Verify the import
with another normal-login account before distributing it as setup-free. The old
full-access login is not a reliable workaround: Google can block its consent flow.

The editor works without Google configuration. File → Open local file imports a program, edits are saved on this device as local drafts, and File → Download exports it. Drafts belong to the browser and origin; clearing site data removes them. A storage failure is shown explicitly. Reloading an unsaved draft restores it; File → New opens a separate draft.

## Optional Google Drive and Sheets

Copy `.env.static.example` to `.env.static`, then fill in these **public** values:

- `GOOGLE_CLIENT_ID`: a Google OAuth client ID for a Web application.
- `GOOGLE_API_KEY`: a browser API key restricted to your deployed origins and the APIs you use.
- `GOOGLE_APP_ID`: the numeric Google Cloud project number, used by Google Picker.

Enable the Drive API, Google Picker API, and Sheets API in that project. Configure the OAuth consent screen (and test users when using testing mode). Register your deployment origin and `http://localhost:4999` as authorized JavaScript origins. The browser token flow uses no Spyret OAuth callback route or client secret.

Run `npm run build` again after changing configuration. The build reads `.env.static`, with explicit environment variables taking precedence; it does not use the legacy server `.env` for public configuration.

Click **Connect to Google Drive** to authorize access. The app requests `drive.file` to save files created by this app or selected through its picker, and `drive.readonly` to open existing files and shared links that your account can read. File → My Programs opens Google Picker. Save, Save a copy, Rename, and Share call Google directly. Enable Google Sheets access from the Pyret menu when needed.

Declare both Drive scopes on the consent screen. `drive.readonly` is a restricted scope and public distribution requires Google's corresponding app verification. It allows direct opening by file ID; `drive.file` alone would require recipients to select private files in Picker first. See [Google's Drive scope requirements](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).

Access tokens stay in memory. After token expiry or page reload, reconnect through the button. Reconnecting preserves local edits; saving uploads them only after authorization. The status label distinguishes local recovery from a completed Drive save. Disconnect clears the in-memory token; it does not revoke the app's grant in your Google account.

See [Google's browser token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model) and [Drive JavaScript setup](https://developers.google.com/workspace/drive/api/quickstart/js).

## Sharing and images

**Share** saves the current file and provides an IDE link to its latest saved contents. It keeps the file's Drive permissions. Use the Drive link in the dialog to grant access to particular people or enable “Anyone with the link” in Google's Share dialog. A recipient opens the IDE link and connects with a Google account that has access. Public files can also open without signing in. A denied or deleted file shows an access error. Edits to a shared program stay local until the recipient uses **Save a copy**.

Links carry a `resourcekey` when Drive provides one; it is forwarded for both metadata and content reads. Recipients fetch directly from Google with their own access. Old owner-credential links work only if the underlying file's Drive permissions allow the recipient to read it. No owner's credentials, refresh tokens, or sharing database are involved.

Images selected from Drive are embedded as data URLs in the program, so reading them later needs no credentials or image proxy. Arbitrary external image URLs must allow browser access (CORS). Large embedded images increase program and draft sizes.

## Static hosting

Upload the contents of `build/static/`. Serve ordinary `.js` files as JavaScript and use directory index files (`/editor/` → `/editor/index.html`). HTTPS is required outside localhost for Google authorization. Do not add cross-origin isolation headers that block Google's authorization popups or the external scripts.

For a deployment such as `https://example.com/spyret/`, set `STATIC_BASE_PATH=/spyret` before building and mount the output at that path. `npm start` also honors that prefix. No SPA fallback or dynamic routes are needed. The `.gz.js` compiler assets contain gzip bytes; the upstream browser loader fetches and decompresses them. Do not add a `Content-Encoding: gzip` header that would cause the host to decompress them first.

This is a **client-only application**, not a fully offline distribution: it still loads Google Charts and Google API scripts, and Google features and remote imports require network access. Node and Make are build-time tools only.

### GitHub Pages

The included **Deploy static IDE to GitHub Pages** workflow builds, tests, and
deploys the static files on pushes to `main` and when run manually. In the
GitHub repository:

1. Set Settings → Pages → Source to **GitHub Actions**.
2. Add repository Actions secrets `GOOGLE_CLIENT_ID`, `GOOGLE_API_KEY`, and `GOOGLE_APP_ID` with the public deployment configuration above.
3. Register `https://sidprasad.github.io` as a Google authorized JavaScript origin (no `/spyret` suffix), and allow the deployed pages in the browser API key's HTTP referrer restrictions.
4. Run **Deploy static IDE to GitHub Pages** from Actions. The workflow derives the asset and link prefix from Pages configuration.

For `https://sidprasad.github.io/spyret/`, host this project in a repository named `spyret`. The current `sidprasad/spyret-ide` repository would instead use `/spyret-ide/`. Another option is to place a `/spyret` build in the `spyret` directory of the `sidprasad.github.io` user-site repository.

To preview the intended path locally, run `STATIC_BASE_PATH=/spyret npm run build`, then `npm start` and open `http://localhost:4999/spyret/editor/`. Docker is not needed. See [GitHub's custom Pages workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

## Tests

```sh
npm run build
npm run test:client
```

The client tests serve the built files at their configured path with a plain
static server and run the actual compiler in Chrome. They cover ordinary output,
the optional TS compiler, local draft recovery, simulated Google authorization,
public/private sharing, and the ordinary `gdrive-js` loader with a test module.
They check that visualization assets load only when requested. Set
`CHROME_BINARY` if Chrome is installed at a nonstandard location.
See `test/client-side/`.

Spyret owns the [visualization and capture tests](https://github.com/sidprasad/spyret/blob/main/docs/BROWSER_LIBRARY.md#verification).
Cross-account access to a released Drive wrapper needs a real Google account test.

## Legacy server

The original Express implementation remains available through `npm run build:server` and `npm run start:server` for compatibility and comparison. It is not part of the default deployment. See [legacy setup](docs/legacy-server.md). The legacy Parley/project-template routes and Blocks editor are not included in the static distribution.
