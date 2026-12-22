import assert from 'node:assert/strict';
import test from 'node:test';
import {changeStarts, diffLines, hasPlanChanges, lineStyle} from '../src/diff.js';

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

test('marks nested Terraform in-place changes and leaves context unstyled', () => {
    const text = '  ~ column {\n      name = "duration"\n    ~ type = "UInt32" -> "Nullable(UInt32)"\n  }';
    assert.deepEqual(Array.from(diffLines(text, true), ({style}) => style),
        ['change', undefined, 'change', undefined]);
    assert.equal(lineStyle('    ~user/path', true), undefined);
    assert.equal(lineStyle('    ~ column {', false), undefined);
});

test('recognizes Terraform replacement, read and forget actions', () => {
    for (const marker of ['-/+', '+/-', './+', '+/.']) {
        const line = `  ${marker} resource "test" "name" {`;
        assert.equal(lineStyle(line, true), 'replace');
        assert.equal(hasPlanChanges(line, true), true);
    }

    const read = ' <= data "test" "name" {';
    const forget = '   . resource "test" "name" {';
    assert.equal(lineStyle(read, true), 'read');
    assert.equal(lineStyle(forget, true), 'forget');
    assert.equal(lineStyle('      ./tool', true), undefined);
    assert.equal(hasPlanChanges(read, true), false);
    assert.equal(hasPlanChanges(`${read}\n      + id = (known after apply)\n    }`, true), false);
    assert.equal(hasPlanChanges(`${read}\n      + id = (known after apply)\n    }\n  + resource "test" "new" {`, true), true);
    assert.equal(hasPlanChanges(forget, true), true);
});

test('marks Terraform plans with actions and unified diffs with changed lines', () => {
    assert.equal(hasPlanChanges('No changes. Your infrastructure matches the configuration.', true), false);
    assert.equal(hasPlanChanges('Plan: 0 to add, 0 to change, 0 to destroy.', true), false);
    assert.equal(hasPlanChanges('Plan: 0 to add, 2 to change, 0 to destroy.', true), true);
    assert.equal(hasPlanChanges('  # example.before has moved to example.after\nPlan: 0 to add, 0 to change, 0 to destroy.', true), true);
    assert.equal(hasPlanChanges('  # example.before will no longer be managed by Terraform, but will not be destroyed\nPlan: 0 to add, 0 to change, 0 to destroy.', true), true);
    assert.equal(hasPlanChanges('  # example.before will be removed from the OpenTofu state but will not be destroyed\nPlan: 0 to add, 0 to change, 0 to destroy.', true), true);
    assert.equal(hasPlanChanges('  # example.before will be imported', true), true);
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

test('navigation groups adjacent edits and skips file headers and context', () => {
    const patch = '--- a\n+++ b\n@@ -1,3 +1,3 @@\n-old\n+new\n same\n-last\n+end';
    assert.deepEqual([...changeStarts(patch, false)], [3, 6]);
});

test('navigation skips Terraform data reads and includes replacements', () => {
    const plan = '  <= data "x" "y" {\n      + id = (known after apply)\n  }\n-/+ resource "a" "b" {\n  ~ value = 2';
    assert.deepEqual([...changeStarts(plan, true)], [3]);
});

test('Terraform navigation skips the action legend', () => {
    const plan = 'Resource actions are indicated with the following symbols:\n  + create\n  - destroy\n\n  + resource "a" "b" {';
    assert.deepEqual([...changeStarts(plan, true)], [4]);
});

test('metadata-only plans have a navigation target', () => {
    assert.deepEqual([...changeStarts('diff --git a b\nrename from a\nrename to b', false)], [1]);
    assert.deepEqual([...changeStarts('  # example.a has moved to example.b', true)], [0]);
    assert.deepEqual([...changeStarts('  # example.a will be imported', true)], [0]);
});
