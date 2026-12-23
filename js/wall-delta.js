// Keep an immutable copy of the last acknowledged layout, without DOM or undo state.
export function baseline(walls) {
    return new Map(walls.map(w => [w.id, JSON.stringify(w)]));
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function compatible(base, wall) {
    if (!Array.isArray(wall.pages) || !base.pages?.length || base.pages.length !== wall.pages.length) return false;
    if (new Set(base.pages.map(p => p.id)).size !== base.pages.length) return false;
    return base.pages.every((p, i) => p.id === wall.pages[i]?.id) &&
        Object.keys({...base, ...wall}).every(key =>
            key === 'pages' || key === 'currentPageId' || same(base[key], wall[key]));
}

export function delta(previous, walls, sent) {
    if (!previous?.size || previous.size !== walls.length) return null;
    const ids = [...previous.keys()];
    if (walls.some((w, i) => w.id !== ids[i])) return null;
    const changed = walls.filter(w => previous.get(w.id) !== sent.get(w.id));
    if (!changed.length) return null;
    return changed.map(w => {
        const base = JSON.parse(previous.get(w.id));
        if (!compatible(base, w)) return w;
        const edits = w.pages.filter((p, i) => !same(p, base.pages[i]));
        if (edits.length === w.pages.length) return w;
        return {id: w.id, currentPageId: w.currentPageId, pageUpdates: edits};
    });
}

// Preserve the live objects (and their undo stacks) for every unmodified remote page.
// A structural change or an overlapping edit requires explicit conflict resolution.
export function mergePages(base, local, remote, live, activeId) {
    if (!compatible(base, remote) || !compatible(base, local)) return null;
    const pages = [...live.pages];
    for (const [i, page] of remote.pages.entries()) {
        if (same(base.pages[i], page)) continue;
        if (page.id === activeId || !same(base.pages[i], local.pages[i])) return null;
        pages[i] = page;
    }
    return pages;
}

export async function rebase(app, patch, revision, signal) {
    const res = await fetch('api/wall-data.php', { cache: 'no-store', signal });
    if (!res.ok) return false;
    const remote = await res.json();
    if (app._editRevision !== revision || remote.walls.length !== app.walls.length ||
        remote.walls.some((w, i) => w.id !== app.walls[i].id)) return false;
    const keep = new Set(patch.map(w => w.id));
    keep.add(app.currentWallId);
    const versions = remote.wallVersions || {};
    const local = app._serializeWalls();
    const pageChanges = [];
    const merged = [...app.walls];
    for (const [i, wall] of remote.walls.entries()) {
        const id = wall.id;
        if ((versions[id] ?? 0) === (app._wallVersions[id] ?? 0)) continue;
        if (keep.has(id)) {
            const pages = mergePages(JSON.parse(app._baseline.get(id)), local[i], wall, merged[i],
                id === app.currentWallId ? merged[i].currentPageId : null);
            if (!pages) return false;
            pageChanges.push({wall: merged[i], pages});
        } else {
            app._ensurePageProxy(wall);
            merged[i] = wall;
        }
    }
    // Apply only after every candidate has passed the conflict checks.
    for (const {wall, pages} of pageChanges) {
        wall.pages = pages;
        app._invalidateAllPageSnapshots(wall);
    }
    app.walls = merged;
    app._wallVersions = versions;
    app._serverVersion = remote.version;
    app._baseline = null;
    app.renderWallList();
    app.renderPageNav();
    return true;
}
