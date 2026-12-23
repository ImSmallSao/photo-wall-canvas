import {control, paint} from './curve.js';

// Only the bend moves. Never store the animated state in a page or a snapshot.
const moving = new Map();
let frame;
export function settle(refs) {
    moving.delete(refs);
}

function tick(now) {
    frame = null;
    for (const [refs,s] of moving) {
        if (!refs.g.isConnected) { moving.delete(refs); continue; }
        const dt = Math.max(0,(now-s.time)/1000);
        const amount = Math.exp(-s.damping*dt)*Math.cos(dt*18);
        if (dt > .35 || document.hidden) {
            paint(refs,s.a,s.b,s.goal,s.line);
            moving.delete(refs);
        } else {
            paint(refs,s.a,s.b,{x:s.goal.x+s.x*amount,y:s.goal.y+s.y*amount},s.line);
        }
    }
    if (moving.size) frame = requestAnimationFrame(tick);
}

export function move(refs,a,b,line,scale,animate) {
    const goal = control(a,b,line);
    const previous = refs.position;
    refs.position = {a,b};
    const old = moving.get(refs);
    if (previous && animate && line.motion !== false && (!line.lineStyle || line.lineStyle === 'yarn')
        && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const ax = previous.a.x-a.x, ay = previous.a.y-a.y;
        const bx = previous.b.x-b.x, by = previous.b.y-b.y;
        if (old && !(ax || ay || bx || by)) return;
        if (Math.abs(ax-bx)+Math.abs(ay-by) > .001) {
            const time = performance.now();
            const decay = old ? Math.exp(-old.damping*(time-old.time)/1000)*Math.cos((time-old.time)*.018) : 0;
            const gain = (line.elasticity ?? 55)/100;
            const x = (old?.x || 0)*decay + gain*(ax+bx);
            const y = (old?.y || 0)*decay + gain*(ay+by);
            const limit = Math.min(1,60/(scale*Math.max(.001,Math.hypot(x,y))));
            const s = {a,b,goal,line,time,x:x*limit,y:y*limit,damping:line.damping ?? 14};
            moving.set(refs,s);
            paint(refs,a,b,{x:goal.x+s.x,y:goal.y+s.y},line);
            if (!frame) frame = requestAnimationFrame(tick);
            return;
        }
    }
    settle(refs);
    paint(refs,a,b,goal,line);
}
