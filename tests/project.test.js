import test from 'node:test';
import assert from 'node:assert/strict';
import {scopeProject} from '../js/project-dialogs.js';

const walls = [
    {id:'root',currentPageId:'p2',pages:[
        {id:'p1',photos:[{url:'first.jpg'}]},
        {id:'p2',index:1,nodes:[{subWallId:'child'}],photos:[{url:'second.jpg'}]}
    ]},
    {id:'child',parentWallId:'root',currentPageId:'p3',pages:[{id:'p3',bgTile:{src:'tile.jpg'}}]}
];

test('page export drops outside references only on the detached copy',()=>{
    const {data,items,omitted} = scopeProject(walls,'root','page');
    assert.equal(data.walls.length,1);
    assert.equal(data.walls[0].pages[0].index,0);
    assert.deepEqual([...items.keys()],['second.jpg']);
    assert.equal(omitted,1);
    assert.equal(data.walls[0].pages[0].nodes[0].subWallId,null);
    assert.equal(walls[0].pages[1].nodes[0].subWallId,'child');
});

test('selected child becomes a root, full exports retain hierarchy',()=>{
    const {data,items} = scopeProject(walls,'root','pick',new Set(['child']));
    assert.equal(data.currentWallId,'child');
    assert.equal(data.walls[0].isMainWall,true);
    assert.equal(data.walls[0].mainWallId,'child');
    assert.deepEqual([...items.keys()],['tile.jpg']);
    const full = scopeProject(walls,'root','all');
    assert.equal(full.omitted,0);
    assert.equal(full.data.walls[1].parentWallId,'root');
    assert.equal(full.items.size,3);
    assert.throws(()=>scopeProject(walls,'root','pick',new Set()));
});
