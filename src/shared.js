export const api = globalThis.browser ?? globalThis.chrome;
export const defaultOrigins = ['https://sourcecraft.dev'];
export const runPath = /^\/[^/]+\/[^/]+\/cicd\/runs\/[^/]+\/?$/;
export const pullRequestPath = /^\/[^/]+\/[^/]+\/pr\/\d+\/?$/;
export const checkRunLink = '[data-qa="merge-check-open-run"]';
export const archiveOrigin = 'https://storage.yandexcloud.net';
export const terraformStyleReport = /(?:^|\/)(?:terraform|tofu|opentofu)-plan\.(?:html|txt)$/i;
export const terraformHtmlTitle = /<title>[^<]*(?:Terraform|OpenTofu) Plan Report\b[^<]*<\/title>/i;

export function isPlanPage(pathname) {
    return runPath.test(pathname) || pullRequestPath.test(pathname);
}

export function validatePlanSender(sender, origins) {
    const site = new URL(sender.url);
    if (sender.frameId !== 0) throw new Error('Open the plan in the main tab');
    if (!origins.includes(site.origin)) {
        throw new Error('This SourceCraft site is disabled');
    }
    // after client-side navigation [sender.url] can still point to the initial document
    const current = sender.tab?.url ? new URL(sender.tab.url) : site;
    if (current.origin !== site.origin || !isPlanPage(current.pathname)) {
        throw new Error('Open a CI run or pull request and reload the tab');
    }
}

export function normalizeOrigin(value) {
    const input = value.trim();
    const url = new URL(input.includes('://') ? input : `https://${input}`);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hostname.includes('*')) {
        throw new Error('Enter an HTTPS domain without a port');
    }
    return url.origin;
}

export const viewDefaults = {
    hideApproveAll: false,
    showApprovalFilter: true,
    pendingOnly: false,
    collapseTasks: true,
    graphPlan: true,
    graphReject: true,
    logsPlan: true,
    logsReject: true,
};

export function changedViews(changes) {
    const updates = {};
    for (const key of Object.keys(viewDefaults)) {
        if (changes[key]) updates[key] = changes[key].newValue ?? viewDefaults[key];
    }
    return updates;
}

export function isPlan(artifact) {
    return /^\.\/plan(?:\/plan\.html|\/|\.txt|\.html)?$/.test(artifact?.localPath) &&
        artifact.status === 'AS_SUCCESS' && typeof artifact.id === 'string' && /^\d+$/.test(artifact.id);
}
