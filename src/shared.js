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

export function normalizeOrigin(value) {
    const input = value.trim();
    const url = new URL(input.includes('://') ? input : `https://${input}`);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hostname.includes('*')) {
        throw new Error('Enter an HTTPS domain without a port');
    }
    return url.origin;
}
