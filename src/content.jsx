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

function WizardIcon() {
    return <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
        <path d="M8.44141 7.26191C8.50097 7.26191 8.54947 7.30985 8.5498 7.36933C8.5498 7.4291 8.50117 7.47772 8.44141 7.47773H8.10547C8.0457 7.47773 7.99707 7.4291 7.99707 7.36933C7.99741 7.30984 8.0459 7.26191 8.10547 7.26191H8.44141Z"/>
        <path fillRule="evenodd" clipRule="evenodd" d="M14.7939 0.0626872C16.4143 -0.201714 16.0695 0.409972 15.6504 1.15351C15.436 1.53379 15.2025 1.94914 15.2021 2.29902V14.0627H14.7939C14.7939 14.0459 14.789 13.245 14.3867 11.5617C14.7932 10.6647 14.3906 9.09834 14.3867 9.08319V7.68671C14.3055 7.73883 14.2139 7.76972 14.1172 7.76972C14.0686 7.75387 14.0228 7.7378 13.9795 7.72187C14.0205 8.5524 13.8977 9.55235 13.3994 9.42792C12.6603 9.24333 10.3037 8.46698 10.3037 8.46698C10.3037 11.6022 11.088 12.7534 12.6562 15.0559L12.7549 15.2004C12.7549 15.2004 10.6946 16.0001 8.26172 16.0002C5.85205 16.0002 4.6095 15.2154 4.58594 15.2004L4.6582 15.0939C5.28049 14.1802 5.65479 13.6306 5.87988 13.0256C6.21939 12.1128 6.21973 11.0732 6.21973 8.46698C4.68093 8.46698 3.70408 8.88956 3.00879 9.19062C2.78151 9.28903 2.58431 9.37453 2.40723 9.42792C1.85369 9.80698 1.85455 8.32302 2.73926 5.8537C4.36587 6.61834 5.85833 7.04576 7.14941 7.22382C7.15663 7.1847 7.16494 7.14343 7.17383 7.0998C7.17383 6.95138 7.15222 6.80544 7.13184 6.66523C7.10395 6.47341 7.07827 6.29146 7.10938 6.12519C7.12058 6.06545 6.82551 6.1028 6.45312 6.15058C5.83175 6.2303 4.9932 6.33741 4.99316 6.06659C5.01173 6.02619 5.19435 5.92692 5.46191 5.78144C5.99289 5.49273 6.85868 5.02173 7.44336 4.46698C7.66344 4.25814 7.71476 4.02167 7.76562 3.78632C7.82665 3.50394 7.88759 3.22297 8.23926 2.99335C9.52907 2.15125 9.73781 1.9586 9.95898 1.30878C10.1249 1.57954 10.2902 2.23523 9.95898 2.99335C9.89428 3.14143 9.83162 3.2753 9.77344 3.39862C9.53386 3.90647 9.37682 4.23925 9.5293 4.67792C9.58194 4.82816 9.92664 4.96044 10.2939 5.10077C10.4345 5.15449 10.5789 5.20906 10.7109 5.26679C11.2911 5.52057 11.6237 6.02926 11.7285 6.18964C11.7419 6.21014 11.7518 6.22476 11.7578 6.23261C11.8014 6.28935 11.3077 6.22441 10.7695 6.15351C10.1391 6.07044 9.44775 5.9795 9.48633 6.06659C9.55972 6.22641 9.49506 6.42063 9.42578 6.62812C9.36348 6.81469 9.29717 7.01298 9.32422 7.2082C9.32421 7.23587 9.32325 7.26245 9.32227 7.2873C9.39601 7.28004 9.46891 7.27119 9.54004 7.26191C10.8671 7.08862 12.5331 6.33773 13.3994 5.94062C13.3994 5.94062 13.5652 6.17963 13.7578 6.61445C13.8235 6.56407 13.8973 6.51313 13.9805 6.45624C14.0235 6.42685 14.0692 6.39508 14.1172 6.36152C14.2139 6.36152 14.3055 6.39337 14.3867 6.4455V2.29902C14.3857 1.85982 14.5326 1.60597 14.6709 1.36835C14.8582 1.04658 15.0297 0.752868 14.7939 0.0626872ZM8.27441 6.93671C7.44537 6.93684 7.44531 7.44936 7.44531 8.61542C7.44532 9.37325 7.99784 10.834 8.27441 10.8351C8.55089 10.8351 9.10449 9.26525 9.10449 8.61542C9.10449 7.44922 9.10377 6.93671 8.27441 6.93671Z"/>
        <path d="M2.13379 1.26679V5.26679H2.9502C2.9502 5.59578 2.14798 6.05844 2.13379 6.06659V7.66718H1.72559L1.31641 6.06659C1.29247 6.05441 0.5 5.64818 0.5 5.26679H1.31641V1.26679L1.72559 0.466984L2.13379 1.26679Z"/>
    </svg>;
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
        const anchor = enabled && hasPending && (search || toolbar);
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
                title="Waiting for approval" aria-label="Waiting for approval" onClick={() => {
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
