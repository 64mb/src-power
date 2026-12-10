import assert from 'node:assert/strict';
import test from 'node:test';
import {diffLines, hasPlanChanges, lineStyle} from '../src/diff.js';

test('Terraform highlights change markers but ignores Lua comments and signed values', () => {
    assert.equal(lineStyle('      -- Keep the previous alias', true), undefined);
    assert.equal(lineStyle('      --- Module documentation', true), undefined);
    assert.equal(lineStyle('      -42', true), undefined);
    assert.equal(lineStyle('  -   -- Removed comment', true), 'remove');
    assert.equal(lineStyle('  +   -- Added comment', true), 'add');
});

test('unified diff markers do not depend on a following space', () => {
    assert.equal(lineStyle('   - item', false), undefined);
    assert.equal(lineStyle('--- before.yaml', false), 'meta');
    assert.equal(lineStyle('-old', false), 'remove');
    assert.equal(lineStyle('+new', false), 'add');
});

test('marks Terraform plans with actions and unified diffs with changed lines', () => {
    assert.equal(hasPlanChanges('No changes. Your infrastructure matches the configuration.', true), false);
    assert.equal(hasPlanChanges('Plan: 0 to add, 0 to change, 0 to destroy.', true), false);
    assert.equal(hasPlanChanges('Plan: 0 to add, 2 to change, 0 to destroy.', true), true);
    assert.equal(hasPlanChanges('  # example.before has moved to example.after\nPlan: 0 to add, 0 to change, 0 to destroy.', true), true);
    assert.equal(hasPlanChanges('  # example.before will no longer be managed by Terraform, but will not be destroyed\nPlan: 0 to add, 0 to change, 0 to destroy.', true), true);
    assert.equal(hasPlanChanges('Changes to Outputs:\n  + id = "new"', true), true);
    assert.equal(hasPlanChanges('  ~ in_place = "changed"', true), true);
    assert.equal(hasPlanChanges('    -- Keep the previous alias', true), false);
    assert.equal(hasPlanChanges('--- before\n+++ after\n@@ -1 +1 @@', false), false);
    assert.equal(hasPlanChanges('--- before\n+++ after\n-old\n+new', false), true);
    assert.equal(hasPlanChanges('diff --git a/file b/file\nold mode 100644\nnew mode 100755', false), true);
});

test('unified hunk treats changed lines resembling file headers as content', () => {
    const text = '--- before\n+++ after\n@@ -1,2 +1 @@\n--- obsolete comment\n return 1\n--- another-file';
    assert.equal(hasPlanChanges(text, false), true);
    assert.deepEqual(Array.from(diffLines(text, false), ({style}) => style),
        ['meta', 'meta', 'meta', 'remove', undefined, 'meta']);
});
