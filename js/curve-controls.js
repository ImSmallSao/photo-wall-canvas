import {app} from './state.js';
import {manualBend, control} from './curve.js';

const options = {
    curveMode:'auto', slack:100, motion:true, elasticity:55, damping:14,
    fromAnchor:'center', toAnchor:'center', pin:'none', shadow:false, lineOpacity:100, flow:false
};
const input = key => document.getElementById('curve-' + key);
const selected = () => app.getCurrentWall().connections.find(c => c.id === app.appState.selectedConnectionId);
const anchors = {center:'中心',top:'上',bottom:'下',left:'左',right:'右',
    'top-left':'左上','top-right':'右上','bottom-left':'左下','bottom-right':'右下'};

function availability(line) {
    const yarn = (line.lineStyle || 'yarn') === 'yarn';
    input('motion').disabled = !yarn;
    input('flow').disabled = line.lineStyle !== 'dashed';
    input('slack').disabled = line.curveMode === 'manual';
    for (const key of ['elasticity','damping']) input(key).disabled = !yarn || line.motion === false;
}

app.syncCurveControls = line => {
    for (const [key, fallback] of Object.entries(options)) {
        const el = input(key);
        if (el.type === 'checkbox') el.checked = line[key] ?? fallback;
        else el.value = line[key] ?? fallback;
    }
    app.elements.connSag.value = line.drop || 0;
    app.elements.connSagValue.textContent = line.drop || 0;
    availability(line);
};

export function initCurveControls() {
    for (const side of ['fromAnchor','toAnchor']) {
        for (const [key, label] of Object.entries(anchors)) input(side).add(new Option(label,key));
    }
    const container = app.elements.nodesContainer;
    const highlight = (event, on) => {
        const node = event.target.closest('.node');
        if (!node || node.contains(event.relatedTarget) || !app.walls.length) return;
        const lines = app.connectionIndex().links.get('node:' + node.dataset.nodeId) || [];
        for (const line of lines) {
            app._connRefs[line.id]?.g.classList.toggle('linked-hover',on);
            for (const side of ['from','to']) {
                const type = line[side+'Type'] || 'node';
                const id = line[side+'Id'] ?? line[side+'NodeId'];
                const peer = document.getElementById(type + '-' + id);
                if (peer && peer !== node) peer.classList.toggle('linked-peer',on);
            }
        }
    };
    container.addEventListener('mouseover', e => highlight(e,true));
    container.addEventListener('mouseout', e => highlight(e,false));
    const commit = () => {
        app._pushHistory('调整连线');
        app._saveAll();
    };
    app.elements.connColor.addEventListener('change',commit);
    app.elements.connSag.addEventListener('change',commit);
    document.getElementById('line-lineStyle').addEventListener('change', () => {
        const line = selected();
        if (line) availability(line);
    });
    for (const key of Object.keys(options)) {
        const el = input(key);
        const update = () => {
            const line = selected();
            if (!line) return;
            if (key === 'curveMode' && el.value === 'manual' && !line.bend) {
                const [a,b] = app.connectionEnds(line);
                const p = control(a,b,{...line,drop:0});
                line.bend = manualBend(a,b,p.x,p.y);
            }
            line[key] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
            availability(line);
            app.renderConnections();
        };
        if (el.type === 'range') el.oninput = update;
        el.onchange = () => { update(); commit(); };
    }
    document.getElementById('curve-default').onclick = () => {
        const line = selected();
        if (!line) return;
        const defaults = {};
        for (const key of [...Object.keys(options),'lineStyle','width','yarnWidth','color','drop']) {
            if (line[key] != null) defaults[key] = line[key];
        }
        if (defaults.curveMode === 'manual') defaults.curveMode = 'auto';
        app.getCurrentPage().lineDefaults = defaults;
        app.getCurrentWall().defaultConnectionColor = line.color || '#C62828';
        commit();
        app.showNotification('已用于本页新建连线，手动弯曲形状不复制','success');
    };
    for (const direction of ['up','down']) {
        document.getElementById('curve-' + direction).onclick = () => {
            const line = selected();
            if (!line) return;
            const lines = app.getCurrentWall().connections;
            lines.splice(lines.indexOf(line),1);
            if (direction === 'up') lines.push(line);
            else lines.unshift(line);
            app.renderConnections();
            commit();
        };
    }
}
