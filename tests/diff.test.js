import assert from 'node:assert/strict';
import test from 'node:test';
import {lineStyle} from '../src/diff.js';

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
