import {api, archiveOrigin, defaultOrigins, isPlanPage} from './shared.js';
import {downloadLimit, extractReports, readBytes} from './archive.js';

const scripts = [
    {id: 'src-power-page', js: ['page.js'], world: 'MAIN'},
    {id: 'src-power-content', js: ['content.js'], world: 'ISOLATED'},
];

async function synchronize() {
    const {origins} = await api.storage.local.get({origins: defaultOrigins});
    const permitted = [];
    for (const origin of origins) {
        if (await api.permissions.contains({origins: [`${origin}/*`]})) permitted.push(origin);
    }
    const matches = permitted.map((origin) => `${origin}/*`);
    const registered = await api.scripting.getRegisteredContentScripts({ids: scripts.map(({id}) => id)});
    const obsolete = registered.filter((script) => !matches.length || script.matches.join() !== matches.join());
    if (obsolete.length) await api.scripting.unregisterContentScripts({ids: obsolete.map(({id}) => id)});
    if (!matches.length) return;
    const retained = registered.filter((script) => !obsolete.includes(script));
    const missing = scripts.filter(({id}) => !retained.some((script) => script.id === id));
    if (missing.length) {
        await api.scripting.registerContentScripts(missing.map((script) => ({...script, matches, runAt: 'document_idle'})));
    }

    for (const tab of await api.tabs.query({url: matches})) {
        if (!tab.url) continue;
        await Promise.allSettled(scripts.map(({js, world}) => api.scripting.executeScript({
            target: {tabId: tab.id},
            files: js,
            world,
        })));
    }
}

let sync = Promise.resolve();
function scheduleSync() {
    sync = sync.then(synchronize).catch((error) => console.error('SRC Power registration failed', error));
}

api.runtime.onInstalled.addListener(scheduleSync);
api.runtime.onStartup.addListener(scheduleSync);
api.permissions.onAdded.addListener(scheduleSync);
api.permissions.onRemoved.addListener(scheduleSync);
api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.origins) scheduleSync();
});

async function loadPlan(rawUrl, sender) {
    const site = new URL(sender.url);
    const {origins} = await api.storage.local.get({origins: defaultOrigins});
    if (sender.frameId !== 0 || !origins.includes(site.origin) || !isPlanPage(site.pathname)) {
        throw new Error('This SourceCraft site is disabled');
    }
    const url = new URL(rawUrl);
    if (url.origin !== archiveOrigin || url.username || url.password) {
        throw new Error('SourceCraft returned an unsupported archive host');
    }
    const response = await fetch(url, {
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
    });
    if (!response.ok || !response.body) throw new Error(`Archive download failed (HTTP ${response.status})`);
    return extractReports(await readBytes(response.body, downloadLimit));
}

api.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== 'src-power:load-archive') return false;
    loadPlan(message.url, sender).then(
        (reports) => respond({reports}),
        (error) => respond({error: error.message}),
    );
    return true;
});
