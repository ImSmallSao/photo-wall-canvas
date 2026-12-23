import { scheduleViewport } from './viewport.js';
import { app } from './state.js';

Object.assign(app, {
    // ===== 画布操作 =====

    // 地图背景相关

    // 切换地图模式


    // 只初始化一次 Leaflet 地图


    // 同步地图 - 让 Leaflet 自己处理缩放和平移


    // 缩放时同步


    // 平移时同步


    // 缓存 wrapper rect（避免每帧 getBoundingClientRect）
    _wrapperRectCache: null,
    _wrapperRectValid: false,

    // 获取缓存的 wrapper rect（仅在需要时更新）
    getWrapperRect() {
        if (!this._wrapperRectValid) {
            this._wrapperRectCache = this.elements.canvasWrapper.getBoundingClientRect();
            this._wrapperRectValid = true;
        }
        return this._wrapperRectCache;
    },

    // 使 rect 缓存失效（窗口 resize 时调用）
    invalidateWrapperRect() {
        this._wrapperRectValid = false;
    },

    // 计算可见视口范围（画布坐标）
    getVisibleBounds() {
        const wrapperRect = this.getWrapperRect();
        const { scale, offset } = this.canvasState;

        // 视口左上角在画布上的坐标
        const left = -offset.x / scale;
        const top = -offset.y / scale;

        // 视口右下角在画布上的坐标
        const right = left + wrapperRect.width / scale;
        const bottom = top + wrapperRect.height / scale;

        return { left, top, right, bottom, scale };
    },

    // 检查元素是否在可见视口内
    isInViewport(bounds) {
        const viewport = this.getVisibleBounds();
        const padding = 100; // 额外padding，避免刚好在边界外的元素被裁剪

        return !(
            bounds.right < viewport.left - padding ||
            bounds.left > viewport.right + padding ||
            bounds.bottom < viewport.top - padding ||
            bounds.top > viewport.bottom + padding
        );
    },

    // 更新画布变换
    updateCanvas(skipInfo = false) {
        scheduleViewport();
        const canvas = this.elements.infiniteCanvas;
        const { scale, offset } = this.canvasState;

        canvas.style.setProperty('--handle-zoom', 1 / scale);
        canvas.style.transform = `
            translate(${offset.x}px, ${offset.y}px)
            scale(${scale})
        `;

        // 同步所有 snap 容器到当前画布状态 (zoom/pan 后 targetSnap 跟随移动)
        this._syncAllSnapsToCanvas?.();

        // 拖拽时跳过 getBoundingClientRect() 调用，避免每帧重排导致延迟
        if (!skipInfo) {
            this.updateCanvasInfo();
        }
    },

    // 获取当前墙的画布边界
    getCanvasBounds() {
        const wall = this.getCurrentWall();
        return wall?.canvasBounds || { width: 3000, height: 2000 };
    },

    // 钳制元素位置到画布边界内
    _clampElementPosition(el, bounds) {
        const w = el.size?.width || 200;
        const h = el.size?.height || 150;
        const maxX = bounds.width - w;
        const maxY = bounds.height - h;
        el.position.x = Math.max(0, Math.min(maxX, el.position.x));
        el.position.y = Math.max(0, Math.min(maxY, el.position.y));
    },

    // 钳制平移偏移，画布外部区域按公式 bounds.尺寸/scale/10 计算
    _clampOffset() {
        const bounds = this.getCanvasBounds();
        const scale = this.canvasState.scale;
        const wrapperW = this.elements.canvasWrapper.clientWidth;
        const wrapperH = this.elements.canvasWrapper.clientHeight;

        const canvasScreenW = bounds.width * scale;
        const canvasScreenH = bounds.height * scale;

        // 画布外部可显示区域（屏幕像素）= 原始尺寸 / 缩放比例 / 10
        // 封顶到画布屏幕尺寸的一半，避免 scale 很小时画布被完全拖出视口
        const outW = Math.min(bounds.width / scale / 10, canvasScreenW / 2);
        const outH = Math.min(bounds.height / scale / 10, canvasScreenH / 2);

        // 扩展画布 = 画布 + 两边外部区域
        const extW = canvasScreenW + 2 * outW;
        const extH = canvasScreenH + 2 * outH;

        let minX, maxX, minY, maxY;

        if (extW > wrapperW) {
            // 扩展画布大于视口：视口限制在扩展画布内
            minX = wrapperW - canvasScreenW - outW;
            maxX = outW;
        } else {
            // 扩展画布小于视口：画布不能完全离开视口
            minX = -canvasScreenW;
            maxX = wrapperW;
        }

        if (extH > wrapperH) {
            minY = wrapperH - canvasScreenH - outH;
            maxY = outH;
        } else {
            // 扩展画布小于视口：画布不能完全离开视口
            minY = -canvasScreenH;
            maxY = wrapperH;
        }

        this.canvasState.offset.x = Math.max(minX, Math.min(maxX, this.canvasState.offset.x));
        this.canvasState.offset.y = Math.max(minY, Math.min(maxY, this.canvasState.offset.y));
    },

    // 缩放画布
    zoom(delta, centerX = null, centerY = null) {
        const oldScale = this.canvasState.scale;
        let newScale = oldScale * delta;

        // 限制缩放范围：最小缩放为画布完整放入视口，最大 5x
        const bounds = this.getCanvasBounds();
        const wrapperRect = this.getWrapperRect();
        const minScale = Math.min(
            wrapperRect.width / bounds.width,
            wrapperRect.height / bounds.height
        );
        const maxScale = this.canvasState.maxScale ?? 5.0;
        newScale = Math.max(minScale, Math.min(maxScale, newScale));

        if (newScale === oldScale) return;

        // 未传入有效坐标时，默认以视口中心为缩放中心
        const originX = typeof centerX === 'number' ? centerX : wrapperRect.left + wrapperRect.width / 2;
        const originY = typeof centerY === 'number' ? centerY : wrapperRect.top + wrapperRect.height / 2;

        const mouseScreenX = originX - wrapperRect.left;
        const mouseScreenY = originY - wrapperRect.top;
        const canvasX = (mouseScreenX - this.canvasState.offset.x) / oldScale;
        const canvasY = (mouseScreenY - this.canvasState.offset.y) / oldScale;

        this.canvasState.offset.x = this.canvasState.offset.x - canvasX * (newScale - oldScale);
        this.canvasState.offset.y = this.canvasState.offset.y - canvasY * (newScale - oldScale);
        this.canvasState.scale = newScale;
        this._clampOffset();
        this.updateCanvas();
        this.updateUI();
    },

    // 平移画布
    pan(deltaX, deltaY) {
        this.canvasState.offset.x += deltaX;
        this.canvasState.offset.y += deltaY;
        this._clampOffset();
        this.updateCanvas();
    },

    // 重置视图
    resetView() {
        const bounds = this.getCanvasBounds();
        const wrapperRect = this.getWrapperRect();
        const scale = Math.min(
            (wrapperRect.width - 80) / bounds.width,
            (wrapperRect.height - 80) / bounds.height,
            1.0
        );
        this.canvasState.scale = Math.max(scale, 0.1);
        this.canvasState.offset = {
            x: (wrapperRect.width - bounds.width * this.canvasState.scale) / 2,
            y: (wrapperRect.height - bounds.height * this.canvasState.scale) / 2
        };
        this.updateCanvas();
        this.updateUI();
    },

    // 适应屏幕（以画布边界为参考）
    fitToScreen() {
        const bounds = this.getCanvasBounds();
        const wrapperRect = this.getWrapperRect();
        const padding = 40;

        const scale = Math.min(
            (wrapperRect.width - padding * 2) / bounds.width,
            (wrapperRect.height - padding * 2) / bounds.height,
            1.5
        );

        this.canvasState.scale = Math.max(scale, 0.1);
        this.canvasState.offset.x = (wrapperRect.width - bounds.width * this.canvasState.scale) / 2;
        this.canvasState.offset.y = (wrapperRect.height - bounds.height * this.canvasState.scale) / 2;
        this.updateCanvas();
        this.updateUI();
    },
});
