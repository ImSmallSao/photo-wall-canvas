<?php
require_once __DIR__.'/library.php';
$root = photoLibrary()['library'] ?? null;
$path = $_GET['path'] ?? '';
if (!$root || !str_starts_with($path, 'library/')) { http_response_code(404); exit; }
$real = realpath($root . '/' . substr($path, 8));
if (!$real || !is_file($real) || !str_starts_with($real, $root.'/')) {
    http_response_code(404);
    exit;
}
$ext = strtolower(pathinfo($real, PATHINFO_EXTENSION));
$mime = [
    'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg',
    'png' => 'image/png', 'gif' => 'image/gif',
    'webp' => 'image/webp', 'bmp' => 'image/bmp'
];

if (!isset($mime[$ext])) {
    http_response_code(403);
    exit;
}

if (isset($_GET['thumb']) && function_exists('imagecreatefromstring')) {
    $cache = __DIR__.'/../thumbnails/library';
    $thumb = $cache.'/'.hash('sha256', $real.filemtime($real)).'.jpg';
    if (!is_file($thumb)) {
        $size = @getimagesize($real);
        if ($size && $size[0]*$size[1] <= 24000000 && ($image = @imagecreatefromstring(file_get_contents($real)))) {
            if (!is_dir($cache)) @mkdir($cache, 0750, true);
            $small = imagescale($image, min(400, imagesx($image)));
            if ($small) imagejpeg($small, $thumb, 82);
        }
    }
    if (is_file($thumb)) { $real = $thumb; $ext = 'jpg'; }
}
header('Content-Type: ' . $mime[$ext]);
header('Cache-Control: private, no-store');
header('Content-Length: ' . filesize($real));
if ($_SERVER['REQUEST_METHOD'] !== 'HEAD') readfile($real);
