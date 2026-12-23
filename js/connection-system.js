import {decorateLine, endpoint, indexPage, migrateBend} from './curve.js';
import {lineAppearance} from './appearance.js';
import { app } from './state.js';

Object.assign(app, {
    // 渲染所有连线（增量更新：保留现有 SVG，只更新 path d）
    renderConnections() {
        const container = this.elements.connectionsContainer;
        if (!container) return;

        const wall = this.getCurrentWall();
        if (!wall) return;
        // HIGH 3.6: 当前页数据变更时使快照失效
        this._invalidatePageSnapshot?.(wall, wall.currentPageId);

        // 确保全局 SVG 容器存在
        const svgNS = 'http://www.w3.org/2000/svg';
        let svgContainer = container.querySelector('#connections-svg');
        if (!svgContainer) {
            svgContainer = document.createElementNS(svgNS, 'svg');
            svgContainer.id = 'connections-svg';
            svgContainer.setAttribute('width', '100%');
            svgContainer.setAttribute('height', '100%');
            svgContainer.style.position = 'absolute';
            svgContainer.style.top = '0';
            svgContainer.style.left = '0';
            svgContainer.style.overflow = 'visible';
            svgContainer.style.pointerEvents = 'none';
            container.appendChild(svgContainer);
        }

        const connIds = new Set(wall.connections.map(c => String(c.id)));
        const groups = new Map();
        const index = indexPage(this.getCurrentPage());
        if (!this._renderingSnapshot) this._lineIndex = index;

        // 清理可能残留的 hover 高亮（旧连线删除后其 mouseleave 不再触发）
        // 只在当前画布容器内查询，避免全文档扫描
        const canvasContainer = document.getElementById('canvas-wrapper');
        if (canvasContainer) {
            canvasContainer.querySelectorAll('.photo-item.connected-highlight, .node.connected-highlight').forEach(el => {
                el.classList.remove('connected-highlight');
            });
        }

        // 删除不再存在的连线
        Array.from(svgContainer.querySelectorAll('g[data-connection-id]')).forEach(g => {
            if (!connIds.has(g.dataset.connectionId)) {
                g.remove();
                delete this._connRefs[g.dataset.connectionId];
            } else {
                groups.set(g.dataset.connectionId, g);
            }
        });

        const layer = container.parentElement;
        layer.querySelectorAll(':scope > .strand-pin').forEach(pin => pin.remove());
        let next = svgContainer.firstElementChild;
        wall.connections.forEach(connection => {
            const from = endpoint(index,connection,'from');
            const to = endpoint(index,connection,'to');
            migrateBend(connection,from,to);
            let existingG = groups.get(String(connection.id));
            if (existingG && this._connRefs[connection.id]?.line !== connection) {
                if (next === existingG) next = next.nextElementSibling;
                existingG.remove();
                existingG = null;
            }
            if (existingG) {
                const refs = this._connRefs[connection.id];
                this._updateConnectionPaths(refs,from,to,connection);
                // 颜色变化时更新stroke
                const currentColor = existingG.dataset.color;
                const newColor = connection.color || '#C62828';
                if (currentColor !== newColor && refs) {
                    const colors = this._getConnectionColors(newColor);
                    refs.paths.forEach(p => {
                        if (p.dataset.isBase === '1') p.setAttribute('stroke', colors.base);
                        else if (p.dataset.isMid === '1') p.setAttribute('stroke', colors.mid);
                        else if (p.dataset.isTop === '1') p.setAttribute('stroke', colors.top);
                        else if (p.dataset.isFiber === '1') p.setAttribute('stroke', colors.mid);
                        else if (p.dataset.isMain === '1') p.setAttribute('stroke', colors.main);
                    });
                    existingG.dataset.color = newColor;
                }
            } else {
                const g = this.createConnectionElement(connection, index);
                g.classList.add('conn-animate-in');
                // 动画结束后移除类，避免后续更新触发重播
                g.addEventListener('animationend', () => {
                    g.classList.remove('conn-animate-in');
                }, { once: true });
                svgContainer.appendChild(g);
                const paths = g.querySelectorAll('path');
                const refs = { g, paths: [], line:connection, position:{a:from,b:to} };
                paths.forEach(p => {
                    if (!p.classList.contains('connection-control-point')) {
                        refs.paths.push(p);
                    }
                });
                const cp = g.querySelector('.connection-control-point');
                if (cp) refs.controlPoint = cp;
                this._connRefs[connection.id] = refs;
            }
            const refs = this._connRefs[connection.id];
            if (refs.g !== next) svgContainer.insertBefore(refs.g,next);
            next = refs.g.nextElementSibling;
            lineAppearance(connection,refs.g);
            refs.pins = null;
            decorateLine(refs,connection,layer);
        });
    },

});
