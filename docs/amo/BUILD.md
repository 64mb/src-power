# Firefox Add-ons source review

The Firefox package is built from this source archive with Node.js 24 and npm:

```sh
npm ci
npm test
npm run build:firefox
```

The unpacked extension is in `build/firefox`. The package contains those files with `manifest.json` at the archive root. esbuild bundles React and Gravity UI locally. No credentials, account-specific settings, or remote build steps are required.

To test a plan preview, sign in to a SourceCraft instance, open a CI/CD run with an available `./plan` artifact, and select **Plan** next to **Artifacts**.
