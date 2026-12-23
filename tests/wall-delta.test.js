import {test} from 'node:test';
import assert from 'node:assert/strict';
import {baseline, delta, mergePages, rebase} from '../js/wall-delta.js';

const base = {id: 'wall', name:'wall', currentPageId:'a', pages:[{id:'a', name:'A'}, {id:'b', name:'B'}]};
const saved = baseline([base]);

test('structural changes do not use page updates or merge across a conflict', () => {
    for (const change of [
        w => w.pages.pop(),
        w => w.pages.push({id:'c'}),
        w => w.pages.reverse(),
        w => w.pages[1].id = 'a',
        w => w.name = 'renamed'
    ]) {
        const remote = structuredClone(base);
        change(remote);
        assert.equal(mergePages(base, base, remote, base, 'a'), null);
        assert.equal(mergePages(base, remote, base, base, 'a'), null);
        assert.deepEqual(delta(saved, [remote], baseline([remote])), [remote]);
    }
});

test('merge preserves undo history only for retained pages', () => {
    const live = structuredClone(base);
    live.pages.forEach(p => p._history = {stack:[1]});
    const remote = structuredClone(base);
    remote.pages[1].name = 'other edit';
    const pages = mergePages(base, base, remote, live, 'a');
    assert.equal(pages[0], live.pages[0]);
    assert.equal(pages[1].name, 'other edit');
    assert.equal(pages[1]._history, undefined);
    assert.equal(mergePages(base, base, remote, live, 'b'), null);
    assert.equal(mergePages(base, remote, remote, live, 'a'), null);
});

test('an edit during the remote fetch cancels rebase before state replacement', async t => {
    const live = structuredClone(base);
    const app = {walls:[live], _editRevision:1, _serverVersion:3};
    t.mock.method(globalThis, 'fetch', async () => ({
        ok: true,
        async json() {
            app._editRevision++;
            live.pages[0].name = 'unsent';
            return {walls:[base], version:4};
        }
    }));
    assert.equal(await rebase(app, [base], 1), false);
    assert.equal(app.walls[0].pages[0].name, 'unsent');
    assert.equal(app._serverVersion, 3);
});
