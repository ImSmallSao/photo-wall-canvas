import { app } from './state.js';
import { escapeHtml } from './utils.js';

Object.assign(app, {
    // ===== 登录系统 =====
    currentUser: null,
    _loginMode: 'login', // 'login' | 'setup'

    async checkAuthStatus() {
        try {
            const res = await fetch('api/auth.php?action=status', { credentials: 'same-origin' });
            return await res.json();
        } catch (e) {
            return { loggedIn: false, setupRequired: false };
        }
    },

    showLoginOverlay() {
        const overlay = document.getElementById('login-overlay');
        if (overlay) overlay.style.display = 'flex';
    },

    hideLoginOverlay() {
        const overlay = document.getElementById('login-overlay');
        if (overlay) overlay.style.display = 'none';
        const error = document.getElementById('login-error');
        if (error) error.textContent = '';
    },

    _setLoginMode(mode) {
        this._loginMode = mode;
        const title = document.getElementById('login-title');
        const subtitle = document.getElementById('login-subtitle');
        const submitBtn = document.getElementById('login-submit');
        if (title) title.textContent = mode === 'setup' ? '初始化管理员账号' : '地图式照片墙';
        if (subtitle) subtitle.textContent = mode === 'setup'
            ? '第一步，创建管理员。密码至少 8 位，包含字母和数字。登录后可上传照片或导入项目。'
            : '请登录后继续使用';
        if (submitBtn) submitBtn.innerHTML = mode === 'setup'
            ? '<i class="fas fa-user-plus"></i> 创建管理员'
            : '<i class="fas fa-sign-in-alt"></i> 登录';
    },

    bindLoginEvents() {
        const submitBtn = document.getElementById('login-submit');
        const usernameInput = document.getElementById('login-username');
        const passwordInput = document.getElementById('login-password');

        const doSubmit = () => {
            if (this._loginMode === 'setup') {
                this.doSetup();
            } else {
                this.doLogin();
            }
        };

        submitBtn?.addEventListener('click', doSubmit);
        passwordInput?.addEventListener('keydown', e => {
            if (e.key === 'Enter') doSubmit();
        });
        usernameInput?.addEventListener('keydown', e => {
            if (e.key === 'Enter') passwordInput?.focus();
        });
    },

    _getLoginForm() {
        return {
            username: document.getElementById('login-username')?.value.trim() || '',
            password: document.getElementById('login-password')?.value || '',
            errorEl: document.getElementById('login-error')
        };
    },

    async doLogin() {
        const { username, password, errorEl } = this._getLoginForm();

        if (!username || !password) {
            if (errorEl) errorEl.textContent = '请输入用户名和密码';
            return;
        }

        try {
            const res = await fetch('api/auth.php?action=login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ username, password })
            });
            const data = await res.json();
            if (data.success) {
                this.hideLoginOverlay();
                this.currentUser = data.user;
                this.applyUserRoleUI();
                await this.init();
            } else {
                if (data.setupRequired) {
                    this._setLoginMode('setup');
                    if (errorEl) errorEl.textContent = '系统尚未初始化，请设置管理员账号';
                } else {
                    if (errorEl) errorEl.textContent = data.error || '登录失败';
                }
            }
        } catch (e) {
            if (errorEl) errorEl.textContent = '网络错误，请重试';
        }
    },

    async doSetup() {
        const { username, password, errorEl } = this._getLoginForm();

        if (!username || !password) {
            if (errorEl) errorEl.textContent = '请输入用户名和密码';
            return;
        }

        try {
            const res = await fetch('api/auth.php?action=setup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ username, password })
            });
            const data = await res.json();
            if (data.success) {
                this.hideLoginOverlay();
                this.currentUser = data.user;
                this.applyUserRoleUI();
                await this.init();
            } else {
                if (errorEl) errorEl.textContent = data.error || '初始化失败';
            }
        } catch (e) {
            if (errorEl) errorEl.textContent = '网络错误，请重试';
        }
    },

    async doLogout() {
        try {
            await fetch('api/auth.php?action=logout', {
                method: 'POST',
                credentials: 'same-origin'
            });
        } catch (e) {}
        this.currentUser = null;
        location.reload();
    },

    applyUserRoleUI() {
        const userMenu = document.getElementById('user-menu');
        const userName = document.getElementById('current-user-name');
        const userManagerBtn = document.getElementById('user-manager-btn');

        if (this.currentUser) {
            if (userName) userName.textContent = this.currentUser.username;
            if (userMenu) userMenu.style.display = 'flex';
            if (userManagerBtn) {
                userManagerBtn.style.display = this.currentUser.role === 'admin' ? 'flex' : 'none';
            }
        } else {
            if (userMenu) userMenu.style.display = 'none';
            if (userManagerBtn) userManagerBtn.style.display = 'none';
        }
    },

    // ===== 用户管理 =====
    showUserManager() {
        const overlay = document.getElementById('user-manager-overlay');
        if (overlay) {
            overlay.style.display = 'flex';
            this.loadUserList();
        }
    },

    hideUserManager() {
        const overlay = document.getElementById('user-manager-overlay');
        if (overlay) overlay.style.display = 'none';
        const error = document.getElementById('create-user-error');
        if (error) error.textContent = '';
    },

    async loadUserList() {
        const tbody = document.getElementById('user-list-body');
        if (!tbody) return;
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text-secondary)">加载中...</td></tr>';

        try {
            const res = await fetch('api/auth.php?action=list-users', { credentials: 'same-origin' });
            const data = await res.json();
            if (data.users) {
                tbody.innerHTML = data.users.map(u => `
                    <tr>
                        <td>${escapeHtml(u.username)}</td>
                        <td><span class="user-role-badge ${u.role}">${u.role === 'admin' ? '管理员' : '用户'}</span></td>
                        <td>${u.createdBy ? escapeHtml(u.createdBy) : '-'}</td>
                        <td>${u.createdAt ? new Date(u.createdAt).toLocaleString() : '-'}</td>
                    </tr>
                `).join('');
            }
        } catch (e) {
            tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text-secondary)">加载失败</td></tr>';
        }
    },

    async createUser() {
        const username = document.getElementById('new-username')?.value.trim();
        const password = document.getElementById('new-password')?.value;
        const confirm = document.getElementById('new-password-confirm')?.value;
        const errorEl = document.getElementById('create-user-error');

        if (!username || !password) {
            if (errorEl) errorEl.textContent = '用户名和密码不能为空';
            return;
        }
        if (password !== confirm) {
            if (errorEl) errorEl.textContent = '两次输入的密码不一致';
            return;
        }

        try {
            const res = await fetch('api/auth.php?action=create-user', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ username, password })
            });
            const data = await res.json();
            if (data.success) {
                if (errorEl) errorEl.textContent = '';
                document.getElementById('new-username').value = '';
                document.getElementById('new-password').value = '';
                document.getElementById('new-password-confirm').value = '';
                this.showNotification('用户创建成功', 'success');
                this.loadUserList();
            } else {
                if (errorEl) errorEl.textContent = data.error || '创建失败';
            }
        } catch (e) {
            if (errorEl) errorEl.textContent = '网络错误，请重试';
        }
    },

    bindUserManagerEvents() {
        document.getElementById('user-manager-btn')?.addEventListener('click', () => this.showUserManager());
        document.getElementById('user-manager-close')?.addEventListener('click', () => this.hideUserManager());
        document.getElementById('user-manager-overlay')?.addEventListener('click', e => {
            if (e.target.id === 'user-manager-overlay') this.hideUserManager();
        });
        document.getElementById('create-user-btn')?.addEventListener('click', () => this.createUser());
        document.getElementById('logout-btn')?.addEventListener('click', () => this.doLogout());
    },

    _escapeHtml(str) {
        if (!str) return '';
        return str.replace(/[<>&"']/g, m => ({'<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;'}[m]));
    },

});
