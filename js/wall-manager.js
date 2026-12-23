import { app } from './state.js';
import { escapeHtml } from './utils.js';

Object.assign(app, {
    // ===== 墙管理函数 =====

    // 获取当前活动墙
    getCurrentWall() {
        const wall = this.walls.find(w => w.id === this.currentWallId);
        if (!wall) {
            console.error('当前墙不存在,使用默认墙');
            return this.walls[0] || this.createDefaultWall();
        }
        this._ensurePageProxy(wall);
        return wall;
    },

    // 获取当前页
    getCurrentPage() {
        const wall = this.getCurrentWall();
        if (!wall) return null;
        if (!wall.pages || wall.pages.length === 0) {
            this._migrateWallToPages(wall);
        }
        let page = wall.pages.find(p => p.id === wall.currentPageId);
        if (!page) {
            page = wall.pages[0];
            wall.currentPageId = page.id;
        }
        return page;
    },

    // 将旧格式墙迁移为多页格式
    _migrateWallToPages(wall) {
        if (wall.pages && wall.pages.length > 0) return;
        const pageId = `${wall.id}-page-0`;
        // HIGH 1.3: 先克隆数据，再创建 pages，最后删除旧字段（避免半迁移）
        const oldPhotos = wall.photos || [];
        const oldNodes = wall.nodes || [];
        const oldConnections = wall.connections || [];
        const oldCanvasState = wall.canvasState || { scale: 1, offset: { x: 0, y: 0 }, center: { x: 0, y: 0 } };
        const oldCanvasBounds = wall.canvasBounds || { width: 3000, height: 2000 };
        const oldBgDecorations = wall.bgDecorations || [];
        const oldBgTile = wall.bgTile || { enabled: false, src: null, tileSize: 200, opacity: 1 };
        const oldDefaultConnectionColor = wall.defaultConnectionColor || '#C62828';

        wall.pages = [{
            id: pageId,
            name: '第 1 页',
            index: 0,
            photos: oldPhotos,
            nodes: oldNodes,
            connections: oldConnections,
            canvasState: oldCanvasState,
            canvasBounds: oldCanvasBounds,
            bgDecorations: oldBgDecorations,
            bgTile: oldBgTile,
            defaultConnectionColor: oldDefaultConnectionColor
        }];
        wall.currentPageId = pageId;
        // 清理旧格式顶层字段，避免数据冗余和 Proxy 混淆
        delete wall.photos;
        delete wall.nodes;
        delete wall.connections;
        delete wall.canvasState;
        delete wall.canvasBounds;
        delete wall.bgDecorations;
        delete wall.bgTile;
        delete wall.defaultConnectionColor;
    },

    // 确保墙的 page 代理已激活（让 wall.photos 自动指向当前页）
    _ensurePageProxy(wall) {
        if (wall._pageProxyBound) return;
        if (!wall.pages) this._migrateWallToPages(wall);

        const pageKeys = ['photos','nodes','connections','canvasState','canvasBounds','bgDecorations','bgTile','defaultConnectionColor'];
        pageKeys.forEach(key => {
            Object.defineProperty(wall, key, {
                get: () => {
                    const page = wall.pages.find(p => p.id === wall.currentPageId) || wall.pages[0];
                    return page[key];
                },
                set: (val) => {
                    const page = wall.pages.find(p => p.id === wall.currentPageId) || wall.pages[0];
                    page[key] = val;
                },
                configurable: true,
                enumerable: true
            });
        });
        wall._pageProxyBound = true;
    },

    // 克隆 infiniteCanvas 为无交互快照（通过 innerHTML 剥离所有事件监听器）
    _cloneInfiniteCanvasForSnapshot() {
        const { scale } = this.canvasState;
        const bounds = this.getCanvasBounds();

        const original = this.elements.infiniteCanvas;
        const wrapper = document.createElement('div');
        wrapper.style.position = 'absolute';
        wrapper.style.top = '0';
        wrapper.style.left = '0';
        wrapper.style.width = `${bounds.width}px`;
        wrapper.style.height = `${bounds.height}px`;
        wrapper.style.transform = `scale(${scale})`;
        wrapper.style.transformOrigin = '0 0';
        wrapper.style.pointerEvents = 'none';
        wrapper.style.willChange = 'transform';

        // innerHTML 自动剥离 addEventListener 与内联事件处理器，仅保留结构+内联样式
        wrapper.innerHTML = original.innerHTML;

        // 移除所有 id，避免与页面 DOM 重复
        wrapper.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));

        return wrapper;
    },

    // 将指定页数据渲染为无交互 DOM 快照（不修改当前页状态）
    _renderPageToSnapshot(page) {
        const wall = this.getCurrentWall();

        // CRITICAL 3.1: 使用真正的 LRU 缓存（基于 lastAccess 时间戳）
        if (!wall._pageSnapshots) wall._pageSnapshots = new Map();
        if (!wall._pageSnapshotsAccess) wall._pageSnapshotsAccess = new Map();
        const cached = wall._pageSnapshots.get(page.id);
        if (cached) {
            wall._pageSnapshotsAccess.set(page.id, Date.now());
            return cached.cloneNode(true);
        }

        const savedPageId = wall.currentPageId;
        const savedNodes = [];
        let savedConnRefs = null;
        let origElements = null;
        let snapshotContainer = null;
        let hiddenPhotoIds = [];
        let hiddenNodeIds = [];
        let savedSearchQuery = '';

        try {
            // 标记正在生成快照，防止 renderBgDecorations / renderPhotos 等
            // 通过 _invalidatePageSnapshot -> _refreshTargetSnap 递归触发新的快照渲染
            this._renderingSnapshot = true;

            // 临时移除 visible DOM 中可能冲突的 ID 元素，
            // 避免 renderCanvasBounds / renderBgDecorations / clearCanvas 找到并修改它们
            const conflictingIds = ['canvas-bounds', 'canvas-tile-layer', 'canvas-size-label', 'bg-decorations-container'];
            conflictingIds.forEach(id => {
                const el = document.getElementById(id);
                if (el && el.parentNode) {
                    savedNodes.push({ el, parent: el.parentNode, next: el.nextSibling });
                    el.parentNode.removeChild(el);
                }
            });

            // 保存并清空 _connRefs，避免预渲染污染当前连线缓存
            savedConnRefs = this._connRefs;
            this._connRefs = {};

            // CRITICAL: 临时屏蔽真实 DOM 中 photo/node 元素的 ID，
            // 避免 renderPhotos / renderNodes 通过 document.getElementById 找到真实 DOM 中的元素，
            // 导致 detached 容器中的快照缺少这些元素（显示黑色画布）
            const hiddenIdPrefix = '_snap_hide_';
            hiddenPhotoIds = [];
            hiddenNodeIds = [];
            document.querySelectorAll('.photos-container > [id^="photo-"]').forEach(el => {
                hiddenPhotoIds.push({ el, oldId: el.id });
                el.id = hiddenIdPrefix + el.id;
            });
            document.querySelectorAll('.nodes-container > [id^="node-"]').forEach(el => {
                hiddenNodeIds.push({ el, oldId: el.id });
                el.id = hiddenIdPrefix + el.id;
            });

            // 创建 detached 渲染容器，模拟 infiniteCanvas 结构
            snapshotContainer = document.createElement('div');
            snapshotContainer.className = 'infinite-canvas';
            snapshotContainer.style.position = 'absolute';
            snapshotContainer.style.top = '0';
            snapshotContainer.style.left = '0';
            snapshotContainer.style.width = '100%';
            snapshotContainer.style.height = '100%';
            snapshotContainer.style.transformOrigin = '0 0';

            const photosContainer = document.createElement('div');
            photosContainer.className = 'photos-container';
            const nodesContainer = document.createElement('div');
            nodesContainer.className = 'nodes-container';
            const connectionsContainer = document.createElement('div');
            connectionsContainer.className = 'connections-container';

            snapshotContainer.appendChild(photosContainer);
            snapshotContainer.appendChild(nodesContainer);
            snapshotContainer.appendChild(connectionsContainer);

            // 临时替换 elements 指向 detached 容器
            origElements = {
                infiniteCanvas: this.elements.infiniteCanvas,
                photosContainer: this.elements.photosContainer,
                nodesContainer: this.elements.nodesContainer,
                connectionsContainer: this.elements.connectionsContainer,
            };
            this.elements.infiniteCanvas = snapshotContainer;
            this.elements.photosContainer = photosContainer;
            this.elements.nodesContainer = nodesContainer;
            this.elements.connectionsContainer = connectionsContainer;

            // CRITICAL: 快照必须渲染完整内容，不受搜索查询影响
            savedSearchQuery = this.appState.searchQuery;
            this.appState.searchQuery = '';

            // 切换到目标页并渲染
            wall.currentPageId = page.id;
            this._ensurePageProxy(wall);

            this.clearCanvas();
            this.renderCanvasBounds();
            this.renderBgDecorations();
            this.renderPhotos();
            this.renderNodes();
            this.renderConnections();
        } finally {
            // 清除快照渲染标记
            this._renderingSnapshot = false;

            // 恢复页面状态
            this.appState.searchQuery = savedSearchQuery;
            wall.currentPageId = savedPageId;
            this._ensurePageProxy(wall);

            // 恢复 elements
            if (origElements) Object.assign(this.elements, origElements);

            // 恢复 _connRefs
            if (savedConnRefs !== null) this._connRefs = savedConnRefs;

            // 恢复被移除的 ID 元素到原来的位置
            // 注: doSwitch() 在中途会重新创建部分 ID 元素 (canvas-bounds / bg-decorations-container),
            // 此时 parent 或 next 可能已不在原 DOM 位置, 必须安全降级
            savedNodes.forEach(({ el, parent, next }) => {
                if (!parent) return;
                if (next && next.parentNode === parent) {
                    parent.insertBefore(el, next);
                } else {
                    parent.appendChild(el);
                }
            });

            // 恢复真实 DOM 中被临时屏蔽的 photo/node 元素 ID
            hiddenPhotoIds.forEach(({ el, oldId }) => { if (el) el.id = oldId; });
            hiddenNodeIds.forEach(({ el, oldId }) => { if (el) el.id = oldId; });
        }

        // 清除 detached 容器中的 img 事件处理器，避免后续异步触发污染当前状态
        snapshotContainer.querySelectorAll('img').forEach(img => {
            img.onload = null;
            img.onerror = null;
        });

        // 通过 cloneNode(true) 创建快照，保留真实 DOM 结构（子元素可继承 3D 上下文）
        const bounds = page.canvasBounds || { width: 3000, height: 2000 };
        const { scale } = this.canvasState;
        const wrapper = document.createElement('div');
        wrapper.style.position = 'absolute';
        wrapper.style.top = '0';
        wrapper.style.left = '0';
        wrapper.style.width = `${bounds.width}px`;
        wrapper.style.height = `${bounds.height}px`;
        wrapper.style.transform = `scale(${scale})`;
        wrapper.style.transformOrigin = '0 0';
        wrapper.style.pointerEvents = 'none';
        wrapper.style.willChange = 'transform';

        // 标记快照元素, 避免被事件委托误识别
        snapshotContainer.querySelectorAll('*').forEach(el => {
            el.setAttribute('data-snapshot', '1');
        });
        wrapper.appendChild(snapshotContainer.cloneNode(true));
        // 关键: 移除快照中所有 id, 避免与真实 DOM 中的 #canvas-bounds / #canvas-tile-layer 等 ID 冲突,
        // 否则真实画布的 renderCanvasBounds 会误找到快照里的元素, 导致重复创建/更新子元素
        wrapper.querySelectorAll('[id]').forEach(el => {
            el.removeAttribute('id');
        });

        // CRITICAL 3.1: 真正的 LRU 缓存，淘汰最久未访问的页
        wall._pageSnapshots.set(page.id, wrapper.cloneNode(true));
        wall._pageSnapshotsAccess.set(page.id, Date.now());
        if (wall._pageSnapshots.size > 4) {
            // 找到 lastAccess 最小的 key 淘汰
            let oldestKey = null;
            let oldestTime = Infinity;
            wall._pageSnapshotsAccess.forEach((time, key) => {
                if (time < oldestTime) {
                    oldestTime = time;
                    oldestKey = key;
                }
            });
            if (oldestKey) {
                wall._pageSnapshots.delete(oldestKey);
                wall._pageSnapshotsAccess.delete(oldestKey);
            }
        }

        return wrapper;
    },

    // 清除指定页的缓存（数据变更时调用）
    _invalidatePageSnapshot(wall, pageId) {
        if (wall?._pageSnapshots) {
            wall._pageSnapshots.delete(pageId);
            wall._pageSnapshotsAccess?.delete(pageId);
        }
        // 如果 targetSnap 永驻中且指向同一页, 重新生成保持同步
        // 在快照渲染期间禁止刷新，避免 _renderPageToSnapshot -> renderBgDecorations -> ... 递归栈溢出
        if (this._pageFlipAnimating === false && !this._renderingSnapshot) {
            const sheet = this.elements.pageFlipSheet;
            const targetSnapContainer = sheet?.querySelector('.page-flip-snap-target');
            if (targetSnapContainer && targetSnapContainer.firstChild &&
                wall && this.getCurrentPage()?.id === pageId) {
                this._refreshTargetSnap();
            }
        }
    },

    // 清除整墙的所有页缓存
    _invalidateAllPageSnapshots(wall) {
        if (wall?._pageSnapshots) {
            wall._pageSnapshots.clear();
            wall._pageSnapshotsAccess?.clear();
        }
    },

    // 空闲时预渲染相邻页面快照，提升连续翻页流畅度
    _prefetchAdjacentPageSnapshots() {
        const wall = this.getCurrentWall();
        if (!wall || !wall.pages || wall.pages.length <= 1) return;

        const currentIdx = wall.pages.findIndex(p => p.id === wall.currentPageId);
        const adjacentIndices = [currentIdx - 1, currentIdx + 1]
            .filter(i => i >= 0 && i < wall.pages.length);

        adjacentIndices.forEach(idx => {
            const page = wall.pages[idx];
            if (wall._pageSnapshots?.has(page.id)) return;

            const doPrefetch = () => {
                try {
                    this._renderPageToSnapshot(page);
                } catch (e) {
                    // 预渲染失败不影响主流程
                }
            };

            if (typeof requestIdleCallback !== 'undefined') {
                requestIdleCallback(doPrefetch, { timeout: 2000 });
            } else {
                setTimeout(doPrefetch, 50);
            }
        });
    },

    // 取消正在进行的翻页动画（CRITICAL 2.1：翻页中途切换墙时必须调用）
    _cancelPageFlip() {
        if (this._pageFlipTimers) {
            this._pageFlipTimers.forEach(t => clearTimeout(t));
        }
        this._pageFlipTimers = null;

        if (this._pageFlipAnimating) {
            const overlay = this.elements.pageFlipOverlay;
            const sheet = this.elements.pageFlipSheet;
            const infiniteCanvas = this.elements.infiniteCanvas;
            if (overlay) {
                overlay.classList.remove('active');
                overlay.style.left = '';
                overlay.style.top = '';
                overlay.style.width = '';
                overlay.style.height = '';
            }
            if (sheet) {
                sheet.style.opacity = '0';
                sheet.className = 'page-flip-sheet';
                // 清理 snap 挂载点
                sheet.querySelectorAll('.page-flip-snap').forEach(face => {
                    face.innerHTML = '';
                    face.style.transition = '';
                    face.style.opacity = '';
                });
            }
            if (infiniteCanvas) {
                infiniteCanvas.style.opacity = '';
                infiniteCanvas.style.visibility = '';
                infiniteCanvas.style.pointerEvents = '';
            }
            this._pageFlipAnimating = false;
            this.renderPageNav();
        }
    },

    // 切换到指定页
    switchPage(pageId, options = {}) {
        const wall = this.getCurrentWall();
        if (!wall) return false;
        const page = wall.pages.find(p => p.id === pageId);
        if (!page) return false;

        const animate = options.animate === true;
        const currentIdx = wall.pages.findIndex(p => p.id === wall.currentPageId);
        const targetIdx = wall.pages.findIndex(p => p.id === pageId);
        const direction = options.direction || (targetIdx > currentIdx ? 'next' : 'prev');

        // CRITICAL 2.3: 动画期间任何 switchPage 调用都应直接拦截
        if (this._pageFlipAnimating) {
            return false;
        }

        // 状态切换：仅切换数据/应用状态，不重渲染 DOM
        const switchState = () => {
            // 保存当前页的画布状态到 wall 级别（供 proxy 读取）
            const currentPage = this.getCurrentPage();
            if (currentPage) {
                currentPage.canvasState = { ...this.canvasState };
            }

            // MEDIUM 9.12: 翻页时清空搜索，避免翻页后 UI 不一致
            if (this.appState.searchQuery) {
                this.appState.searchQuery = '';
                if (this.elements.searchInput) this.elements.searchInput.value = '';
            }

            wall.currentPageId = pageId;

            // 恢复新页的画布状态，但保持当前缩放和视角位置（翻页不跳变）
            this.canvasState = {
                ...this.canvasState,
                ...page.canvasState,
                scale: this.canvasState.scale,
                offset: { ...this.canvasState.offset },
                center: this.canvasState.center ? { ...this.canvasState.center } : undefined
            };

            // 重置应用状态
            this.appState.selectedPhotoId = null;
            this.appState.editingPhotoId = null;
            this.appState.selectedNodeId = null;
            this.appState.connectingFromId = null;
            this.appState.connectingFromType = null;
            this.appState.selectedConnectionId = null;
            this._clearMultiSelect();

            // HIGH 6.1: 翻页时完全清理装饰上下文（包括指向旧元素的 ID）
            this.appState.decorationEditMode = false;
            this.appState.decorationEditTarget = null;
            this.appState.editingDecoId = null;
            this.appState.editingPhotoIdForDeco = null;
            this.appState.editingNodeIdForDeco = null;
            this.exitDecoEditMode();

            // HIGH 6.3, 6.4, 9.13: 关闭所有编辑面板（含装饰/背景装饰）
            this.closeEditor();
            this.closeNodeEditor();
            this.closeConnectionEditor();
            this.closeDecorationEditor?.();
            this.closeBgDecorationEditor?.();
            // 清理装饰迷你编辑框
            this._hideDecoMiniEditor?.();
        };

        // 完整切换：状态切换 + 重新渲染 DOM
        const doSwitch = () => {
            switchState();

            // 重新渲染
            this.clearCanvas();
            this.renderCanvasBounds();
            this.renderBgDecorations();
            this.renderPhotos();
            this.renderNodes();
            this.renderConnections();
            this.updateCanvas();
            this.updateUI();
            this.renderPageNav();

            // 如果当前页没有历史记录，初始化一个基准状态
            const currentPageAfterSwitch = this.getCurrentPage();
            if (currentPageAfterSwitch && (!currentPageAfterSwitch._history || currentPageAfterSwitch._history.stack.length === 0)) {
                this._pushHistory('初始状态');
            }

            this._updateUndoRedoButtons();

            // 异步预渲染相邻页面快照，让下次翻页更流畅
            this._prefetchAdjacentPageSnapshots();
        };

        if (!animate) {
            doSwitch();
            this._saveAll(true);
            return true;
        }

        this._pageFlipAnimating = true;
        this.renderPageNav();
        const overlay = this.elements.pageFlipOverlay;
        const sheet = this.elements.pageFlipSheet;
        const infiniteCanvas = this.elements.infiniteCanvas;

        if (!overlay || !sheet || !infiniteCanvas) {
            doSwitch();
            this._saveAll(true);
            this._pageFlipAnimating = false;
            return true;
        }

        const currentSnapContainer = sheet.querySelector('.page-flip-snap-current');
        const targetSnapContainer  = sheet.querySelector('.page-flip-snap-target');

        const targetSnapshot = this._renderPageToSnapshot(page);
        const frontSnapshot = this._cloneInfiniteCanvasForSnapshot();

        const currentPage = this.getCurrentPage();

        // 统一快照背景色：让 targetSnap wrapper 永驻时显示与真实画布 .canvas-bounds 一致的背景色
        // bgTile 由 wrapper 自身的 background-image 显示
        // 注: 不使用 var(--canvas-bg), 因为那是 .infinite-canvas 自身的背景,
        //     而 targetSnap 永驻时用户主要看到的是 .canvas-bounds 区域 (画布大小)
        //     用 var(--bg-canvas, var(--bg-primary)) 与 .canvas-bounds 完全一致
        const normalizeSnapshot = (snap, pageRef) => {
            if (!snap) return;
            // 内部 .infinite-canvas 背景色全部清掉
            snap.querySelectorAll('.infinite-canvas').forEach(el => {
                el.style.backgroundColor = 'transparent';
            });
            // 隐藏 wrapper 内的 .canvas-tile-layer, 改由 wrapper 自身显示 bgTile
            snap.querySelectorAll('.canvas-tile-layer').forEach(el => {
                el.style.display = 'none';
            });
            // 关键: wrapper 内的 .canvas-bounds 必须背景透明,
            // 否则其背景色会遮住 wrapper 上的 bgTile/背景色, 导致翻页后画布显示黑色
            snap.querySelectorAll('.canvas-bounds').forEach(el => {
                el.style.backgroundColor = 'transparent';
            });
            // 快照 wrapper 自身使用 var(--bg-canvas) 背景色, 与 .canvas-bounds 一致
            snap.style.backgroundColor = 'var(--bg-canvas, var(--bg-primary))';
            // 设置 bgTile 作为 wrapper 自身的 background-image
            if (pageRef?.bgTile?.enabled && pageRef.bgTile.src) {
                snap.style.backgroundImage = `url(${pageRef.bgTile.src})`;
                const tileSize = pageRef.bgTile.tileSize || 200;
                snap.style.backgroundSize = `${tileSize}px ${tileSize}px`;
                snap.style.backgroundRepeat = 'repeat';
            } else {
                snap.style.backgroundImage = '';
                snap.style.backgroundSize = '';
                snap.style.backgroundRepeat = '';
            }
        };

        normalizeSnapshot(frontSnapshot, currentPage);
        normalizeSnapshot(targetSnapshot, page);

        // 关键: 立刻把 overlay 设为可见 (opacity 1), 避免清理 snap 时用户看到真实画布
        // 然后再清理 snap 容器 + 装填新 snap
        sheet.style.opacity = '';
        overlay.classList.add('active');

        // 关键: 先移除 flip-* 方向类, 让 .page-flip-snap 容器不再匹配动画选择器.
        // 否则连续同向翻页时, 容器仍停留在上一轮 animation forwards 的终点, 新动画不会重新触发.
        sheet.className = 'page-flip-sheet flipping';

        // 把 snap 容器从 sheet 上移除再重新挂载, 强制浏览器完全重置动画状态.
        if (currentSnapContainer) {
            currentSnapContainer.remove();
            sheet.appendChild(currentSnapContainer);
        }
        if (targetSnapContainer) {
            targetSnapContainer.remove();
            sheet.appendChild(targetSnapContainer);
        }

        // 清理上一次的 snap 残留 (上次翻页时为避免闪烁保留了 targetSnap)
        if (currentSnapContainer) currentSnapContainer.innerHTML = '';
        if (targetSnapContainer)  targetSnapContainer.innerHTML = '';

        // 快照定位到与真实画布在视口中的相同位置
        const { scale, offset } = this.canvasState;
        if (currentSnapContainer) {
            const snap = frontSnapshot.cloneNode(true);
            snap.style.left = `${offset.x}px`;
            snap.style.top  = `${offset.y}px`;
            currentSnapContainer.appendChild(snap);
        }
        if (targetSnapContainer) {
            const snap = targetSnapshot.cloneNode(true);
            snap.style.left = `${offset.x}px`;
            snap.style.top  = `${offset.y}px`;
            targetSnapContainer.appendChild(snap);
        }

        // 最后再添加方向类, 让 animation 从初始关键帧重新开始
        sheet.className = 'page-flip-sheet flip-' + direction + ' flipping';

        // overlay 填满整个视口
        overlay.style.left = '0';
        overlay.style.top = '0';
        overlay.style.width = '100%';
        overlay.style.height = '100%';

        // 不需要 visibility: hidden 隐藏真实画布:
        // frontSnap 0ms 时就在原位覆盖, 真实画布在 500ms 之前都被它遮住
        // 0-500ms 期间真实画布和 frontSnap 内容相同, 500ms 后无限画布切到新内容
        // 此时 frontSnap 已滑出, targetSnap 已覆盖, 用户看到的是 targetSnap
        infiniteCanvas.style.pointerEvents = 'none';

        // (sheet.className 和 overlay.classList.add('active') 已在上面添加, 保证 snap 装填前 overlay 已可见)

        this._pageFlipTimers = [];
        // 0ms: 立即执行状态切换 (不含 DOM 重渲染)
        this._pageFlipTimers.push(setTimeout(() => {
            if (!this._pageFlipAnimating) return;
            switchState();
            this._saveAll(true);
        }, 0));

        // 500ms (动画中点): 切换数据状态 + 渲染真实画布
        // 此时 frontSnap 已滑出, targetSnap 100% 覆盖原位, 用户看不到任何 DOM 变更
        this._pageFlipTimers.push(setTimeout(() => {
            if (!this._pageFlipAnimating) return;
            requestAnimationFrame(() => {
                if (!this._pageFlipAnimating) return;
                doSwitch();
                // 同步更新 targetSnap 的 left/top/transform, 让它跟随真实画布的位置
                this._syncSnapToCanvas(targetSnapContainer);
            });
        }, 500));

        // 1000ms (动画结束): 保留 targetSnap 永远覆盖在原位
        // 1) 不移除 .active (overlay opacity 保持 1)
        // 2) 保留 .flip-{direction} class (让 .page-flip-snap-target 保持 display: block)
        // 3) 只清空 currentSnap (旧页)
        // 4) 同步 targetSnap 到最新 canvasState (应对 0ms-1000ms 期间 canvasState 变化)
        // 5) hook updateCanvas 之后所有 canvasState 变化 (zoom/pan) 都会同步 targetSnap
        this._pageFlipTimers.push(setTimeout(() => {
            if (!this._pageFlipAnimating) return;
            // 关键: 保留 .flip-{direction} 让 .page-flip-snap-target 保持 display: block
            sheet.className = 'page-flip-sheet flip-' + direction;
            overlay.style.left = '';
            overlay.style.top = '';
            overlay.style.width = '';
            overlay.style.height = '';

            // 恢复真实画布交互
            infiniteCanvas.style.pointerEvents = '';

            // 清空 currentSnap (旧页)
            if (currentSnapContainer) currentSnapContainer.innerHTML = '';
            // 保留 targetSnap 永远覆盖, 提供稳定视觉
            // 同步一次最新的 canvasState 到 targetSnap
            this._syncSnapToCanvas(targetSnapContainer);

            this._pageFlipAnimating = false;
            this._pageFlipTimers = null;
            this.renderPageNav();
        }, 1000));

        return true;
    },

    // 同步指定 snap 容器内 wrapper 的 left/top/transform 到真实画布
    // 真实画布的 transform 是 translate(offset.x, offset.y) scale(s)
    // snap wrapper 用 left/top + transform: scale(s) 等价表示
    _syncSnapToCanvas(snapContainer) {
        if (!snapContainer) return;
        const { scale, offset } = this.canvasState;
        const wrapper = snapContainer.firstChild;
        if (wrapper) {
            wrapper.style.left = `${offset.x}px`;
            wrapper.style.top = `${offset.y}px`;
            wrapper.style.transform = `scale(${scale})`;
        }
    },

    // 同步所有 snap 容器到当前画布状态 (zoom/pan 后调用)
    _syncAllSnapsToCanvas() {
        const sheet = this.elements.pageFlipSheet;
        if (!sheet) return;
        const snapContainers = sheet.querySelectorAll('.page-flip-snap');
        snapContainers.forEach(c => this._syncSnapToCanvas(c));
    },

    // 数据更新时重新生成 targetSnap 永驻副本 (用户增删照片/节点时调用)
    // 性能成本: 一次 detached 渲染 + DOM 替换
    _refreshTargetSnap() {
        const sheet = this.elements.pageFlipSheet;
        if (!sheet) return;
        const targetSnapContainer = sheet.querySelector('.page-flip-snap-target');
        if (!targetSnapContainer || !targetSnapContainer.firstChild) return;

        const wall = this.getCurrentWall();
        const page = wall?.pages.find(p => p.id === wall.currentPageId);
        if (!page) return;

        const newSnap = this._renderPageToSnapshot(page);
        const { scale, offset } = this.canvasState;
        newSnap.style.left = `${offset.x}px`;
        newSnap.style.top  = `${offset.y}px`;

        // 替换 targetSnap 内容
        targetSnapContainer.innerHTML = '';
        targetSnapContainer.appendChild(newSnap);
    },

    // HIGH 1.1 + 1.2: 统一的页工厂，使用自增 _pageSeq 而非时间戳
    _buildPage(wall, options = {}) {
        if (!wall._pageSeq) wall._pageSeq = Math.max(wall.pages?.length || 0, 0);
        const seq = wall._pageSeq++;
        const newIndex = wall.pages ? wall.pages.length : 0;
        const pageId = options.id || `${wall.id}-page-${seq}`;
        const prevPage = wall.pages?.[wall.pages.length - 1];

        return {
            id: pageId,
            name: options.name || `第 ${newIndex + 1} 页`,
            index: newIndex,
            photos: options.photos || [],
            nodes: options.nodes || [],
            connections: options.connections || [],
            canvasState: options.canvasState || {
                scale: 1,
                offset: { x: 0, y: 0 },
                center: { x: 0, y: 0 }
            },
            canvasBounds: options.canvasBounds
                || (prevPage?.canvasBounds ? { ...prevPage.canvasBounds } : { width: 3000, height: 2000 }),
            bgDecorations: options.bgDecorations || [],
            bgTile: options.bgTile
                || (options.inheritBgTile !== false && prevPage ? { ...prevPage.bgTile } : { enabled: false, src: null, tileSize: 200, opacity: 1 }),
            defaultConnectionColor: options.defaultConnectionColor || '#C62828'
        };
    },

    // 在当前墙后新增一页
    addPage(options = {}) {
        const wall = this.getCurrentWall();
        if (!wall) return null;

        // MEDIUM 4.6: 限制最大页数
        if (wall.pages.length >= 50) {
            this.showNotification('单墙最多支持 50 页', 'error');
            return null;
        }

        const newPage = this._buildPage(wall, options);

        wall.pages.push(newPage);
        this._pushHistory('新增页');
        this._saveAll(true);
        return newPage;
    },

    // 删除指定页
    deletePage(pageId) {
        const wall = this.getCurrentWall();
        if (!wall) return false;
        if (wall.pages.length <= 1) {
            this.showNotification('至少需要保留一页', 'error');
            return false;
        }
        const idx = wall.pages.findIndex(p => p.id === pageId);
        if (idx === -1) return false;

        const wasCurrent = wall.currentPageId === pageId;

        wall.pages.splice(idx, 1);
        // HIGH 3.3: 删除被删页的快照
        this._invalidatePageSnapshot(wall, pageId);
        // 重新校正 index
        wall.pages.forEach((p, i) => p.index = i);

        if (wasCurrent) {
            const newPage = wall.pages[Math.min(idx, wall.pages.length - 1)];
            this.switchPage(newPage.id);
        }

        this._pushHistory('删除页');
        this._saveAll(true);
        return true;
    },

    // 重命名页
    renamePage(pageId, newName) {
        const wall = this.getCurrentWall();
        if (!wall) return false;
        const page = wall.pages.find(p => p.id === pageId);
        if (!page) return false;
        page.name = newName.trim() || page.name;
        this._pushHistory('重命名页');
        this._saveAll(true);
        return true;
    },

    // 调整页顺序
    reorderPages(newOrder) {
        const wall = this.getCurrentWall();
        if (!wall) return false;
        const map = new Map(wall.pages.map(p => [p.id, p]));
        wall.pages = newOrder.map(id => map.get(id)).filter(Boolean);
        wall.pages.forEach((p, i) => p.index = i);
        this._pushHistory('调整页顺序');
        this._saveAll(true);
        return true;
    },

    // 创建默认墙
    createDefaultWall() {
        const defaultWall = {
            id: 'default-wall',
            name: '默认照片墙',
            createdAt: new Date().toISOString(),
            pages: [{
                id: 'default-wall-page-0',
                name: '第 1 页',
                index: 0,
                photos: [],
                nodes: [],
                connections: [],
                canvasBounds: {
                    width: 3000,
                    height: 2000
                },
                bgTile: {
                    enabled: false,
                    src: null,
                    tileSize: 200,
                    opacity: 1.0
                },
                defaultConnectionColor: '#C62828',
                canvasState: {
                    scale: 1.0,
                    offset: { x: 0, y: 0 },
                    center: { x: 0, y: 0 }
                },
                bgDecorations: []
            }],
            currentPageId: 'default-wall-page-0'
        };

        this.walls.push(defaultWall);
        this.currentWallId = defaultWall.id;
        this._saveAll(true);
        return defaultWall;
    },

    // 切换到指定墙
    async switchWall(wallId, skipFitToScreen = false) {
        const wall = this.walls.find(w => w.id === wallId);
        if (!wall) {
            console.error(`墙 ${wallId} 不存在`);
            return false;
        }

        // 释放旧墙的锁（如果持有）
        const oldWall = this.getCurrentWall();
        if (oldWall && oldWall.id !== wallId && this._currentLock) {
            await this.releaseLock(oldWall.id);
        }

        // 停止旧墙的查看者同步
        this.stopViewerSync();

        // 保存当前墙的画布状态
        const currentWall = this.getCurrentWall();
        if (currentWall) {
            currentWall.canvasState = { ...this.canvasState };
        }

        // 切换墙
        this.currentWallId = wallId;

        wall.canvasState ??= {scale: 1, offset: {x: 0, y: 0}};
        // 恢复新墙的画布状态，确保 scale 不为 null，并保留 minScale/maxScale
        this.canvasState = {
            ...this.canvasState,
            ...wall.canvasState,
            scale: wall.canvasState.scale || 1.0,
            offset: wall.canvasState.offset || { x: 0, y: 0 },
            center: wall.canvasState.center || { x: 0, y: 0 },
            minScale: wall.canvasState.minScale ?? this.canvasState.minScale ?? 0.1,
            maxScale: wall.canvasState.maxScale ?? this.canvasState.maxScale ?? 5.0
        };

        // 重置应用状态
        this.appState.selectedPhotoId = null;
        this.appState.editingPhotoId = null;
        this.appState.selectedNodeId = null;
        this.appState.connectingFromId = null;
        this.appState.connectingFromType = null;
        this._clearMultiSelect();
        this.exitDecoEditMode();

        // 关闭右侧编辑栏
        this.closeEditor();
        this.closeNodeEditor();
        this.closeConnectionEditor();

        // 重新渲染所有内容
        this.clearCanvas();
        this.renderCanvasBounds();
        this.renderBgDecorations();
        this.renderPhotos();
        this.renderNodes();
        this.renderConnections();
        this.updateCanvas();

        // 只有在没有保存的视图状态（或明确跳过）时才 fitToScreen
        // 避免强制重置用户已调整过的视图
        const hasStoredView = wall.canvasState &&
            (wall.canvasState.offset?.x !== 0 || wall.canvasState.offset?.y !== 0 || wall.canvasState.scale !== 1.0);
        if (skipFitToScreen !== true && !hasStoredView) {
            this.fitToScreen();
        }

        this.updateUI();

        // 更新墙列表UI
        this.renderWallList();

        // 更新返回按钮和墙名称
        this.updateWallHeader();

        this.showNotification(`已切换到 "${wall.name}"`, 'info');

        // 渲染页导航
        this.renderPageNav();

        // 检查新墙的锁状态并决定同步策略
        this._checkWallLockAfterSwitch(wallId);

        return true;
    },

    async _checkWallLockAfterSwitch(wallId) {
        const lockStatus = await this.checkWallLock(wallId);
        if (this.currentWallId !== wallId) return;
        if (lockStatus.locked && !lockStatus.canEdit) {
            // 被他人锁定，强制切回查看模式并启动同步
            if (this.appState.isEditMode) {
                this.switchToViewMode();
            }
            this.startViewerSync();
            this.showNotification(`"${this.getCurrentWall()?.name}" 正被 ${lockStatus.lock?.username ?? '其他用户'} 编辑，您只能查看`, 'warning');
        } else {
            this.stopViewerSync();
        }
        // 更新墙列表以显示锁图标
        this._decorateWallListLocks();
    },

    // 切换到父墙
    async switchToParentWall() {
        const currentWall = this.getCurrentWall();
        if (!currentWall || !currentWall.parentWallId) return;

        // 释放旧墙的锁
        if (this._currentLock) {
            await this.releaseLock(currentWall.id);
        }
        this.stopViewerSync();

        // 尝试获取来源节点ID（进入这个子墙时点击的节点）
        let sourceNodeId = this.appState.lastEnteredFromNodeId;

        // 如果没有来源节点，查找父墙中指向当前墙的节点
        if (!sourceNodeId) {
            const parentWall = this.walls.find(w => w.id === currentWall.parentWallId);
            if (parentWall) {
                const parentNode = parentWall.nodes.find(n => n.subWallId === currentWall.id);
                if (parentNode) {
                    sourceNodeId = parentNode.id;
                }
            }
        }

        // 获取父墙
        const parentWall = this.walls.find(w => w.id === currentWall.parentWallId);

        // 保存当前墙的画布状态
        currentWall.canvasState = {
            scale: this.canvasState.scale,
            offset: { ...this.canvasState.offset },
            center: { ...this.canvasState.center }
        };

        // 直接切换墙，不调用 fitToScreen
        this.currentWallId = currentWall.parentWallId;

        // 恢复父墙的画布状态
        this.canvasState = {
            ...this.canvasState,
            ...parentWall.canvasState,
            scale: parentWall.canvasState.scale || 1.0,
            offset: parentWall.canvasState.offset || { x: 0, y: 0 },
            center: parentWall.canvasState.center || { x: 0, y: 0 },
            minScale: parentWall.canvasState.minScale ?? this.canvasState.minScale ?? 0.1,
            maxScale: parentWall.canvasState.maxScale ?? this.canvasState.maxScale ?? 5.0
        };

        // 重置应用状态
        this.appState.selectedPhotoId = null;
        this.appState.editingPhotoId = null;
        this.appState.selectedNodeId = null;
        this.appState.connectingFromId = null;
        this.appState.connectingFromType = null;
        this._clearMultiSelect();
        this.exitDecoEditMode();

        // 关闭右侧编辑栏
        this.closeEditor();
        this.closeNodeEditor();
        this.closeConnectionEditor();

        // 重新渲染
        this.clearCanvas();
        this.renderCanvasBounds();
        this.renderPhotos();
        this.renderNodes();
        this.renderConnections();
        this.updateCanvas();

        // 聚焦到来源节点
        if (sourceNodeId) {
            this.focusNode(sourceNodeId);
        }

        this.updateUI();
        this.renderWallList();
        this.updateWallHeader();

        this.showNotification(`已返回到 "${parentWall.name}"`, 'info');

        // 检查父墙的锁状态
        this._checkWallLockAfterSwitch(currentWall.parentWallId);
    },

    // 聚焦到指定节点（滚动到可见区域 + 高亮）
    focusNode(nodeId) {
        const nodeEl = document.getElementById(`node-${nodeId}`);
        if (!nodeEl) return;

        const wall = this.getCurrentWall();
        const node = wall.nodes.find(n => n.id === nodeId);
        if (!node) return;

        // 计算节点中心在画布上的位置
        const nodeCenterX = node.position.x + (node.size?.width || 120) / 2;
        const nodeCenterY = node.position.y + (node.size?.height || 60) / 2;

        // 获取视口信息
        const wrapperRect = this.getWrapperRect();
        const { scale, offset } = this.canvasState;

        // 调整偏移量将节点移到屏幕中心
        const targetOffsetX = -nodeCenterX * scale;
        const targetOffsetY = -nodeCenterY * scale;

        // 平滑移动到节点位置
        this.canvasState.offset = {
            x: targetOffsetX + wrapperRect.width / 2,
            y: targetOffsetY + wrapperRect.height / 2
        };
        this._clampOffset();
        this.updateCanvas();

        // 高亮节点（纯视觉脉冲动画，不触发选中状态，避免蓝色边框残留）
        nodeEl.classList.add('node-focused');
        setTimeout(() => {
            nodeEl.classList.remove('node-focused');
        }, 1800);
    },

    // 更新顶部墙名称和返回按钮
    updateWallHeader() {
        const currentWall = this.getCurrentWall();
        if (!currentWall) return;

        // 更新墙名称
        this.elements.currentWallName.textContent = currentWall.name;

        // 根据是否有父墙显示/隐藏返回按钮
        if (currentWall.parentWallId) {
            this.elements.backToParent.style.display = 'inline-flex';
        } else {
            this.elements.backToParent.style.display = 'none';
        }

        // 渲染面包屑导航
        const breadcrumbEl = document.getElementById('wall-breadcrumb');
        if (breadcrumbEl) {
            const crumbs = [];
            let w = currentWall;
            while (w) {
                crumbs.unshift(w);
                w = w.parentWallId ? this.walls.find(x => x.id === w.parentWallId) : null;
            }

            if (crumbs.length > 1) {
                breadcrumbEl.innerHTML = crumbs.map((w, i) => {
                    const isLast = i === crumbs.length - 1;
                    const name = escapeHtml(w.name);
                    if (isLast) {
                        return `<span class="crumb-item crumb-current">${name}</span>`;
                    }
                    return `<span class="crumb-item" data-wall-id="${w.id}">${name}</span><span class="crumb-separator"><i class="fas fa-chevron-right"></i></span>`;
                }).join('');

                // 绑定点击跳转
                breadcrumbEl.querySelectorAll('.crumb-item[data-wall-id]').forEach(el => {
                    el.addEventListener('click', () => {
                        const targetWallId = el.dataset.wallId;
                        if (!targetWallId) return;

                        const currentWall = this.getCurrentWall();
                        if (!currentWall) return;

                        // 构建从目标墙到当前墙的路径
                        const path = [];
                        let w = currentWall;
                        while (w && w.id !== targetWallId) {
                            path.unshift(w);
                            w = w.parentWallId ? this.walls.find(x => x.id === w.parentWallId) : null;
                        }
                        if (w) path.unshift(w);

                        // 切换到目标墙
                        this.switchWall(targetWallId);

                        // 聚焦到指向下一级子墙的节点（延迟等待渲染完成）
                        if (path.length >= 2) {
                            const nextWallId = path[1].id;
                            const targetWall = this.walls.find(wa => wa.id === targetWallId);
                            if (targetWall) {
                                const node = targetWall.nodes.find(n => n.subWallId === nextWallId);
                                if (node) {
                                    setTimeout(() => this.focusNode(node.id), 100);
                                }
                            }
                        }
                    });
                });
            } else {
                breadcrumbEl.innerHTML = '';
            }
        }
    },

    // 获取墙所属的主墙ID
    getMainWallId(wallId) {
        const wall = this.walls.find(w => w.id === wallId);
        if (!wall) return null;
        return wall.mainWallId || wall.id;
    },

    // 创建新主墙
    createNewWall() {
        const wallId = `wall_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        const wallName = `照片墙 ${this.walls.length + 1}`;

        // HIGH 1.1: 走 _buildPage 工厂
        const draftWall = { id: wallId, pages: [] };
        const firstPage = this._buildPage(draftWall);
        const newWall = {
            id: wallId,
            name: wallName,
            parentWallId: null,
            mainWallId: wallId,
            isMainWall: true,
            createdAt: new Date().toISOString(),
            pages: [firstPage],
            currentPageId: firstPage.id
        };

        this.walls.push(newWall);
        this._pushHistory('创建主墙');
        this._saveAll(true);

        this.renderWallList();
        this.showNotification(`已创建主墙 "${wallName}"`, 'success');
    },

    // 创建子墙/孙墙（根据当前层级决定）
    createChildWall() {
        const currentWall = this.getCurrentWall();

        // 判断当前层级
        let newParentId;
        let level;

        if (currentWall.isMainWall) {
            // 主墙 → 创建子墙
            newParentId = currentWall.id;
            level = 2;
        } else {
            // 检查是否是孙墙（parentWallId 不是主墙）
            const parentWall = this.walls.find(w => w.id === currentWall.parentWallId);
            if (parentWall && parentWall.isMainWall) {
                // 子墙 → 创建孙墙
                newParentId = currentWall.id;
                level = 3;
            } else {
                // 孙墙 → 不能继续创建
                this.showNotification('已达到最大层级（3层），无法继续创建子墙', 'warning');
                return;
            }
        }

        const wallId = `wall_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        const levelNames = ['', '', '子墙', '孙墙'];
        const wallName = `${levelNames[level]} ${this.walls.filter(w => w.parentWallId === newParentId).length + 1}`;

        const newWall = {
            id: wallId,
            name: wallName,
            parentWallId: newParentId,
            mainWallId: currentWall.isMainWall ? newParentId : currentWall.mainWallId,
            isMainWall: false,
            createdAt: new Date().toISOString(),
            pages: [{
                id: `${wallId}-page-0`,
                name: '第 1 页',
                index: 0,
                photos: [],
                nodes: [],
                connections: [],
                canvasBounds: { width: 3000, height: 2000 },
                bgTile: { enabled: false, src: null, tileSize: 200, opacity: 1.0 },
                defaultConnectionColor: '#C62828',
                canvasState: { scale: 1.0, offset: { x: 0, y: 0 }, center: { x: 0, y: 0 } },
                bgDecorations: []
            }],
            currentPageId: `${wallId}-page-0`
        };

        this.walls.push(newWall);
        this._pushHistory('创建子墙');
        this._saveAll(true);

        // 只渲染墙列表，不切换到新墙
        this.renderWallList();

        this.showNotification(`已创建${levelNames[level]} "${wallName}"`, 'success');
    },

    // 创建墙（通用）
    createWall(name, photos, nodes, connections) {
        const wallId = `wall_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        const wallName = name || `导入的墙 ${this.walls.length + 1}`;

        const newWall = {
            id: wallId,
            name: wallName,
            createdAt: new Date().toISOString(),
            pages: [{
                id: `${wallId}-page-0`,
                name: '第 1 页',
                index: 0,
                photos: photos || [],
                nodes: nodes || [],
                connections: connections || [],
                canvasBounds: { width: 3000, height: 2000 },
                bgTile: { enabled: false, src: null, tileSize: 200, opacity: 1.0 },
                defaultConnectionColor: '#C62828',
                canvasState: { scale: 1.0, offset: { x: 0, y: 0 }, center: { x: 0, y: 0 } },
                bgDecorations: []
            }],
            currentPageId: `${wallId}-page-0`
        };

        this.walls.push(newWall);
        this._saveAll(true);

        return wallId;
    },

    // 迁移旧墙的 canvasBounds（向后兼容）
    migrateCanvasBounds() {
        this.walls.forEach(wall => {
            // MEDIUM 9.5: 幂等迁移 - 只在尚未迁移过时执行
            if (wall.canvasBounds) return;
            if (wall._canvasBoundsMigrated) return;

            const elements = [
                ...(wall.photos || []),
                ...(wall.nodes || []),
                ...(wall.bgDecorations || [])
            ];

            if (elements.length === 0) {
                wall.canvasBounds = { width: 3000, height: 2000 };
                wall._canvasBoundsMigrated = true;
                return;
            }

            // MEDIUM 9.6: 只有当元素确实有负坐标时才需要平移
            const minX = Math.min(...elements.map(e => e.position.x));
            const minY = Math.min(...elements.map(e => e.position.y));
            const maxX = Math.max(...elements.map(e => e.position.x + (e.size?.width || 200)));
            const maxY = Math.max(...elements.map(e => e.position.y + (e.size?.height || 150)));

            // 仅在元素存在负坐标时才平移
            if (minX < 0 || minY < 0) {
                const dx = -minX;
                const dy = -minY;
                elements.forEach(e => {
                    e.position.x += dx;
                    e.position.y += dy;
                });
            }

            // 设置画布大小：包围盒 + 500px padding，且不小于默认值
            const padding = 500;
            wall.canvasBounds = {
                width: Math.max(3000, (maxX - minX) + padding * 2),
                height: Math.max(2000, (maxY - minY) + padding * 2)
            };
            wall._canvasBoundsMigrated = true;
        });
    },

    // 重命名当前墙
    renameWall(newName) {
        if (!newName || newName.trim() === '') {
            this.showNotification('墙名称不能为空', 'error');
            return false;
        }

        const wall = this.getCurrentWall();
        wall.name = newName.trim();

        this._saveAll(true);
        this.renderWallList();

        this.showNotification(`墙已重命名为 "${newName}"`, 'success');
        return true;
    },

    // 删除当前墙（包括所有子墙孙墙）
    deleteWall() {
        if (this.walls.length <= 1) {
            this.showNotification('至少需要保留一个照片墙', 'error');
            return false;
        }

        const wall = this.getCurrentWall();
        const wallName = wall.name;

        // 递归获取墙及其所有后代墙的ID列表
        const getDescendantIds = (wallId) => {
            const ids = [wallId];
            const children = this.walls.filter(w => w.parentWallId === wallId);
            for (const child of children) {
                ids.push(...getDescendantIds(child.id));
            }
            return ids;
        };
        const wallIdsToDelete = getDescendantIds(wall.id);
        const count = wallIdsToDelete.length;

        if (!confirm(`确定要删除照片墙 "${wallName}" 吗？\n\n此操作将同时删除：\n- 当前墙的所有照片、节点和连线\n- 所有子墙及其内容\n- 所有孙墙及其内容\n\n以上数据全部不可恢复，请确认。`)) {
            return false;
        }

        // 移除墙及其所有子墙
        // HIGH 3.4: 先清理被删墙的快照缓存
        const deletedWalls = this.walls.filter(w => wallIdsToDelete.includes(w.id));
        deletedWalls.forEach(w => this._invalidateAllPageSnapshots?.(w));
        this.walls = this.walls.filter(w => !wallIdsToDelete.includes(w.id));

        // 切换到另一个墙
        const nextWall = this.walls[0];
        this._ensurePageProxy(nextWall);
        this.currentWallId = nextWall.id;
        this.canvasState = { ...nextWall.canvasState };

        // 关闭右侧编辑栏
        this.closeEditor();
        this.closeNodeEditor();
        this.closeConnectionEditor();

        this._pushHistory('删除照片墙');
        this._saveAll(true);
        this.renderWallList();
        this.renderPhotos();
        this.renderNodes();
        this.renderConnections();
        this.updateCanvas();
        this.updateUI();
        this.updateWallHeader();

        this.showNotification(`已删除照片墙 "${wallName}"${count > 1 ? `及其${count - 1}个子墙` : ''}`, 'warning');

        return true;
    },

    // 渲染墙列表UI（树形结构，支持三级）
    renderWallList() {
        const wallListContainer = document.getElementById('wall-list');
        if (!wallListContainer) return;

        wallListContainer.innerHTML = '';

        // 获取主墙列表
        const mainWalls = this.walls.filter(w => w.isMainWall);

        mainWalls.forEach(mainWall => {
            // 获取该主墙下的所有直接子墙（第一层子墙）
            const childWalls = this.walls.filter(w => w.parentWallId === mainWall.id);

            // 创建主墙项
            const mainWallItem = document.createElement('div');
            mainWallItem.className = 'wall-item main-wall';
            // 使用持久化的折叠状态
            if (this.appState.collapsedWallIds.includes(mainWall.id)) {
                mainWallItem.classList.add('collapsed');
            }
            if (childWalls.length === 0) {
                mainWallItem.classList.add('no-children');
            }
            mainWallItem.dataset.wallId = mainWall.id;

            if (mainWall.id === this.currentWallId) {
                mainWallItem.classList.add('active');
            }

            // 展开/折叠箭头
            const toggleBtn = document.createElement('span');
            toggleBtn.className = 'wall-toggle';
            toggleBtn.innerHTML = '<i class="fas fa-chevron-down"></i>';
            if (childWalls.length > 0) {
                toggleBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    mainWallItem.classList.toggle('collapsed');
                    // 更新持久化的折叠状态
                    const wallId = mainWall.id;
                    if (mainWallItem.classList.contains('collapsed')) {
                        if (!this.appState.collapsedWallIds.includes(wallId)) {
                            this.appState.collapsedWallIds.push(wallId);
                        }
                    } else {
                        this.appState.collapsedWallIds = this.appState.collapsedWallIds.filter(id => id !== wallId);
                    }
                    // 切换所有子墙的显示
                    childWalls.forEach(cw => {
                        const childItem = wallListContainer.querySelector(`[data-wall-id="${cw.id}"]`);
                        if (childItem) {
                            childItem.style.display = mainWallItem.classList.contains('collapsed') ? 'none' : '';
                        }
                        // 同时切换孙墙
                        const grandchildWalls = this.walls.filter(w => w.parentWallId === cw.id);
                        grandchildWalls.forEach(gw => {
                            const grandchildItem = wallListContainer.querySelector(`[data-wall-id="${gw.id}"]`);
                            if (grandchildItem) {
                                grandchildItem.style.display = mainWallItem.classList.contains('collapsed') ? 'none' : '';
                            }
                        });
                    });
                });
            }

            // 文件夹图标
            const icon = document.createElement('span');
            icon.className = 'wall-icon';
            icon.innerHTML = '<i class="fas fa-folder"></i>';

            const wallName = document.createElement('span');
            wallName.className = 'wall-name';
            wallName.textContent = mainWall.name;

            const photoCount = document.createElement('span');
            photoCount.className = 'wall-photo-count';
            // MEDIUM 9.7: 修复 totalPhotos - 迁移后顶层 photos 已被删除，仅依赖 pages
            const totalPhotos = mainWall.pages?.reduce((sum, p) => sum + (p.photos?.length || 0), 0) || 0;
            photoCount.textContent = `(${totalPhotos})`;

            mainWallItem.appendChild(toggleBtn);
            mainWallItem.appendChild(icon);
            mainWallItem.appendChild(wallName);
            mainWallItem.appendChild(photoCount);

            mainWallItem.addEventListener('click', () => {
                this.switchWall(mainWall.id);
            });

            wallListContainer.appendChild(mainWallItem);

            // 添加第一层子墙
            childWalls.forEach(childWall => {
                const childWallItem = document.createElement('div');
                // 根据主墙是否折叠来决定子墙的初始显示状态
                childWallItem.style.display = mainWallItem.classList.contains('collapsed') ? 'none' : '';
                childWallItem.className = 'wall-item child-wall';
                childWallItem.dataset.wallId = childWall.id;

                if (childWall.id === this.currentWallId) {
                    childWallItem.classList.add('active');
                }

                // 获取第二层孙墙
                const grandchildWalls = this.walls.filter(w => w.parentWallId === childWall.id);

                // 子墙有孙墙时显示展开箭头
                const childToggleBtn = document.createElement('span');
                childToggleBtn.className = 'wall-toggle';
                if (grandchildWalls.length > 0) {
                    childToggleBtn.innerHTML = '<i class="fas fa-chevron-down"></i>';
                    childToggleBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        childWallItem.classList.toggle('collapsed');
                        // 切换所有孙墙的显示
                        grandchildWalls.forEach(gw => {
                            const grandchildItem = wallListContainer.querySelector(`[data-wall-id="${gw.id}"]`);
                            if (grandchildItem) {
                                grandchildItem.style.display = childWallItem.classList.contains('collapsed') ? 'none' : '';
                            }
                        });
                    });
                }

                // 子墙文件图标
                const childIcon = document.createElement('span');
                childIcon.className = 'wall-icon';
                childIcon.innerHTML = '<i class="fas fa-file"></i>';

                const childName = document.createElement('span');
                childName.className = 'wall-name';
                childName.textContent = childWall.name;

                const childCount = document.createElement('span');
                childCount.className = 'wall-photo-count';
                const childTotal = childWall.pages?.reduce((sum, p) => sum + (p.photos?.length || 0), 0) || (childWall.photos?.length || 0);
                childCount.textContent = `(${childTotal})`;

                childWallItem.appendChild(childToggleBtn);
                childWallItem.appendChild(childIcon);
                childWallItem.appendChild(childName);
                childWallItem.appendChild(childCount);

                childWallItem.addEventListener('click', () => {
                    this.switchWall(childWall.id);
                });

                wallListContainer.appendChild(childWallItem);

                // 添加第二层孙墙
                grandchildWalls.forEach(grandchildWall => {
                    const grandchildWallItem = document.createElement('div');
                    grandchildWallItem.style.display = mainWallItem.classList.contains('collapsed') || childWallItem.classList.contains('collapsed') ? 'none' : '';
                    grandchildWallItem.className = 'wall-item grandchild-wall';
                    grandchildWallItem.dataset.wallId = grandchildWall.id;

                    if (grandchildWall.id === this.currentWallId) {
                        grandchildWallItem.classList.add('active');
                    }

                    // 孙墙图标
                    const grandchildToggleBtn = document.createElement('span');
                    grandchildToggleBtn.className = 'wall-toggle';

                    const grandchildIcon = document.createElement('span');
                    grandchildIcon.className = 'wall-icon';
                    grandchildIcon.innerHTML = '<i class="fas fa-image"></i>';

                    const grandchildName = document.createElement('span');
                    grandchildName.className = 'wall-name';
                    grandchildName.textContent = grandchildWall.name;

                    const grandchildCount = document.createElement('span');
                    grandchildCount.className = 'wall-photo-count';
                    const gcTotal = grandchildWall.pages?.reduce((sum, p) => sum + (p.photos?.length || 0), 0) || (grandchildWall.photos?.length || 0);
                    grandchildCount.textContent = `(${gcTotal})`;

                    grandchildWallItem.appendChild(grandchildToggleBtn);
                    grandchildWallItem.appendChild(grandchildIcon);
                    grandchildWallItem.appendChild(grandchildName);
                    grandchildWallItem.appendChild(grandchildCount);

                    grandchildWallItem.addEventListener('click', () => {
                        this.switchWall(grandchildWall.id);
                    });

                    wallListContainer.appendChild(grandchildWallItem);
                });
            });
        });

        // 异步渲染锁图标
        this._decorateWallListLocks();
    },

    // 渲染墙列表锁图标
    async _decorateWallListLocks() {
        const lockPromises = this.walls.map(w => this.checkWallLock(w.id));
        const lockStatuses = await Promise.all(lockPromises);

        lockStatuses.forEach((status, i) => {
            const wall = this.walls[i];
            const item = document.querySelector(`#wall-list [data-wall-id="${wall.id}"]`);
            if (!item) return;

            // 移除旧的锁图标
            item.querySelector('.wall-lock-icon')?.remove();

            if (status.locked) {
                const lockIcon = document.createElement('span');
                lockIcon.className = 'wall-lock-icon';
                const isMe = status.canEdit;
                lockIcon.innerHTML = `<i class="fas fa-${isMe ? 'lock-open' : 'lock'}"></i>`;
                lockIcon.title = isMe ? '您正在编辑' : `被 ${status.lock?.username ?? '其他用户'} 锁定`;
                item.appendChild(lockIcon);
            }
        });
    },

    // 更新编辑面板值
    updateEditorValues() {
        const photoId = this.appState.editingPhotoId;
        if (!photoId) return;

        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === photoId);
        if (!photo) return;

        for (const [key, fallback] of Object.entries({radius:2, opacity:1, frameSize:0, frameColor:'#ffffff'})) {
            document.getElementById('photo-' + key).value = photo[key] ?? fallback;
        }

        // 向后兼容：迁移旧 message 到 notes
        this._migratePhotoNotes(photo);

        const currentUser = this.currentUser;
        const userId = currentUser?.id || currentUser?.userId;

        // 我的备注
        const myNote = userId ? photo.notes?.find(n => n.userId === userId) : null;
        if (this.elements.editMyNote) {
            this.elements.editMyNote.value = myNote?.text || '';
        }

        // 更新编辑面板其他内容
        if (this.elements.editPosX) this.elements.editPosX.value = Math.round(photo.position.x);
        if (this.elements.editPosY) this.elements.editPosY.value = Math.round(photo.position.y);
        if (this.elements.editWidth) this.elements.editWidth.value = Math.round(photo.size.width);
        if (this.elements.editHeight) this.elements.editHeight.value = Math.round(photo.size.height);
        if (this.elements.editRotation) this.elements.editRotation.value = Math.round(photo.rotation || 0);
        if (this.elements.rotationValue) this.elements.rotationValue.textContent = `${Math.round(photo.rotation || 0)}°`;
        if (this.elements.editorPreviewImg) this.elements.editorPreviewImg.src = photo.url;
    },

    // 迁移旧照片的 message 到 notes（向后兼容）
    _migratePhotoNotes(photo) {
        if (photo.notes || !photo.message) return;
        photo.notes = [{
            userId: 'legacy',
            username: '历史备注',
            text: photo.message,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        }];
    },

    // ===== 页导航 UI =====

    renderPageNav() {
        const wall = this.getCurrentWall();
        if (!wall || !wall.pages) return;

        const pages = wall.pages;
        const currentPageId = wall.currentPageId;
        const currentIdx = pages.findIndex(p => p.id === currentPageId);

        // 更新页码信息
        if (this.elements.pageNavInput) {
            this.elements.pageNavInput.value = currentIdx >= 0 ? currentIdx + 1 : 1;
            this.elements.pageNavInput.max = pages.length;
        }
        if (this.elements.pageNavTotal) {
            this.elements.pageNavTotal.textContent = pages.length;
        }

        // 翻页动画期间禁用所有导航按钮，防止动画冲突
        if (this._pageFlipAnimating) {
            if (this.elements.pagePrevBtn) this.elements.pagePrevBtn.disabled = true;
            if (this.elements.pageNextBtn) this.elements.pageNextBtn.disabled = true;
            if (this.elements.pageFlipPrev) this.elements.pageFlipPrev.disabled = true;
            if (this.elements.pageFlipNext) this.elements.pageFlipNext.disabled = true;
            if (this.elements.pageNavInput) this.elements.pageNavInput.disabled = true;
            return;
        }

        // 更新按钮状态
        const hasPrev = currentIdx > 0;
        const hasNext = currentIdx >= 0 && currentIdx < pages.length - 1;
        if (this.elements.pagePrevBtn) this.elements.pagePrevBtn.disabled = !hasPrev;
        if (this.elements.pageNextBtn) this.elements.pageNextBtn.disabled = !hasNext;
        if (this.elements.pageFlipPrev) this.elements.pageFlipPrev.disabled = !hasPrev;
        if (this.elements.pageFlipNext) this.elements.pageFlipNext.disabled = !hasNext;
        if (this.elements.pageNavInput) this.elements.pageNavInput.disabled = false;

        // 更新删除页按钮状态（至少保留一页）
        if (this.elements.deletePageBtn) {
            this.elements.deletePageBtn.disabled = pages.length <= 1;
            this.elements.deletePageBtn.style.opacity = pages.length <= 1 ? '0.3' : '1';
        }
    },

});
