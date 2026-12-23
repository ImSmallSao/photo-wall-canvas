// ===== 工具函数 =====

// 防抖函数
export function debounce(func, wait) {
    if (!wait || wait <= 0) return func;
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

// HTML转义防XSS
export function escapeHtml(str) {
    if (str == null) return '';
    return String(str).replace(/[<>&"']/g, m => ({'<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;'}[m]));
}

// Hex 颜色转 rgba（支持 #RRGGBB 和 #RGB）
export function hexToRgba(hex, alpha) {
    if (!hex || typeof hex !== 'string') return `rgba(0,0,0,${alpha ?? 1})`;
    let c = hex.replace('#', '');
    if (c.length === 3) {
        c = c.split('').map(ch => ch + ch).join('');
    }
    if (c.length !== 6) return `rgba(0,0,0,${alpha ?? 1})`;
    const r = parseInt(c.substring(0, 2), 16);
    const g = parseInt(c.substring(2, 4), 16);
    const b = parseInt(c.substring(4, 6), 16);
    const a = alpha ?? 1;
    return `rgba(${r}, ${g}, ${b}, ${a})`;
}
