import {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Eye, FileCode, Plus, TrashBin, Xmark} from '@gravity-ui/icons';
import {Button, Card, Icon, Label, Switch, Text, TextInput, ThemeProvider} from '@gravity-ui/uikit';
import '@gravity-ui/uikit/styles/styles.css';
import './options.css';
import {WizardIcon} from './WizardIcon.jsx';
import {api, changedViews, defaultOrigins, normalizeOrigin, viewDefaults} from './shared.js';

function Settings() {
    const [origins, setOrigins] = useState(null);
    const [views, setViews] = useState(viewDefaults);
    const [input, setInput] = useState('');
    const [adding, setAdding] = useState(false);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        function synchronize(changes, area) {
            if (area !== 'local') return;
            if (changes.origins) setOrigins(changes.origins.newValue ?? defaultOrigins);
            setViews(previous => ({...previous, ...changedViews(changes)}));
        }

        api.storage.onChanged.addListener(synchronize);
        api.storage.local.get({origins: defaultOrigins, ...viewDefaults})
            .then((settings) => {
                setOrigins(settings.origins);
                setViews(settings);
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

    async function updateView(key, checked) {
        setError('');
        try {
            await api.storage.local.set({[key]: checked});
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
            <section className="logs-settings">
                <Text as="h2" variant="subheader-1">CI/CD runs</Text>
                <Switch checked={views.showApprovalFilter} disabled={!origins}
                    onUpdate={checked => updateView('showApprovalFilter', checked)}>
                    Show <Label size="xxs" theme="warning" icon={<Icon data={WizardIcon} size={12}/>}>Waiting for approval</Label> filter in Graph and Logs
                </Switch>
                <Switch checked={views.hideApproveAll} disabled={!origins}
                    onUpdate={checked => updateView('hideApproveAll', checked)}>
                    Hide <Label size="xxs" className="approve-label" icon={<Icon data={Eye} size={12}/>}>Approve all</Label> button
                </Switch>
            </section>
            {['Graph', 'Logs'].map(view => <section key={view} className="logs-settings">
                <Text as="h2" variant="subheader-1">{view}</Text>
                {['Plan', 'Reject'].map(action => {
                    const key = view.toLowerCase() + action;
                    return <Switch key={key} checked={views[key]} disabled={!origins}
                        onUpdate={checked => updateView(key, checked)}>
                        Show <Label size="xxs" theme={action === 'Plan' ? 'info' : 'danger'}
                            className={action === 'Plan' ? 'plan-label' : undefined}
                            icon={<Icon data={action === 'Plan' ? FileCode : Xmark} size={12}/>}>
                            {action}
                        </Label> button in {view}
                    </Switch>;
                })}
                {view === 'Logs' && <Switch checked={views.collapseTasks} disabled={!origins}
                    onUpdate={checked => updateView('collapseTasks', checked)}>
                    Collapse tasks when opening Logs
                </Switch>}
            </section>)}
            {error && <Text as="p" color="danger" role="alert" className="settings-error">{error}</Text>}
        </Card>
    </main>;
}

if (api.extension?.getViews?.({type: 'popup'}).includes(window)) {
    document.documentElement.classList.add('settings-popup');
}

createRoot(document.getElementById('root')).render(<ThemeProvider theme="system"><Settings/></ThemeProvider>);
