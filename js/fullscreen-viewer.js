import { app } from './state.js';

Object.assign(app, {
    // 打开全屏照片查看器
    openFullscreenViewer(photoId) {
        const wall = this.getCurrentWall();
        const photo = wall.photos.find(p => p.id === photoId);
        if (!photo) return;

        const viewer = document.getElementById('photo-fullscreen-viewer');
        const overlay = document.getElementById('image-viewer-overlay');
        const img = document.getElementById('fullscreen-img');
        const title = document.getElementById('fullscreen-title');

        if (!viewer) return;

        const wrapper = document.getElementById('fullscreen-img-wrapper');
        const loading = document.getElementById('fullscreen-loading');
        const errorEl = document.getElementById('fullscreen-error');

        // 向后兼容：迁移旧 message 到 notes
        this._migratePhotoNotes(photo);

        // 重置图片加载状态
        img.onload = null;
        img.onerror = null;
        img.style.opacity = '0';
        if (wrapper) wrapper.classList.remove('loading', 'error');
        if (loading) loading.classList.add('active');
        if (errorEl) errorEl.style.display = 'none';

        img.src = photo.url;

        // 标题取第一条备注文本（如果没有则不显示）
        const firstNote = photo.notes?.[0];
        title.textContent = firstNote?.text || '';

        // 渲染右侧备注面板
        this._renderFullscreenNotes(photo);

        viewer.style.display = 'flex';
        overlay.style.display = 'block';

        // 图片加载完成
        img.onload = () => {
            img.style.opacity = '1';
            if (wrapper) wrapper.classList.remove('loading');
            if (loading) loading.classList.remove('active');
        };

        // 图片加载失败
        img.onerror = () => {
            img.style.opacity = '0';
            if (wrapper) wrapper.classList.add('error');
            if (loading) loading.classList.remove('active');
            if (errorEl) errorEl.style.display = 'flex';
        };

        // 先解绑旧事件，防止重复绑定
        this._unbindViewerEvents();

        // 重置缩放/平移状态
        this._viewerScale = 1;
        this._viewerTranslate = { x: 0, y: 0 };
        img.style.transform = 'scale(1)';

        this.appState.viewingPhotoId = photo.id;

        // 使用 AbortController 管理所有查看器事件，关闭时一次性移除，避免泄漏和引用错乱
        this._viewerAbortController = new AbortController();
        const signal = this._viewerAbortController.signal;

        wrapper.addEventListener('wheel', this._onViewerWheel, { passive: false, signal });
        wrapper.addEventListener('mousedown', this._onViewerMouseDown, { signal });
        document.addEventListener('mousemove', this._onViewerMouseMove, { signal });
        document.addEventListener('mouseup', this._onViewerMouseUp, { signal });

        // 移动端触摸事件
        this._viewerPinchDist = 0;
        this._viewerPinchScale = 1;

        wrapper.addEventListener('touchstart', this._onViewerTouchStart, { passive: false, signal });
        wrapper.addEventListener('touchmove', this._onViewerTouchMove, { passive: false, signal });
        wrapper.addEventListener('touchend', this._onViewerTouchEnd, { signal });

        // 点击关闭按钮或背景关闭
        const closeHandler = () => this.closeFullscreenViewer();
        document.getElementById('fullscreen-close')?.addEventListener('click', closeHandler, { signal });
        document.getElementById('fullscreen-notes-close')?.addEventListener('click', closeHandler, { signal });
        overlay.addEventListener('click', closeHandler, { signal });
    },

    // 关闭全屏照片查看器
    closeFullscreenViewer() {
        const viewer = document.getElementById('photo-fullscreen-viewer');
        const overlay = document.getElementById('image-viewer-overlay');
        const wrapper = document.getElementById('fullscreen-img-wrapper');
        const loading = document.getElementById('fullscreen-loading');

        if (viewer) viewer.style.display = 'none';
        if (overlay) overlay.style.display = 'none';

        // 解绑所有事件
        this._unbindViewerEvents();

        const img = document.getElementById('fullscreen-img');
        if (img) {
            img.onload = null;
            img.onerror = null;
            img.style.opacity = '';
        }

        this._viewerDragging = false;
        if (wrapper) {
            wrapper.classList.remove('dragging', 'loading', 'error');
        }
        if (loading) loading.classList.remove('active');
        const errorEl = document.getElementById('fullscreen-error');
        if (errorEl) errorEl.style.display = 'none';
        const photoId = this.appState.viewingPhotoId;
        this.appState.viewingPhotoId = null;

        // 移除照片元素的焦点和选中状态，避免保留 outline
        const photoEl = document.querySelector(`.photo-item[data-id="${photoId}"]`);
        if (photoEl) {
            photoEl.blur();
            photoEl.classList.remove('selected', 'editing');
        }
    },

    // 全屏查看器 - 滚轮缩放（以鼠标位置为中心缩放）
    _onViewerWheel(e) {
        e.preventDefault();
        const wrapper = document.getElementById('fullscreen-img-wrapper');
        const img = document.getElementById('fullscreen-img');
        if (!wrapper || !img) return;

        // 归一化 deltaY 到像素模式（deltaMode 0=像素, 1=行, 2=页）
        let deltaNorm = e.deltaY;
        if (e.deltaMode === 1) deltaNorm = e.deltaY * 10;
        else if (e.deltaMode === 2) deltaNorm = e.deltaY * 100;

        const isFine = Math.abs(deltaNorm) < 100;
        const factor = deltaNorm > 0 ? (isFine ? 0.98 : 0.9) : (isFine ? 1.02 : 1.1);
        const newScale = Math.max(0.3, Math.min(5, this._viewerScale * factor));
        if (newScale === this._viewerScale) return;

        const wrapperRect = wrapper.getBoundingClientRect();

        // 归一化鼠标坐标（相对于 wrapper 左上角）
        const mx = e.clientX - wrapperRect.left;
        const my = e.clientY - wrapperRect.top;

        // 正确的缩放公式（zoom-to-point）：
        // 缩放前后，鼠标下的那个图片坐标点 P 必须保持不变：
        //   oldScale * (P + oldTx) = mx = newScale * (P + newTx)
        // 推导得：newTx = mx - (mx - oldTx) * newScale / oldScale
        // 其中 oldTx = this._viewerTranslate.x（累积的 translate 值，每次缩放后都更新）
        const oldTx = this._viewerTranslate.x;
        const oldTy = this._viewerTranslate.y;
        const oldScale = this._viewerScale;

        const newTx = mx - (mx - oldTx) * newScale / oldScale;
        const newTy = my - (my - oldTy) * newScale / oldScale;

        this._viewerScale = newScale;
        this._viewerTranslate = { x: newTx, y: newTy };
        img.style.transform = `translate(${newTx}px, ${newTy}px) scale(${newScale})`;
    },


    // 全屏查看器 - 鼠标按下开始拖拽
    _onViewerMouseDown(e) {
        if (e.button !== 0) return;
        e.preventDefault(); // 阻止冒泡到 photos container，避免 view 模式下触发画布拖拽
        e.stopPropagation();
        this._viewerDragging = true;
        this._viewerDragStart = { x: e.clientX - this._viewerTranslate.x, y: e.clientY - this._viewerTranslate.y };
        const wrapper = document.getElementById('fullscreen-img-wrapper');
        if (wrapper) wrapper.classList.add('dragging');
    },

    // 全屏查看器 - 拖拽移动
    _onViewerMouseMove(e) {
        if (!this._viewerDragging) return;
        this._viewerTranslate = {
            x: e.clientX - this._viewerDragStart.x,
            y: e.clientY - this._viewerDragStart.y
        };
        const img = document.getElementById('fullscreen-img');
        if (img) {
            img.style.transform = `translate(${this._viewerTranslate.x}px, ${this._viewerTranslate.y}px) scale(${this._viewerScale})`;
        }
    },

    // 解绑全屏查看器事件
    _unbindViewerEvents() {
        if (this._viewerAbortController) {
            this._viewerAbortController.abort();
            this._viewerAbortController = null;
        }
    },

    // 全屏查看器 - 鼠标释放
    _onViewerMouseUp(e) {
        if (!this._viewerDragging) return;
        this._viewerDragging = false;
        const wrapper = document.getElementById('fullscreen-img-wrapper');
        if (wrapper) wrapper.classList.remove('dragging');
        // 阻止事件冒泡，防止触发 overlay 的 click 关闭逻辑
        if (e) e.stopPropagation();
    },

    // 全屏查看器 - 触摸开始
    _onViewerTouchStart(e) {
        if (e.touches.length === 1) {
            const touch = e.touches[0];
            const mouseEvent = new MouseEvent('mousedown', {
                clientX: touch.clientX,
                clientY: touch.clientY,
                button: 0,
                bubbles: true,
                cancelable: true
            });
            touch.target.dispatchEvent(mouseEvent);
            e.preventDefault();
        } else if (e.touches.length === 2) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            this._viewerPinchDist = Math.sqrt(dx * dx + dy * dy);
            this._viewerPinchScale = this._viewerScale;
            e.preventDefault();
        }
    },

    // 全屏查看器 - 触摸移动
    _onViewerTouchMove(e) {
        if (e.touches.length === 1 && this._viewerDragging) {
            const touch = e.touches[0];
            const mouseEvent = new MouseEvent('mousemove', {
                clientX: touch.clientX,
                clientY: touch.clientY,
                button: 0,
                bubbles: true,
                cancelable: true
            });
            document.dispatchEvent(mouseEvent);
            e.preventDefault();
        } else if (e.touches.length === 2) {
            const dx = e.touches[0].clientX - e.touches[1].clientX;
            const dy = e.touches[0].clientY - e.touches[1].clientY;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const factor = dist / this._viewerPinchDist;
            const newScale = Math.max(0.3, Math.min(5, this._viewerPinchScale * factor));

            if (newScale !== this._viewerScale) {
                const wrapper = document.getElementById('fullscreen-img-wrapper');
                const img = document.getElementById('fullscreen-img');
                if (!wrapper || !img) return;
                const wrapperRect = wrapper.getBoundingClientRect();
                const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - wrapperRect.left;
                const my = (e.touches[0].clientY + e.touches[1].clientY) / 2 - wrapperRect.top;

                const oldTx = this._viewerTranslate.x;
                const oldTy = this._viewerTranslate.y;
                const oldScale = this._viewerScale;

                const newTx = mx - (mx - oldTx) * newScale / oldScale;
                const newTy = my - (my - oldTy) * newScale / oldScale;

                this._viewerScale = newScale;
                this._viewerTranslate = { x: newTx, y: newTy };
                img.style.transform = `translate(${newTx}px, ${newTy}px) scale(${newScale})`;
            }
            e.preventDefault();
        }
    },

    // 全屏查看器 - 触摸结束
    _onViewerTouchEnd(e) {
        if (e.changedTouches.length === 1) {
            const touch = e.changedTouches[0];
            const mouseEvent = new MouseEvent('mouseup', {
                clientX: touch.clientX,
                clientY: touch.clientY,
                button: 0,
                bubbles: true,
                cancelable: true
            });
            document.dispatchEvent(mouseEvent);
        }
        if (e.touches.length < 2) {
            this._viewerPinchDist = 0;
        }
    },

    // 渲染全屏查看器右侧备注面板
    _renderFullscreenNotes(photo) {
        const notesList = document.getElementById('fullscreen-notes-list');
        if (!notesList) return;

        notesList.innerHTML = '';
        const notes = photo.notes || [];
        const currentUser = this.currentUser;
        const userId = currentUser?.id || currentUser?.userId;

        if (notes.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'viewer-note-empty';
            empty.textContent = '暂无备注';
            notesList.appendChild(empty);
            return;
        }

        notes.forEach(n => {
            const item = document.createElement('div');
            item.className = 'viewer-note-item';
            if (n.userId === userId) {
                item.classList.add('mine');
            }
            const author = document.createElement('span');
            author.className = 'viewer-note-author';
            author.textContent = n.username || '未知用户';
            const text = document.createElement('span');
            text.className = 'viewer-note-text';
            text.textContent = n.text;
            text.setAttribute('contenteditable', 'false');
            item.appendChild(author);
            item.appendChild(text);
            notesList.appendChild(item);
        });
    },

});

// 一次性绑定查看器事件处理器，避免每次打开都重新 .bind(this) 产生新引用
app._onViewerWheel = app._onViewerWheel.bind(app);
app._onViewerMouseDown = app._onViewerMouseDown.bind(app);
app._onViewerMouseMove = app._onViewerMouseMove.bind(app);
app._onViewerMouseUp = app._onViewerMouseUp.bind(app);
app._onViewerTouchStart = app._onViewerTouchStart.bind(app);
app._onViewerTouchMove = app._onViewerTouchMove.bind(app);
app._onViewerTouchEnd = app._onViewerTouchEnd.bind(app);
