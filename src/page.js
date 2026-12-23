import {syncGraphFilter, watchGraph} from './graph.js';
import {markApprovals, selectedTasks, taskForElement} from './approval.js';
import {checkRunLink, isPlan, isPlanPage, pullRequestPath} from './shared.js';

const graphCard = '[data-qa="ci-task-graph-card"]';
const graphView = '[class*="TaskGraph-module__main"]';
const logsView = '[class*="LaunchLogView-module__mainContent"]';
const drawerButtons = '[class*="LaunchPage-module__artifactsBody"] tbody td:last-child > button';
const artifactButtons = [
    `${graphCard} [class*="TaskGraphCard-module__artifacts"] > button[aria-haspopup="dialog"]`,
    '[class*="CubeLog-module__header"] button[aria-haspopup="dialog"]',
    drawerButtons,
    checkRunLink,
    'button[data-src-power-approve]',
].join(',');

const treeSelector = '[class*="LaunchTreeSidebar-module__container"]';
const taskSelector = '[class*="TreeItem-module__taskItem"]';

function* reactFibers(element) {
    if (!element) return;
    const fiberKey = Object.keys(element).find((key) => key.startsWith('__reactFiber$'));
    let fiber = element[fiberKey];
    if (fiber?.alternate) {
        let root = fiber;
        while (root.return) root = root.return;
        if (root.stateNode?.current === root.alternate) fiber = fiber.alternate;
    }
    for (; fiber; fiber = fiber.return) yield fiber;
}

function* reactAncestors(element) {
    for (const fiber of reactFibers(element)) yield fiber.memoizedProps;
}

// the graph keeps its full configuration in a ref for incremental updates
function graphContext(canvas) {
    let viewport;
    for (const fiber of reactFibers(canvas)) {
        const props = fiber.memoizedProps;
        if (props?.graph?.setEntities && props.layout?.nodes) viewport = props;
        if (!viewport || !props?.flux) continue;
        for (let hook = fiber.memoizedState; hook; hook = hook.next) {
            const config = hook.memoizedState?.current;
            if (config?.settings?.blockComponents?.TaskGraphNode &&
                Array.isArray(config.blocks) && Array.isArray(config.connections)) return {graph: viewport.graph, layout: viewport.layout, config};
        }
    }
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

function runWorkflows() {
    for (const selector of [graphView, logsView, graphCard]) {
        for (const props of reactAncestors(document.querySelector(selector))) {
            if (props?.flux?.workflows?.length) return props.flux.workflows;
        }
    }
    return [];
}

function taskNamesByArtifact(workflows) {
    const names = new Map();
    for (const workflow of workflows) {
        for (const task of workflow.tasks ?? []) {
            for (const cube of task.cubes ?? []) {
                for (const artifact of cube.artifacts ?? []) {
                    if (isPlan(artifact) && task.name) names.set(artifact.id, task.name);
                }
            }
        }
    }
    return names;
}

function start() {
    let approvalPlans = new Map();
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
        if (approvalPlans.has(button)) return approvalPlans.get(button);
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
            }
        }
    }

    const filterStyles = new CSSStyleSheet();
    filterStyles.replaceSync(`
        html[data-src-power-hide-all] [data-qa="launch-approve-all"] { display: none !important; }
        ${graphCard} :has(> button[data-src-power-target] + [data-src-power-surface]) {
            display: flex;
            align-items: center;
            gap: 4px;
            flex-wrap: nowrap;
        }
        ${graphCard} button[data-src-power-target] { flex-shrink: 0; }
        [class*="LogRowHeader-module__actions"]:has(> button[data-src-power-target]) {
            display: flex;
            align-items: center;
            gap: 4px;
            flex-shrink: 0;
        }
        [class*="LogRowHeader-module__actions"]:has(> button[data-src-power-target]) > [data-src-power-surface] {
            margin: 0 !important;
        }
        [class*="LogRowHeader-module__actions"] > button[data-src-power-target] {
            --_--height: 24px;
            --_--padding: 8px;
            --_--icon-offset: 4px;
            --_--border-radius: var(--g-border-radius-s);
        }
        :has(> [class*="LogRowHeader-module__actions"] > button[data-src-power-target])
            > :is([class*="LogRowHeader-module__name"], [class*="LogRowHeader-module__warningText"]) {
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        [data-src-power-hidden="tree"] { display: none !important; }
        [data-src-power-hidden="graph"] { visibility: hidden !important; }
        .g-text-input:has(+ [data-src-power-surface="pending"]) { max-width: calc(100% - 36px); }
    `);
    document.adoptedStyleSheets.push(filterStyles);

    const filteredGraphs = new WeakMap();
    const watchers = new Map();

    function filterTree(workflows, tasks, pending) {
        document.documentElement.toggleAttribute('data-src-power-has-pending', pending.size > 0);
        const enabled = document.documentElement.hasAttribute('data-src-power-pending');
        const selected = selectedTasks(workflows, pending);
        const active = enabled && pending.size > 0;
        const visibleGraphs = new Set();
        for (const canvas of document.querySelectorAll('[class*="TaskGraph-module__canvas"]')) {
            const context = graphContext(canvas);
            if (!context) continue;
            const {graph, config} = context;
            syncGraphFilter(filteredGraphs, graph, config, active ? selected : null, context.layout);
            if (active) {
                visibleGraphs.add(graph);
                if (!watchers.has(graph)) watchers.set(graph, watchGraph(graph, schedule));
            }
        }
        for (const [graph, unsubscribe] of watchers) {
            if (visibleGraphs.has(graph)) continue;
            unsubscribe();
            watchers.delete(graph);
        }
        const items = new Map(tasks);
        for (const workflow of workflows) items.set(workflow.id, workflow);
        const hidden = new Set();
        if (active) {
            const rows = document.querySelectorAll(
                `${taskSelector}, [class*="TreeItem-module__item--"], ${graphCard}`);
            for (const row of rows) {
                const item = taskForElement(row, reactAncestors, items);
                if (!item || selected.has(item.id)) continue;
                hidden.add(row.closest('[class*="TaskGraph-module__taskBlock"]') ?? row);
            }
        }
        for (const element of document.querySelectorAll('[data-src-power-hidden]')) {
            if (!hidden.has(element)) {
                delete element.dataset.srcPowerHidden;
            }
        }
        for (const element of hidden) {
            if (element.dataset.srcPowerHidden) continue;
            element.dataset.srcPowerHidden = element.closest(graphView) ? 'graph' : 'tree';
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
            const workflows = runWorkflows();
            const {tasks, pending, plansByButton} = markApprovals(workflows, reactAncestors);
            approvalPlans = plansByButton;
            filterTree(workflows, tasks, pending);
            const names = document.querySelector(drawerButtons) ? taskNamesByArtifact(workflows) : new Map();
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
        if (!isPlanPage(location.pathname)) filterTree([], new Map(), new Set());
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
        subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'data-src-power-collapse', 'data-src-power-pending', 'disabled', 'aria-disabled'],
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
