<?php
header('Content-Type: application/json');

session_start();
if (empty($_SESSION['user'])) {
    http_response_code(401);
    echo json_encode(['error' => 'Unauthorized']);
    exit;
}

$uploadDir = __DIR__ . '/../uploads';
$thumbDir  = __DIR__ . '/../thumbnails';

if (!is_dir($uploadDir)) mkdir($uploadDir, 0755, true);
if (!is_dir($thumbDir))  mkdir($thumbDir,  0755, true);

$allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp', 'image/heic', 'image/heif'];
$allowedExts  = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'heif', 'avif'];

// 校验上传文件的真实类型，防止伪造 MIME/扩展名上传恶意文件
function validateUploadedImage($tmpPath, $ext) {
    $ext = strtolower($ext);
    if ($ext === 'jpeg') $ext = 'jpg';

    $imageTypeMap = [
        'jpg'  => IMAGETYPE_JPEG,
        'jpeg' => IMAGETYPE_JPEG,
        'png'  => IMAGETYPE_PNG,
        'gif'  => IMAGETYPE_GIF,
        'webp' => IMAGETYPE_WEBP,
        'bmp'  => IMAGETYPE_BMP,
    ];

    if (defined('IMAGETYPE_AVIF')) $imageTypeMap['avif'] = IMAGETYPE_AVIF;
    if (isset($imageTypeMap[$ext])) {
        $detected = @exif_imagetype($tmpPath);
        return $detected === $imageTypeMap[$ext];
    }

    // HEIC/HEIF 无法用 exif_imagetype 识别，校验文件签名
    if (in_array($ext, ['heic', 'heif'], true)) {
        $fp = fopen($tmpPath, 'rb');
        if (!$fp) return false;
        $head = fread($fp, 24);
        fclose($fp);
        return strpos($head, 'ftyp') !== false && (
            strpos($head, 'heic') !== false ||
            strpos($head, 'heix') !== false ||
            strpos($head, 'hevc') !== false ||
            strpos($head, 'mif1') !== false ||
            strpos($head, 'msf1') !== false
        );
    }

    return false;
}

function generateThumb($srcPath, $dstPath, $maxSize = 400) {
    $ext = strtolower(pathinfo($srcPath, PATHINFO_EXTENSION));
    switch ($ext) {
        case 'jpg':
        case 'jpeg': $src = imagecreatefromjpeg($srcPath); break;
        case 'png':  $src = imagecreatefrompng($srcPath); break;
        case 'gif':  $src = imagecreatefromgif($srcPath); break;
        case 'webp': $src = imagecreatefromwebp($srcPath); break;
        case 'bmp':  $src = imagecreatefrombmp($srcPath); break;
        default: return false; // HEIC/HEIF 等不支持的格式直接 fallback
    }
    if (!$src) return false;

    $srcW = imagesx($src);
    $srcH = imagesy($src);

    if ($srcW <= $maxSize && $srcH <= $maxSize) {
        copy($srcPath, $dstPath);
        imagedestroy($src);
        return true;
    }

    if ($srcW > $srcH) {
        $dstW = $maxSize; $dstH = intval($srcH * $maxSize / $srcW);
    } else {
        $dstH = $maxSize; $dstW = intval($srcW * $maxSize / $srcH);
    }

    $dstW = max(1, $dstW);
    $dstH = max(1, $dstH);
    $dst = imagecreatetruecolor($dstW, $dstH);
    if ($ext === 'png') { imagealphablending($dst, false); imagesavealpha($dst, true); }
    imagecopyresampled($dst, $src, 0, 0, 0, 0, $dstW, $dstH, $srcW, $srcH);

    $result = false;
    switch ($ext) {
        case 'jpg':
        case 'jpeg': $result = imagejpeg($dst, $dstPath, 85); break;
        case 'png':  $result = imagepng($dst, $dstPath, 6); break;
        case 'gif':  $result = imagegif($dst, $dstPath); break;
        case 'webp': $result = imagewebp($dst, $dstPath, 85); break;
        case 'bmp':  $result = imagebmp($dst, $dstPath); break;
    }
    imagedestroy($dst);
    imagedestroy($src);
    return $result;
}

$results = [];

// Normalize files array to handle both single and multiple uploads
$files = [];
foreach ($_FILES as $key => $file) {
    if (is_array($file['tmp_name'])) {
        $count = count($file['tmp_name']);
        for ($i = 0; $i < $count; $i++) {
            $files[] = [
                'name'     => $file['name'][$i],
                'type'     => $file['type'][$i],
                'tmp_name' => $file['tmp_name'][$i],
                'error'    => $file['error'][$i],
                'size'     => $file['size'][$i]
            ];
        }
    } else {
        $files[] = $file;
    }
}

// If no files received, report why
if (empty($files)) {
    $reason = '服务器未收到任何文件';
    if (empty($_FILES) && $_SERVER['REQUEST_METHOD'] === 'POST') {
        $contentLength = $_SERVER['CONTENT_LENGTH'] ?? 0;
        $postMax       = ini_get('post_max_size');
        $maxFiles      = ini_get('max_file_uploads');
        if ($contentLength > 0) {
            $reason = "上传可能被拦截（post_max_size={$postMax}, max_file_uploads={$maxFiles}, CONTENT_LENGTH={$contentLength}）";
        }
    }
    echo json_encode(['photos' => [], 'error' => $reason], JSON_UNESCAPED_UNICODE);
    exit;
}

foreach ($files as $file) {
    if ($file['error'] !== UPLOAD_ERR_OK) {
        $errorMsg = '上传失败';
        switch ($file['error']) {
            case UPLOAD_ERR_INI_SIZE:
            case UPLOAD_ERR_FORM_SIZE:
                $errorMsg = '文件大小超出限制';
                break;
            case UPLOAD_ERR_PARTIAL:
                $errorMsg = '文件仅上传了一部分';
                break;
            case UPLOAD_ERR_NO_FILE:
                $errorMsg = '没有文件被上传';
                break;
            case UPLOAD_ERR_NO_TMP_DIR:
                $errorMsg = '服务器缺少临时目录';
                break;
            case UPLOAD_ERR_CANT_WRITE:
                $errorMsg = '文件写入失败';
                break;
            case UPLOAD_ERR_EXTENSION:
                $errorMsg = 'PHP扩展阻止了上传';
                break;
        }
        $results[] = ['name' => $file['name'] ?? '未知文件', 'error' => $errorMsg];
        continue;
    }

    if (!is_uploaded_file($file['tmp_name'])) {
        $results[] = ['name' => $file['name'], 'error' => '非法上传文件'];
        continue;
    }

    $ext = strtolower(pathinfo($file['name'], PATHINFO_EXTENSION));
    if ($ext === 'jpeg') $ext = 'jpg';

    if (!in_array($ext, $allowedExts)) {
        $results[] = ['name' => $file['name'], 'error' => '不支持的文件扩展名: .' . $ext];
        continue;
    }

    if (!validateUploadedImage($file['tmp_name'], $ext)) {
        $results[] = ['name' => $file['name'], 'error' => '文件内容与实际扩展名不符或不是有效的图片文件'];
        continue;
    }

    $baseName = md5($file['name'] . microtime(true) . rand()) . '.' . $ext;
    $origPath = $uploadDir . '/' . $baseName;
    $thumbPath = $thumbDir . '/' . $baseName;

    if (!move_uploaded_file($file['tmp_name'], $origPath)) {
        $results[] = ['name' => $file['name'], 'error' => '保存失败'];
        continue;
    }

    $thumbOk = generateThumb($origPath, $thumbPath);

    $results[] = [
        'name'     => $file['name'],
        'origUrl'  => 'uploads/' . $baseName,
        'thumbUrl' => $thumbOk ? 'thumbnails/' . $baseName : 'uploads/' . $baseName,
        'path'     => 'uploads/' . $baseName,
        'success'  => true
    ];
}

// If all files failed, include a summary error
$response = ['photos' => $results];
$successCount = count(array_filter($results, fn($r) => !empty($r['success'])));
if ($successCount === 0 && count($results) > 0) {
    $response['error'] = '所有文件上传失败，请检查文件格式或大小';
}

echo json_encode($response, JSON_UNESCAPED_UNICODE);
