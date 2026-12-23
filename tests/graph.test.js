import test from 'node:test';
import assert from 'node:assert/strict';
import {syncGraphFilter, watchGraph} from '../src/graph.js';

test('filters canvas cards, edges and anchor dots and restores the latest graph', () => {
    const updates = [];
    const graph = {setEntities: data => updates.push(data)};
    const cache = new WeakMap();
    const config = {
        blocks: [
            {id: 'workflow-w', workflowId: 'w'},
            {id: 'a', task: {id: 'a'}, anchors: [{id: 'out'}, {id: 'unused'}]},
            {id: 'b', task: {id: 'b'}},
            {id: 'c', task: {id: 'c'}},
        ],
        connections: [
            {sourceBlockId: 'a', targetBlockId: 'b', sourceAnchorId: 'out'},
            {sourceBlockId: 'a', targetBlockId: 'c', sourceAnchorId: 'unused'},
        ],
    };
    for (let i = 0; i < 2; i++) syncGraphFilter(cache, graph, config, new Set(['w', 'a', 'b']));
    assert.equal(updates.length, 1);
    assert.deepEqual(updates[0].blocks.map(b => b.id), ['workflow-w', 'a', 'b']);
    assert.deepEqual(updates[0].blocks[1].anchors, [{id: 'out'}]);
    assert.deepEqual(updates[0].connections, [config.connections[0]]);
    const latest = {...config, connections: []};
    syncGraphFilter(cache, graph, latest, null);
    assert.deepEqual(updates[1], latest);
    assert.equal(updates[1].blocks[1].anchors.length, 2);
});

test('reapplies the overview filter after canvas-only task and connection updates', () => {
    const listeners = new Set();
    function signal() {
        return {value: new Map(), subscribe(callback) {
            const notify = () => callback(this.value);
            listeners.add(notify);
            return () => listeners.delete(notify);
        }};
    }
    const blocks = signal();
    const edges = signal();
    let renders = 0;
    const graph = {
        $camera: signal(),
        rootStore: {blocksList: {$blocksMap: blocks}, connectionsList: {$connectionsMap: edges}},
        setEntities(data) {
            renders++;
            blocks.value = new Map(data.blocks.map(block => [block.id, block]));
            edges.value = new Map(data.connections.map(edge => [edge.id, edge]));
        },
    };
    const cache = new WeakMap();
    const config = {blocks: [{id: 'waiting'}, {id: 'running'}], connections: []};
    const scan = () => syncGraphFilter(cache, graph, config, new Set(['waiting']));
    scan();
    const stop = watchGraph(graph, scan);
    blocks.value = new Map([...blocks.value, ['running', {}]]);
    listeners.forEach(notify => notify());
    assert.deepEqual([...blocks.value.keys()], ['waiting']);
    edges.value.set('orphan', {});
    const [zoom] = listeners;
    zoom();
    assert.equal(edges.value.size, 0);
    assert.equal(renders, 3);
    stop();
    assert.equal(listeners.size, 0);
});

test('packs rows and workflow lanes with their connectors and restores original positions', () => {
    const cache = new WeakMap();
    let rendered;
    const graph = {setEntities(data) { rendered = data; }, $camera: {value: {scale: 0.2}}};
    const workflows = [
        {workflow: {id: 'skip'}, y: 0, height: 360},
        {workflow: {id: 'w'}, y: 384, height: 984},
        {workflow: {id: 'next'}, y: 1392, height: 360},
    ];
    const layout = {workflows, height: 1752};
    const config = {
        blocks: [
            ...workflows.map(lane => ({...lane, workflowId: lane.workflow.id, id: 'group-' + lane.workflow.id})),
            ...['a', 'b', 'c', 'd'].map((id, i) => ({
                id, task: {id}, workflowId: 'w', height: 288, y: i < 2 ? 432 : 1056,
            })),
            {id: 'e', task: {id: 'e'}, workflowId: 'next', height: 288, y: 1440},
        ],
        connections: [{sourceBlockId: 'c', targetBlockId: 'd', points: [{x: 40, y: 1200}, {x: 80, y: 1200}]}],
    };
    const before = structuredClone({layout, config});
    const selected = new Set(['w', 'a', 'b', 'c', 'd', 'next', 'e']);
    syncGraphFilter(cache, graph, config, selected, layout);
    assert.deepEqual(rendered.blocks.map(block => block.y), [0, 696, 48, 48, 360, 360, 744]);
    assert.deepEqual(rendered.connections[0].points, [{x: 40, y: 504}, {x: 80, y: 504}]);
    assert.deepEqual(layout.workflows.map(lane => lane.height), [672, 360]);
    assert.equal(layout.height, 1056);
    assert.equal(graph.$camera.value.scale, 0.2);
    syncGraphFilter(cache, graph, config, new Set(['next', 'e']), layout);
    assert.equal(layout.height, 360);
    assert.equal(rendered.blocks[1].y, 48);
    syncGraphFilter(cache, graph, config, null, layout);
    assert.deepEqual({layout, config}, before);
    assert.deepEqual(rendered, config);
});
