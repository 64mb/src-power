import {checkRunLink, isPlanPage, pullRequestPath} from './shared.js';

const graphCard = '[data-qa="ci-task-graph-card"]';
const graphView = '[class*="TaskGraph-module__main"]';
const logsView = '[class*="LaunchLogView-module__mainContent"]';
const drawerButtons = '[class*="LaunchPage-module__artifactsBody"] tbody td:last-child > button';
const artifactButtons = [
    `${graphCard} [class*="TaskGraphCard-module__artifacts"] > button[aria-haspopup="dialog"]`,
    '[class*="CubeLog-module__header"] button[aria-haspopup="dialog"]',
    drawerButtons,
    checkRunLink,
].join(',');

const treeSelector = '[class*="LaunchTreeSidebar-module__container"]';
const taskSelector = '[class*="TreeItem-module__taskItem"]';

function* reactAncestors(element) {
    if (!element) return;
    const fiberKey = Object.keys(element).find((key) => key.startsWith('__reactFiber$'));
    let fiber = element[fiberKey];
    if (fiber?.alternate) {
        let root = fiber;
        while (root.return) root = root.return;
        if (root.stateNode?.current === root.alternate) fiber = fiber.alternate;
    }
    for (; fiber; fiber = fiber.return) yield fiber.memoizedProps;
}

function isPlan(artifact) {
    return /^\.\/plan(?:\/plan\.html|\/|\.txt|\.html)?$/.test(artifact?.localPath) &&
        artifact.status === 'AS_SUCCESS' && typeof artifact.id === 'string' && /^\d+$/.test(artifact.id);
}

function pullRequestCheck(link) {
    let check;
    for (const props of reactAncestors(link)) {
        if (props?.publicFluxId && props.workflowId) check = props;
        if (check && props?.repoId) {
            return {repoId: props.repoId, fluxPublicId: check.publicFluxId, workflowId: check.workflowId};
        }
    }
}

async function sourceCraft(method, body) {
    const config = window.__DATA__?.configs;
    const csrf = config?.['gateway-config']?.csrfToken;
    const user = config?.['user-data']?.iamId;
    if (!csrf || !user) throw new Error('SourceCraft session details are unavailable');
    const response = await fetch(`/gateway/root/api/${method}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'x-user-id': user},
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`SourceCraft returned HTTP ${response.status}`);
    return response.json();
}

function findPlans(button) {
    // sourcecraft passes an artifact to each download button and a list to each task popover
    for (const props of reactAncestors(button)) {
        if (typeof props?.localPath === 'string') return isPlan(props) ? [props.id] : [];
        const data = props?.data;
        if (Array.isArray(data) && data.some((item) => typeof item?.localPath === 'string')) {
            return data.filter(isPlan).map(({id}) => id);
        }
    }
    return [];
}

function taskNamesByArtifact() {
    const names = new Map();
    // graph cards may be virtualized, while the graph container keeps the full run
    for (const selector of [graphView, logsView, graphCard]) {
        for (const props of reactAncestors(document.querySelector(selector))) {
            const workflows = props?.flux?.workflows;
            if (!Array.isArray(workflows)) continue;
            for (const workflow of workflows) {
                for (const task of workflow.tasks ?? []) {
                    for (const cube of task.cubes ?? []) {
                        for (const artifact of cube.artifacts ?? []) {
                            if (isPlan(artifact) && task.name) names.set(artifact.id, task.name);
                        }
                    }
                }
            }
            if (names.size) return names;
        }
    }
    return names;
}

function start() {
    let marked = new Set();
    let scheduled = false;
    let tree;
    let treePath;
    let initializedTasks = new WeakSet();
    const runs = new Map();
    let checkPath;

    function findCheckPlans(link) {
        const check = pullRequestCheck(link);
        const run = check && runs.get(`${check.repoId}/${check.fluxPublicId}`);
        return run?.plans?.get(check.workflowId) ?? [];
    }

    function artifactIds(button) {
        return button.matches(checkRunLink) ? findCheckPlans(button) : findPlans(button);
    }

    async function discoverCheckPlans(event) {
        if (!pullRequestPath.test(location.pathname) ||
            !document.documentElement.hasAttribute('data-src-power-enabled')) return;
        const link = event.target.closest?.('[data-qa="merge-check"]')?.querySelector(checkRunLink);
        const check = link && pullRequestCheck(link);
        if (!check) return;
        const {repoId, fluxPublicId} = check;
        const key = `${repoId}/${fluxPublicId}`;
        const existing = runs.get(key);
        if (existing && existing.expires > Date.now()) return;

        const run = {plans: existing?.plans, expires: Date.now() + 15000};
        runs.set(key, run);
        try {
            const {task} = await sourceCraft('getFlux', {repoId, fluxPublicId});
            run.plans = new Map((task?.flux?.workflows ?? []).map((workflow) => [
                workflow.id,
                [...new Set((workflow.tasks ?? []).flatMap((job) => (job.cubes ?? [])
                    .flatMap((cube) => (cube.artifacts ?? []).filter(isPlan).map(({id}) => id))))],
            ]));
        } catch {
            run.expires = Date.now() + 5000;
        }
        schedule();
    }

    function collapseTasks() {
        const enabled = document.documentElement.hasAttribute('data-src-power-collapse');
        const nextTree = enabled ? document.querySelector(treeSelector) : null;
        if (nextTree !== tree || location.pathname !== treePath) {
            tree = nextTree;
            treePath = location.pathname;
            initializedTasks = new WeakSet();
        }
        if (!tree) return;

        for (const task of tree.querySelectorAll(taskSelector)) {
            if (initializedTasks.has(task)) continue;
            const arrow = task.querySelector('[class*="TreeItem-module__startIcon"] .g-arrow-toggle');
            if (!arrow) continue;
            initializedTasks.add(task);
            if (!arrow.classList.contains('g-arrow-toggle_direction_bottom')) continue;

            // call the toggle handler directly because a DOM click also selects the task
            const toggle = arrow.parentElement;
            const props = Object.keys(toggle).find((key) => key.startsWith('__reactProps$'));
            const onClick = toggle[props]?.onClick;
            if (typeof onClick === 'function') {
                onClick();
                schedule();
                break;
            }
        }
    }

    function scan() {
        scheduled = false;
        const buttons = new Set();
        if (checkPath !== location.pathname) {
            if (checkPath !== undefined) runs.clear();
            checkPath = location.pathname;
        }
        if (isPlanPage(location.pathname)) {
            const names = document.querySelector(drawerButtons) ? taskNamesByArtifact() : new Map();
            for (const button of document.querySelectorAll(artifactButtons)) {
                const ids = artifactIds(button);
                const plans = ids.join(',');
                if (!plans) continue;
                if (button.dataset.srcPowerPlans !== plans) button.dataset.srcPowerPlans = plans;
                if (button.matches(drawerButtons)) {
                    const name = names.get(ids[0]);
                    if (name && button.dataset.srcPowerPlanTask !== name) button.dataset.srcPowerPlanTask = name;
                    if (!name) delete button.dataset.srcPowerPlanTask;
                }
                buttons.add(button);
            }
        }
        for (const button of marked) {
            if (!buttons.has(button)) {
                delete button.dataset.srcPowerPlans;
                delete button.dataset.srcPowerPlanTask;
            }
        }
        marked = buttons;
        collapseTasks();
    }

    function schedule() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(scan);
    }

    new MutationObserver(schedule).observe(document.documentElement, {
        subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'data-src-power-collapse'],
    });
    schedule();
    document.addEventListener('pointerover', discoverCheckPlans);
    document.addEventListener('focusin', discoverCheckPlans);

    window.addEventListener('message', async (event) => {
        if (event.source !== window || event.origin !== location.origin ||
            event.data?.type !== 'src-power:artifact-url' || !isPlanPage(location.pathname) ||
            !document.documentElement.hasAttribute('data-src-power-enabled')) return;
        const {id, request} = event.data;
        if (!/^\d+$/.test(id) || !Array.from(marked).some((button) => button.isConnected && artifactIds(button).includes(id))) return;

        try {
            const {url} = await sourceCraft('getCubeArtifactUrl', {artifactId: id});
            if (typeof url !== 'string') throw new Error('SourceCraft did not return an archive URL');
            window.postMessage({type: 'src-power:artifact-result', request, url}, location.origin);
        } catch (error) {
            window.postMessage({type: 'src-power:artifact-result', request, error: error.message}, location.origin);
        }
    });
}

if (!globalThis.srcPowerPageStarted) {
    globalThis.srcPowerPageStarted = true;
    start();
}
