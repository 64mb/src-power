import assert from 'node:assert/strict';
import test from 'node:test';
import {validatePlanSender, defaultOrigins, changedViews, viewDefaults} from '../src/shared.js';

test('uses the current tab after navigation within the same enabled site', () => {
    const sender = {frameId: 0, url: 'https://sourcecraft.dev/', tab: {url: 'https://sourcecraft.dev/a/b/cicd/runs/42'}};
    validatePlanSender(sender, defaultOrigins);
    assert.throws(() => validatePlanSender(sender, []), /disabled/);
    assert.throws(() => validatePlanSender({...sender, frameId: 1}, defaultOrigins), /main tab/);
    sender.tab.url = 'https://example.org/a/b/cicd/runs/42';
    assert.throws(() => validatePlanSender(sender, defaultOrigins), /reload/);
});

test('bulk approval is visible by default and can be hidden or reset', () => {
    assert.equal(viewDefaults.hideApproveAll, false);
    assert.deepEqual(changedViews({hideApproveAll: {newValue: true}}), {hideApproveAll: true});
    assert.deepEqual(changedViews({hideApproveAll: {}}), {hideApproveAll: false});
});
