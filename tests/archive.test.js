import assert from 'node:assert/strict';
import test from 'node:test';
import {gzipSync} from 'node:zlib';
import {extractReports, readBytes} from '../src/archive.js';

function entry(name, content, type = '0') {
    const body = Buffer.from(content);
    const header = Buffer.alloc(512);
    header.write(name);
    header.write(body.length.toString(8).padStart(11, '0'), 124);
    header.write(type, 156);
    header.write('ustar', 257);
    return Buffer.concat([header, body, Buffer.alloc((512 - body.length % 512) % 512)]);
}

test('reads text plan reports from a gzip archive and ignores unrelated files and links', async () => {
    const report = '<pre><span class="diff-add">+ new value</span></pre>';
    const archive = gzipSync(Buffer.concat([
        entry('plan/ignored.md', 'Ignored'),
        entry('plan/linked.patch', '', '2'),
        entry('plan/preprod/infractl-plan.html', report),
        entry('plan/second.diff', '- old value'),
        Buffer.alloc(1024),
    ]));
    assert.deepEqual(await extractReports(archive), [
        {name: 'plan/preprod/infractl-plan.html', text: report},
        {name: 'plan/second.diff', text: '- old value'},
    ]);
});

test('rejects unsupported, truncated, and empty plan archives', async () => {
    await assert.rejects(extractReports(Buffer.from('not an archive')), /Unsupported/);
    await assert.rejects(extractReports(entry('plan/test.diff', '+ test').subarray(0, 512)), /Truncated/);
    await assert.rejects(extractReports(entry('plan/notes.txt', 'No diff')), /No plan report/);
});

test('reads Terraform and OpenTofu HTML and TXT reports from nested paths', async () => {
    const text = '<pre>  + new value</pre>';
    const names = ['terraform', 'tofu', 'opentofu']
        .flatMap((tool) => [`plan/preprod/${tool}-plan.html`, `plan/preprod/${tool}-plan.txt`]);
    names.push('plan.txt');
    const archive = gzipSync(Buffer.concat([
        ...names.map((name) => entry(name, text)),
        entry('plan/not-opentofu-plan.html', 'Ignored'),
        Buffer.alloc(1024),
    ]));
    assert.deepEqual(await extractReports(archive), names.map((name) => ({name, text})));
});

test('stops reading an archive once it crosses the download limit', async () => {
    await assert.rejects(readBytes(new Blob(['123456']).stream(), 5), /too large/);
});

test('reads standalone Terraform HTML and the same report inside a plan archive', async () => {
    const text = '<!DOCTYPE html><html><title>Terraform Plan Report</title><pre>Plan: 1 to add</pre></html>';
    assert.deepEqual(await extractReports(Buffer.from(text)), [{name: 'plan.html', text}]);
    assert.deepEqual(await extractReports(entry('plan/plan.html', text)), [{name: 'plan/plan.html', text}]);
    await assert.rejects(extractReports(Buffer.from('<html><title>Sign in</title></html>')), /Unsupported/);
});
