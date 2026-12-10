# SRC Power privacy policy

SRC Power does not send telemetry or extension data to its developer or to a third-party analytics service.

## Data used by the extension

- **Settings.** The configured SourceCraft domains and the Logs preference are saved in local extension storage in your browser profile
- **SourceCraft run data.** On configured SourceCraft sites, the extension reads run data to match published plan artifacts to their jobs. When you hover over or focus a CI check in a pull request, it requests the associated run's metadata from that SourceCraft site
- **SourceCraft authentication.** Requests for run metadata and artifact URLs use the active SourceCraft session. The extension sends the user ID and CSRF token from the page configuration only back to the same SourceCraft site. It does not store them
- **Plan archives.** The extension downloads the archive from the SourceCraft-provided storage URL, processes it in the browser, and displays the result in the current tab. The extension does not send the archive or diff to its developer or store either in its settings

You can remove a SourceCraft domain in extension settings. Uninstalling the extension removes its local settings.

Questions can be filed in the [SRC Power issue tracker](https://github.com/64mb/src-power/issues).
