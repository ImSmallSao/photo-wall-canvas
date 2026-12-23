import { app } from './state.js';

Object.assign(app, {
    _bgmPlaylist: [],
    _bgmCurrentIndex: 0,
    _bgmHowl: null,
    _bgmIsPlaying: false,
    _bgmVolume: 0.5,
    _bgmLoopMode: 'list',
    _bgmIsExpanded: false,
    _bgmProgressTimer: null,
    _bgmPlayerEl: null,
    _bgmQueue: [],
    _bgmHistory: [],
    _bgmFuture: [],
    _bgmFailed: new Set(),
    _bgmTrash: [],
    _bgmRevision: 0,
    _bgmAutoplay: true,

    initBgmPlayer() {
        if (this._bgmPlayerEl) return;
        this._loadBgmSettings();
        this._renderBgmPlayer();
        this._initBgmBroadcast();
        this._loadBgmPlaylist(true);
        document.addEventListener('visibilitychange',()=>this._startBgmProgressLoop());
    },

    async _loadBgmPlaylist(initial=false) {
        const revision=++this._bgmRevision;
        try {
            const res=await fetch('api/bgm.php',{cache:'no-store'});
            const data=await res.json();
            if (!res.ok) throw Error(data.error);
            if (revision===this._bgmRevision) this._syncMusic(data,initial);
        } catch { this.showNotification('音乐列表读取失败','warning'); }
    },

    _syncMusic(data,initial=false) {
        this._bgmRevision++;
        const old=this._bgmPlaylist[this._bgmCurrentIndex];
        const id=old?.id || this._bgmSavedId;
        const index=data.files.findIndex(f=>f.id===id);
        const playing=this._bgmIsPlaying || this._bgmLoading;
        this._bgmPlaylist=data.files;
        this._bgmTrash=data.trash||[];
        this._bgmQueue=[];
        this._bgmRound=false;
        this._bgmCurrentIndex=index>=0?index:Math.max(0,Math.min(this._bgmCurrentIndex,data.files.length-1));
        this._updateBgmPlaylistUI();
        if (old && index<0) this._releaseBgm();
        if (data.files.length && ((initial && this._bgmAutoplay && !this._bgmPaused) || (old && index<0 && playing))) {
            this._playBgm(this._bgmCurrentIndex);
        } else {
            this._updateBgmPlayerUI();
            this._saveBgmSettings();
        }
    },

    _releaseBgm() {
        const sound=this._bgmHowl;
        this._bgmHowl=null;
        this._bgmIsPlaying=false;
        this._bgmLoading=false;
        this._unlockController?.abort();
        sound?.unload();
        this._startBgmProgressLoop();
    },

    _playBgm(index,autoPlay=true,retry=false) {
        const files=this._bgmPlaylist;
        if (!files.length) return;
        const previous=files[this._bgmCurrentIndex];
        const file=files[index];
        if (!file) return;
        if (!retry) this._bgmFailed.clear();
        if (previous && previous!==file && this._bgmLoopMode==='random' && !this._bgmBack) {
            this._bgmHistory.push(previous.id);
            if (this._bgmHistory.length>100) this._bgmHistory.shift();
        }
        this._releaseBgm();
        this._bgmCurrentIndex=index;
        this._bgmLoading=autoPlay;
        this._bgmPaused=!autoPlay;
        const sound=new Howl({
            src:[file.url],html5:true,volume:this._bgmVolume,preload:false,
            onplay:()=>{
                if (this._bgmHowl!==sound || !sound.playing()) return;
                this._bgmIsPlaying=true;
                this._bgmLoading=false;
                this._bgmPaused=false;
                this._bgmFailed.clear();
                this._broadcastBgmPlay();
                this._updateBgmPlayerUI();
                this._startBgmProgressLoop();
                this._saveBgmSettings();
            },
            onend:()=>{if (this._bgmHowl===sound) this._onBgmEnd();},
            onloaderror:()=>{
                if (this._bgmHowl!==sound) return;
                this._releaseBgm();
                this._bgmFailed.add(file.id);
                const list=this._bgmPlaylist;
                const next=list.findIndex((_,i)=>!this._bgmFailed.has(list[(this._bgmCurrentIndex+i+1)%list.length].id));
                if (next>=0 && !this._bgmPaused) {
                    this.showNotification('无法加载，已跳过 '+file.name,'warning');
                    this._playBgm((this._bgmCurrentIndex+next+1)%list.length,true,true);
                } else {
                    this._updateBgmPlayerUI();
                    this.showNotification('音乐加载失败，请检查音频文件','warning');
                }
            },
            onplayerror:()=>{
                if (this._bgmHowl!==sound) return;
                this._releaseBgm();
                this._updateBgmPlayerUI();
                if (initialAttempt) this._bindUserInteractionForAutoplay();
                else this.showNotification('音乐无法播放，请点击播放重试','warning');
            }
        });
        const initialAttempt=!this._bgmUserPlayed && this._bgmAutoplay;
        this._bgmHowl=sound;
        sound.load();
        if (autoPlay) sound.play();
        this._updateBgmPlayerUI();
    },

    _pauseBgm(remember=true) {
        this._bgmPaused=true;
        if (this._bgmLoading) this._releaseBgm();
        else this._bgmHowl?.pause();
        this._bgmIsPlaying=false;
        this._startBgmProgressLoop();
        this._updateBgmPlayerUI();
        if (remember) this._saveBgmSettings();
    },

    toggleBgm() {
        this._bgmUserPlayed=true;
        if (this._bgmIsPlaying || this._bgmLoading) return this._pauseBgm();
        if (!this._bgmHowl) return this._playBgm(this._bgmCurrentIndex);
        this._bgmLoading=true;
        this._bgmHowl.play();
        this._updateBgmPlayerUI();
    },

    nextBgm() {
        const list=this._bgmPlaylist;
        if (!list.length) return;
        if (this._bgmLoopMode!=='random' || list.length===1) return this._playBgm((this._bgmCurrentIndex+1)%list.length);
        const current=list[this._bgmCurrentIndex].id;
        while (this._bgmFuture.length) {
            const id=this._bgmFuture.pop();
            const index=list.findIndex(f=>f.id===id);
            if (index>=0 && id!==current) return this._playBgm(index);
        }
        this._bgmQueue=this._bgmQueue.filter(id=>id!==current);
        if (!this._bgmQueue.length) {
            const queue=list.map(f=>f.id);
            for (let i=queue.length-1;i>0;i--) {
                const j=Math.floor(Math.random()*(i+1));
                [queue[i],queue[j]]=[queue[j],queue[i]];
            }
            if (!this._bgmRound) queue.splice(queue.indexOf(current),1);
            else if (queue.at(-1)===current) [queue[0],queue[queue.length-1]]=[queue.at(-1),queue[0]];
            this._bgmRound=true;
            this._bgmQueue=queue;
        }
        const id=this._bgmQueue.pop();
        this._playBgm(list.findIndex(f=>f.id===id));
    },

    prevBgm() {
        const list=this._bgmPlaylist;
        if (!list.length) return;
        if (this._bgmLoopMode!=='random') return this._playBgm((this._bgmCurrentIndex+list.length-1)%list.length);
        while (this._bgmHistory.length) {
            const id=this._bgmHistory.pop();
            const index=list.findIndex(f=>f.id===id);
            if (index<0 || index===this._bgmCurrentIndex) continue;
            this._bgmFuture.push(list[this._bgmCurrentIndex].id);
            this._bgmBack=true;
            try {this._playBgm(index);} finally {this._bgmBack=false;}
            return;
        }
    },

    _onBgmEnd() {
        if (this._bgmLoopMode==='single') this._playBgm(this._bgmCurrentIndex);
        else this.nextBgm();
    },

    setBgmVolume(vol) {
        this._bgmVolume = Math.max(0, Math.min(1, vol));
        if (this._bgmHowl) this._bgmHowl.volume(this._bgmVolume);
        const volEl = document.querySelector('.bgm-volume-slider');
        if (volEl) volEl.value = this._bgmVolume;
        this._saveBgmSettings();
    },

    seekBgm(ratio) {
        if (!this._bgmHowl) return;
        const duration = this._bgmHowl.duration();
        if (duration) {
            this._bgmHowl.seek(duration * Math.max(0, Math.min(1, ratio)));
            this._startBgmProgressLoop();
        }
    },

    toggleBgmLoopMode() {
        this._bgmQueue=[];
        this._bgmHistory=[];
        this._bgmFuture=[];
        this._bgmRound=false;
        const modes = ['list', 'single', 'random'];
        const icons = { list: 'fa-list', single: 'fa-redo', random: 'fa-random' };
        const idx = modes.indexOf(this._bgmLoopMode);
        this._bgmLoopMode = modes[(idx + 1) % modes.length];
        const btn = document.querySelector('.bgm-loop-btn');
        if (btn) {
            btn.innerHTML = `<i class="fas ${icons[this._bgmLoopMode]}"></i>`;
            btn.title = this._bgmLoopMode === 'list' ? '列表循环' : this._bgmLoopMode === 'single' ? '单曲循环' : '随机播放';
        }
        this._saveBgmSettings();
    },

    toggleBgmPlayer() {
        this._bgmIsExpanded = !this._bgmIsExpanded;
        this._startBgmProgressLoop();
        this._updateBgmPlayerUI();
        const player = document.getElementById('bgm-player');
        if (player) {
            player.classList.toggle('expanded', this._bgmIsExpanded);
            player.classList.toggle('collapsed', !this._bgmIsExpanded);
        }
    },

    async uploadBgm(file) {
        if (!file) return;
        const formData = new FormData();
        formData.append('bgm', file);
        try {
            const res = await fetch('api/bgm.php', { method: 'POST', body: formData });
            const data = await res.json();
            if (data.success) {
                this._syncMusic(data);
                this.showNotification(`已上传 BGM: ${data.file.name}`, 'success');
            } else {
                this.showNotification(data.error || '上传失败', 'error');
            }
        } catch (e) {
            this.showNotification('上传 BGM 失败', 'error');
        }
    },

    async _modifyMusic(action,params) {
        if (this.currentUser?.role!=='admin' || !this.appState.isEditMode) return;
        try {
            const res=await fetch('api/bgm.php',{method:'POST',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({action,...params})});
            const data=await res.json();
            if (!data.success) throw Error(data.error||'音乐操作失败');
            this._syncMusic(data);
            this.showNotification(({rename:'已重命名',delete:'已移入音乐回收站',restore:'已恢复'})[action]+' · '+data.name,'success');
        } catch(err) {
            this._updateBgmPlaylistUI();
            this.showNotification(err.message,'error');
        }
    },

    renameBgm(oldName,newName) {return this._modifyMusic('rename',{oldName,newName});},
    deleteBgm(filename) {
        if (confirm('将「'+filename+'」移入音乐回收站？')) return this._modifyMusic('delete',{filename});
    },

    _musicKey() {return 'bgmSettings:'+this.currentUser?.username;},
    _loadBgmSettings() {
        try {
            const s=JSON.parse(localStorage.getItem(this._musicKey())||localStorage.getItem('bgmSettings')||'{}');
            this._bgmVolume=Number.isFinite(s.volume)?Math.max(0,Math.min(1,s.volume)):.5;
            this._bgmLoopMode=['list','single','random'].includes(s.loopMode)?s.loopMode:'list';
            this._bgmAutoplay=s.autoplay!==false;
            this._bgmSavedId=s.track;
            this._bgmPaused=!!s.paused;
            this._bgmCurrentIndex=Number.isInteger(s.currentIndex)?s.currentIndex:0;
        } catch {}
    },
    _saveBgmSettings() {
        try {
            localStorage.setItem(this._musicKey(),JSON.stringify({volume:this._bgmVolume,loopMode:this._bgmLoopMode,
                track:this._bgmPlaylist[this._bgmCurrentIndex]?.id,paused:this._bgmPaused,autoplay:this._bgmAutoplay}));
        } catch {}
    },
    _initBgmBroadcast() {
        window.addEventListener('storage',e=>{
            if (e.key==='bgmBroadcast' && (this._bgmIsPlaying || this._bgmLoading)) this._pauseBgm(false);
        });
    },
    _broadcastBgmPlay() {
        try {localStorage.setItem('bgmBroadcast',String(Date.now()));} catch {}
    },
    _bindUserInteractionForAutoplay() {
        const controller=this._unlockController=new AbortController();
        const unlock=e=>{
            controller.abort();
            if (e.target.closest?.('#bgm-player') || this._bgmPaused || this._bgmHowl || !this._bgmAutoplay) return;
            this._bgmUserPlayed=true;
            this._playBgm(this._bgmCurrentIndex);
        };
        for (const event of ['click','keydown']) document.addEventListener(event,unlock,{signal:controller.signal});
    },
    _startBgmProgressLoop() {
        clearInterval(this._bgmProgressTimer);
        this._bgmProgressTimer=null;
        const update=()=>{
            const seek=Number(this._bgmHowl?.seek())||0;
            const duration=this._bgmHowl?.duration()||0;
            const el=this._bgmPlayerEl;
            el.querySelector('.bgm-progress-fill').style.width=(duration?100*seek/duration:0)+'%';
            el.querySelector('.bgm-time').textContent=this._formatBgmTime(seek)+' / '+this._formatBgmTime(duration);
        };
        update();
        if (this._bgmIsPlaying && !document.hidden && this._bgmIsExpanded)
            this._bgmProgressTimer=setInterval(update,250);
    },

    _formatBgmTime(sec) {
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return `${m}:${s.toString().padStart(2, '0')}`;
    },

    _renderBgmPlayer() {
        if (document.getElementById('bgm-player')) return;
        const el = document.createElement('div');
        el.id = 'bgm-player';
        el.className = 'bgm-player collapsed';
        el.innerHTML = `
            <div class="bgm-mini" title="展开播放器">
                <div class="bgm-mini-cover">
                    <i class="fas fa-music"></i>
                </div>
                <div class="bgm-mini-play" title="播放/暂停">
                    <i class="fas fa-play"></i>
                </div>
            </div>
            <div class="bgm-expanded">
                <div class="bgm-header">
                    <span class="bgm-title">背景音乐</span>
                    <label style="font-size:12px"><input class="bgm-auto" type="checkbox"> 自动播放</label>
                    <button class="bgm-close-btn" title="收起"><i class="fas fa-chevron-down"></i></button>
                </div>
                <div class="bgm-info">
                    <div class="bgm-cover-large"><i class="fas fa-music"></i></div>
                    <div class="bgm-meta">
                        <div class="bgm-song-name">暂无歌曲</div>
                        <div class="bgm-time">0:00 / 0:00</div>
                    </div>
                </div>
                <div class="bgm-progress" title="点击跳转">
                    <div class="bgm-progress-track"><div class="bgm-progress-fill"></div></div>
                </div>
                <div class="bgm-controls">
                    <button class="bgm-prev-btn" title="上一首"><i class="fas fa-step-backward"></i></button>
                    <button class="bgm-play-btn" title="播放/暂停"><i class="fas fa-play"></i></button>
                    <button class="bgm-next-btn" title="下一首"><i class="fas fa-step-forward"></i></button>
                    <button class="bgm-loop-btn" title="列表循环"><i class="fas fa-list"></i></button>
                </div>
                <div class="bgm-volume-row">
                    <i class="fas fa-volume-down"></i>
                    <input type="range" class="bgm-volume-slider" min="0" max="1" step="0.01" value="${this._bgmVolume}">
                    <i class="fas fa-volume-up"></i>
                </div>
                <div class="bgm-upload-row" style="display:none">
                    <button class="bgm-upload-btn"><i class="fas fa-upload"></i> 上传 BGM</button>
                    <button class="bgm-upload-btn bgm-trash-toggle">回收站</button>
                    <input type="file" class="bgm-upload-input" accept="audio/*" style="display:none">
                </div>
                <div class="bgm-playlist">
                    <div class="bgm-playlist-header">播放列表 <span class="bgm-playlist-count">(0)</span></div>
                    <div class="bgm-playlist-items"></div>
                </div>
            </div>
        `;
        document.body.appendChild(el);

        const auto=el.querySelector('.bgm-auto');
        auto.checked=this._bgmAutoplay;
        auto.onchange=()=>{
            this._bgmAutoplay=auto.checked;
            if (!auto.checked) this._unlockController?.abort();
            this._saveBgmSettings();
        };
        // 绑定事件
        el.querySelector('.bgm-mini').addEventListener('click', (e) => {
            if (!e.target.closest('.bgm-mini-play')) this.toggleBgmPlayer();
        });
        el.querySelector('.bgm-mini-play').addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleBgm();
        });
        el.querySelector('.bgm-close-btn').addEventListener('click', () => this.toggleBgmPlayer());
        el.querySelector('.bgm-play-btn').addEventListener('click', () => this.toggleBgm());
        el.querySelector('.bgm-prev-btn').addEventListener('click', () => this.prevBgm());
        el.querySelector('.bgm-next-btn').addEventListener('click', () => this.nextBgm());
        el.querySelector('.bgm-loop-btn').addEventListener('click', () => this.toggleBgmLoopMode());
        el.querySelector('.bgm-volume-slider').addEventListener('input', (e) => this.setBgmVolume(parseFloat(e.target.value)));
        el.querySelector('.bgm-progress').addEventListener('click', (e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            this.seekBgm((e.clientX - rect.left) / rect.width);
        });

        const uploadBtn = el.querySelector('.bgm-upload-btn');
        const uploadInput = el.querySelector('.bgm-upload-input');
        if (uploadBtn && uploadInput) {
            uploadBtn.addEventListener('click', () => uploadInput.click());
            uploadInput.addEventListener('change', (e) => {
                if (e.target.files[0]) this.uploadBgm(e.target.files[0]);
                e.target.value = '';
            });
        }

        el.querySelector('.bgm-trash-toggle').onclick=()=>{
            this._showMusicTrash=!this._showMusicTrash;
            this._updateBgmPlaylistUI();
        };
        this._bgmPlayerEl = el;
        this._updateBgmPlayerUI();
        this._updateBgmLoopModeUI();
    },

    _updateBgmPlayerUI() {
        const player = document.getElementById('bgm-player');
        if (!player) return;
        const file = this._bgmPlaylist[this._bgmCurrentIndex];
        const songNameEl = player.querySelector('.bgm-song-name');
        if (songNameEl) songNameEl.textContent = file ? file.name.replace(/\.[^.]+$/, '') : '暂无歌曲';

        player.querySelectorAll('.bgm-playlist-item').forEach((row,i)=>{
            const active=!this._showMusicTrash && i===this._bgmCurrentIndex;
            row.classList.toggle('active',active);
            if (active && this._bgmIsExpanded) row.scrollIntoView({block:'nearest'});
        });
        const iconClass = this._bgmLoading?'fa-spinner fa-spin':this._bgmIsPlaying ? 'fa-pause' : 'fa-play';
        const miniPlay = player.querySelector('.bgm-mini-play i');
        if (miniPlay) miniPlay.className = `fas ${iconClass}`;
        const playBtn = player.querySelector('.bgm-play-btn i');
        if (playBtn) playBtn.className = `fas ${iconClass}`;

        // 显示/隐藏上传按钮（仅编辑模式）
        const uploadRow = player.querySelector('.bgm-upload-row');
        if (uploadRow) uploadRow.style.display = this.appState.isEditMode ? 'flex' : 'none';
    },

    _updateBgmPlaylistUI() {
        if (!this._bgmPlayerEl) return;
        const container = document.querySelector('.bgm-playlist-items');
        const manage=this.currentUser?.role==='admin' && this.appState.isEditMode;
        const trash=document.querySelector('.bgm-trash-toggle');
        if (!manage) this._showMusicTrash=false;
        trash.style.display=manage?'inline-flex':'none';
        trash.textContent=this._showMusicTrash?'返回列表':'回收站';
        document.querySelector('.bgm-playlist-header').firstChild.nodeValue=this._showMusicTrash?'音乐回收站 ':'播放列表 ';
        if (this._showMusicTrash) {
            container.replaceChildren();
            document.querySelector('.bgm-playlist-count').textContent='('+this._bgmTrash.length+')';
            if (!this._bgmTrash.length) container.textContent='回收站为空';
            for (const filename of this._bgmTrash) {
                const row=document.createElement('div');
                row.className='bgm-playlist-item';
                const name=document.createElement('span');
                name.className='bgm-item-name';
                name.textContent=filename;
                const restore=document.createElement('button');
                restore.className='bgm-upload-btn';
                restore.textContent='恢复';
                restore.onclick=()=>this._modifyMusic('restore',{filename});
                row.append(name,restore);
                container.append(row);
            }
            return;
        }
        const countEl = document.querySelector('.bgm-playlist-count');
        if (countEl) countEl.textContent = `(${this._bgmPlaylist.length})`;
        if (!container) return;
        container.innerHTML = '';
        if (!this._bgmPlaylist.length) {
            container.innerHTML = '<div class="bgm-empty">暂无 BGM，请在编辑模式下上传</div>';
            return;
        }
        const isEditMode = manage;
        this._bgmPlaylist.forEach((file, i) => {
            const item = document.createElement('div');
            item.className = 'bgm-playlist-item' + (i === this._bgmCurrentIndex ? ' active' : '');
            const displayName = file.name.replace(/\.[^.]+$/, '');
            item.innerHTML = `
                <span class="bgm-item-name"></span>
                <div class="bgm-item-actions" style="display:${manage?'flex':'none'}">
                    <button class="bgm-item-rename" title="重命名" style="display:${isEditMode ? 'inline-flex' : 'none'}"><i class="fas fa-edit"></i></button>
                    <button class="bgm-item-delete" title="删除"><i class="fas fa-trash-alt"></i></button>
                </div>
            `;
            const nameSpan = item.querySelector('.bgm-item-name');
            nameSpan.textContent=displayName;
            nameSpan.addEventListener('click', () => {
                this._bgmUserPlayed=true;
                this._bgmFuture=[];
                this._playBgm(i);
            });

            const renameBtn = item.querySelector('.bgm-item-rename');
            if (renameBtn) {
                renameBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const input = document.createElement('input');
                    input.type = 'text';
                    input.value = displayName;
                    input.className = 'bgm-rename-input';
                    nameSpan.replaceWith(input);
                    input.focus();
                    input.select();

                    const finish = () => {
                        const newBase = input.value.trim();
                        if (newBase && newBase !== displayName) {
                            const ext = file.name.match(/\.[^.]+$/)?.[0] || '';
                            this.renameBgm(file.name, newBase + ext);
                        } else {
                            input.replaceWith(nameSpan);
                        }
                    };

                    input.addEventListener('blur', finish, { once: true });
                    input.addEventListener('keydown', (ev) => {
                        if (ev.key === 'Enter') {
                            ev.preventDefault();
                            input.blur();
                        } else if (ev.key === 'Escape') {
                            input.replaceWith(nameSpan);
                        }
                    });
                });
            }

            item.querySelector('.bgm-item-delete').addEventListener('click', (e) => {
                e.stopPropagation();
                this.deleteBgm(file.name);
            });
            container.appendChild(item);
        });
    },

    _updateBgmLoopModeUI() {
        const icons = { list: 'fa-list', single: 'fa-redo', random: 'fa-random' };
        const titles = { list: '列表循环', single: '单曲循环', random: '随机播放' };
        const btn = document.querySelector('.bgm-loop-btn');
        if (btn) {
            btn.innerHTML = `<i class="fas ${icons[this._bgmLoopMode]}"></i>`;
            btn.title = titles[this._bgmLoopMode];
        }
    },

    updateBgmEditModeUI() {
        const uploadRow = document.querySelector('.bgm-upload-row');
        if (uploadRow) uploadRow.style.display = this.appState.isEditMode ? 'flex' : 'none';
        this._updateBgmPlaylistUI();
    },
});
