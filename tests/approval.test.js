import assert from 'node:assert/strict';
import test from 'node:test';
import {approvalTargets, opensApprovalDialog, selectedTasks} from '../src/approval.js';

function workflow(id) {
    return {id, tasks: [
        {id: id + '1', name: 'plan-api', cubes: [{artifacts: [{id: id + '9', status: 'AS_SUCCESS', localPath: './plan/plan.html'}]}]},
        {id: id + '2', name: 'apply-api'},
        {id: id + '3', name: 'unrelated'},
    ]};
}

test('matches approvals and filters tasks within the corresponding workflow', () => {
    const workflows = [workflow('1'), workflow('2')];
    assert.equal(approvalTargets(workflows).get('29').id, '22');
    assert.deepEqual(selectedTasks(workflows, new Set(['22'])), new Set(['2', '21', '22']));
});

test('does not choose between ambiguous approval targets', () => {
    const run = workflow('1');
    run.tasks.push({id: '14', name: 'apply-api'});
    assert.equal(approvalTargets([run]).size, 0);
});

test('skips binary and unavailable artifacts on the apply task', () => {
    const run = workflow('1');
    run.tasks[0].cubes[0].artifacts.push(
        {id: '20', status: 'AS_SUCCESS', localPath: './plan/tfplan.tfplan'},
        {id: '21', status: 'AS_FAILED', localPath: './plan/plan.html'},
    );
    assert.deepEqual([...approvalTargets([run]).keys()], ['19']);
});

test('allows native task openers without ARIA hints but excludes confirmation buttons', () => {
    const button = {
        closest: () => null,
        getAttribute: () => null,
        matches: () => false,
    };
    assert.equal(opensApprovalDialog(button), false);
    for (const container of ['TaskGraphCard-module__footer', 'LogRowHeader-module__actions']) {
        button.matches = selector => selector.includes(container);
        assert.equal(opensApprovalDialog(button), true);
    }
    button.closest = () => ({});
    assert.equal(opensApprovalDialog(button), false);
});

test('keeps running tasks and their plans visible without selecting unrelated queued jobs', () => {
    const running = workflow('1');
    const [plan, apply, queued] = running.tasks;
    plan.status = 'TS_SUCCESS';
    apply.status = 'TS_PROCESSING';
    queued.status = 'TS_CREATED';
    queued.needs = [apply.id];
    const visible = () => selectedTasks([running, workflow('2')], new Set(['22']));
    assert.deepEqual(visible(), new Set(['1', '11', '12', '2', '21', '22']));
    apply.status = 'TS_SUCCESS';
    assert.deepEqual(visible(), new Set(['2', '21', '22']));
    queued.status = {code: 'TS_PROCESSING'};
    assert.deepEqual(visible(), new Set(['1', '13', '2', '21', '22']));
});
