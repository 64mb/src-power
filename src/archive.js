import {terraformHtmlTitle, terraformStyleReport} from './shared.js';

export const downloadLimit = 32 * 1024 * 1024;
const expandedLimit = 64 * 1024 * 1024;
const reportLimit = 4 * 1024 * 1024;
const tarBlock = 512;
const decoder = new TextDecoder();

export async function readBytes(stream, limit) {
    const reader = stream.getReader();
    const chunks = [];
    let size = 0;
    try {
        for (;;) {
            const {value, done} = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > limit) {
                await reader.cancel();
                throw new Error('The plan archive is too large');
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return result;
}

function readString(bytes) {
    const end = bytes.indexOf(0);
    return decoder.decode(end < 0 ? bytes : bytes.subarray(0, end));
}

export async function extractReports(bytes) {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        bytes = await readBytes(stream, expandedLimit);
    }
    const opening = decoder.decode(bytes.subarray(0, 8192));
    if (/^\s*(?:<!doctype\s+html\b|<html\b)/i.test(opening) && terraformHtmlTitle.test(opening)) {
        if (bytes.length > reportLimit) throw new Error('The plan report is too large');
        return [{name: 'plan.html', text: decoder.decode(bytes)}];
    }
    if (bytes.length < tarBlock || bytes.length % tarBlock !== 0 ||
        readString(bytes.subarray(257, 263)).trim() !== 'ustar') {
        throw new Error('Unsupported plan archive format');
    }

    const reports = [];
    let reportBytes = 0;
    let nextName;
    for (let offset = 0; offset + tarBlock <= bytes.length;) {
        const header = bytes.subarray(offset, offset + tarBlock);
        if (header.every((byte) => byte === 0)) break;
        const sizeField = readString(header.subarray(124, 136)).trim();
        if (!/^[0-7]+$/.test(sizeField)) throw new Error('Invalid plan archive');
        const size = Number.parseInt(sizeField, 8);
        const start = offset + tarBlock;
        offset = start + Math.ceil(size / tarBlock) * tarBlock;
        if (offset > bytes.length) throw new Error('Truncated plan archive');
        const type = header[156];
        const data = bytes.subarray(start, start + size);
        if (type === 76 || type === 120) {
            // GNU long names and per-file PAX paths apply to the following entry
            nextName = type === 76 ? readString(data) : /^\d+ path=(.+)$/m.exec(decoder.decode(data))?.[1];
            continue;
        }
        const prefix = readString(header.subarray(345, 500));
        const name = nextName ?? [prefix, readString(header.subarray(0, 100))].filter(Boolean).join('/');
        nextName = undefined;
        if (type !== 0 && type !== 48) continue;
        if (!terraformStyleReport.test(name) && !/(?:^|\/)(?:infractl-plan\.html|plan\.(?:html|txt))$|\.(?:diff|patch)$/i.test(name)) continue;
        reportBytes += size;
        if (reportBytes > reportLimit || reports.length >= 100) throw new Error('The plan report is too large');
        reports.push({name, text: decoder.decode(data)});
    }
    if (!reports.length) throw new Error('No plan report or diff was found in the archive');
    return reports;
}
