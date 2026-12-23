<?php
// All writers hold this lock until the request ends, including backup restores.
function lockWallStore($path) {
    $lock = fopen($path . '.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX)) {
        http_response_code(503);
        exit('{"error":"Storage busy"}');
    }
    return $lock;
}

function replaceWallStore($path, $data) {
    $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
    if ($json === false) return false;
    $tmp = tempnam(dirname($path), 'wall-');
    if (!$tmp) return false;
    try {
        return file_put_contents($tmp, $json) === strlen($json) && rename($tmp, $path);
    } finally {
        if (file_exists($tmp)) unlink($tmp);
    }
}

// Keep the first pre-edit state of each day and a separate copy before structural changes.
function snapshotWallStore($path, $current, $incoming) {
    if (!is_file($path) || empty($current['walls'])) return true;
    $dir = dirname($path) . '/backups';
    if (!is_dir($dir) && !mkdir($dir, 0755, true) && !is_dir($dir)) return false;
    $structure = static function ($walls) {
        $ids = [];
        foreach ($walls as $wall) {
            $pages = array_column($wall['pages'] ?? [], 'id');
            sort($pages);
            $ids[$wall['id']] = $pages;
        }
        ksort($ids);
        return $ids;
    };
    $changed = $structure($current['walls']) !== $structure($incoming['walls']);
    $name = $changed ? 'structure-' . date('Ymd-His') . '-' . uniqid() : 'daily-' . date('Ymd');
    $target = "$dir/wall-data-$name.json";
    if (is_file($target)) return true;
    if (!replaceWallStore($target, $current)) return false;
    archiveOldSnapshots($path);
    return true;
}

// Optional retention only applies to generated copies. Never purge trash or marked versions.
function archiveOldSnapshots($path) {
    $days = filter_var(getenv('PHOTO_WALL_ARCHIVE_DAYS'), FILTER_VALIDATE_INT);
    if (!$days || $days < 1 || $days > 36500) return;
    $dir = dirname($path) . '/backups';
    $trash = $dir . '/trash';
    if (!is_dir($trash) && !mkdir($trash, 0755, true) && !is_dir($trash)) return;
    $cutoff = time() - $days * 86400;
    foreach (glob("$dir/wall-data-*.json") ?: [] as $file) {
        $name = basename($file);
        if (!preg_match('/^wall-data-(daily-\d{8}|structure-\d{8}-\d{6}-[a-f0-9]+)\.json$/D', $name)) continue;
        $mtime = filemtime($file);
        if (!$mtime || $mtime >= $cutoff || file_exists("$trash/$name")) continue;
        rename($file, "$trash/$name");
    }
}
