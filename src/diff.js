export function lineStyle(line, terraform, inHunk = false) {
    if (terraform) {
        const text = line.trimStart();
        if (/^\+(?:\s|$)/.test(text)) return 'add';
        if (/^-(?:\s|$)/.test(text)) return 'remove';
        if (/^~(?:\s|$)/.test(text)) return 'change';
        if (/^(?:-\/\+|\+\/-|\.\/\+|\+\/\.)(?:\s|$)/.test(text)) return 'replace';
        if (/^<=(?:\s|$)/.test(text)) return 'read';
        if (/^\.[ \t]+(?:resource|data|forget)\b/.test(text)) return 'forget';
        return undefined;
    }

    if (!inHunk && /^(?:@@|diff |---\s|\+\+\+\s)/.test(line)) return 'meta';
    if (line.startsWith('+')) return 'add';
    if (line.startsWith('-')) return 'remove';
    return undefined;
}

export function* diffLines(text, terraform) {
    let before = 0;
    let after = 0;
    for (const line of text.split(/\r?\n/)) {
        const header = !terraform && /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@(?:\s|$)/.exec(line);
        if (header) {
            before = Number(header[1] ?? 1);
            after = Number(header[2] ?? 1);
            yield {line, style: 'meta'};
            continue;
        }

        const marker = line[0];
        const inHunk = (before > 0 && marker === '-') || (after > 0 && marker === '+') ||
            (before > 0 && after > 0 && marker === ' ');
        if (inHunk) {
            if (marker !== '+') before--;
            if (marker !== '-') after--;
        } else if (marker !== '\\') {
            before = 0;
            after = 0;
        }
        yield {line, style: lineStyle(line, terraform, inHunk)};
    }
}

export function hasPlanChanges(text, terraform) {
    if (terraform) {
        if (/^(?:Changes to Outputs:|[ \t]*# .+ (?:has moved to |will no longer be managed by |will be imported\b|will be removed from (?:the )?(?:Terraform |OpenTofu )?state\b))/m.test(text)) return true;
        const summary = /^Plan: (.+)$/m.exec(text)?.[1];
        if (summary) {
            return [...summary.matchAll(/\b(\d+) to (?:add|change|destroy|import|move|forget|remove)\b/g)]
                .some(([, count]) => Number(count) > 0);
        }
        if (/^No changes\./m.test(text)) return false;
    } else if (/^(?:rename from |old mode |new file mode |deleted file mode |Binary files .+ differ$|GIT binary patch$)/m.test(text)) {
        return true;
    }

    let readBodyIndent;
    for (const {line, style} of diffLines(text, terraform)) {
        const content = line.trimStart();
        if (!content) continue;
        const indent = line.length - content.length;
        if (readBodyIndent !== undefined && indent >= readBodyIndent) continue;
        const readMarker = style === 'read' && /^<=[ \t]+(?=data\b)/.exec(content);
        readBodyIndent = readMarker ? indent + readMarker[0].length : undefined;
        if (style && style !== 'meta' && style !== 'read') return true;
    }
    return false;
}
