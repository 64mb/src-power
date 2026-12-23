import {WizardIcon} from './WizardIcon.jsx';
import {memo, useLayoutEffect, useMemo, useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowDown, ArrowUp, Check, CheckDouble, Eye, FileCode, Xmark} from '@gravity-ui/icons';
import {Button, Dialog, Disclosure, Icon, Label, Text, ThemeProvider} from '@gravity-ui/uikit';
import '@gravity-ui/uikit/styles/styles.css';
import './content.css';
import {opensApprovalDialog} from './approval.js';
import {changeStarts, diffLines, hasPlanChanges} from './diff.js';
import {api, archiveOrigin, changedViews, checkRunLink, defaultOrigins, isPlanPage, pullRequestPath, terraformHtmlTitle, terraformStyleReport, viewDefaults} from './shared.js';

function isLinkedPlan(anchor) {
    if (!URL.canParse(anchor.href)) return false;
    const url = new URL(anchor.href);
    return url.origin === archiveOrigin && !url.username && !url.password &&
        /\.html$/i.test(url.pathname) &&
        /^Open full (?:Terraform|OpenTofu) plan$/i.test(anchor.textContent.trim());
}

const marker = 'data-src-power-plans';
const taskMarker = 'data-src-power-plan-task';
const surfaceMarker = 'data-src-power-surface';
const replaceEvent = 'src-power:replace-content';
const stylesheet = new CSSStyleSheet();
stylesheet.replaceSync(__SRC_POWER_CSS__);

function createSurface(kind) {
    const host = document.createElement('span');
    host.setAttribute(surfaceMarker, kind);
    const shadow = host.attachShadow({mode: 'open'});
    const sheets = shadow.adoptedStyleSheets;
    (sheets.wrappedJSObject ?? sheets).push(stylesheet);
    const mount = document.createElement('div');
    shadow.append(mount);
    return {host, mount, root: createRoot(mount)};
}

function getArchiveUrl(id) {
    return new Promise((resolve, reject) => {
        const request = crypto.randomUUID();
        const timer = setTimeout(() => {
            window.removeEventListener('message', onMessage);
            reject(new Error('SourceCraft did not respond'));
        }, 17000);

        function onMessage(event) {
            if (event.source !== window || event.origin !== location.origin ||
                event.data?.type !== 'src-power:artifact-result' || event.data.request !== request) return;
            window.removeEventListener('message', onMessage);
            clearTimeout(timer);
            if (event.data.error) reject(new Error(event.data.error));
            else resolve(event.data.url);
        }

        window.addEventListener('message', onMessage);
        window.postMessage({type: 'src-power:artifact-url', id, request}, location.origin);
    });
}

function extractDiffs(reports) {
    return reports.flatMap(({name, text}) => {
        if (!/\.html$/i.test(name)) {
            const plain = text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '');
            const terraform = terraformStyleReport.test(name) || (
                /(?:^|\/)plan\.txt$/i.test(name) &&
                /^(?:Terraform\b|OpenTofu\b|Plan: \d+ to add,)/m.test(plain)
            );
            return [{name, text: plain, terraform}];
        }
        const template = document.createElement('template');
        template.innerHTML = text;
        const terraform = terraformStyleReport.test(name) || terraformHtmlTitle.test(text);
        return Array.from(template.content.querySelectorAll('pre'), (pre) => ({
            name: pre.closest('.plan-section')?.querySelector('h2 span')?.textContent || name,
            terraform,
            text: pre.textContent.replace(/^\r?\n/, ''),
        })).filter((report) => report.text.trim());
    });
}

function sourceTheme() {
    return document.querySelectorAll('.g-root_theme_dark, .g-root_theme_light')[0]?.classList.contains('g-root_theme_dark')
        ? 'dark' : 'light';
}

function PlanButton({plans, openPlan, theme, compact}) {
    const [loading, setLoading] = useState(false);
    return <ThemeProvider theme={theme} scoped rootClassName="src-power-theme src-power-button-theme">
        <Button view="outlined" size={compact ? 's' : 'm'} loading={loading} onClick={async (event) => {
            event.stopPropagation();
            setLoading(true);
            try {
                await openPlan(plans);
            } finally {
                setLoading(false);
            }
        }}>
            <Icon data={FileCode} size={16}/>Plan
        </Button>
    </ThemeProvider>;
}

const PlanDiff = memo(function PlanDiff({name, text, terraform, single, changes}) {
    return <pre className="src-power-diff" tabIndex={single ? undefined : 0} aria-label={single ? undefined : name}>
        {Array.from(diffLines(text, terraform), ({line, style}, number) => (
            <span data-change={changes.get(number)} className={style} key={number}>{line}{'\n'}</span>
        ))}
    </pre>;
});

function JobName({diff: {name, text, terraform}, as}) {
    const changed = hasPlanChanges(text, terraform);
    return <Text as={as} variant="body-2" className="src-power-job">
        {changed && <span className="src-power-change-dot" role="img"
            aria-label="Changes detected" title="Changes detected"/>}
        Job: <code>{name}</code>
    </Text>;
}

function PlanSection({diff, expanded, setExpanded}) {
    const [reviewed, setReviewed] = useState(false);
    const headerReview = useRef(null);
    const reviewLabel = `Mark ${diff.name} as reviewed`;
    const reviewIcon = reviewed ? CheckDouble : Check;

    function toggleReviewed() {
        if (!reviewed) setExpanded(false);
        setReviewed(!reviewed);
    }

    return <div className="src-power-plan-section">
        <Disclosure size="l" summary={<JobName diff={diff} as="span"/>} keepMounted={false}
            className="src-power-plan-disclosure" expanded={expanded} onUpdate={setExpanded}>
            <div className="src-power-diff-card">
                <PlanDiff {...diff}/>
                <div className="src-power-diff-actions">
                    <Button view={reviewed ? 'outlined-success' : 'outlined'} className="src-power-review-action"
                        aria-label={`${reviewed ? 'Reviewed' : 'Mark as reviewed'}: ${diff.name}`} selected={reviewed} onClick={() => {
                            if (!reviewed) headerReview.current?.focus();
                            toggleReviewed();
                        }}>
                        <Icon data={reviewIcon} size={16}/>
                        {reviewed ? 'Reviewed' : 'Mark as reviewed'}
                    </Button>
                </div>
            </div>
        </Disclosure>
        <Button ref={headerReview} size="s" view={reviewed ? 'outlined-success' : 'flat-secondary'}
            className="src-power-plan-review" aria-label={reviewLabel} selected={reviewed}
            title={reviewed ? 'Reviewed' : 'Mark as reviewed'} onClick={toggleReviewed}>
            <Icon data={reviewIcon} size={14}/>
        </Button>
    </div>;
}

function ApprovalActions({approval, ids, onOpen, compact}) {
    function open(event, reject) {
        if (!event.nativeEvent.isTrusted) return;
        const target = ids ? findApproval(ids) : approval;
        if (!target || target.id !== approval.id || !target.button.isConnected ||
            target.button.dataset.srcPowerTarget !== approval.id ||
            target.button.matches(':disabled, [aria-disabled="true"]')) return;
        if (target.button.textContent.trim() !== 'Approve' ||
            target.button.closest('.g-dialog, [aria-modal="true"] form') ||
            target.button.closest('[role="dialog"]')?.textContent.includes('Manual approval required')) return;
        event.stopPropagation();
        if (!opensApprovalDialog(target.button)) return;
        onOpen?.();
        if (reject) {
            const selector = 'dialog, [role="dialog"], .g-dialog';
            const existing = new Set(document.querySelectorAll(selector));
            const observer = new MutationObserver(() => {
                const form = Array.from(document.querySelectorAll(selector)).find(element =>
                    !existing.has(element) && element.textContent.includes('Manual approval required') &&
                    element.textContent.includes(approval.name));
                const button = Array.from(form?.querySelectorAll('button') ?? [])
                    .find(item => item.textContent.trim() === 'Reject' && item.getClientRects().length);
                if (button) {
                    observer.disconnect();
                    button.focus({preventScroll: true});
                }
            });
            observer.observe(document.body, {subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'open', 'aria-hidden']});
            setTimeout(() => observer.disconnect(), 2000);
        }
        target.button.click();
    }

    return <>
        <Button view="outlined-danger" size={compact ? 's' : 'm'} title={`Reject ${approval.name}`}
            onClick={event => open(event, true)}>
            <Icon data={Xmark} size={16}/>Reject
        </Button>
        {ids && <Button view="action" className="src-power-approve" title={approval.name}
            onClick={event => open(event, false)}>
            <Icon data={Eye} size={16}/>Approve
        </Button>}
    </>;
}

function findApproval(ids) {
    if (!ids?.length) return;
    const matches = Array.from(document.querySelectorAll('button[data-src-power-approve]')).filter(button => {
        if (button.matches(':disabled, [aria-disabled="true"]') || !button.getClientRects().length) return false;
        const plans = button.dataset.srcPowerApprove.split(',');
        return ids.every(id => plans.includes(id));
    });
    if (new Set(matches.map(item => item.dataset.srcPowerTarget)).size !== 1) return;
    const button = matches.find(item => !item.closest('[data-qa="ci-task-graph-card"]')) ?? matches[0];
    return {button, id: button.dataset.srcPowerTarget, name: button.dataset.srcPowerName};
}

function PlanDialog({data, onClose}) {
    return data ? <OpenPlanDialog data={data} onClose={onClose}/> : null;
}

function OpenPlanDialog({data, onClose}) {
    const dialog = useRef(null);
    const content = useRef(null);
    const [expanded, setExpanded] = useState({});
    const [current, setCurrent] = useState(-1);
    const pending = useRef(null);
    const visibleChanges = useRef([]);
    const lastTop = useRef(0);
    const {diffs, owners} = useMemo(() => {
        const owners = [];
        const diffs = (data.diffs ?? []).map((diff, index) => {
            const changes = new Map();
            for (const line of changeStarts(diff.text, diff.terraform)) {
                changes.set(line, owners.length);
                owners.push(index);
            }
            return {...diff, changes};
        });
        return {diffs, owners};
    }, [data.diffs]);
    const single = diffs.length === 1;
    const modifier = navigator.platform.startsWith('Mac') ? '⌥' : 'Alt+';

    useEffect(() => {
        const element = dialog.current;
        element.showModal();
        return () => element.close();
    }, []);

    function move(step) {
        const total = owners.length;
        const next = current < 0 ? (step > 0 ? 0 : total - 1) : (current + step + total) % total;
        pending.current = next;
        setExpanded(previous => ({...previous, [owners[next]]: true}));
        setCurrent(next);
    }

    useLayoutEffect(() => {
        visibleChanges.current = Array.from(content.current?.querySelectorAll('[data-change]') ?? [])
            .filter(row => single || expanded[owners[row.dataset.change]]);
    }, [expanded, owners, single]);

    useLayoutEffect(() => {
        const viewport = content.current;
        if (!viewport) return;
        viewport.querySelector('[data-change][aria-current]')?.removeAttribute('aria-current');
        const target = viewport.querySelector(`[data-change="${current}"]`);
        if (!target) return;
        target.setAttribute('aria-current', 'true');
        if (pending.current === current) {
            pending.current = null;
            viewport.scrollTop += target.getBoundingClientRect().top - viewport.getBoundingClientRect().top
                - (viewport.clientHeight - target.offsetHeight) / 2;
            lastTop.current = viewport.scrollTop;
        }
    }, [current, expanded]);

    function syncScroll({currentTarget: viewport}) {
        if (viewport.scrollTop === lastTop.current) return;
        lastTop.current = viewport.scrollTop;
        const center = viewport.getBoundingClientRect().top + viewport.clientHeight / 2;
        const rows = visibleChanges.current;
        if (!rows.length) return;
        let low = 0;
        let high = rows.length - 1;
        while (low < high) {
            const middle = Math.floor((low + high) / 2);
            if (rows[middle].getBoundingClientRect().top < center) low = middle + 1;
            else high = middle;
        }
        const distance = row => Math.abs(row.getBoundingClientRect().top - center);
        if (low && distance(rows[low - 1]) < distance(rows[low])) low--;
        setCurrent(Number(rows[low].dataset.change));
    }

    const plans = useMemo(() => single ? <PlanDiff {...diffs[0]} single/> :
        diffs.map((diff, index) => <PlanSection key={index} diff={diff} expanded={Boolean(expanded[index])}
            setExpanded={value => setExpanded(previous => ({...previous, [index]: value}))}/>),
    [diffs, single, expanded]);

    return <ThemeProvider theme={sourceTheme()} scoped rootClassName="src-power-theme">
        <dialog ref={dialog} className="src-power-dialog" aria-label="Plan"
            onKeyDown={event => {
                if (!owners.length || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                event.preventDefault();
                move(event.key === 'ArrowUp' ? -1 : 1);
            }}
            onCancel={(event) => {
                event.preventDefault();
                onClose();
            }}
            onClick={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}>
            <Dialog.Header caption="Plan" className="src-power-dialog-header"
                insertBefore={<Icon data={FileCode} size={20} className="src-power-plan-icon"/>}
                insertAfter={<div className="src-power-tools">
                    {data.approval && <ApprovalActions approval={data.approval} onOpen={() => {
                        dialog.current.close();
                        onClose();
                    }} ids={data.ids}/>}
                    {owners.length > 0 && <div className="src-power-navigation">
                        <Text color="secondary" aria-live="polite">{current + 1} / {owners.length}</Text>
                        <Button view="flat-secondary" aria-label="Previous change" title={`Previous change (${modifier}↑)`}
                            onClick={() => move(-1)}><Icon data={ArrowUp} size={16}/></Button>
                        <Button view="flat-secondary" aria-label="Next change" title={`Next change (${modifier}↓)`}
                            onClick={() => move(1)}><Icon data={ArrowDown} size={16}/></Button>
                    </div>}
                    <Button view="flat-secondary" className="src-power-dialog-close" aria-label="Close"
                    onClick={onClose}><Icon data={Xmark} size={18}/></Button>
                </div>}/>
            <Dialog.Body>
                {data?.error && <Text color="danger" role="alert">{data.error}</Text>}
                {single && <JobName diff={diffs[0]} as="p"/>}
                {diffs.length > 0 && <div ref={content} onScroll={syncScroll} className="src-power-plan-content" data-single={single || undefined}
                    tabIndex={single ? 0 : undefined} role={single ? 'region' : undefined}
                    aria-label={single ? diffs[0].name : undefined}>
                    {plans}
                </div>}
            </Dialog.Body>
        </dialog>
    </ThemeProvider>;
}

async function start() {
    let settings = await api.storage.local.get({origins: defaultOrigins, ...viewDefaults});
    document.dispatchEvent(new Event(replaceEvent));
    for (const host of document.querySelectorAll('span')) {
        // older builds left unmarked hosts with an extension-specific theme in their shadow roots
        if (host.hasAttribute(surfaceMarker) || host.shadowRoot?.querySelector('.src-power-theme')) host.remove();
    }

    const buttons = new Map();
    const rejects = new Map();
    const filter = createSurface('pending');


    function updateFilter(enabled, theme) {
        const pendingOnly = settings.pendingOnly;
        const hasPending = document.documentElement.hasAttribute('data-src-power-has-pending');
        const sidebar = document.querySelector('[class*="LaunchTreeSidebar-module__container"]');
        const search = sidebar?.querySelector('input')?.closest('.g-text-input, .g-text-input__container');
        const graph = document.querySelector('[class*="TaskGraph-module__main"]');
        const toolbarButtons = graph ? Array.from(document.querySelectorAll('button'))
            .filter(button => !graph.contains(button)) : [];
        const toolbar = toolbarButtons.find(button => button.textContent.trim() === 'Artifacts') ??
            toolbarButtons.find(button => button.textContent.trim().startsWith('Approve all'));
        const anchor = enabled && settings.showApprovalFilter && hasPending && (search || toolbar);
        document.documentElement.toggleAttribute('data-src-power-pending', Boolean(anchor && pendingOnly));
        if (!anchor) {
            filter.host.remove();
            return;
        }
        if (search) {
            if (anchor.nextSibling !== filter.host) anchor.after(filter.host);
        } else if (anchor.previousSibling !== filter.host) anchor.before(filter.host);
        if (filter.theme === theme && filter.active === pendingOnly) return;
        filter.theme = theme;
        filter.active = pendingOnly;
        filter.host.style.cssText = 'display:inline-flex;vertical-align:middle;margin-inline-end:4px';
        filter.root.render(<ThemeProvider theme={theme} scoped rootClassName="src-power-theme src-power-button-theme">
            <Button view="normal" size="m" selected={pendingOnly} aria-pressed={pendingOnly}
                title="Waiting for approval and running tasks" aria-label="Waiting for approval and running tasks" onClick={() => {
                    api.storage.local.set({pendingOnly: !pendingOnly});
                }}>
                <Icon data={WizardIcon} size={16}/>
            </Button>
        </ThemeProvider>);
    }
    const modal = createSurface('modal');
    let result;
    let activePlan;
    let previousPath;
    let scheduled = false;
    let stopped = false;

    function display(data) {
        result = data;
        modal.root.render(<PlanDialog data={result} onClose={() => display(undefined)}/>);
    }

    async function openPlan(plans, resolveUrl = getArchiveUrl) {
        const current = Symbol();
        const path = location.pathname;
        activePlan = current;
        display(undefined);
        try {
            const results = await Promise.allSettled(plans.map(async (plan) => {
                const url = await resolveUrl(plan);
                const response = await api.runtime.sendMessage({type: 'src-power:load-archive', url});
                if (response.error) throw new Error(response.error);
                const diffs = extractDiffs(response.reports);
                if (!diffs.length) throw new Error('The plan report contains no readable diff');
                return diffs;
            }));
            const diffs = results.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
            const failure = results.find((result) => result.status === 'rejected');
            if (!diffs.length) throw failure?.reason ?? new Error('The plan report contains no readable diff');
            const error = failure && `Some plans could not be opened. ${failure.reason.message}`;
            if (activePlan === current && location.pathname === path) display({diffs, error, ids: failure ? undefined : plans, approval: failure ? undefined : findApproval(plans)});
        } catch (error) {
            if (activePlan === current && location.pathname === path) display({error: error.message});
        }
    }

    function removeButton(surface) {
        surface.visibility?.abort();
        surface.root.unmount();
        surface.host.remove();
        surface.label?.root.unmount();
        surface.label?.host.remove();
    }

    function setCheckVisibility(surface, row) {
        surface.visibility = new AbortController();
        const {signal} = surface.visibility;
        const update = () => {
            const visible = row.matches(':hover, :focus-within') || matchMedia('(hover: none)').matches;
            surface.host.style.opacity = visible ? '1' : '0';
            surface.host.style.pointerEvents = visible ? '' : 'none';
        };
        for (const event of ['pointerenter', 'pointerleave', 'focusin', 'focusout']) {
            row.addEventListener(event, () => requestAnimationFrame(update), {signal});
        }
        update();
    }

    function scan() {
        scheduled = false;
        if (stopped) return;
        const enabled = isPlanPage(location.pathname) && settings.origins.includes(location.origin);
        document.documentElement.toggleAttribute('data-src-power-enabled', enabled);
        const artifacts = new Set(enabled ? document.querySelectorAll(`[${marker}]`) : []);
        for (const button of artifacts) {
            if (button.closest('[data-qa="ci-task-graph-card"]')) {
                if (!settings.graphPlan || button.hasAttribute('data-src-power-target')) artifacts.delete(button);
            } else if (!settings.logsPlan &&
                button.closest('[class*="CubeLog-module__header"], [data-src-power-target]')) artifacts.delete(button);
        }
        const linkedPlans = new Set(enabled && pullRequestPath.test(location.pathname)
            ? Array.from(document.querySelectorAll(`a[href^="${archiveOrigin}/"]`)).filter(isLinkedPlan)
            : []);
        for (const link of linkedPlans) artifacts.add(link);
        if (!enabled || previousPath !== location.pathname) {
            activePlan = undefined;
            if (result) display(undefined);
        }
        for (const [button, surface] of buttons) {
            if (!artifacts.has(button)) {
                removeButton(surface);
                buttons.delete(button);
            }
        }

        const theme = sourceTheme();
        updateFilter(enabled, theme);
        const approvals = new Set(enabled ? document.querySelectorAll('button[data-src-power-target]') : []);
        for (const button of approvals) {
            const graph = button.closest('[data-qa="ci-task-graph-card"]');
            if (!(graph ? settings.graphReject : settings.logsReject)) approvals.delete(button);
        }
        for (const [button, surface] of rejects) {
            if (!approvals.has(button)) {
                removeButton(surface);
                rejects.delete(button);
            }
        }
        for (const button of approvals) {
            const surface = rejects.get(button) ?? createSurface('reject');
            rejects.set(button, surface);
            const graph = Boolean(button.closest('[data-qa="ci-task-graph-card"]'));
            surface.host.style.cssText = graph
                ? 'display:inline-flex;margin-inline-start:auto'
                : 'display:inline-flex;margin-inline-end:4px';
            if (graph) {
                if (button.nextSibling !== surface.host) button.after(surface.host);
            } else if (button.previousSibling !== surface.host) button.before(surface.host);
            const id = button.dataset.srcPowerTarget;
            if (surface.id === id && surface.theme === theme) continue;
            surface.host.onpointerdown = surface.host.onmousedown = surface.host.onclick =
                event => event.stopPropagation();
            surface.id = id;
            surface.theme = theme;
            surface.root.render(<ThemeProvider theme={theme} scoped rootClassName="src-power-theme src-power-button-theme">
                <ApprovalActions compact={!graph} approval={{button, id, name: button.dataset.srcPowerName}}/>
            </ThemeProvider>);
        }
        for (const button of artifacts) {
            const linked = linkedPlans.has(button);
            const plans = linked ? button.href : button.getAttribute(marker);
            const row = button.matches(checkRunLink) && button.closest('[data-qa="merge-check"]');
            const actions = row && row.querySelector('[class*="MergeCheckLayout-module__actions"]');
            let surface = buttons.get(button);
            if (!surface) {
                surface = createSurface('button');
                surface.host.style.cssText = 'display:inline-flex;margin-inline-end:4px';
                for (const name of ['pointerdown', 'mousedown', 'click', 'dblclick']) {
                    surface.host.addEventListener(name, (event) => event.stopPropagation());
                }
                buttons.set(button, surface);
                if (row) setCheckVisibility(surface, row);
            }
            if (actions) {
                if (actions.firstChild !== surface.host) actions.prepend(surface.host);
            } else {
                const anchor = rejects.get(button)?.host ?? button;
                if (anchor.previousSibling !== surface.host) anchor.before(surface.host);
            }
            if (surface.plans !== plans || surface.theme !== theme) {
                surface.plans = plans;
                surface.theme = theme;
                surface.root.render(<PlanButton plans={linked ? [plans] : plans.split(',')}
                    openPlan={linked ? (urls) => openPlan(urls, (url) => url) : openPlan} theme={theme}
                    compact={Boolean(row || button.hasAttribute('data-src-power-target'))}/>);
            }

            const taskName = button.getAttribute(taskMarker);
            const pathCell = taskName && button.closest('tr')?.cells[0];
            const path = pathCell?.firstElementChild ?? pathCell;
            if (path) {
                const label = surface.label ??= createSurface('label');
                label.host.style.display = 'inline-flex';
                if (label.host.parentElement !== path) path.append(label.host);
                if (label.taskName !== taskName || label.theme !== theme) {
                    label.taskName = taskName;
                    label.theme = theme;
                    label.root.render(
                        <ThemeProvider theme={theme} scoped rootClassName="src-power-theme src-power-button-theme">
                            <Label size="xs" className="src-power-task-label" title={taskName}>{taskName}</Label>
                        </ThemeProvider>,
                    );
                }
            } else if (surface.label) {
                surface.label.root.unmount();
                surface.label.host.remove();
                delete surface.label;
            }
        }
        if (result?.ids) {
            const approval = findApproval(result.ids);
            if (approval?.button !== result.approval?.button || approval?.id !== result.approval?.id) {
                display({...result, approval});
            }
        }
        previousPath = location.pathname;
        document.documentElement.toggleAttribute('data-src-power-hide-all', enabled && settings.hideApproveAll);
        document.documentElement.toggleAttribute('data-src-power-collapse', enabled && settings.collapseTasks);
    }

    function schedule() {
        if (scheduled || stopped) return;
        scheduled = true;
        requestAnimationFrame(scan);
    }

    function onStorageChanged(changes, area) {
        if (area !== 'local') return;
        if (changes.origins) settings.origins = changes.origins.newValue ?? defaultOrigins;
        Object.assign(settings, changedViews(changes));
        schedule();
    }

    const observer = new MutationObserver(schedule);
    document.addEventListener(replaceEvent, () => {
        stopped = true;
        activePlan = undefined;
        observer.disconnect();
        for (const surface of buttons.values()) removeButton(surface);
        buttons.clear();
        for (const surface of rejects.values()) removeButton(surface);
        filter.root.unmount();
        filter.host.remove();
        document.documentElement.removeAttribute('data-src-power-pending');
        document.documentElement.removeAttribute('data-src-power-hide-all');
        modal.root.unmount();
        modal.host.remove();
        api.storage.onChanged.removeListener(onStorageChanged);
    }, {once: true});
    document.body.append(modal.host);
    display(undefined);
    api.storage.onChanged.addListener(onStorageChanged);
    observer.observe(document.documentElement, {
        subtree: true, childList: true, attributes: true, attributeFilter: [marker, taskMarker, 'data-src-power-has-pending', 'class', 'href', 'data-src-power-approve', 'data-src-power-target', 'disabled', 'aria-disabled'],
    });
    schedule();
}

if (!globalThis.srcPowerContentStarted) {
    globalThis.srcPowerContentStarted = true;
    start().catch((error) => console.error('SRC Power initialization failed', error));
}
