<?php
// 禁用错误输出，避免污染图片响应
error_reporting(0);
ini_set('display_errors', '0');


$cat = $_GET['cat'] ?? '';
$file = $_GET['file'] ?? '';
$size = intval($_GET['size'] ?? 150);
if ($size !== 800) $size = 150;

if (!$cat || !$file) {
    http_response_code(400);
    exit;
}

// 安全检查
$cat = basename($cat);
$file = basename($file);
if ($cat[0] === '.' || $file[0] === '.' || !preg_match('/\.(png|jpe?g|webp|bmp|gif|svg)$/iD', $file)) {
    http_response_code(404);
    exit;
}

$srcPath = __DIR__ . '/../image/' . $cat . '/' . $file;
$thumbDir = __DIR__ . '/../thumbnails/decos/' . $size . '/' . $cat;
$thumbPath = $thumbDir . '/' . $file;

// 缓存命中直接返回
if (file_exists($thumbPath) && file_exists($srcPath)) {
    if (filemtime($thumbPath) >= filemtime($srcPath)) {
        header('Content-Type: image/png');
        readfile($thumbPath);
        exit;
    }
}

if (!file_exists($srcPath)) {
    http_response_code(404);
    exit;
}

if (!is_dir($thumbDir)) {
    if (!mkdir($thumbDir, 0755, true)) {
        http_response_code(500);
        exit;
    }
}

// 先尝试用 GD 生成缩略图
$gdOk = false;
$info = @getimagesize($srcPath);
if ($info) {
    $srcWidth = $info[0];
    $srcHeight = $info[1];
    $mime = $info['mime'];
    $ratio = min($size / $srcWidth, $size / $srcHeight, 1.0);
    $dstWidth = intval($srcWidth * $ratio);
    $dstHeight = intval($srcHeight * $ratio);
    $dst = imagecreatetruecolor($dstWidth, $dstHeight);

    $src = null;
    switch ($mime) {
        case 'image/jpeg':
        case 'image/jpg':
            $src = @imagecreatefromjpeg($srcPath);
            break;
        case 'image/png':
            $src = @imagecreatefrompng($srcPath);
            if ($src) {
                imagealphablending($dst, false);
                imagesavealpha($dst, true);
            }
            break;
        case 'image/gif':
            $src = @imagecreatefromgif($srcPath);
            break;
        case 'image/webp':
            $src = @imagecreatefromwebp($srcPath);
            break;
    }

    if ($src) {
        imagecopyresampled($dst, $src, 0, 0, 0, 0, $dstWidth, $dstHeight, $srcWidth, $srcHeight);
        if (imagepng($dst, $thumbPath, 6)) {
            $gdOk = true;
        }
        imagedestroy($src);
        imagedestroy($dst);
    } else {
        imagedestroy($dst);
    }
}

// Unsupported formats are served through the authenticated media route.
if (!$gdOk) {
    header('Location: /image/'.rawurlencode($cat).'/'.rawurlencode($file));
    exit;
}

header('Content-Type: image/png');
readfile($thumbPath);
