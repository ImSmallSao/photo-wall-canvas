import {control, endpoint, manualBend, paint, paths} from './curve.js';
import {settle} from './strand-motion.js';
import { app } from './state.js';

Object.assign(app, {
    // 计算曲线中点（t=0.5）坐标，用于定位手柄
    // B(0.5) = 0.25*P0 + 0.5*P1 + 0.25*P2
    _calcCurveMidpoint(from, to, midX, midY) {
        return {
            x: 0.25 * from.x + 0.5 * midX + 0.25 * to.x,
            y: 0.25 * from.y + 0.5 * midY + 0.25 * to.y
        };
    },

    // 创建连线SVG元素
    createConnectionElement(connection, index) {
        const svgNS = 'http://www.w3.org/2000/svg';
        const fromId = connection.fromId ?? connection.fromNodeId;
        const toId = connection.toId ?? connection.toNodeId;
        const fromType = connection.fromType || 'node';
        const toType = connection.toType || 'node';
        const from = endpoint(index, connection, 'from');
        const to = endpoint(index, connection, 'to');

        // 用 <g> 分组包裹一条连线的所有 path，放入全局 SVG 中
        const g = document.createElementNS(svgNS, 'g');
        g.classList.add('connection');
        g.dataset.connectionId = connection.id;
        g.dataset.color = connection.color || '#C62828';

        const distance = Math.hypot(to.x-from.x, to.y-from.y);
        const {x:midX, y:midY} = control(from,to,connection);
        const {pathD,fiberD1,fiberD2} = paths(from,to,{x:midX,y:midY});

        const colors = this._getConnectionColors(connection.color);

        // 层1 - 底层轮廓（最粗，深暗半透明，模拟阴影/边缘毛糙）
        const pathBase = document.createElementNS(svgNS, 'path');
        pathBase.setAttribute('d', pathD);
        pathBase.setAttribute('fill', 'none');
        pathBase.setAttribute('stroke', colors.base);
        pathBase.setAttribute('stroke-width', '10');
        pathBase.setAttribute('stroke-linecap', 'round');
        pathBase.setAttribute('stroke-dasharray', '8 3 12 5 4 7');
        pathBase.style.pointerEvents = 'none';
        pathBase.dataset.isBase = '1';

        // 层2 - 毛线主体（中层，核心可见部分）
        const pathMid = document.createElementNS(svgNS, 'path');
        pathMid.setAttribute('d', pathD);
        pathMid.setAttribute('fill', 'none');
        pathMid.setAttribute('stroke', colors.mid);
        pathMid.setAttribute('stroke-width', '6');
        pathMid.setAttribute('stroke-linecap', 'round');
        pathMid.setAttribute('stroke-dasharray', '11 4 7 6 3 5');
        pathMid.style.pointerEvents = 'none';
        pathMid.dataset.isMid = '1';

        // 层3 - 毛线高光（顶层，最亮，模拟纤维光泽）
        const pathTop = document.createElementNS(svgNS, 'path');
        pathTop.setAttribute('d', pathD);
        pathTop.setAttribute('fill', 'none');
        pathTop.setAttribute('stroke', colors.top);
        pathTop.setAttribute('stroke-width', '4');
        pathTop.setAttribute('stroke-linecap', 'round');
        pathTop.setAttribute('stroke-dasharray', '6 8 10 4 5 9');
        pathTop.setAttribute('stroke-dashoffset', '3');
        pathTop.style.pointerEvents = 'none';
        pathTop.dataset.isTop = '1';

        // 纤维层1（微偏移，模拟单根纤维）
        const fiber1 = document.createElementNS(svgNS, 'path');
        fiber1.setAttribute('d', fiberD1);
        fiber1.setAttribute('fill', 'none');
        fiber1.setAttribute('stroke', colors.mid);
        fiber1.setAttribute('stroke-width', '1.5');
        fiber1.setAttribute('stroke-linecap', 'round');
        fiber1.setAttribute('stroke-dasharray', '5 7 9 4');
        fiber1.style.pointerEvents = 'none';
        fiber1.dataset.isFiber = '1';
        fiber1.dataset.fiberOffset = '1';

        // 纤维层2（微偏移，模拟单根纤维）
        const fiber2 = document.createElementNS(svgNS, 'path');
        fiber2.setAttribute('d', fiberD2);
        fiber2.setAttribute('fill', 'none');
        fiber2.setAttribute('stroke', colors.top);
        fiber2.setAttribute('stroke-width', '1.5');
        fiber2.setAttribute('stroke-linecap', 'round');
        fiber2.setAttribute('stroke-dasharray', '7 5 4 8');
        fiber2.style.pointerEvents = 'none';
        fiber2.dataset.isFiber = '1';
        fiber2.dataset.fiberOffset = '2';

        // 主路径（可见 + 可点击）
        const mainPath = document.createElementNS(svgNS, 'path');
        mainPath.setAttribute('d', pathD);
        mainPath.setAttribute('fill', 'none');
        mainPath.setAttribute('stroke', colors.main);
        mainPath.setAttribute('stroke-width', '5');
        mainPath.setAttribute('stroke-linecap', 'round');
        mainPath.setAttribute('stroke-dasharray', '9 5 12 4 6 5');
        mainPath.style.pointerEvents = 'stroke';
        mainPath.style.cursor = 'pointer';
        mainPath.classList.add('connection-line');
        mainPath.dataset.connectionId = connection.id;
        mainPath.dataset.isMain = '1';

        const allDecorativePaths = [pathBase, pathMid, pathTop, fiber1, fiber2, mainPath];

        // 提前捕获
        const fId = fromId, fType = fromType;
        const tId = toId, tType = toType;

        // 悬停高亮（金色+呼吸动画，与选中态一致）
        mainPath.addEventListener('mouseenter', () => {
            const isSelected = this.appState.selectedConnectionId === connection.id;
            if (!isSelected) {
                pathBase.setAttribute('stroke', 'rgba(0,0,0,0.5)');
                pathMid.setAttribute('stroke', '#fbbf24');
                pathTop.setAttribute('stroke', '#fcd34d');
                fiber1.setAttribute('stroke', '#fbbf24');
                fiber2.setAttribute('stroke', '#fcd34d');
                mainPath.setAttribute('stroke', '#fbbf24');
                pathBase.setAttribute('stroke-width', '20');
                pathMid.setAttribute('stroke-width', '12');
                pathTop.setAttribute('stroke-width', '8');
                fiber1.setAttribute('stroke-width', '3');
                fiber2.setAttribute('stroke-width', '3');
                mainPath.setAttribute('stroke-width', '10');
                allDecorativePaths.forEach(p => p.classList.add('connection-selected'));
            }
            if (fType === 'node') { const el = document.getElementById(`node-${fId}`); if (el) el.classList.add('connected-highlight'); }
            if (tType === 'node') { const el = document.getElementById(`node-${tId}`); if (el) el.classList.add('connected-highlight'); }
            if (fType === 'photo') { const el = document.querySelector(`.photo-item[data-id="${fId}"]`); if (el) el.classList.add('connected-highlight'); }
            if (tType === 'photo') { const el = document.querySelector(`.photo-item[data-id="${tId}"]`); if (el) el.classList.add('connected-highlight'); }
        });

        mainPath.addEventListener('mouseleave', () => {
            const isSelected = this.appState.selectedConnectionId === connection.id;
            if (!isSelected) {
                const c = this._getConnectionColors(connection.color);
                pathBase.setAttribute('stroke', c.base);
                pathMid.setAttribute('stroke', c.mid);
                pathTop.setAttribute('stroke', c.top);
                fiber1.setAttribute('stroke', c.mid);
                fiber2.setAttribute('stroke', c.top);
                mainPath.setAttribute('stroke', c.main);
                pathBase.setAttribute('stroke-width', '10');
                pathMid.setAttribute('stroke-width', '6');
                pathTop.setAttribute('stroke-width', '4');
                fiber1.setAttribute('stroke-width', '1.5');
                fiber2.setAttribute('stroke-width', '1.5');
                mainPath.setAttribute('stroke-width', '5');
                allDecorativePaths.forEach(p => p.classList.remove('connection-selected'));
            }
            if (fType === 'node') { const el = document.getElementById(`node-${fId}`); if (el) el.classList.remove('connected-highlight'); }
            if (tType === 'node') { const el = document.getElementById(`node-${tId}`); if (el) el.classList.remove('connected-highlight'); }
            if (fType === 'photo') { const el = document.querySelector(`.photo-item[data-id="${fId}"]`); if (el) el.classList.remove('connected-highlight'); }
            if (tType === 'photo') { const el = document.querySelector(`.photo-item[data-id="${tId}"]`); if (el) el.classList.remove('connected-highlight'); }
        });

        g.appendChild(pathBase);
        g.appendChild(pathMid);
        g.appendChild(pathTop);
        g.appendChild(fiber1);
        g.appendChild(fiber2);
        g.appendChild(mainPath);

        // 曲线中点手柄（定位在 t=0.5，可拖拽）
        const midPoint = this._calcCurveMidpoint(from, to, midX, midY);
        const controlPoint = document.createElementNS(svgNS, 'circle');
        controlPoint.setAttribute('cx', midPoint.x);
        controlPoint.setAttribute('cy', midPoint.y);
        controlPoint.setAttribute('r', distance < 1 ? '0' : '8');
        controlPoint.setAttribute('fill', '#3b82f6');
        controlPoint.setAttribute('stroke', '#ffffff');
        controlPoint.setAttribute('stroke-width', '2');
        controlPoint.style.pointerEvents = 'all';
        controlPoint.style.opacity = '0';
        controlPoint.style.transition = 'opacity 0.2s ease';
        controlPoint.classList.add('connection-control-point');
        g.appendChild(controlPoint);

        // 编辑模式下可拖拽调整曲率（手柄或连线主体均可拖拽）
        const startConnectionDrag = (startClientX, startClientY) => {
            this._connectionDragInProgress = true;
            let hasDragged = false;
            let finalMidX, finalMidY;
            const refs = this._connRefs[connection.id];
            settle(refs);
            const [a,b] = this.connectionEnds(connection);
            const startingControl = control(a,b,connection);
            paint(refs,a,b,startingControl,connection);

            // 使用 AbortController 管理拖拽事件，窗口失焦/切后台时强制清理，避免监听器泄漏
            const controller = new AbortController();
            const signal = controller.signal;
            const cleanup = () => {
                controller.abort();
                controlPoint.style.cursor = 'grab';
                this._connectionDragInProgress = false;
            };

            const onMove = (e2) => {
                const moveDx = Math.abs(e2.clientX - startClientX);
                const moveDy = Math.abs(e2.clientY - startClientY);
                if (!hasDragged && (moveDx > 3 || moveDy > 3)) {
                    hasDragged = true;
                    controlPoint.style.cursor = 'grabbing';
                }
                if (!hasDragged) return;

                // Preserve grab offset when dragging anywhere along the curve.
                finalMidX = startingControl.x + 2*(e2.clientX-startClientX)/this.canvasState.scale;
                finalMidY = startingControl.y + 2*(e2.clientY-startClientY)/this.canvasState.scale;
                paint(refs,a,b,{x:finalMidX,y:finalMidY},connection);
            };

            const onUp = e => {
                onMove(e);
                cleanup();

                // 拖拽结束后：检查选中状态；只在 hover 仍然有效时保持控制点显示
                // 浏览器在 mouseup 后会补发 mouseleave，再 mouseenter，
                // 因此在下一帧再判定，避免事件顺序错乱
                requestAnimationFrame(() => {
                    if (this._connectionDragInProgress) return;
                    const isSelected = this.appState.selectedConnectionId === connection.id;
                    // 鼠标在 mainPath 上时 mouseenter 会设 opacity=1；否则 mouseleave 会设 0
                    // 我们只需确保：未选中时强制隐藏
                    if (!isSelected) {
                        controlPoint.style.opacity = '0';
                    }
                });

                if (hasDragged) {
                    this._justDraggedCurve = true;
                    setTimeout(() => { this._justDraggedCurve = false; }, 50);

                    const wallEnd = this.getCurrentWall();
                    const conn = wallEnd.connections.find(c => c.id === connection.id);
                    if (conn) {
                        conn.curveMode = 'manual';
                        conn.bend = manualBend(a,b,finalMidX,finalMidY);
                        conn.drop = 0;
                        this.syncCurveControls(conn);
                        this._updateConnectionPaths(refs,a,b,conn);
                        this._invalidatePageSnapshot(wallEnd,wallEnd.currentPageId);
                        this._pushHistory('调整连线曲率');
                        this._saveAll();
                    }
                }
            };

            document.addEventListener('mousemove', onMove, { signal });
            document.addEventListener('mouseup', onUp, { signal });

            // 兜底：窗口失焦或切后台时强制结束拖拽，不保存未完成状态
            const onAbortedEnd = () => {
                if (!this._connectionDragInProgress) return;
                cleanup();
                this._updateConnectionPaths(refs,a,b,connection);
                controlPoint.style.opacity = this.appState.selectedConnectionId === connection.id ? '1' : '0';
            };
            window.addEventListener('blur', onAbortedEnd, { signal });
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) onAbortedEnd();
            }, { signal });
        };

        controlPoint.addEventListener('mousedown', (e) => {
            if (!this.appState.isEditMode || this.elements.bgDecorationEditorPanel?.style.display === 'block') return;
            if (this.appState.selectedConnectionId !== connection.id) return;
            e.preventDefault();
            e.stopPropagation();
            startConnectionDrag(e.clientX, e.clientY);
        });

        // 编辑模式下点击连线主体也可拖拽（仅当该连线已被选中时），背景编辑模式下禁止
        mainPath.addEventListener('mousedown', (e) => {
            if (!this.appState.isEditMode || this.elements.bgDecorationEditorPanel?.style.display === 'block') return;
            if (this.appState.selectedConnectionId !== connection.id) return;
            e.preventDefault();
            e.stopPropagation();
            controlPoint.style.opacity = '1';
            startConnectionDrag(e.clientX, e.clientY);
        });

        // 悬停时显示手柄（背景编辑模式下不显示）
        mainPath.addEventListener('mouseenter', () => {
            if (this._connectionDragInProgress) return;  // 拖拽中忽略，避免与 onUp 冲突
            if (this.appState.isEditMode && this.elements.bgDecorationEditorPanel?.style.display !== 'block' && distance >= 1) {
                controlPoint.style.opacity = '1';
            }
        });
        mainPath.addEventListener('mouseleave', () => {
            if (this._connectionDragInProgress) return;  // 拖拽中忽略
            const isSelected = this.appState.selectedConnectionId === connection.id;
            if (!isSelected) controlPoint.style.opacity = '0';
        });

        // 点击选中连线（拖拽时不触发）
        mainPath.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this._justDraggedCurve) {
                this._justDraggedCurve = false;
                return;
            }
            this.selectConnection(connection.id);
        });

        return g;
    },

    // 选中连线（connId 为 null 时清除选中状态）
    selectConnection(connId) {
        const prev = this.appState.selectedConnectionId;
        const wall = this.getCurrentWall();

        // 清除前一条选中的样式
        if (prev) {
            const prevRefs = this._connRefs[prev];
            const prevConn = wall.connections.find(c => c.id === prev);
            const prevColors = this._getConnectionColors(prevConn?.color);
            if (prevRefs) {
                prevRefs.paths.forEach(p => {
                    p.classList.remove('connection-selected');
                    if (p.dataset.isBase === '1') { p.setAttribute('stroke', prevColors.base); p.setAttribute('stroke-width', '10'); }
                    else if (p.dataset.isMid === '1') { p.setAttribute('stroke', prevColors.mid); p.setAttribute('stroke-width', '6'); }
                    else if (p.dataset.isTop === '1') { p.setAttribute('stroke', prevColors.top); p.setAttribute('stroke-width', '4'); }
                    else if (p.dataset.isFiber === '1') { p.setAttribute('stroke', prevColors.mid); p.setAttribute('stroke-width', '1.5'); }
                    else if (p.dataset.isMain === '1') { p.setAttribute('stroke', prevColors.main); p.setAttribute('stroke-width', '5'); }
                });
            }
            if (prevConn) this._setConnectionTargetHighlight(prevConn, false);
            // 隐藏前一条的手柄
            if (prevRefs && prevRefs.controlPoint) {
                prevRefs.controlPoint.style.opacity = '0';
                prevRefs.controlPoint.style.pointerEvents = 'none';
            }
        }

        this.appState.selectedConnectionId = connId;

        // 应用新选中样式（金色+呼吸）
        if (connId) {
            const refs = this._connRefs[connId];
            if (refs) {
                refs.paths.forEach(p => {
                    p.classList.add('connection-selected');
                    if (p.dataset.isBase === '1') { p.setAttribute('stroke', 'rgba(0,0,0,0.5)'); p.setAttribute('stroke-width', '20'); }
                    else if (p.dataset.isMid === '1') { p.setAttribute('stroke', '#fbbf24'); p.setAttribute('stroke-width', '12'); }
                    else if (p.dataset.isTop === '1') { p.setAttribute('stroke', '#fcd34d'); p.setAttribute('stroke-width', '8'); }
                    else if (p.dataset.isFiber === '1') { p.setAttribute('stroke', '#fbbf24'); p.setAttribute('stroke-width', '3'); }
                    else if (p.dataset.isMain === '1') { p.setAttribute('stroke', '#fbbf24'); p.setAttribute('stroke-width', '10'); }
                });
            }
            // 高亮连接对象
            const conn = wall.connections.find(c => c.id === connId);
            if (conn) this._setConnectionTargetHighlight(conn, true);

            // 编辑模式下显示手柄并打开连接编辑器（背景编辑模式下不打开）
            if (this.appState.isEditMode && this.elements.bgDecorationEditorPanel?.style.display !== 'block') {
                if (refs && refs.controlPoint) {
                    refs.controlPoint.style.opacity = '1';
                    refs.controlPoint.style.pointerEvents = 'all';
                }
                this.openConnectionEditor(connId);
            }
        }
    },

    // 设置连接的两端对象高亮/取消高亮
    _setConnectionTargetHighlight(connection, highlighted) {
        const fId = connection.fromId ?? connection.fromNodeId;
        const tId = connection.toId ?? connection.toNodeId;
        const fType = connection.fromType ?? 'node';
        const tType = connection.toType ?? 'node';

        const applyCls = (el) => {
            if (!el) return;
            if (highlighted) el.classList.add('connection-target');
            else el.classList.remove('connection-target');
        };

        if (fType === 'node') {
            const el = document.getElementById(`node-${fId}`);
            applyCls(el);
        } else if (fType === 'photo') {
            const el = document.querySelector(`.photo-item[data-id="${fId}"]`);
            applyCls(el);
        }
        if (tType === 'node') {
            const el = document.getElementById(`node-${tId}`);
            applyCls(el);
        } else if (tType === 'photo') {
            const el = document.querySelector(`.photo-item[data-id="${tId}"]`);
            applyCls(el);
        }
    },

    /**
     * 创建连接（支持节点间和节点到照片）
     * @param {string} fromId - 起点ID
     * @param {string} fromType - 起点类型：'node' 或 'photo'
     * @param {string} toId - 终点ID
     * @param {string} toType - 终点类型：'node' 或 'photo'
     */
    createConnection(fromId, fromType, toId, toType) {
        const wall = this.getCurrentWall();
        if (!wall) return;

        // 检查连接是否已存在（双向）
        const existingConnection = wall.connections.find(c =>
            (c.fromId === fromId && c.toId === toId) ||
            (c.fromId === toId && c.toId === fromId)
        );

        if (existingConnection) {
            this.showHintOverlay('连接已存在');
            return;
        }

        // 创建新连接
        const newConnection = {
            ...this.getCurrentPage().lineDefaults,
            id: `conn-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            fromId,
            fromType,
            toId,
            toType,
            width: this.getCurrentPage().lineDefaults?.width || 2,
            color: wall.defaultConnectionColor || '#C62828',
            createdAt: new Date().toISOString()
        };

        if (!wall.connections) wall.connections = [];
        wall.connections.push(newConnection);
        this._pushHistory('创建连线');
        this.renderConnections();
        const refs = this._connRefs[newConnection.id];
        if (refs && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
            const length = refs.paths[0].getTotalLength();
            for (const path of refs.paths) {
                path.animate([{strokeDasharray: '0 ' + length}, {strokeDasharray:length + ' ' + length}],
                    {duration:280,easing:'ease-out'});
            }
        }
        this._saveAll(true);
        this.showHintOverlay('连接已创建');
    },

});
