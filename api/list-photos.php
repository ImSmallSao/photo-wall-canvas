<?php
header('Content-Type: application/json');

require_once __DIR__.'/library.php';
$folders = photoLibrary();

$cacheDir = __DIR__ . '/../data/cache';
$cacheFile = $cacheDir . '/photos-cache.json';
$cacheTtl = 30;

function getDirsMaxMtime($folders) {
    $maxMtime = 0;
    foreach ($folders as $path) {
        if (!is_dir($path)) continue;
        $iterator = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator($path, RecursiveDirectoryIterator::SKIP_DOTS),
            RecursiveIteratorIterator::SELF_FIRST
        );
        foreach ($iterator as $file) {
            if ($file->isFile()) {
                $maxMtime = max($maxMtime, $file->getMTime());
            }
        }
    }
    return $maxMtime;
}

$forceRefresh = isset($_GET['refresh']) && $_GET['refresh'] === '1';

if (!$forceRefresh && file_exists($cacheFile)) {
    $cache = json_decode(file_get_contents($cacheFile), true);
    if ($cache && (time() - $cache['timestamp']) < $cacheTtl) {
        $currentMaxMtime = getDirsMaxMtime($folders);
        if ($currentMaxMtime <= $cache['maxMtime']) {
            echo json_encode([
                'photos' => $cache['photos'],
                'directories' => $cache['directories']
            ], JSON_UNESCAPED_UNICODE);
            exit;
        }
    }
}

$photos = [];
$maxMtime = 0;
$dirTree = []; // [rootDir][subFolder][childDir] = true

foreach ($folders as $folderKey => $folderPath) {
    if (!is_dir($folderPath)) continue;

    $iterator = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($folderPath, RecursiveDirectoryIterator::SKIP_DOTS),
        RecursiveIteratorIterator::SELF_FIRST
    );

    foreach ($iterator as $file) {
        if (!$file->isFile()) continue;
        $ext = strtolower($file->getExtension());
        if (!in_array($ext, ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'])) continue;

        if ($file->isLink()) continue;
        $relativePath = $file->getPathname();
        $thumbExt = $ext === 'jpeg' ? 'jpg' : $ext;

        $relFromRoot = substr($relativePath, strlen($folderPath) + 1);
        $relativePath = $folderKey . '/' . $relFromRoot;
        $parts = explode('/', $relFromRoot);
        $fileName = array_pop($parts);

        $subFolder = $parts[0] ?? '';
        $relPath = implode('/', $parts);
        if ($relPath !== '') {
            $relPath = substr($relPath, strlen($subFolder) + 1);
        }

        // Track directory tree for folder entries
        if ($subFolder !== '') {
            if (!isset($dirTree[$folderKey][$subFolder])) {
                $dirTree[$folderKey][$subFolder] = [];
            }
            $current = &$dirTree[$folderKey][$subFolder];
            $depth = count($parts);
            for ($i = 1; $i < $depth; $i++) {
                $dirName = $parts[$i];
                if (!isset($current[$dirName])) {
                    $current[$dirName] = [];
                }
                $current = &$current[$dirName];
            }
            unset($current);
        }

        $photos[] = [
            'path' => $relativePath,
            'url' => 'api/photo-proxy.php?path=' . urlencode($relativePath),
            'thumbUrl' => 'api/photo-proxy.php?thumb=1&path=' . urlencode($relativePath),
            'name' => $fileName,
            'rootDir' => $folderKey,
            'subFolder' => $subFolder,
            'relPath' => $relPath,
            'size' => $file->getSize(),
            'modified' => $file->getMTime()
        ];
        $maxMtime = max($maxMtime, $file->getMTime());
    }
}

// 按修改时间倒序排列（最新的在前）
usort($photos, function ($a, $b) {
    return $b['modified'] <=> $a['modified'];
});

// Build directories map: only include dirs that have photos (directly or in descendants)
// We determine this by checking if the photo list contains entries under each path
function dirHasPhotos($rootDir, $subFolder, $dirTree, $photos) {
    foreach ($photos as $p) {
        if ($p['rootDir'] === $rootDir && $p['subFolder'] === $subFolder) {
            return true;
        }
    }
    return false;
}

function collectChildrenWithPhotos($tree, $photos, $rootDir, $prefix) {
    $result = [];
    foreach ($tree as $dirName => $subTree) {
        $fullPrefix = $prefix === '' ? $dirName : $prefix . '/' . $dirName;
        $hasPhotos = false;
        foreach ($photos as $p) {
            if ($p['rootDir'] === $rootDir && $p['subFolder'] !== '' && strpos($p['relPath'], $fullPrefix) === 0) {
                $hasPhotos = true;
                break;
            }
        }
        if ($hasPhotos) {
            $children = collectChildrenWithPhotos($subTree, $photos, $rootDir, $fullPrefix);
            $result[$dirName] = $children;
        }
    }
    return $result;
}

$directories = [];
foreach ($dirTree as $rootDir => $subs) {
    foreach ($subs as $subFolder => $children) {
        $hasPhotos = false;
        foreach ($photos as $p) {
            if ($p['rootDir'] === $rootDir && $p['subFolder'] === $subFolder && ($p['relPath'] === '' || strpos($p['relPath'], '/') === false)) {
                $hasPhotos = true;
                break;
            }
        }
        // Also check if any descendant has photos
        $childDirs = collectChildrenWithPhotos($children, $photos, $rootDir, '');
        if (!$hasPhotos && empty($childDirs)) {
            continue; // Skip empty directories
        }
        $key = $rootDir . '|' . $subFolder;
        $directories[$key] = [
            'rootDir' => $rootDir,
            'subFolder' => $subFolder,
            'label' => $subFolder,
            'children' => array_keys($childDirs),
            'childTree' => $childDirs
        ];
    }
}

$cacheDir = dirname($cacheFile);
if (!is_dir($cacheDir)) mkdir($cacheDir, 0755, true);
file_put_contents($cacheFile, json_encode([
    'timestamp' => time(),
    'maxMtime' => $maxMtime,
    'photos' => $photos,
    'directories' => $directories
], JSON_UNESCAPED_UNICODE));

echo json_encode([
    'photos' => $photos,
    'directories' => $directories
], JSON_UNESCAPED_UNICODE);
