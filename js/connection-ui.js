import {control, paths} from './curve.js';
import { app } from './state.js';

Object.assign(app, {
    // ===== 连接功能 =====

    // 开始连接（从节点编辑面板的"连接"按钮触发）
    startNodeConnection() {
        // 支持从节点或照片开始连接
        const editingNode = this.appState.editingNodeId;
        const editingPhoto = this.appState.editingPhotoId;

        if (!editingNode && !editingPhoto) {
            this.showNotification('请先选中一个节点或照片', 'error');
            return;
        }

        if (editingNode) {
            this.appState.connectingFromId = editingNode;
            this.appState.connectingFromType = 'node';
            document.querySelectorAll('.node').forEach(el => el.classList.remove('connecting-from'));
            const el = document.getElementById(`node-${editingNode}`);
            if (el) el.classList.add('connecting-from');
        } else {
            this.appState.connectingFromId = editingPhoto;
            this.appState.connectingFromType = 'photo';
            // 高亮起始照片
            const el = document.querySelector(`.photo-item[data-id="${editingPhoto}"]`);
            if (el) el.classList.add('connecting-from');
        }

        this.showHintOverlay('点击另一个节点或照片建立连接，点击空白处取消');
        this.elements.canvasWrapper.style.cursor = 'crosshair';

        // 立即画一条初始线（从起点到当前位置），不等鼠标移动
        if (this._lastMouseX !== undefined) {
            const rect = this.getWrapperRect();
            const canvasX = (this._lastMouseX - rect.left - rect.width / 2 - this.canvasState.offset.x) / this.canvasState.scale;
            const canvasY = (this._lastMouseY - rect.top - rect.height / 2 - this.canvasState.offset.y) / this.canvasState.scale;
            this.drawTempConnectionLine(canvasX, canvasY);
        }
    },


    // 取消连接
    cancelConnection() {
        this.appState.connectingFromId = null;
        this.appState.connectingFromType = null;
        document.querySelectorAll('.node').forEach(el => el.classList.remove('connecting-from'));
        document.querySelectorAll('.photo-item.connecting-from').forEach(el => el.classList.remove('connecting-from'));
        this.clearTempConnectionLine();
        this.elements.canvasWrapper.style.cursor = '';
    },


    // 绘制临时连接线（从起点到鼠标位置）
    drawTempConnectionLine(mouseX, mouseY) {
        const svg = this.elements.tempConnectionSvg;
        if (!svg) return;
        svg.innerHTML = '';
        if (!this.appState.connectingFromId) return;

        // temp-connection-svg is a sibling of canvas-wrapper at the main-workspace level,
        // so its coordinate space matches canvas-wrapper (screen pixels).
        // We apply the same transform as infinite-canvas (translate + scale from top-left origin).
        const { scale, offset } = this.canvasState;
        svg.style.transform = `translate(${offset.x}px, ${offset.y}px) scale(${scale})`;
        svg.style.transformOrigin = '0 0';

        const wall = this.getCurrentWall();
        let fromX, fromY;

        if (this.appState.connectingFromType === 'node') {
            const node = wall.nodes.find(n => n.id === this.appState.connectingFromId);
            if (!node) return;
            const nW = node.size?.width || 80, nH = node.size?.height || 80;
            fromX = node.position.x + nW / 2;
            fromY = node.position.y + nH / 2;
        } else if (this.appState.connectingFromType === 'photo') {
            const photo = wall.photos.find(p => p.id === this.appState.connectingFromId);
            if (!photo) return;
            const pW = photo.size?.width || 200, pH = photo.size?.height || 150;
            fromX = photo.position.x + pW / 2;
            fromY = photo.position.y + pH / 2;
        }

        // mouseX/mouseY are in canvas-space (origin at wrapper center).
        // Convert them to logic-space (origin at infinite-canvas top-left) to match fromX/fromY.
        // The center offset must be divided by scale because canvas-space already accounts for scaling.
        const rect = this.getWrapperRect();
        const logicMouseX = mouseX + rect.width / (2 * scale);
        const logicMouseY = mouseY + rect.height / (2 * scale);

        const a = {x:fromX,y:fromY}, b = {x:logicMouseX,y:logicMouseY};
        const {pathD} = paths(a,b,control(a,b,this.getCurrentPage().lineDefaults || {}));

        // 虚线毛线风格
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        line.setAttribute('d', pathD);
        line.setAttribute('stroke', wall.defaultConnectionColor || '#C62828');
        line.setAttribute('stroke-width', '4');
        line.setAttribute('stroke-dasharray', '10 4');
        line.setAttribute('fill', 'none');
        line.style.opacity = '0.7';
        svg.appendChild(line);
    },

    // 清除临时连接线
    clearTempConnectionLine() {
        const svg = this.elements.tempConnectionSvg;
        if (svg) svg.innerHTML = '';
    },

});
