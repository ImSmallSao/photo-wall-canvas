// Coordinates are in canvas units. Store manual bends in the local frame of the chord.
export function endpoint(index, line, side) {
    const kind = line[side + 'Type'] || 'node';
    const id = line[side + 'Id'] ?? line[side + 'NodeId'];
    const photo = kind === 'photo';
    const item = (photo ? index.photos : index.nodes).get(id);
    if (!item) return {x:0,y:0};
    const w = item.size?.width || (photo ? 200 : 80);
    const h = photo && item.aspectRatio ? w / item.aspectRatio : item.size?.height || (photo ? 150 : 80);
    const anchor = line[side + 'Anchor'] || 'center';
    const scale = photo ? item.scale || 1 : 1;
    const x = (anchor.includes('left') ? -1 : anchor.includes('right') ? 1 : 0) * w * scale / 2;
    const y = (anchor.includes('top') ? -1 : anchor.includes('bottom') ? 1 : 0) * h * scale / 2;
    const r = (item.rotation || 0) * Math.PI / 180;
    return {x:item.position.x + w/2 + x*Math.cos(r) - y*Math.sin(r),
            y:item.position.y + h/2 + x*Math.sin(r) + y*Math.cos(r)};
}

export function indexPage(page) {
    const nodes = new Map(page.nodes.map(n => [n.id,n]));
    const photos = new Map(page.photos.map(p => [p.id,p]));
    const links = new Map();
    for (const line of page.connections) {
        for (const side of ['from','to']) {
            const key = (line[side+'Type'] || 'node') + ':' + (line[side+'Id'] ?? line[side+'NodeId']);
            if (!links.has(key)) links.set(key, []);
            links.get(key).push(line);
        }
    }
    return {nodes,photos,links, page, connections:page.connections};
}

export function manualBend(a,b,x,y) {
    const dx = b.x-a.x, dy = b.y-a.y;
    const length2 = dx*dx+dy*dy;
    const u = x-(a.x+b.x)/2, v = y-(a.y+b.y)/2;
    if (length2 < 1) return {x:u,y:v};
    return {along:(u*dx+v*dy)/length2, across:(v*dx-u*dy)/length2};
}

export function migrateBend(line,a,b) {
    if (line.curveMode || (line.controlOffset == null && line.controlOffsetX == null && line.controlOffsetY == null)) return;
    const dx = b.x-a.x, dy = b.y-a.y;
    const vertical = Math.abs(dx) >= Math.abs(dy);
    const sag = Math.min(Math.hypot(dx,dy)*.75,400);
    const x = (a.x+b.x)/2 + (vertical ? 0 : sag) + (line.controlOffsetX ?? (vertical ? 0 : line.controlOffset || 0));
    const y = (a.y+b.y)/2 + (vertical ? sag : 0) + (line.controlOffsetY ?? (vertical ? line.controlOffset || 0 : 0));
    line.bend = manualBend(a,b,x,y);
    line.curveMode = 'manual';
}

export function control(a,b,line) {
    const dx = b.x-a.x, dy = b.y-a.y;
    const length = Math.hypot(dx,dy);
    let x = (a.x+b.x)/2, y = (a.y+b.y)/2 + (line.drop || 0);
    const bend = line.bend;
    if (line.curveMode === 'manual' && bend) {
        if (bend.along == null) return {x:x+bend.x,y:y+bend.y};
        return {x:x+dx*bend.along-dy*bend.across, y:y+dy*bend.along+dx*bend.across};
    }
    const slack = (line.slack ?? 100)/100;
    if (line.curveMode === 'gravity') {
        // A longer span pulls the strand taut.
        y += slack * .8 * length / (1 + (length/500)**2);
    } else {
        const t = Math.max(0,Math.min(1,.5+(Math.abs(dx)-Math.abs(dy))/Math.max(1,length)));
        const weight = t*t*(3-2*t);
        const sag = slack*Math.min(.75*length,400);
        x += sag*(1-weight);
        y += sag*weight;
    }
    return {x,y};
}

export function paths(a,b,c) {
    const path = (x,y) => `M ${a.x} ${a.y} Q ${x} ${y} ${b.x} ${b.y}`;
    return {pathD:path(c.x,c.y),fiberD1:path(c.x+1.5,c.y+2),fiberD2:path(c.x-1.5,c.y-1)};
}

export function paint(refs,a,b,c,line) {
    const {pathD,fiberD1,fiberD2} = paths(a,b,c);
    const yarn = !line.lineStyle || line.lineStyle === 'yarn';
    for (const p of refs.paths) {
        if (!yarn && !p.dataset.isMain) continue;
        const fiber = p.dataset.fiberOffset;
        p.setAttribute('d',fiber === '1' ? fiberD1 : fiber === '2' ? fiberD2 : pathD);
    }
    if (refs.controlPoint) {
        refs.controlPoint.setAttribute('cx',(a.x+b.x+2*c.x)/4);
        refs.controlPoint.setAttribute('cy',(a.y+b.y+2*c.y)/4);
    }
    positionPins(refs,a,b);
}

export function positionPins(refs,a,b) {
    refs.pins?.forEach((pin,i) => {
        const pt = i ? b : a;
        pin.style.transform = `translate(${pt.x}px,${pt.y}px) translate(-50%,-50%)`;
    });
}

export function decorateLine(refs,line,container) {
    refs.g.style.opacity = (line.lineOpacity ?? 100)/100;
    refs.g.style.filter = line.shadow ? 'drop-shadow(0px 3px 2px rgba(0,0,0,.32))' : '';
    refs.g.classList.toggle('flowing', Boolean(line.flow && line.lineStyle === 'dashed'));
    if (!['ring','pin'].includes(line.pin)) return;
    refs.pins = [0,1].map(() => {
        const pin = document.createElement('span');
        pin.className = 'strand-pin ' + line.pin;
        pin.style.color = line.color || '#c62828';
        pin.style.opacity = refs.g.style.opacity;
        container.append(pin);
        return pin;
    });
    positionPins(refs,refs.position.a,refs.position.b);
}
