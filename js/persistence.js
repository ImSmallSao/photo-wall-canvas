import { applyAppearance } from './appearance.js';
import {previewImport} from './project-dialogs.js';
import {archiveLimit,readArchive} from './resources.js';
import { baseline, delta, rebase } from './wall-delta.js';
import { app } from './state.js';

Object.assign(app, {
    // ===== 数据持久化 =====

    // 序列化墙数据（清理 Proxy 产生的冗余字段）
    _serializeWalls() {
        return this.walls.map(wall => {
            const base = {
                id: wall.id,
                name: wall.name,
                parentWallId: wall.parentWallId,
                mainWallId: wall.mainWallId,
                isMainWall: wall.isMainWall,
                createdAt: wall.createdAt,
                currentPageId: (wall.pages?.some(p => p.id === wall.currentPageId) ? wall.currentPageId : wall.pages?.[0]?.id) || wall.currentPageId
            };
            if (wall.pages) {
                base.pages = wall.pages.map(p => ({
                    id: p.id,
                    name: p.name,
                    index: p.index,
                    photos: p.photos,
                    nodes: p.nodes,
                    connections: p.connections,
                    canvasState: p.canvasState,
                    canvasBounds: p.canvasBounds,
                    bgDecorations: p.bgDecorations,
                    bgTile: p.bgTile,
                    lineDefaults: p.lineDefaults,
                    defaultConnectionColor: p.defaultConnectionColor
                }));
            }
            return base;
        });
    },

    _draftKey() {
        return 'photoWallData:' + encodeURIComponent(this.currentUser?.username || 'local');
    },

    _saveStatus(label, action = null) {
        let button = document.getElementById('wall-save-status');
        if (!button) {
            button = document.createElement('button');
            button.id = 'wall-save-status';
            button.setAttribute('aria-live', 'polite');
            document.body.append(button);
        }
        button.textContent = label;
        button.disabled = !action;
        button.onclick = action;
    },

    _cacheDraft(data, dirty) {
        try {
            localStorage.setItem(this._draftKey(), JSON.stringify({ ...data, dirty, updatedAt: Date.now() }));
            return true;
        } catch {
            return false;
        }
    },

    _resolveConflict() {
        if (!confirm('服务器已有其他修改。下载当前草稿 JSON 并重新加载服务器版本？取消可继续保留当前编辑。')) return;
        this.exportJson();
        if (!confirm('请确认草稿已下载成功。继续将清除本地草稿并重新加载。')) return;
        localStorage.removeItem(this._draftKey());
        this._dirty = false;
        clearTimeout(this._saveDebounceTimer);
        location.reload();
    },

    async saveToServer() {
        this._saveInProgress = true;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        const revision = this._editRevision;
        let cached = false;
        try {
            const data = { walls: this._serializeWalls(), currentWallId: this.currentWallId,
                version: this._serverVersion };
            cached = this._cacheDraft(data, true);
            if (this._conflict) {
                this._saveStatus('版本冲突 · 导出并重新加载', () => this._resolveConflict());
                return;
            }
            this._saveStatus('正在保存…');
            const sent = baseline(data.walls);
            const patch = this._supportsPagePatch && delta(this._baseline, data.walls, sent);
            const request = () => fetch('api/wall-data.php', {
                method: patch ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(patch ? { ...data, partial: true, walls: patch } : data), signal: controller.signal
            });
            let response = await request();
            if (patch && [405, 501].includes(response.status)) {
                this._supportsPagePatch = false;
                this._savePending = true;
                return;
            }
            if (response.status === 409 && patch && await rebase(this, patch, revision, controller.signal)) {
                data.version = this._serverVersion;
                data.walls = this._serializeWalls();
                for (const [id, json] of baseline(data.walls)) sent.set(id, json);
                cached = this._cacheDraft(data, true);
                response = await request();
            }
            if (response.status === 409) {
                this._conflict = true;
                this._saveStatus('版本冲突 · 导出并重新加载', () => this._resolveConflict());
                return;
            }
            if (!response.ok) throw new Error('HTTP ' + response.status);
            const result = await response.json();
            if (!result.success || !Number.isInteger(result.version)) throw new Error('无效的保存响应');
            this._baseline = sent;
            this._wallVersions = result.wallVersions || {};
            this._serverVersion = result.version;
            this._retries = 0;
            if (revision === this._editRevision) {
                this._dirty = false;
                data.version = result.version;
                if (!this._cacheDraft(data, false)) {
                    try { localStorage.removeItem(this._draftKey()); } catch {}
                }
                this._saveStatus('✓ 已保存');
            }
        } catch (error) {
            console.warn('保存失败', error);
            this._saveStatus(cached ? '仅存本地 · 点击重试' : '未保存 · 点击重试', () => this._saveAll(true));
            this._retries = (this._retries || 0) + 1;
            if (this._retries <= 3) this._retryTimer = setTimeout(() => this._saveAll(true), 2000 * 2 ** this._retries);
        } finally {
            clearTimeout(timeout);
            this._saveInProgress = false;
            if (this._savePending) {
                this._savePending = false;
                this._saveAll(true);
            }
        }
    },

    // 导出为 JSON 文件
    exportJson(draft) {
        const data = draft || {
            walls: this._serializeWalls(),
            currentWallId: this.currentWallId,
            exportedAt: new Date().toISOString()
        };
        const json = JSON.stringify(data, null, 2);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `photo-wall-${Date.now()}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        this.showNotification('已导出 JSON 文件', 'success');
    },

    // 从当前页快照导出 PNG 或 JPEG。
    async exportImage() {
        if (typeof html2canvas === 'undefined') {
            this.showNotification('导出图片功能不可用', 'error');
            return;
        }

        if (this._exporting) return;
        this._exporting = true;
        let exportContainer;
        this.showNotification('正在生成图片，请稍候...', 'info');

        try {
            const wall = this.getCurrentWall();
            if (!wall) return;
            const page = this.getCurrentPage();
            if (!page) return;

            // 计算旋转后的轴对齐包围盒（AABB）
            const getAABB = (x, y, w, h, rotationDeg = 0, scale = 1) => {
                const cx = x + w / 2;
                const cy = y + h / 2;
                const rw = w * scale;
                const rh = h * scale;
                const rad = Math.abs((rotationDeg || 0) * Math.PI / 180);
                const absCos = Math.abs(Math.cos(rad));
                const absSin = Math.abs(Math.sin(rad));
                const aabbW = rw * absCos + rh * absSin;
                const aabbH = rw * absSin + rh * absCos;
                return {
                    minX: cx - aabbW / 2,
                    minY: cy - aabbH / 2,
                    maxX: cx + aabbW / 2,
                    maxY: cy + aabbH / 2
                };
            };

            // 计算所有元素的包围盒
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

            wall.photos.forEach(p => {
                const w = p.size?.width || 200;
                const h = p.aspectRatio ? w / p.aspectRatio : (p.size?.height || 150);
                const frame = Math.max(0, p.frameSize || 0);
                const b = getAABB(p.position.x - frame, p.position.y - frame,
                    w + frame * 2, h + frame * 2, p.rotation, p.scale);
                minX = Math.min(minX, b.minX);
                minY = Math.min(minY, b.minY);
                maxX = Math.max(maxX, b.maxX);
                maxY = Math.max(maxY, b.maxY);
            });

            wall.nodes.forEach(n => {
                const w = n.size?.width || 150;
                const h = n.size?.height || 80;
                const edge = n.appearance?.width || 0;
                const b = getAABB(n.position.x-edge, n.position.y-edge, w+2*edge, h+2*edge, n.rotation, 1);
                minX = Math.min(minX, b.minX);
                minY = Math.min(minY, b.minY);
                maxX = Math.max(maxX, b.maxX);
                maxY = Math.max(maxY, b.maxY);
            });

            const bgDecoAbsMap = this._computeBgDecoAbsTransforms(wall.bgDecorations || []);
            (wall.bgDecorations || []).forEach(d => {
                const w = d.size?.width || 200;
                const h = d.size?.height || 150;
                const abs = bgDecoAbsMap.get(d.id);
                const x = abs ? abs.x : (d.position?.x || 0);
                const y = abs ? abs.y : (d.position?.y || 0);
                const rotation = abs ? abs.rotation : (d.rotation || 0);
                const b = getAABB(x, y, w, h, rotation, 1);
                minX = Math.min(minX, b.minX);
                minY = Math.min(minY, b.minY);
                maxX = Math.max(maxX, b.maxX);
                maxY = Math.max(maxY, b.maxY);
            });

            const svg = this.elements.connectionsContainer?.querySelector('svg');
            if (svg && wall.connections.length) {
                const box = svg.getBBox();
                minX = Math.min(minX, box.x);
                minY = Math.min(minY, box.y);
                maxX = Math.max(maxX, box.x + box.width);
                maxY = Math.max(maxY, box.y + box.height);
            }
            const bounds = this.getCanvasBounds();
            minX = Math.min(minX, 0);
            minY = Math.min(minY, 0);
            maxX = Math.max(maxX, bounds.width);
            maxY = Math.max(maxY, bounds.height);

            const padding = 60;
            minX -= padding;
            minY -= padding;
            maxX += padding;
            maxY += padding;

            const bboxWidth = maxX - minX;
            const bboxHeight = maxY - minY;

            // 使用 .canvas-bounds 的真实背景色
            const boundsEl = document.getElementById('canvas-bounds');
            let canvasBg = '#060910';
            if (boundsEl) {
                canvasBg = getComputedStyle(boundsEl).backgroundColor || canvasBg;
            } else {
                const rootStyle = getComputedStyle(document.documentElement);
                canvasBg = rootStyle.getPropertyValue('--bg-canvas').trim()
                    || rootStyle.getPropertyValue('--bg-primary').trim()
                    || canvasBg;
            }

            // 临时清除选中/编辑状态，避免导出快照里出现边框、手柄
            const savedAppState = {
                selectedPhotoId: this.appState.selectedPhotoId,
                selectedNodeId: this.appState.selectedNodeId,
                selectedConnectionId: this.appState.selectedConnectionId,
                editingPhotoId: this.appState.editingPhotoId,
                editingNodeId: this.appState.editingNodeId,
                decorationEditMode: this.appState.decorationEditMode,
                decorationEditTarget: this.appState.decorationEditTarget,
                editingDecoId: this.appState.editingDecoId,
                editingPhotoIdForDeco: this.appState.editingPhotoIdForDeco,
                editingNodeIdForDeco: this.appState.editingNodeIdForDeco,
                searchQuery: this.appState.searchQuery,
            };
            this.appState.selectedPhotoId = null;
            this.appState.selectedNodeId = null;
            this.appState.selectedConnectionId = null;
            this.appState.editingPhotoId = null;
            this.appState.editingNodeId = null;
            this.appState.decorationEditMode = false;
            this.appState.decorationEditTarget = null;
            this.appState.editingDecoId = null;
            this.appState.editingPhotoIdForDeco = null;
            this.appState.editingNodeIdForDeco = null;
            this.appState.searchQuery = '';
            const wasDecoEditMode = document.body.classList.contains('deco-edit-mode');
            const wasEditMode = document.body.classList.contains('edit-mode');
            document.body.classList.remove('deco-edit-mode', 'edit-mode');

            // 生成当前页的完整快照（包含背景、平铺、背景装饰、照片、节点、连线）
            let snapshotWrapper;
            try {
                snapshotWrapper = this._renderPageToSnapshot(page);
            } finally {
                // 立即恢复应用状态，避免影响真实画布交互
                Object.assign(this.appState, savedAppState);
                if (wasDecoEditMode) document.body.classList.add('deco-edit-mode');
                if (wasEditMode) document.body.classList.add('edit-mode');
            }

            // 移除快照 wrapper 自身的 scale transform，改为平移到导出包围盒左上角
            snapshotWrapper.querySelectorAll('.rotate-handle, .deco-rotate-handle, .resize-hotzone, .resize-handle, .deco-hotzone').forEach(el => el.remove());
            snapshotWrapper.style.transform = '';
            snapshotWrapper.style.transformOrigin = '';
            snapshotWrapper.style.position = 'absolute';
            snapshotWrapper.style.left = `${-minX}px`;
            snapshotWrapper.style.top = `${-minY}px`;
            snapshotWrapper.style.width = `${bounds.width}px`;
            snapshotWrapper.style.height = `${bounds.height}px`;

            // 对快照内的照片展平 wrapper scale：改为直接调整 wrapper 尺寸/位置，
            // 避免 html2canvas 解析嵌套 transform 出错，同时不带动照片装饰
            const photoIndex = new Map(wall.photos.map(p => [String(p.id), p]));
            snapshotWrapper.querySelectorAll('.photo-item').forEach(el => {
                const photoId = el.dataset.id;
                const photo = photoIndex.get(photoId);
                if (!photo) return;
                const scale = photo.scale || 1;
                const w = photo.size?.width || 200;
                const h = photo.aspectRatio ? w / photo.aspectRatio : (photo.size?.height || 150);
                const scaledW = w * scale;
                const scaledH = h * scale;

                const wrapper = el.querySelector('.photo-wrapper');
                if (wrapper) {
                    const image = wrapper.querySelector('img');
                    if (image && photo.url) image.src = photo.url;
                    wrapper.style.transform = '';
                    wrapper.style.position = 'absolute';
                    wrapper.style.left = `${(w - scaledW) / 2}px`;
                    wrapper.style.top = `${(h - scaledH) / 2}px`;
                    wrapper.style.width = `${scaledW}px`;
                    wrapper.style.height = `${scaledH}px`;
                    applyAppearance(photo, wrapper, scale);
                }
            });

            // 对快照内的节点把 CSS 变量 --node-rotation 转换为内联 transform
            // html2canvas 在某些情况下读取不到 CSS 变量，导致节点看起来没有旋转/位置偏移
            snapshotWrapper.querySelectorAll('.node').forEach(el => {
                const nodeId = el.dataset.nodeId;
                const node = wall.nodes.find(n => n.id === nodeId);
                if (!node) return;
                el.style.transform = `rotate(${node.rotation || 0}deg)`;
            });

            // 拆分装饰的 transform：wrap 只保留 rotate，把 scaleX/scaleY（翻转）放到内部 img 上。
            // html2canvas 对 "rotate(...) scaleX(...) scaleY(...)" 的组合解析容易比例异常，
            // 拆成两层后渲染更稳定。
            snapshotWrapper.querySelectorAll('.bg-decoration, .photo-decoration, .node-decoration').forEach(el => {
                const transform = el.style.transform;
                if (!transform) return;
                const rotateMatch = transform.match(/rotate\(([^)]+)\)/);
                const scaleXMatch = transform.match(/scaleX\(([^)]+)\)/);
                const scaleYMatch = transform.match(/scaleY\(([^)]+)\)/);

                const rotate = rotateMatch ? rotateMatch[0] : '';
                const scaleX = scaleXMatch ? scaleXMatch[1] : null;
                const scaleY = scaleYMatch ? scaleYMatch[1] : null;

                el.style.transform = rotate;
                const img = el.querySelector('img');
                if (img && (scaleX || scaleY)) {
                    img.style.transform = `scaleX(${scaleX || 1}) scaleY(${scaleY || 1})`;
                    img.style.transformOrigin = 'center center';
                }
            });

            // 创建导出容器
            exportContainer = document.createElement('div');
            exportContainer.style.position = 'absolute';
            exportContainer.style.left = '-99999px';
            exportContainer.style.top = '0';
            exportContainer.style.width = `${bboxWidth}px`;
            exportContainer.style.height = `${bboxHeight}px`;
            exportContainer.style.backgroundColor = canvasBg;
            exportContainer.style.overflow = 'visible';
            document.body.appendChild(exportContainer);
            exportContainer.appendChild(snapshotWrapper);

            // html2canvas 将图片拉伸到元素尺寸，显式复现 object-fit: contain。
            // 使用未旋转的容器尺寸，保留外层旋转与内层镜像。
            const decorations = snapshotWrapper.querySelectorAll(
                '.bg-decoration > img, .photo-decoration > img, .node-decoration > img'
            );
            await Promise.all(Array.from(decorations, async img => {
                img.loading = 'eager';
                if (!img.complete) {
                    let timer;
                    try {
                        await Promise.race([
                            img.decode().catch(() => {}),
                            new Promise(resolve => { timer = setTimeout(resolve, 15000); })
                        ]);
                    } finally {
                        clearTimeout(timer);
                    }
                }
                if (!img.naturalWidth || !img.naturalHeight) return;
                const box = img.parentElement.style;
                const width = parseFloat(box.width);
                const height = parseFloat(box.height);
                if (!(width > 0 && height > 0)) return;
                const fit = Math.min(width / img.naturalWidth, height / img.naturalHeight);
                const w = img.naturalWidth * fit;
                const h = img.naturalHeight * fit;
                Object.assign(img.style, {
                    position: 'absolute', width: w + 'px', height: h + 'px',
                    left: (width - w) / 2 + 'px', top: (height - h) / 2 + 'px'
                });
            }));

            // html2canvas 对 SVG 连线的渲染经常失效，先把连线 SVG 转为 img
            const svgEl = snapshotWrapper.querySelector('.connections-container svg');
            if (svgEl) {
                // 移除入场动画类，避免初始状态不可见
                svgEl.querySelectorAll('.conn-animate-in').forEach(el => el.classList.remove('conn-animate-in'));

                // 让 SVG 覆盖整个导出包围盒，避免 path 被裁剪
                svgEl.setAttribute('width', `${bboxWidth}px`);
                svgEl.setAttribute('height', `${bboxHeight}px`);
                svgEl.setAttribute('viewBox', `${minX} ${minY} ${bboxWidth} ${bboxHeight}`);
                svgEl.style.width = `${bboxWidth}px`;
                svgEl.style.height = `${bboxHeight}px`;
                svgEl.style.left = '0px';
                svgEl.style.top = '0px';
                svgEl.style.overflow = 'visible';

                const serializer = new XMLSerializer();
                const svgStr = serializer.serializeToString(svgEl);
                const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
                const url = URL.createObjectURL(svgBlob);

                try {
                    const img = await new Promise((resolve, reject) => {
                        const img = new Image();
                        img.onload = () => resolve(img);
                        img.onerror = reject;
                        img.src = url;
                        img.crossOrigin = 'anonymous';
                    });
                    img.style.position = 'absolute';
                    img.style.left = `${minX}px`;
                    img.style.top = `${minY}px`;
                    img.style.width = `${bboxWidth}px`;
                    img.style.height = `${bboxHeight}px`;
                    img.style.pointerEvents = 'none';
                    svgEl.parentNode.replaceChild(img, svgEl);
                } catch (svgErr) {
                    console.warn('连线 SVG 转 img 失败，将尝试直接渲染:', svgErr);
                } finally {
                    setTimeout(() => URL.revokeObjectURL(url), 30000);
                }
            }

            const limit = Number(document.getElementById('export-limit')?.value) || 4000;
            const format = document.getElementById('export-format')?.value || 'png';
            const finalScale = Math.min(2, limit / Math.max(bboxWidth, bboxHeight),
                Math.sqrt(16000000 / (bboxWidth * bboxHeight)));
            snapshotWrapper.querySelectorAll('img').forEach(img => { img.loading = 'eager'; });

            const rawCanvas = await html2canvas(exportContainer, {
                backgroundColor: canvasBg,
                scale: finalScale,
                useCORS: true,
                allowTaint: false,
                logging: false,
                scrollX: 0,
                scrollY: 0,
                foreignObjectRendering: false,
                imageTimeout: 15000
            });

            const blob = await new Promise(resolve => rawCanvas.toBlob(resolve, 'image/' + format, 0.94));
            if (!blob) throw new Error('图片编码失败');
            const link = document.createElement('a');
            link.download = `photo-wall-${Date.now()}.${format}`;
            link.href = URL.createObjectURL(blob);
            setTimeout(() => URL.revokeObjectURL(link.href), 30000);
            link.click();
            this.showNotification('图片已导出', 'success');
        } catch (err) {
            console.error('导出图片失败:', err);
            this.showNotification('导出图片失败', 'error');
        } finally {
            exportContainer?.remove();
            this._exporting = false;
        }
    },

    // 导入 JSON 文件（创建新墙，保留现有墙）
    importJson() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,.zip';
        input.onchange = (e) => {
            const file = e.target.files[0];
            if (!file) return;
            const zip = /\.zip$/i.test(file.name);
            if (zip && file.size > archiveLimit) return this.showNotification('迁移包过大', 'error');
            const reader = new FileReader();
            reader.onload = async (ev) => {
                const original = this.walls;
                const previous = this.currentWallId;
                let merged = false;
                try {
                    const archive = zip ? await readArchive(ev.target.result) : null;
                    const data = archive?.data ?? JSON.parse(ev.target.result);
                    if (!data.walls || !Array.isArray(data.walls)) {
                        this.showNotification('JSON 格式无效：缺少 walls 数组', 'error');
                        return;
                    }

                    const ids = new Set();
                    const pages = new Set();
                    const check = (item, set) => {
                        if (!item || !(typeof item.id === 'string' && item.id || Number.isSafeInteger(item.id))
                            || set.has(String(item.id))) throw new Error('缺失或重复的 ID');
                        set.add(String(item.id));
                    };
                    if (!data.walls.length) throw new Error('文件中没有照片墙');
                    for (const wall of data.walls) {
                        check(wall, ids);
                        if (wall.pages && (!Array.isArray(wall.pages) || !wall.pages.length)) throw new Error('页面列表无效');
                        for (const page of wall.pages || [wall]) {
                            if (wall.pages) check(page, pages);
                            for (const field of ['photos', 'nodes', 'connections', 'bgDecorations']) {
                                if (page[field] != null && !Array.isArray(page[field])) throw new Error(field + ' 格式错误');
                            }
                        }
                    }
                    const byId = new Map(data.walls.map(w => [w.id, w]));
                    for (const wall of data.walls) {
                        const ancestors = new Set();
                        for (let w = wall; w; w = byId.get(w.parentWallId)) {
                            if (ancestors.has(w)) throw new Error('照片墙层级存在循环');
                            ancestors.add(w);
                        }
                        delete wall._pageProxyBound;
                        for (const page of wall.pages || [wall]) {
                            delete page._history;
                            for (const field of ['photos', 'nodes', 'connections', 'bgDecorations']) {
                                page[field] ??= [];
                                const seen = new Set();
                                for (const obj of page[field]) {
                                    check(obj, seen);
                                    if (field !== 'connections' && field !== 'bgDecorations' &&
                                        (!Number.isFinite(obj.position?.x) || !Number.isFinite(obj.position?.y))) {
                                        throw new Error('照片或节点坐标无效');
                                    }
                                }
                            }
                        }
                    }
                    const mode = await previewImport(data,archive,file);
                    if (!mode) return;
                    if (this.walls !== original || this.currentWallId !== previous) throw Error('已切换照片墙，请重新导入');
                    const existingIds = new Set(this.walls.map(w => w.id));
                    const idMap = Object.create(null);
                    const pageMap = Object.create(null); // 旧ID -> 新ID
                    let importIdx = 0;

                    // 第一轮：为所有ID冲突的墙分配新ID
                    data.walls.forEach(w => {
                        if (existingIds.has(w.id) || idMap[w.id]) {
                            const newId = `imported-${Date.now()}-${importIdx++}-${w.id}`;
                            idMap[w.id] = newId;
                        } else {
                            idMap[w.id] = w.id;
                        }
                    });

                    // HIGH 9.3: 收集所有现有 page id，并为冲突的分配新 ID
                    const existingPageIds = new Set();
                    this.walls.forEach(w => {
                        if (w.pages) w.pages.forEach(p => existingPageIds.add(p.id));
                    });
                    data.walls.forEach(w => {
                        if (w.pages) {
                            w.pages.forEach(p => {
                                if (existingPageIds.has(p.id) || pageMap[p.id]) {
                                    const newPageId = `imported-page-${Date.now()}-${importIdx++}-${p.id}`;
                                    pageMap[p.id] = newPageId;
                                } else {
                                    pageMap[p.id] = p.id;
                                }
                            });
                        }
                    });

                    // 第二轮：更新墙内所有引用
                    data.walls.forEach(w => {
                        w.id = idMap[w.id];
                        if (w.parentWallId && idMap[w.parentWallId]) {
                            w.parentWallId = idMap[w.parentWallId];
                        } else if (w.parentWallId && !idMap[w.parentWallId]) {
                            w.parentWallId = null;  // HIGH 9.4: 引用完整性，parent 不存在则清空
                        }
                        if (w.mainWallId && idMap[w.mainWallId]) {
                            w.mainWallId = idMap[w.mainWallId];
                        } else if (w.mainWallId && !idMap[w.mainWallId]) {
                            w.mainWallId = w.id;  // fallback 到自己
                        }
                        // HIGH 9.2: remap currentPageId
                        if (w.currentPageId && pageMap[w.currentPageId]) {
                            w.currentPageId = pageMap[w.currentPageId];
                        }
                        // remap page.id 本身
                        if (w.pages) {
                            w.pages.forEach(p => {
                                const newId = pageMap[p.id];
                                if (newId) p.id = newId;
                            });
                        }
                        (w.pages || [w]).flatMap(page => page.nodes || []).forEach(n => {
                            if (n.subWallId && idMap[n.subWallId]) {
                                n.subWallId = idMap[n.subWallId];
                            } else if (n.subWallId && !idMap[n.subWallId]) {
                                n.subWallId = null;  // 引用完整性
                            }
                        });
                    });

                    // 第三轮：主墙去重（不允许重名，自动加后缀）
                    const usedNames = new Set(this.walls.filter(w => !w.parentWallId).map(w => w.name));
                    data.walls.forEach(w => {
                        if (!w.parentWallId) {
                            const originalName = w.name;
                            let newName = originalName;
                            let suffix = 1;
                            while (usedNames.has(newName)) {
                                newName = `${originalName} (${suffix++})`;
                            }
                            w.name = newName;
                            usedNames.add(newName);
                        }
                    });

                    if (archive) {
                        this.showNotification('正在导入资源…', 'info');
                        await archive.upload();
                        if (this.walls !== original || this.currentWallId !== previous) throw Error('导入期间已切换照片墙，请重新导入');
                    }
                    if (mode === 'append') {
                        const wall = this.getCurrentWall();
                        const imported = data.walls[0].pages;
                        const start = wall.pages.length;
                        imported.forEach((p,i)=>{
                            p.index = start+i;
                            for (const node of p.nodes) node.subWallId = null;
                        });
                        wall.pages.push(...imported);
                        try {
                            this.migrateWallData();
                            this.renderPageNav();
                        } catch (error) {
                            wall.pages.splice(start);
                            throw error;
                        }
                        this._saveAll(true);
                        this.showNotification('已向当前墙追加 '+imported.length+' 页','info');
                        return;
                    }
                    // 合并到现有数据
                    this.walls = original.concat(data.walls);
                    merged = true;

                    // 迁移旧数据（添加 canvasBounds 等）
                    this.migrateWallData();

                    // 迁移旧格式墙到多页格式
                    this.walls.forEach(wall => {
                        if (!wall.pages) this._migrateWallToPages(wall);
                        this._ensurePageProxy(wall);
                        // 清理所有墙的快照缓存
                        this._invalidateAllPageSnapshots?.(wall);
                    });

                    const target = idMap[data.currentWallId] ?? data.walls[0].id;
                    if (!await this.switchWall(target)) throw new Error('目标照片墙不存在');
                    this._pushHistory('导入数据');
                    merged = false;
                    this._saveAll(true);
                    this.showNotification(`已添加 ${data.walls.length} 个墙，请查看保存状态`, 'info');
                } catch (err) {
                    if (merged) {
                        this.walls = original;
                        await this.switchWall(previous);
                    }
                    this.showNotification('导入失败：' + err.message, 'error');
                }
            };
            if (zip) reader.readAsArrayBuffer(file);
            else reader.readAsText(file);
        };
        input.click();
    },

});
