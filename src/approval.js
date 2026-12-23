import {isPlan} from './shared.js';

export function approvalTargets(workflows) {
    const targets = new Map();
    for (const workflow of workflows) {
        const tasks = workflow.tasks ?? [];
        for (const task of tasks) {
            if (!/^plan-.+/.test(task.name)) continue;
            const name = task.name.replace(/^plan-/, 'apply-');
            const matches = tasks.filter(candidate => candidate.name === name);
            if (matches.length !== 1 || !matches[0].id) continue;
            for (const cube of task.cubes ?? []) {
                for (const artifact of cube.artifacts ?? []) {
                    if (isPlan(artifact)) targets.set(artifact.id, matches[0]);
                }
            }
        }
    }
    return targets;
}

export function taskForElement(element, ancestors, tasks) {
    for (const props of ancestors(element)) {
        for (const value of [props?.task, props?.workflow, props?.item, props?.data, props]) {
            const task = tasks.get(value?.taskId ?? value?.id);
            if (task) return task;
        }
    }
}

export function markApprovals(workflows, ancestors) {
    const targets = approvalTargets(workflows);
    const tasks = new Map(workflows.flatMap(workflow => (workflow.tasks ?? []).map(task => [task.id, task])));
    const pending = new Set();
    for (const task of tasks.values()) {
        const status = task.status?.code ?? task.status;
        if (/WAITING_FOR_APPROVAL|AWAITING_APPROVAL|PENDING_APPROVAL/i.test(status) ||
            /PENDING$/i.test(status) && task.approval?.required) pending.add(task.id);
    }
    const plansByButton = new Map();
    for (const button of document.querySelectorAll('button')) {
        const task = button.textContent.trim() === 'Approve' && !button.disabled &&
            !button.closest('.g-dialog, [aria-modal="true"] form') &&
            !button.closest('[role="dialog"], .g-dialog')?.textContent.includes('Manual approval required') &&
            button.getAttribute('aria-disabled') !== 'true' && taskForElement(button, ancestors, tasks);
        if (!task) {
            if (button.dataset.srcPowerTarget) {
                delete button.dataset.srcPowerTarget;
                delete button.dataset.srcPowerName;
                delete button.dataset.srcPowerApprove;
            }
            continue;
        }
        pending.add(task.id);
        const ids = Array.from(targets).filter(([, target]) => target === task).map(([id]) => id);
        plansByButton.set(button, ids);
        const plans = ids.join(',');
        if (button.dataset.srcPowerTarget !== task.id) button.dataset.srcPowerTarget = task.id;
        if (button.dataset.srcPowerName !== task.name) button.dataset.srcPowerName = task.name;
        if (button.dataset.srcPowerApprove !== plans) button.dataset.srcPowerApprove = plans;
    }
    return {tasks, pending, plansByButton};
}

export function selectedTasks(workflows, pending) {
    const selected = new Set(pending);
    for (const workflow of workflows) {
        const jobs = workflow.tasks ?? [];
        for (const job of jobs) {
            const waiting = pending.has(job.id);
            const status = job.status?.code ?? job.status;
            if (!waiting && status !== 'TS_PROCESSING') continue;
            selected.add(job.id);
            selected.add(workflow.id);
            for (const other of jobs) {
                if (job.name.startsWith('apply-') && other.name === job.name.replace(/^apply-/, 'plan-')) {
                    selected.add(other.id);
                }
                if (waiting && (other.needs?.includes?.(job.name) || other.needs?.includes?.(job.id))) {
                    selected.add(other.id);
                }
            }
        }
    }
    return selected;
}

// native task actions open the confirmation form without declaring [aria-haspopup]
export function opensApprovalDialog(button) {
    if (button.closest('dialog, .g-dialog, [aria-modal="true"] form')) return false;
    if (button.matches('[data-qa="ci-task-graph-card"] [class*="TaskGraphCard-module__footer"] > button, ' +
        '[class*="LogRowHeader-module__actions"] > button')) return true;
    const controls = button.getAttribute('aria-controls');
    return button.getAttribute('aria-haspopup') === 'dialog' ||
        Boolean(controls && document.getElementById(controls)?.matches('dialog, [role="dialog"]'));
}
