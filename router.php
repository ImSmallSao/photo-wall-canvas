<?php
// All requests in the supported local installation pass through this router.
if (PHP_SAPI !== 'cli-server') { http_response_code(404); exit; }
ini_set('display_errors', '0');
ini_set('session.use_strict_mode', '1');
session_set_cookie_params(['httponly'=>true, 'samesite'=>'Strict']);
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('X-Frame-Options: DENY');
function rejectRequest(int $status): never {
    http_response_code($status);
    exit;
}
$path = rawurldecode(explode('?', $_SERVER['REQUEST_URI'], 2)[0]);
if ($path === '/') $path = '/index.html';
if (preg_match('~[\x00-\x1f\\\\]|/\.|//~', $path)) rejectRequest(404);
$file = __DIR__ . $path;
if (!is_file($file) || realpath($file) !== $file) rejectRequest(404);
if (preg_match('~^/(index\.html|style\.css|image-viewer\.css|(?:css|js|assets)/.+\.(?:css|js|svg|woff2|ttf))$~D', $path)) {
    return false;
}
$api = preg_match('~^/api/(?:auth|backups|bgm|decoration-folder|decoration-thumb|list-decorations|list-photos|lock|photo-proxy|upload-decorations|upload-photos|wall-data)\.php$~D', $path);
$media = preg_match('~^/(uploads|image|thumbnails)/.+\.(jpe?g|png|webp|gif|bmp|svg|heic|heif|avif|mp3|ogg|wav|m4a|aac|flac|opus)$~iD', $path);
if (!$api && !$media) rejectRequest(404);
if (($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') rejectRequest(403);
if ($path !== '/api/auth.php') {
    session_start(['read_and_close'=>true]);
    if (empty($_SESSION['user'])) rejectRequest(401);
}
if ($api) {
    require $file;
    exit;
}
header('Cache-Control: private, no-store');
header("Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'");
$ext = strtolower(pathinfo($file, PATHINFO_EXTENSION));
$types = ['svg'=>'image/svg+xml','mp3'=>'audio/mpeg','m4a'=>'audio/mp4','opus'=>'audio/ogg'];
header('Content-Type: ' . ($types[$ext] ?? mime_content_type($file)));
header('Content-Length: ' . filesize($file));
if ($_SERVER['REQUEST_METHOD'] !== 'HEAD') readfile($file);
