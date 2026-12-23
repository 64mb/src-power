export function watchGraph(graph, schedule) {
    const store = graph.rootStore;
    const subscriptions = [];
    // canvas updates can reinsert filtered entities without a DOM mutation
    const edges = store?.connectionsList?.$connectionsMap;
    let edgeCount = edges?.value.size;
    if (graph.$camera?.subscribe) {
        subscriptions.push(graph.$camera.subscribe(() => {
            if (edgeCount === edges?.value.size) return;
            edgeCount = edges?.value.size;
            schedule();
        }));
    }
    for (const signal of [store?.blocksList?.$blocksMap, edges]) {
        if (signal?.subscribe) subscriptions.push(signal.subscribe(() => {
            edgeCount = edges?.value.size;
            schedule();
        }));
    }
    return () => subscriptions.forEach(unsubscribe => unsubscribe());
}

// preserve the native header, card spacing and lanes used by routed connections
function compactRows(blocks, connections, layout, original) {
    const gap = 24;
    const header = 48;
    const groups = new Map();
    const heights = new Map();
    const rows = new Set();
    for (const block of blocks) {
        if (block.workflow) groups.set(block.workflowId, block);
        if (block.task) {
            rows.add(block.y);
            heights.set(block.workflowId, block.height);
        }
    }
    const points = connections.flatMap(edge => edge.points ?? []).map(point => point.y);
    const removed = [];
    const workflows = [];
    for (const lane of original.workflows) {
        const group = groups.get(lane.workflow.id);
        const end = lane.y + lane.height + gap;
        if (!group) {
            removed.push([lane.y, end]);
            continue;
        }
        const height = heights.get(lane.workflow.id);
        if (!(height > 0)) return;
        const step = height + gap;
        for (let y = lane.y + header; y + step <= end - gap; y += step) {
            if (!rows.has(y) && !points.some(py => py >= y && py < y + step)) removed.push([y, y + step]);
        }
        workflows.push(lane);
    }
    if (!workflows.length) return;
    const shift = y => removed.reduce((value, [from, to]) => value - (to <= y ? to - from : 0), y);
    layout.workflows = workflows.map(lane => {
        const group = groups.get(lane.workflow.id);
        group.y = shift(lane.y);
        group.height = shift(lane.y + lane.height) - group.y;
        return {...lane, y: group.y, height: group.height};
    });
    layout.height = shift(original.height + gap) - gap;
    for (const block of blocks) {
        if (block.task) block.y = shift(block.y);
    }
    for (const edge of connections) {
        if (edge.points) edge.points = edge.points.map(point => ({...point, y: shift(point.y)}));
    }
}

// the workflow rail and separators use the viewport layout independently of canvas entities
function refreshRail(graph) {
    if (graph.$camera?.value) graph.$camera.value = {...graph.$camera.value};
}

export function syncGraphFilter(cache, graph, config, selected, layout) {
    const previous = cache.get(graph);
    if (previous?.original && (!selected || previous.layout !== layout)) {
        Object.assign(previous.layout, previous.original);
        refreshRail(graph);
    }
    if (!selected) {
        if (previous) {
            graph.setEntities({blocks: config.blocks, connections: config.connections});
            cache.delete(graph);
        }
        return;
    }
    const store = graph.rootStore;
    const blocksMap = store?.blocksList?.$blocksMap;
    const connectionsMap = store?.connectionsList?.$connectionsMap;
    if (previous?.config === config && previous.layout === layout && previous.blocks === blocksMap?.value &&
        previous.connections === connectionsMap?.value && previous.edgeCount === connectionsMap?.value.size &&
        previous.selected.size === selected.size &&
        [...selected].every(id => previous.selected.has(id))) return;

    const blocks = config.blocks.filter(block => selected.has(block.task?.id ?? block.workflowId ?? block.id));
    const visible = new Set(blocks.map(block => block.id));
    const connections = config.connections.filter(edge =>
        visible.has(edge.sourceBlockId) && visible.has(edge.targetBlockId));
    const anchors = new Set(connections.flatMap(edge => [edge.sourceAnchorId, edge.targetAnchorId]));
    const entities = {
        blocks: blocks.map(block => ({
            ...block, anchors: block.anchors?.filter(anchor => anchors.has(anchor.id)),
        })),
        connections: connections.map(edge => ({...edge})),
    };
    let original;
    if (Array.isArray(layout?.workflows) && !Object.isFrozen(layout)) {
        original = previous?.layout === layout ? previous.original : {
            workflows: layout.workflows, height: layout.height,
        };
        Object.assign(layout, original);
        compactRows(entities.blocks, entities.connections, layout, original);
    }
    graph.setEntities(entities);
    if (original) refreshRail(graph);
    cache.set(graph, {
        config, selected, layout, original, blocks: blocksMap?.value,
        connections: connectionsMap?.value, edgeCount: connectionsMap?.value.size,
    });
}
