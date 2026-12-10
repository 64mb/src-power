<div align="center">
  <img src="icons/icon.svg" alt="SRC Power icon" width="96">
  <h1>SRC Power</h1>
  <p>Plan previews for SourceCraft CI/CD runs</p>
</div>

SRC Power opens deployment plan diffs from build artifacts in SourceCraft. It also keeps the task list in Logs compact by collapsing task steps when you open a run.

![SRC Power settings showing configured SourceCraft domains and the Logs preference](docs/screenshots/settings.png)

## Preview plans

- Use **Plan** next to **Artifacts** on a task in Graph or a step in Logs when a `./plan` artifact is available
- Hover over a pull request's CI check to preview the plans for its workflow, or open the workflow panel to preview a single step
- Open the run's **Artifacts** panel to find the job name next to each available `./plan` and preview its diff beside the download button
- Scroll long diffs inside the preview dialog, with additions and removals highlighted
- Expand individual plans when a preview contains multiple reports, spot changes with a red dot, and mark plans as reviewed until you close the dialog

The extension downloads the archive when you click **Plan** and extracts the report in your browser. It supports Terraform and OpenTofu reports in HTML or plain text, InfraCtl HTML reports, and `.diff` and `.patch` files.

## Settings and site access

Click the SRC Power toolbar icon to open the settings popup. You can also open the full settings page from the browser's extension manager. Changes apply as you make them and stay in the current browser profile.

`https://sourcecraft.dev/` is enabled by default. To use another SourceCraft instance, choose **Add domain**, enter its HTTPS address, and grant the browser's site permission. See the [privacy policy](PRIVACY.md) for details.

**Collapse tasks when opening Logs** is enabled by default. Turn it off to keep SourceCraft's original tree behavior.

## Build and test

```sh
npm ci
npm run build
npm test
```

The build produces unpacked extensions in `build/firefox` and `build/chromium`.

## Install for development

- **Firefox 140 or later**: open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `build/firefox/manifest.json`. Firefox removes the temporary add-on when it restarts
- **Chromium 120 or later**: open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select `build/chromium`

After rebuilding, reload the extension in the browser's extension manager and refresh the SourceCraft tab.
