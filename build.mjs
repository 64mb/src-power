import {build} from 'esbuild';
import {copyFile, mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

async function writeThirdPartyNotices(metafile, outdir) {
    const packages = new Set();
    for (const output of Object.values(metafile.outputs)) {
        for (const [file, {bytesInOutput}] of Object.entries(output.inputs)) {
            const parts = file.split('/');
            const index = parts.lastIndexOf('node_modules');
            if (!bytesInOutput || index < 0) continue;
            const length = parts[index + 1].startsWith('@') ? index + 3 : index + 2;
            packages.add(parts.slice(0, length).join('/'));
        }
    }

    const notices = ['Third-party software included in SRC Power', ''];
    for (const directory of [...packages].sort()) {
        const {name, version, license} = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
        const files = (await readdir(directory)).filter((file) => /^(licen[cs]e|copying|notice)(\.|$)/i.test(file)).sort();
        notices.push(`${name} ${version}`, `License: ${license || 'see below'}`, '');
        if (name === '@bem-react/classname' && version === '1.8.0' && license === 'MPL-2.0' && !files.length) {
            notices.push('Source: https://github.com/bem/bem-react/tree/a6f87639c7540bde7864f4c25a0e125ce9296f28/packages/classname',
                await readFile('licenses/bem-react-MPL-2.0.txt', 'utf8'), '');
            continue;
        }
        if (!files.length) throw new Error(`Missing license text for ${name}`);
        for (const file of files) notices.push(file, await readFile(join(directory, file), 'utf8'), '');
    }
    await writeFile(join(outdir, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n'));
}

const {version} = JSON.parse(await readFile('package.json', 'utf8'));
const target = process.argv[2];
if (target && !['chromium', 'firefox'].includes(target)) throw new Error('Unknown browser');
for (const browser of target ? [target] : ['chromium', 'firefox']) {
    const outdir = `build/${browser}`;
    await mkdir(outdir, {recursive: true});
    const result = await build({
        entryPoints: ['src/content.jsx', 'src/options.jsx', 'src/page.js', 'src/background.js'],
        outdir,
        write: false,
        metafile: true,
        bundle: true,
        minify: true,
        jsx: 'automatic',
        define: {global: 'globalThis', 'process.env.NODE_ENV': '"production"', __SRC_POWER_CSS__: '"__SRC_POWER_STYLE_MARKER__"'},
        target: ['chrome120', 'firefox140'],
        loader: {'.woff2': 'dataurl'},
    });
    const css = result.outputFiles.find((file) => file.path.endsWith('/content.css')).text;
    for (const file of result.outputFiles) {
        if (file.path.endsWith('/content.css')) continue;
        const content = file.path.endsWith('/content.js')
            ? file.text.replace('"__SRC_POWER_STYLE_MARKER__"', () => JSON.stringify(css))
            : file.contents;
        await writeFile(file.path, content);
    }
    const manifest = {
        manifest_version: 3,
        name: 'SRC Power',
        version,
        description: 'View SourceCraft CI plan diffs and organize the Logs tree',
        permissions: ['storage', 'scripting'],
        host_permissions: ['https://sourcecraft.dev/*', 'https://storage.yandexcloud.net/*'],
        optional_host_permissions: ['https://*/*'],
        background: browser === 'firefox' ? {scripts: ['background.js']} : {service_worker: 'background.js'},
        action: {default_title: 'SRC Power', default_icon: 'icons/icon-128.png', default_popup: 'options.html'},
        icons: {128: 'icons/icon-128.png'},
        options_ui: {page: 'options.html', open_in_tab: true},
        ...(browser === 'firefox' && {browser_specific_settings: {
            gecko: {
                id: 'src-power@local',
                strict_min_version: '140.0',
                data_collection_permissions: {required: ['authenticationInfo', 'personallyIdentifyingInfo', 'websiteContent']},
            },
        }}),
    };
    await mkdir(`${outdir}/icons`, {recursive: true});
    await copyFile('icons/icon-128.png', `${outdir}/icons/icon-128.png`);
    await copyFile('src/options.html', `${outdir}/options.html`);
    await writeFile(`${outdir}/manifest.json`, JSON.stringify(manifest, null, 2));
    await writeThirdPartyNotices(result.metafile, outdir);
}
