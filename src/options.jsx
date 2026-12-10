import {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Plus, TrashBin} from '@gravity-ui/icons';
import {Button, Card, Icon, Switch, Text, TextInput, ThemeProvider} from '@gravity-ui/uikit';
import '@gravity-ui/uikit/styles/styles.css';
import './options.css';
import {api, defaultOrigins, normalizeOrigin} from './shared.js';

function Settings() {
    const [origins, setOrigins] = useState(null);
    const [collapseTasks, setCollapseTasks] = useState(true);
    const [input, setInput] = useState('');
    const [adding, setAdding] = useState(false);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        function synchronize(changes, area) {
            if (area !== 'local') return;
            if (changes.origins) setOrigins(changes.origins.newValue ?? defaultOrigins);
            if (changes.collapseTasks) setCollapseTasks(changes.collapseTasks.newValue ?? true);
        }

        api.storage.onChanged.addListener(synchronize);
        api.storage.local.get({origins: defaultOrigins, collapseTasks: true})
            .then((settings) => {
                setOrigins(settings.origins);
                setCollapseTasks(settings.collapseTasks);
            })
            .catch((failure) => setError(failure.message));
        return () => api.storage.onChanged.removeListener(synchronize);
    }, []);

    async function add(event) {
        event.preventDefault();
        if (saving || !origins) return;
        setSaving(true);
        setError('');
        try {
            const origin = normalizeOrigin(input);
            const permission = {origins: [`${origin}/*`]};
            if (!await api.permissions.request(permission)) {
                throw new Error('Site permission was declined');
            }
            await navigator.locks.request('src-power-origins', async () => {
                if (!await api.permissions.contains(permission)) {
                    throw new Error('Site permission was removed. Add the domain again.');
                }
                const {origins: saved} = await api.storage.local.get({origins: defaultOrigins});
                if (!saved.includes(origin)) await api.storage.local.set({origins: [...saved, origin]});
            });
            setInput('');
            setAdding(false);
        } catch (failure) {
            setError(failure.message);
        } finally {
            setSaving(false);
        }
    }

    async function remove(origin) {
        setSaving(true);
        setError('');
        try {
            await navigator.locks.request('src-power-origins', async () => {
                const {origins: saved} = await api.storage.local.get({origins: defaultOrigins});
                await api.storage.local.set({origins: saved.filter((item) => item !== origin)});
                if (!defaultOrigins.includes(origin)) await api.permissions.remove({origins: [`${origin}/*`]});
            });
        } catch (failure) {
            setError(failure.message);
        } finally {
            setSaving(false);
        }
    }

    async function updateCollapse(checked) {
        setError('');
        try {
            await api.storage.local.set({collapseTasks: checked});
            setCollapseTasks(checked);
        } catch (failure) {
            setError(failure.message);
        }
    }

    return <main className="settings">
        <header className="settings-heading">
            <img src="icons/icon-128.png" width="44" height="44" alt=""/>
            <div>
                <Text as="h1" variant="header-1">SRC Power</Text>
                <Text color="secondary">Extension settings</Text>
            </div>
        </header>
        <Card className="settings-card" view="outlined">
            <section aria-labelledby="domains">
                <Text as="h2" variant="subheader-1" id="domains">SourceCraft domains</Text>
                <Text as="p" color="secondary" className="settings-description">
                    Choose where SRC Power runs. The browser asks for access to each new domain.
                </Text>
                {origins?.length > 0 && <ul className="domain-list" aria-labelledby="domains">
                    {origins.map((origin) => <li className="domain-row" key={origin}>
                        <Text as="span" variant="body-2" className="domain-address">{origin}/</Text>
                        <Button view="flat-secondary" size="l" disabled={saving}
                            aria-label={`Remove ${origin}`} title={`Remove ${origin}`} onClick={() => remove(origin)}>
                            <Icon data={TrashBin} size={16}/>
                        </Button>
                    </li>)}
                </ul>}
                {adding ? <form className="domain-row" onSubmit={add}>
                    <TextInput value={input} onUpdate={setInput} placeholder="https://sourcecraft.dev/"
                        controlProps={{'aria-label': 'SourceCraft domain', autoFocus: true, spellCheck: false, autoComplete: 'off'}} size="l"/>
                    <Button type="submit" view="action" size="l" loading={saving} disabled={!origins || !input.trim()}>
                        Add
                    </Button>
                    <Button disabled={saving} view="flat-secondary" size="l" onClick={() => {
                        setAdding(false);
                        setInput('');
                        setError('');
                    }}>Cancel</Button>
                </form> : <Button view="flat" disabled={!origins || saving} onClick={() => setAdding(true)}>
                    <Icon data={Plus} size={16}/>Add domain
                </Button>}
            </section>
            <section className="logs-settings" aria-labelledby="logs-settings-heading">
                <Text as="h2" variant="subheader-1" id="logs-settings-heading">Logs</Text>
                <Switch checked={collapseTasks} disabled={!origins} onUpdate={updateCollapse}>
                    Collapse tasks when opening Logs
                </Switch>
            </section>
            {error && <Text as="p" color="danger" role="alert" className="settings-error">{error}</Text>}
        </Card>
    </main>;
}

if (api.extension?.getViews?.({type: 'popup'}).includes(window)) {
    document.documentElement.classList.add('settings-popup');
}

createRoot(document.getElementById('root')).render(<ThemeProvider theme="system"><Settings/></ThemeProvider>);
