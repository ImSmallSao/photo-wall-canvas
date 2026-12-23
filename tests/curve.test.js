import test from 'node:test';
import assert from 'node:assert/strict';
import {control,manualBend,migrateBend,indexPage,endpoint} from '../js/curve.js';
const a = {x:0,y:0};
test('crossing all four diagonals has no discontinuity', () => {
    for (const x of [-200,200]) for (const y of [-200,200]) {
        const p = control(a,{x,y},{});
        const q = control(a,{x,y:y+0.001},{});
        assert.ok(Math.hypot(p.x-q.x,p.y-q.y)<.005);
    }
});
test('manual shape follows translation, rotation, and scale of the chord', () => {
    const b = {x:100,y:0};
    const line = {curveMode:'manual',bend:manualBend(a,b,70,30)};
    assert.deepEqual(control({x:10,y:10},{x:10,y:210},line),{x:-50,y:150});
    assert.deepEqual(control(a,a,line),a);
});
test('legacy offsets produce the original control point', () => {
    const b = {x:200,y:200};
    const line = {controlOffsetX:12,controlOffsetY:-30};
    migrateBend(line,a,b);
    const p = control(a,b,line);
    assert.ok(Math.abs(p.x-112)<1e-6 && Math.abs(p.y-70-Math.hypot(200,200)*.75)<1e-6);
});
test('rotated anchors and legacy IDs use the same adjacency index', () => {
    const node = {id:'n',position:a,size:{width:100,height:50},rotation:90};
    const line = {fromNodeId:'n',fromAnchor:'right',toId:'p',toType:'photo'};
    const index = indexPage({nodes:[node],photos:[],connections:[line]});
    assert.deepEqual(index.links.get('node:n'),[line]);
    assert.deepEqual(endpoint(index,line,'from'),{x:50,y:75});
});
