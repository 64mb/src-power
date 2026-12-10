export function lineStyle(line, terraform) {
    if (terraform) {
        const text = line.trimStart();
        if (/^\+(?:\s|$)/.test(text)) return 'add';
        if (/^-(?:\s|$)/.test(text)) return 'remove';
        return undefined;
    }

    if (/^(?:@@|diff |---\s|\+\+\+\s)/.test(line)) return 'meta';
    if (line.startsWith('+')) return 'add';
    if (line.startsWith('-')) return 'remove';
    return undefined;
}
